/** Watermarks and page numbers. */
import { degrees, PDFArray, PDFDocument, PDFName, type PDFPage } from '@cantoo/pdf-lib';
import { blobBytes, canvasToBlob, decodeImage, newCanvas, releaseCanvas } from '../imaging';
import { pickPages } from '../../utils/format';
import { TextPainter, visualPage } from './text';

export type Side = 'left' | 'center' | 'right';
export type Level = 'top' | 'middle' | 'bottom';

export interface WatermarkOptions {
  text?: string;
  /** A picture to use instead of text. */
  image?: Blob;
  opacity: number;
  /** Text height in points. */
  fontSize: number;
  /** Picture width as a share of the page width. */
  imageWidth?: number;
  angle: number;
  color?: [number, number, number];
  x: Side;
  y: Level;
  /** Repeat it over the whole page. */
  tile?: boolean;
  /** Draw it behind the page's own content. */
  below?: boolean;
  /** Such as "1-3, 5". Empty means every page. */
  pages?: string;
}

const MARGIN = 24;

/** The middle points at which to place a mark whose turned outline is `bw` by `bh`. */
export function markCentres(
  W: number, H: number, bw: number, bh: number, o: { x: Side; y: Level; tile?: boolean },
): Array<[number, number]> {
  if (!o.tile) {
    const along = (at: 0 | 1 | 2, size: number, mark: number) =>
      // A mark larger than the page is centred, so it never slides off one edge.
      at === 1 || mark + 2 * MARGIN > size ? size / 2 : at === 0 ? MARGIN + mark / 2 : size - MARGIN - mark / 2;
    return [[
      along(o.x === 'left' ? 0 : o.x === 'right' ? 2 : 1, W, bw),
      along(o.y === 'bottom' ? 0 : o.y === 'top' ? 2 : 1, H, bh),
    ]];
  }
  const sx = Math.max(60, bw + 36), sy = Math.max(60, bh + 36);
  const nx = Math.ceil(W / 2 / sx), ny = Math.ceil(H / 2 / sy);
  const out: Array<[number, number]> = [];
  for (let j = -ny; j <= ny; j++) for (let i = -nx; i <= nx; i++)
    // Leave out marks that would fall completely outside the page.
    if (Math.abs(i * sx) < (W + bw) / 2 && Math.abs(j * sy) < (H + bh) / 2) out.push([W / 2 + i * sx, H / 2 + j * sy]);
  return out;
}

/** Moves whatever `draw` adds behind the content the page already had. */
async function drawBelow(page: PDFPage, draw: () => Promise<void>) {
  const contents = () => page.node.lookup(PDFName.of('Contents'));
  page.node.normalize(); // makes Contents a list, before our own stream joins it
  const before = contents();
  const old = before instanceof PDFArray ? new Set(before.asArray()) : new Set();
  await draw();
  const now = contents();
  if (!(now instanceof PDFArray) || !old.size) return;
  const all = now.asArray();
  const added = all.filter((r) => !old.has(r)), kept = all.filter((r) => old.has(r));
  page.node.set(PDFName.of('Contents'), page.doc.context.obj([...added, ...kept]));
}

/** Logos keep their transparency. Very large pictures are reduced so the PDF stays small. */
async function embedLogo(doc: PDFDocument, blob: Blob) {
  const bmp = await decodeImage(blob);
  const k = Math.min(1, 1400 / Math.max(bmp.width, bmp.height));
  const [c, ctx] = newCanvas(bmp.width * k, bmp.height * k);
  ctx.drawImage(bmp, 0, 0, c.width, c.height);
  bmp.close();
  const jpg = /jpe?g/.test(blob.type);
  const bytes = await blobBytes(await canvasToBlob(c, jpg ? 'image/jpeg' : 'image/png', 0.92));
  releaseCanvas(c);
  return jpg ? doc.embedJpg(bytes) : doc.embedPng(bytes);
}

export async function applyWatermarkToPdf(bytes: Uint8Array, o: WatermarkOptions): Promise<Uint8Array> {
  const doc = await PDFDocument.load(bytes);
  const pages = doc.getPages();
  const paint = new TextPainter(doc);
  const text = o.text?.trim() ?? '';
  const img = o.image ? await embedLogo(doc, o.image) : null;
  if (!img && !text) throw new Error('Type the watermark text or choose a picture');
  const tw = img ? 0 : await paint.measure(text, o.fontSize, { bold: true });
  const opacity = Math.max(0.05, Math.min(1, o.opacity));
  const a = (o.angle * Math.PI) / 180, cos = Math.cos(a), sin = Math.sin(a);

  for (const i of pickPages(o.pages ?? '', pages.length)) {
    const page = pages[i];
    const v = visualPage(page);
    const w = img ? v.width * (o.imageWidth ?? 0.4) : tw;
    const h = img ? (w * img.height) / img.width : o.fontSize * 0.72;
    const bw = Math.abs(w * cos) + Math.abs(h * sin), bh = Math.abs(w * sin) + Math.abs(h * cos);
    const draw = async () => {
      for (const [cx, cy] of markCentres(v.width, v.height, bw, bh, o)) {
        // Step back from the middle to the lower-left corner, along the mark's own direction.
        const at = v.at(cx - (w / 2) * cos + (h / 2) * sin, cy - (w / 2) * sin - (h / 2) * cos);
        if (img) page.drawImage(img, { ...at, width: w, height: h, opacity, rotate: degrees(o.angle + v.angle) });
        else await paint.draw(page, text, { ...at, size: o.fontSize, angle: o.angle + v.angle, bold: true, color: o.color ?? [0.25, 0.35, 0.55], opacity });
      }
    };
    if (o.below) await drawBelow(page, draw); else await draw();
  }
  return doc.save();
}

export interface PageNumberOptions {
  x: Side;
  y: 'top' | 'bottom';
  style: 'number' | 'page-of' | 'slash';
  startNumber: number;
  size?: number;
  /** Leave the first page without a number and start counting on the second. */
  skipCover?: boolean;
  /** Swap left and right on every second page, as in a printed book. */
  facing?: boolean;
  pages?: string;
}

export async function addPageNumbersToPdf(bytes: Uint8Array, o: PageNumberOptions): Promise<Uint8Array> {
  const doc = await PDFDocument.load(bytes);
  const paint = new TextPainter(doc);
  const pages = doc.getPages();
  const chosen = pickPages(o.pages ?? '', pages.length).filter((i) => !(o.skipCover && i === 0));
  if (!chosen.length) throw new Error('No page is left to number');
  const size = o.size ?? 10.5;
  const last = o.startNumber + chosen.length - 1;
  for (const [k, i] of chosen.entries()) {
    const v = visualPage(pages[i]);
    const n = o.startNumber + k;
    const label = o.style === 'page-of' ? `Page ${n} of ${last}` : o.style === 'slash' ? `${n} / ${last}` : `${n}`;
    const w = await paint.measure(label, size);
    const flip = o.facing && k % 2 === 1;
    const side = !flip || o.x === 'center' ? o.x : o.x === 'left' ? 'right' : 'left';
    const x = side === 'center' ? (v.width - w) / 2 : side === 'left' ? 32 : v.width - w - 32;
    const y = o.y === 'top' ? v.height - 18 - size : 22;
    await paint.draw(pages[i], label, { ...v.at(x, y), size, angle: v.angle, color: [0.32, 0.36, 0.45] });
  }
  return doc.save();
}
