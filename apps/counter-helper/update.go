package main

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"
)

// Updates come from the same place as the download: https://reberonhotel.com/desktop.
const releaseBase = "https://reberonhotel.com/desktop"

type release struct {
	Version string `json:"version"`
	Name    string `json:"name"`
	Size    int64  `json:"size"`
	SHA256  string `json:"sha256"`
}

var web = &http.Client{Timeout: 90 * time.Second}

func latestRelease() (release, error) {
	var r release
	res, err := web.Get(releaseBase + "/counter-helper.json")
	if err != nil {
		return r, fmt.Errorf("couldn't reach reberonhotel.com: %v", err)
	}
	defer res.Body.Close()
	if res.StatusCode != 200 {
		return r, fmt.Errorf("reberonhotel.com said %d", res.StatusCode)
	}
	if err := json.NewDecoder(io.LimitReader(res.Body, 4096)).Decode(&r); err != nil {
		return r, err
	}
	if r.Version == "" || r.Name == "" || len(r.SHA256) != 64 || strings.ContainsAny(r.Name, `/\`) {
		return r, errors.New("the release details look wrong")
	}
	return r, nil
}

// newer: is a ("1.2.0") after b?
func newer(a, b string) bool {
	pa, pb := strings.Split(a, "."), strings.Split(b, ".")
	for i := 0; i < 3; i++ {
		var x, y int
		if i < len(pa) {
			x, _ = strconv.Atoi(pa[i])
		}
		if i < len(pb) {
			y, _ = strconv.Atoi(pb[i])
		}
		if x != y {
			return x > y
		}
	}
	return false
}

// download fetches the release next to the running program and checks its size and SHA-256.
// Nothing is replaced unless the file is exactly the one published.
func download(r release, dir string) (string, error) {
	res, err := web.Get(releaseBase + "/" + r.Name)
	if err != nil {
		return "", err
	}
	defer res.Body.Close()
	if res.StatusCode != 200 {
		return "", fmt.Errorf("download said %d", res.StatusCode)
	}
	tmp := filepath.Join(dir, "update.download")
	f, err := os.Create(tmp)
	if err != nil {
		return "", err
	}
	h := sha256.New()
	n, err := io.Copy(io.MultiWriter(f, h), io.LimitReader(res.Body, 64<<20))
	f.Close()
	if err != nil {
		os.Remove(tmp)
		return "", err
	}
	if (r.Size > 0 && n != r.Size) || !strings.EqualFold(hex.EncodeToString(h.Sum(nil)), r.SHA256) {
		os.Remove(tmp)
		return "", errors.New("the download didn't match what was published; nothing was changed")
	}
	return tmp, nil
}
