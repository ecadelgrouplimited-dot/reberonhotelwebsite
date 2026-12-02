// Copies the barcode reader (ZXing, WebAssembly) into public/, so phone camera scanning never
// fetches code from a CDN (ADR-057). Runs before dev and build; the file is not committed.
import { createRequire } from 'node:module';
import { copyFileSync, existsSync, mkdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const fromDetector = createRequire(createRequire(import.meta.url).resolve('barcode-detector'));
const src = fromDetector.resolve('zxing-wasm/reader/zxing_reader.wasm');
const { version } = JSON.parse(readFileSync(join(dirname(src), '..', '..', 'package.json'), 'utf8'));
const out = join(here, '..', 'public', 'vendor', `zxing-${version}`, 'zxing_reader.wasm');

if (!existsSync(out) || statSync(out).size !== statSync(src).size) {
  mkdirSync(dirname(out), { recursive: true });
  copyFileSync(src, out);
  console.log(`barcode reader: public/vendor/zxing-${version}/zxing_reader.wasm`);
}
