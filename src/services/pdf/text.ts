import type { PDFDocument, PDFFont, PDFPage } from '@cantoo/pdf-lib';
import { degrees, rgb, StandardFonts } from '@cantoo/pdf-lib';
import { blobBytes, canvasToBlob, newCanvas, releaseCanvas } from '../imaging';

/**
 * Lay things out as the reader sees the page: origin at the visible bottom-left,
 * even when the page is stored rotated or has a crop box.
 */
export function visualPage(page: PDFPage) {
  const box = page.getCropBox();
  const r = (((page.getRotation().angle % 360) + 360) % 360) as 0 | 90 | 180 | 270;
  const swap = r === 90 || r === 270;
  return {
    width: swap ? box.height : box.width,
    height: swap ? box.width : box.height,
    angle: r,
    at(x: number, y: number) {
      if (r === 90) return { x: box.x + box.width - y, y: box.y + x };
      if (r === 180) return { x: box.x + box.width - x, y: box.y + box.height - y };
      if (r === 270) return { x: box.x + y, y: box.y + box.height - x };
      return { x: box.x + x, y: box.y + y };
    },
  };
}

export interface TextStyle {
  bold?: boolean;
  italic?: boolean;
  mono?: boolean;
  color?: [number, number, number];
}

const FONT = '"Inter Variable", system-ui, "Noto Sans", sans-serif';

/** Draws any script: standard PDF fonts where they can encode the text, a crisp image where they cannot. */
export class TextPainter {
  private fonts = new Map<string, PDFFont>();
  private known = new Map<PDFFont, Set<number>>();
  private images = new Map<string, Awaited<ReturnType<PDFDocument['embedPng']>>>();
  private ctx = newCanvas(4, 4)[1];

  constructor(private doc: PDFDocument) {}

  private async font(s: TextStyle) {
    const name = s.mono ? (s.bold ? StandardFonts.CourierBold : StandardFonts.Courier) : s.bold
      ? s.italic ? StandardFonts.HelveticaBoldOblique : StandardFonts.HelveticaBold
      : s.italic ? StandardFonts.HelveticaOblique : StandardFonts.Helvetica;
    let f = this.fonts.get(name);
    if (!f) this.fonts.set(name, (f = await this.doc.embedFont(name)));
    return f;
  }

  private css(size: number, s: TextStyle) {
    return `${s.italic ? 'italic ' : ''}${s.bold ? 700 : 400} ${size}px ${s.mono ? 'monospace' : FONT}`;
  }

  private width(f: PDFFont, text: string, size: number): number | null {
    // The library silently drops letters a standard font lacks, so check for them first.
    let known = this.known.get(f);
    if (!known) this.known.set(f, (known = new Set(f.getCharacterSet())));
    for (const ch of text) if (!known.has(ch.codePointAt(0)!)) return null;
    try { return f.widthOfTextAtSize(text, size); } catch { return null; }
  }

  /** Whether the text can be stored as real, selectable text. */
  async plain(text: string, s: TextStyle = {}) {
    return this.width(await this.font(s), text, 1) !== null;
  }

  async measure(text: string, size: number, s: TextStyle = {}) {
    const w = this.width(await this.font(s), text, size);
    if (w !== null) return w;
    this.ctx.font = this.css(100, s);
    return (this.ctx.measureText(text).width * size) / 100;
  }

  async draw(page: PDFPage, text: string, o: TextStyle & { x: number; y: number; size: number; angle?: number; opacity?: number }) {
    if (!text) return;
    const f = await this.font(o);
    const color = o.color ?? [0.1, 0.13, 0.2];
    if (this.width(f, text, o.size) !== null) {
      page.drawText(text, { x: o.x, y: o.y, size: o.size, font: f, color: rgb(...color), opacity: o.opacity, rotate: degrees(o.angle ?? 0) });
      return;
    }
    const px = Math.min(260, Math.max(64, o.size * 5));
    const key = `${this.css(px, o)}|${color}|${text}`;
    let img = this.images.get(key);
    this.ctx.font = this.css(px, o);
    const w = Math.ceil(this.ctx.measureText(text).width) + 4;
    if (!img) {
      const [c, ctx] = newCanvas(w, px * 1.6);
      ctx.font = this.css(px, o);
      ctx.fillStyle = `rgb(${color.map((v) => Math.round(v * 255)).join(',')})`;
      ctx.fillText(text, 2, px * 1.15);
      img = await this.doc.embedPng(await blobBytes(await canvasToBlob(c, 'image/png')));
      releaseCanvas(c);
      this.images.set(key, img);
    }
    const k = o.size / px, drop = 0.45 * o.size, a = ((o.angle ?? 0) * Math.PI) / 180;
    page.drawImage(img, {
      x: o.x + Math.sin(a) * drop, y: o.y - Math.cos(a) * drop,
      width: w * k, height: px * 1.6 * k, rotate: degrees(o.angle ?? 0), opacity: o.opacity,
    });
  }
}

export interface HiddenWord { text: string; x: number; y: number; width: number; height: number }

/** Invisible text over a page image keeps it searchable and selectable. Coordinates are points, bottom-left origin. */
export async function addHiddenText(doc: PDFDocument, page: PDFPage, words: HiddenWord[]) {
  if (!words.length) return;
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (const w of words) {
    try {
      const size = Math.max(1, w.width / font.widthOfTextAtSize(w.text, 1));
      page.drawText(w.text, { x: w.x, y: w.y, size: Math.min(size, w.height * 1.6), font, opacity: 0 });
    } catch {
      // Characters outside the standard fonts cannot go into the hidden layer.
    }
  }
}
