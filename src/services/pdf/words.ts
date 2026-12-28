import { Util, type PDFDocumentProxy } from 'pdfjs-dist';

/** Positions are fractions of the page as shown, from its top-left corner. */
export interface Rect { x: number; y: number; width: number; height: number }

let ruler: CanvasRenderingContext2D | null = null;

/** Where every word sits on the page, in reading order. Empty for pages that are only a picture. */
export async function pageWords(doc: PDFDocumentProxy, n: number): Promise<Rect[]> {
  const page = await doc.getPage(n);
  const view = page.getViewport({ scale: 1 });
  const { items } = await page.getTextContent();
  ruler ??= document.createElement('canvas').getContext('2d')!;
  ruler.font = '100px Helvetica, Arial, sans-serif';
  const out: Rect[] = [];
  for (const it of items) {
    if (!('str' in it) || !it.str.trim()) continue;
    const [a, b, c, d, e, f] = Util.transform(view.transform, it.transform) as number[];
    const along = Math.hypot(a, b) || 1, tall = Math.hypot(c, d) || it.height;
    const ux = a / along, uy = b / along, vx = c / (tall || 1), vy = d / (tall || 1);
    const full = ruler.measureText(it.str).width || 1;
    for (const m of it.str.matchAll(/\S+/g)) {
      // Letters are not equally wide, so place each word by measuring what comes before it.
      const from = (ruler.measureText(it.str.slice(0, m.index)).width / full) * it.width;
      const to = (ruler.measureText(it.str.slice(0, m.index + m[0].length)).width / full) * it.width;
      const xs: number[] = [], ys: number[] = [];
      for (const s of [from, to]) for (const h of [-0.22 * tall, 0.86 * tall]) {
        xs.push(e + ux * s + vx * h);
        ys.push(f + uy * s + vy * h);
      }
      const x = Math.min(...xs), y = Math.min(...ys);
      out.push({ x: x / view.width, y: y / view.height, width: (Math.max(...xs) - x) / view.width, height: (Math.max(...ys) - y) / view.height });
    }
  }
  return out;
}

type Pt = { x: number; y: number };

function nearest(words: Rect[], p: Pt): { i: number; far: number } {
  let i = -1, far = Infinity;
  for (const [k, w] of words.entries()) {
    const dx = Math.max(w.x - p.x, 0, p.x - w.x - w.width), dy = Math.max(w.y - p.y, 0, p.y - w.y - w.height);
    const d = dx + dy * 4; // Prefer a word on the same line over a closer one above or below.
    if (d < far) { far = d; i = k; }
  }
  return { i, far };
}

/** The words from one point to another, as one box per line. Null when the finger did not start on or near text. */
export function selectWords(words: Rect[], from: Pt, to: Pt): Rect[] | null {
  const a = nearest(words, from), b = nearest(words, to);
  if (a.i < 0 || a.far > 0.12) return null;
  const lines: Rect[] = [];
  for (const w of words.slice(Math.min(a.i, b.i), Math.max(a.i, b.i) + 1)) {
    const l = lines[lines.length - 1];
    const mid = w.y + w.height / 2;
    if (l && mid > l.y && mid < l.y + l.height && w.x > l.x && w.x - (l.x + l.width) < 0.06) {
      const right = Math.max(l.x + l.width, w.x + w.width), bottom = Math.max(l.y + l.height, w.y + w.height);
      l.y = Math.min(l.y, w.y);
      l.width = right - l.x;
      l.height = bottom - l.y;
    } else lines.push({ ...w });
  }
  return lines;
}

export function boundsOf(rects: Rect[]): Rect {
  const x = Math.min(...rects.map((r) => r.x)), y = Math.min(...rects.map((r) => r.y));
  return {
    x, y, width: Math.max(...rects.map((r) => r.x + r.width)) - x, height: Math.max(...rects.map((r) => r.y + r.height)) - y,
  };
}
