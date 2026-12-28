import {
  decodePDFRawStream, PDFArray, PDFDict, PDFDocument, PDFName, PDFNumber, PDFRawStream, PDFRef,
} from '@cantoo/pdf-lib';
import { blobBytes, canvasToBlob, newCanvas, parseJpeg, releaseCanvas } from '../imaging';

const N = (s: string) => PDFName.of(s);

/** Number of colour channels for the plain colour spaces that can be handled safely, otherwise 0. */
export function channels(doc: PDFDocument, dict: PDFDict): number {
  const cs = dict.lookup(N('ColorSpace'));
  if (cs === N('DeviceRGB')) return 3;
  if (cs === N('DeviceGray')) return 1;
  if (cs instanceof PDFArray && cs.lookup(0) === N('ICCBased')) {
    const s = cs.lookup(1);
    const n = s instanceof PDFRawStream ? s.dict.lookup(N('N')) : null;
    const v = n instanceof PDFNumber ? n.asNumber() : 0;
    return v === 1 || v === 3 ? v : 0;
  }
  return 0;
}

async function toBitmap(doc: PDFDocument, s: PDFRawStream): Promise<{ bmp: ImageBitmap; channels: number } | null> {
  const d = s.dict;
  const w = d.lookup(N('Width')), h = d.lookup(N('Height'));
  if (!(w instanceof PDFNumber) || !(h instanceof PDFNumber)) return null;
  const W = w.asNumber(), H = h.asNumber();
  if (W * H < 60_000 || W * H > 60_000_000) return null;
  if (d.has(N('ImageMask')) || d.has(N('Decode')) || d.has(N('DecodeParms')) || d.lookup(N('Mask')) instanceof PDFArray) return null;
  const bits = d.lookup(N('BitsPerComponent'));
  if (!(bits instanceof PDFNumber) || bits.asNumber() !== 8) return null;
  let filter = d.lookup(N('Filter'));
  if (filter instanceof PDFArray) filter = filter.size() === 1 ? filter.lookup(0) : undefined;
  const ch = channels(doc, d);
  if (!ch) return null;

  if (filter === N('DCTDecode')) {
    const info = parseJpeg(s.getContents());
    if (!info || info.components !== ch) return null;
    const bmp = await createImageBitmap(new Blob([info.clean as Uint8Array<ArrayBuffer>], { type: 'image/jpeg' }), { colorSpaceConversion: 'none' });
    return { bmp, channels: ch };
  }
  if (filter === N('FlateDecode')) {
    const raw = decodePDFRawStream(s).decode();
    if (raw.length < W * H * ch) return null;
    const px = new Uint8ClampedArray(W * H * 4);
    for (let i = 0, j = 0; i < W * H; i++, j += ch) {
      px[i * 4] = raw[j];
      px[i * 4 + 1] = raw[ch === 3 ? j + 1 : j];
      px[i * 4 + 2] = raw[ch === 3 ? j + 2 : j];
      px[i * 4 + 3] = 255;
    }
    return { bmp: await createImageBitmap(new ImageData(px, W, H)), channels: ch };
  }
  return null;
}

/** Shrink the pictures inside a PDF. Text, vectors, links and forms are left exactly as they are. */
export async function recompressImages(
  bytes: Uint8Array, maxDim: number, quality: number, onProgress?: (done: number, total: number) => void,
): Promise<Uint8Array> {
  const doc = await PDFDocument.load(bytes);
  const images: Array<[PDFRef, PDFRawStream]> = [];
  const masks = new Set<unknown>();
  for (const [ref, obj] of doc.context.enumerateIndirectObjects()) {
    if (!(obj instanceof PDFRawStream) || obj.dict.lookup(N('Subtype')) !== N('Image')) continue;
    images.push([ref, obj]);
    masks.add(obj.dict.get(N('SMask')));
    masks.add(obj.dict.get(N('Mask')));
  }
  for (const [i, [ref, stream]] of images.entries()) {
    onProgress?.(i + 1, images.length);
    if (masks.has(ref)) continue;
    const src = await toBitmap(doc, stream).catch(() => null);
    if (!src) continue;
    const k = Math.min(1, maxDim / Math.max(src.bmp.width, src.bmp.height));
    const [c, ctx] = newCanvas(src.bmp.width * k, src.bmp.height * k);
    ctx.drawImage(src.bmp, 0, 0, c.width, c.height);
    src.bmp.close();
    const jpg = await blobBytes(await canvasToBlob(c, 'image/jpeg', quality));
    if (jpg.length < stream.getContents().length * 0.95) {
      const dict = stream.dict.clone(doc.context);
      dict.set(N('Filter'), N('DCTDecode'));
      dict.set(N('Width'), PDFNumber.of(c.width));
      dict.set(N('Height'), PDFNumber.of(c.height));
      if (src.channels === 1) dict.set(N('ColorSpace'), N('DeviceRGB'));
      doc.context.assign(ref, PDFRawStream.of(dict, jpg));
    }
    releaseCanvas(c);
  }
  return doc.save();
}
