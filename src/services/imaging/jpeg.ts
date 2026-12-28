/** Lossless JPEG handling, so an unedited photo can go into a PDF without being re-encoded. */
export interface JpegInfo {
  width: number;
  height: number;
  components: number;
  precision: number;
  orientation: number;
  /** False when the photo carries a wide-gamut profile that a plain RGB PDF image would misread. */
  srgb: boolean;
  /** The same image data without EXIF/XMP (which can hold GPS position) and trailing extras. */
  clean: Uint8Array;
}

function exifOrientation(b: Uint8Array, start: number, end: number): number {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const tiff = start + 6;
  if (tiff + 8 > end) return 1;
  const le = v.getUint16(tiff) === 0x4949;
  const ifd = tiff + v.getUint32(tiff + 4, le);
  if (ifd + 2 > end) return 1;
  const n = v.getUint16(ifd, le);
  for (let i = 0; i < n; i++) {
    const e = ifd + 2 + i * 12;
    if (e + 12 > end) break;
    if (v.getUint16(e, le) === 0x0112) return v.getUint16(e + 8, le) || 1;
  }
  return 1;
}

const ascii = (b: Uint8Array, from: number, to: number) => {
  let s = '';
  for (let i = from; i < to; i++) if (b[i]) s += String.fromCharCode(b[i]);
  return s;
};

export function parseJpeg(b: Uint8Array): JpegInfo | null {
  if (b.length < 4 || b[0] !== 0xff || b[1] !== 0xd8) return null;
  const keep: Array<[number, number]> = [[0, 2]];
  const info = { width: 0, height: 0, components: 0, precision: 8, orientation: 1, srgb: true };
  let p = 2;
  while (p + 2 <= b.length) {
    if (b[p] !== 0xff) return null;
    const m = b[p + 1];
    if (m === 0xff) { p++; continue; }
    if (m === 0xd9) { keep.push([p, p + 2]); break; }
    if (p + 4 > b.length) return null;
    const len = (b[p + 2] << 8) | b[p + 3];
    const end = p + 2 + len;
    if (len < 2 || end > b.length) return null;
    const isSof = m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc;
    if (isSof) {
      if (m > 0xc2) return null; // lossless, hierarchical and arithmetic variants are not valid in PDF
      info.precision = b[p + 4];
      info.height = (b[p + 5] << 8) | b[p + 6];
      info.width = (b[p + 7] << 8) | b[p + 8];
      info.components = b[p + 9];
    }
    const head = ascii(b, p + 4, Math.min(end, p + 16));
    if (m === 0xe1) {
      if (head.startsWith('Exif')) info.orientation = exifOrientation(b, p + 4, end);
    } else if (m === 0xe2) {
      if (head.startsWith('ICC_PROFILE') && !/sRGB/i.test(ascii(b, p + 18, Math.min(end, p + 4096)))) info.srgb = false;
    } else if (m !== 0xfe && !(m >= 0xe3 && m <= 0xed)) {
      keep.push([p, end]);
    }
    p = end;
    if (m === 0xda) {
      const from = p;
      while (p + 1 < b.length && !(b[p] === 0xff && b[p + 1] !== 0 && b[p + 1] !== 0xff && (b[p + 1] < 0xd0 || b[p + 1] > 0xd7))) p++;
      keep.push([from, p]);
    }
  }
  const last = keep[keep.length - 1];
  if (!info.width || !info.height || b[last[0]] !== 0xff || b[last[0] + 1] !== 0xd9) return null;
  const clean = new Uint8Array(keep.reduce((s, [a, z]) => s + z - a, 0));
  let o = 0;
  for (const [a, z] of keep) { clean.set(b.subarray(a, z), o); o += z - a; }
  return { ...info, clean };
}
