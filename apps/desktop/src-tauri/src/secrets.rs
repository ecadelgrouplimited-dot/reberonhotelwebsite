//! Secrets live in the OS credential store (Windows Credential Manager, macOS Keychain,
//! Secret Service on Linux) under `com.reberonhotel.house`.
//!
//! Some Linux desktops have no Secret Service running (a bare kiosk session). Then, and only
//! then, secrets fall back to `secrets.json` in the app data folder, readable by this OS user
//! only. The fallback is logged once so it is never silent.

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

pub const SERVICE: &str = "com.reberonhotel.house";

pub struct Secrets {
    service: String,
    file: PathBuf,
    /// Set after the first keyring failure: from then on use the file for this run.
    fallback: Mutex<bool>,
}

impl Secrets {
    pub fn new(dir: &Path) -> Self {
        // Tests use their own keyring service so they never touch a real installation's secrets.
        let service = std::env::var("REBERON_HOUSE_KEYRING_SERVICE").unwrap_or_else(|_| SERVICE.to_string());
        Secrets { service, file: dir.join("secrets.json"), fallback: Mutex::new(false) }
    }

    fn use_file(&self) -> bool {
        *self.fallback.lock().unwrap_or_else(|p| p.into_inner())
    }

    fn fall_back(&self, why: &str) {
        let mut f = self.fallback.lock().unwrap_or_else(|p| p.into_inner());
        if !*f {
            log::warn!("OS credential store unavailable ({why}); using a private file in the app folder");
            *f = true;
        }
    }

    fn read_file(&self) -> BTreeMap<String, String> {
        std::fs::read_to_string(&self.file).ok().and_then(|s| serde_json::from_str(&s).ok()).unwrap_or_default()
    }

    fn write_file(&self, map: &BTreeMap<String, String>) {
        let tmp = self.file.with_extension("json.tmp");
        if std::fs::write(&tmp, serde_json::to_vec_pretty(map).unwrap_or_default()).is_ok() {
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                let _ = std::fs::set_permissions(&tmp, std::fs::Permissions::from_mode(0o600));
            }
            let _ = std::fs::rename(&tmp, &self.file);
        }
    }

    pub fn get(&self, key: &str) -> Option<String> {
        if !self.use_file() {
            match keyring::Entry::new(&self.service, key).and_then(|e| e.get_password()) {
                Ok(v) => return Some(v),
                Err(keyring::Error::NoEntry) => {
                    // A secret saved while the keyring was down may still be in the file.
                    return self.read_file().get(key).cloned();
                }
                Err(e) => self.fall_back(&e.to_string()),
            }
        }
        self.read_file().get(key).cloned()
    }

    pub fn set(&self, key: &str, value: &str) {
        if !self.use_file() {
            match keyring::Entry::new(&self.service, key).and_then(|e| e.set_password(value)) {
                Ok(()) => {
                    // Never leave an older copy in the file once the keyring has it.
                    let mut m = self.read_file();
                    if m.remove(key).is_some() {
                        self.write_file(&m);
                    }
                    return;
                }
                Err(e) => self.fall_back(&e.to_string()),
            }
        }
        let mut m = self.read_file();
        m.insert(key.to_string(), value.to_string());
        self.write_file(&m);
    }

    pub fn delete(&self, key: &str) {
        if let Ok(e) = keyring::Entry::new(&self.service, key) {
            let _ = e.delete_credential();
        }
        let mut m = self.read_file();
        if m.remove(key).is_some() {
            self.write_file(&m);
        }
    }
}
