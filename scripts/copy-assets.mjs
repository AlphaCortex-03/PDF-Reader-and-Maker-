// Copies the PDF.js decoders and the OCR engine into public/ so the app works fully offline.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const nm = (...p) => path.join(root, 'node_modules', ...p);
const pub = (...p) => path.join(root, 'public', ...p);

for (const dir of ['cmaps', 'standard_fonts', 'wasm', 'iccs']) fs.cpSync(nm('pdfjs-dist', dir), pub('pdfjs', dir), { recursive: true });
fs.mkdirSync(pub('ocr'), { recursive: true });
fs.copyFileSync(nm('tesseract.js', 'dist', 'worker.min.js'), pub('ocr', 'worker.min.js'));
fs.copyFileSync(nm('tesseract.js-core', 'tesseract-core-simd-lstm.wasm.js'), pub('ocr', 'tesseract-core-simd-lstm.wasm.js'));
// Stored uncompressed: Android's packaging tool renames .gz assets.
fs.writeFileSync(pub('ocr', 'eng.traineddata'),
  zlib.gunzipSync(fs.readFileSync(nm('@tesseract.js-data', 'eng', '4.0.0_best_int', 'eng.traineddata.gz'))));
