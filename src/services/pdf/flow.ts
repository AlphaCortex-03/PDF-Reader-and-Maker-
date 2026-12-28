import { PDFDocument, PageSizes, rgb, type PDFPage } from '@cantoo/pdf-lib';
import { blobBytes, canvasToBlob, decodeImage, newCanvas, releaseCanvas } from '../imaging';
import { TextPainter, type TextStyle } from './text';

export interface Word extends TextStyle { text: string; size: number; width: number; space: boolean; br?: boolean }

const BLOCKS = /^(P|DIV|SECTION|ARTICLE|MAIN|HEADER|FOOTER|H[1-6]|UL|OL|TABLE|PRE|BLOCKQUOTE|HR|FIGURE|DL|DETAILS)$/;
const gap = (w: Word) => (w.space ? w.size * (w.mono ? 0.6 : 0.278) : 0);

/** Splits running text into measured words. */
export async function splitWords(paint: TextPainter, text: string, size: number, style: TextStyle, out: Word[] = []) {
  for (const part of text.match(/\s+|\S+/g) ?? []) {
    if (/^\s/.test(part)) { if (out.length) out[out.length - 1].space = true; continue; }
    out.push({ ...style, text: part, size, space: false, width: await paint.measure(part, size, style) });
  }
  return out;
}

export async function wrapWords(paint: TextPainter, list: Word[], max: number): Promise<Word[][]> {
  const lines: Word[][] = [[]];
  let used = 0;
  const queue = [...list].reverse();
  while (queue.length) {
    const w = queue.pop()!;
    const line = lines[lines.length - 1];
    if (w.br) { lines.push([]); used = 0; continue; }
    if (w.width > max && w.text.length > 1) {
      const chars = Array.from(w.text);
      const cut = Math.min(chars.length - 1, Math.max(1, Math.floor((chars.length * max) / w.width) - 1));
      const head = chars.slice(0, cut).join(''), tail = chars.slice(cut).join('');
      queue.push({ ...w, text: tail, width: await paint.measure(tail, w.size, w) });
      queue.push({ ...w, text: head, space: false, width: await paint.measure(head, w.size, w) });
      continue;
    }
    if (line.length && used + w.width > max) { lines.push([w]); used = 0; } else line.push(w);
    used += w.width + gap(w);
  }
  return lines;
}

export const lineWidth = (line: Word[]) =>
  line.reduce((s, w, i) => s + w.width + (i < line.length - 1 ? gap(w) : 0), 0);

/** Neighbouring words that look alike are stored as one run, which keeps files small and text easy to select. */
export async function drawWords(paint: TextPainter, page: PDFPage, line: Word[], x: number, y: number) {
  const same = (a: Word, b: Word) =>
    a.size === b.size && a.bold === b.bold && a.italic === b.italic && a.mono === b.mono && String(a.color) === String(b.color);
  for (let i = 0; i < line.length; ) {
    const first = line[i];
    let text = first.text, width = first.width + gap(first), end = i + 1;
    if (await paint.plain(first.text, first)) {
      while (end < line.length && same(first, line[end]) && (await paint.plain(line[end].text, first))) {
        text += (line[end - 1].space ? ' ' : '') + line[end].text;
        width += line[end].width + gap(line[end]);
        end++;
      }
    }
    await paint.draw(page, text, { ...first, x, y });
    x += width;
    i = end;
  }
}

/** Any picture the device can show, ready to place in the PDF. Returns null for formats it cannot (EMF, WMF). */
export async function embedPicture(pdf: PDFDocument, blob: Blob, crop = { l: 0, t: 0, r: 0, b: 0 }) {
  try {
    const bmp = await decodeImage(blob);
    const sw = bmp.width * (1 - crop.l - crop.r), sh = bmp.height * (1 - crop.t - crop.b);
    const k = Math.min(1, 2400 / Math.max(sw, sh));
    const [c, ctx] = newCanvas(sw * k, sh * k);
    ctx.drawImage(bmp, bmp.width * crop.l, bmp.height * crop.t, sw, sh, 0, 0, c.width, c.height);
    bmp.close();
    const png = !/jpe?g/.test(blob.type) && c.width * c.height < 3_000_000;
    const bytes = await blobBytes(await canvasToBlob(c, png ? 'image/png' : 'image/jpeg', 0.93));
    releaseCanvas(c);
    return png ? await pdf.embedPng(bytes) : await pdf.embedJpg(bytes);
  } catch {
    return null;
  }
}

/** Lays an HTML document out on pages. Word, Markdown, CSV and old Office files are all turned into HTML first. */
export async function htmlToPdf(root: HTMLElement, [PW, PH]: [number, number] = PageSizes.A4): Promise<Uint8Array> {
  const M = 56;
  const pdf = await PDFDocument.create();
  const paint = new TextPainter(pdf);
  let page = pdf.addPage([PW, PH]);
  let y = PH - M;
  const next = () => { page = pdf.addPage([PW, PH]); y = PH - M; };
  const need = (h: number) => { if (y - h < M) next(); };

  async function words(node: Node, size: number, style: TextStyle, out: Word[] = []): Promise<Word[]> {
    for (const n of Array.from(node.childNodes)) {
      if (n.nodeType === Node.TEXT_NODE) await splitWords(paint, n.textContent ?? '', size, style, out);
      else if (n instanceof Element) {
        const t = n.tagName;
        if (t === 'BR') out.push({ text: '', size, width: 0, space: false, br: true });
        else if (t === 'INPUT') await splitWords(paint, n.hasAttribute('checked') ? '[x] ' : '[ ] ', size, style, out);
        else if (!/^(IMG|UL|OL|TABLE|PRE|SCRIPT|STYLE)$/.test(t)) {
          await words(n, size, {
            ...style,
            bold: style.bold || t === 'STRONG' || t === 'B' || t === 'TH',
            italic: style.italic || t === 'EM' || t === 'I',
            mono: style.mono || t === 'CODE' || t === 'KBD',
            color: t === 'A' ? [0.06, 0.31, 0.72] : style.color,
          }, out);
        }
      }
    }
    return out;
  }

  async function para(el: Node, size: number, style: TextStyle, x: number, marker = '', after = size * 0.6) {
    const lines = await wrapWords(paint, await words(el, size, style), PW - M - x);
    if (!lines[0].length && lines.length === 1) return;
    for (const [i, line] of lines.entries()) {
      need(size * 1.45);
      y -= size * 1.45;
      if (i === 0 && marker) await paint.draw(page, marker, { x: x - 16, y, size });
      await drawWords(paint, page, line, x, y);
    }
    y -= after;
  }

  /** Text whose own line breaks and spacing matter. */
  async function verbatim(text: string, x: number, size: number, style: TextStyle, shaded: boolean) {
    const lh = size * 1.4;
    const perLine = Math.max(8, Math.floor((PW - M - x) / (size * 0.6)));
    for (const raw of text.replace(/\r\n?/g, '\n').replace(/\t/g, '    ').split('\n')) {
      const rows: Word[][] = [];
      const lead = /^ */.exec(raw)![0].length;
      if (style.mono) {
        let rest = raw.trimEnd();
        do {
          let cut = rest.length <= perLine ? rest.length : rest.lastIndexOf(' ', perLine);
          if (cut <= lead) cut = Math.min(rest.length, perLine);
          const t = rest.slice(0, cut);
          rows.push(t ? [{ ...style, text: t, size, space: false, width: await paint.measure(t, size, style) }] : []);
          rest = rest.slice(cut).replace(/^ /, '');
        } while (rest);
      } else {
        rows.push(...await wrapWords(paint, await splitWords(paint, raw, size, style), PW - M - x - Math.min(lead, 24) * size * 0.278));
      }
      for (const row of rows) {
        need(lh);
        if (shaded) page.drawRectangle({ x: x - 6, y: y - lh - 1, width: PW - M - x + 12, height: lh + 1, color: rgb(0.95, 0.96, 0.97) });
        y -= lh;
        await drawWords(paint, page, row, x + (style.mono ? 0 : Math.min(lead, 24) * size * 0.278), y + size * 0.25);
      }
    }
  }

  async function image(img: Element, x: number) {
    const src = img.getAttribute('src') ?? '';
    // Pictures stored inside the file only: nothing is ever fetched from the internet.
    const e = src.startsWith('data:') ? await embedPicture(pdf, await (await fetch(src)).blob()) : null;
    if (!e) {
      const alt = img.getAttribute('alt');
      if (alt) {
        const p = document.createElement('p');
        p.textContent = `[Picture: ${alt}]`;
        await para(p, 10, { italic: true, color: [0.4, 0.45, 0.52] }, x);
      }
      return;
    }
    const k = Math.min(0.75, (PW - M - x) / e.width, (PH - 2 * M) / e.height);
    need(e.height * k);
    y -= e.height * k;
    page.drawImage(e, { x, y, width: e.width * k, height: e.height * k });
    y -= 10;
  }

  async function table(el: Element, x: number) {
    const rows = Array.from(el.querySelectorAll('tr')).filter((r) => r.closest('table') === el);
    const cols = Math.max(1, ...rows.map((r) => r.children.length));
    const size = cols > 8 ? 7 : cols > 5 ? 8.5 : 10, lh = size * 1.4, pad = 5;
    // Wider columns for longer text, within reason.
    const weight = Array.from({ length: cols }, (_, c) =>
      Math.min(40, Math.max(6, ...rows.slice(0, 60).map((r) => r.children[c]?.textContent?.trim().length ?? 0))));
    const unit = (PW - M - x) / weight.reduce((a, b) => a + b, 0);
    const width = weight.map((v) => v * unit);
    const left = width.map((_, i) => x + width.slice(0, i).reduce((a, b) => a + b, 0));
    for (const r of rows) {
      const cells: Word[][][] = [];
      for (const [c, cell] of Array.from(r.children).entries())
        cells.push(await wrapWords(paint, await words(cell, size, { bold: cell.tagName === 'TH' }), width[c] - pad * 2));
      const total = Math.max(1, ...cells.map((c) => c.length));
      for (let from = 0; from < total; ) {
        need(lh + pad * 2);
        const fit = Math.min(total - from, Math.floor((y - M - pad * 2) / lh));
        const h = fit * lh + pad * 2;
        for (const [i, lines] of cells.entries()) {
          page.drawRectangle({ x: left[i], y: y - h, width: width[i], height: h, borderWidth: 0.6, borderColor: rgb(0.7, 0.74, 0.8) });
          for (const [j, line] of lines.slice(from, from + fit).entries())
            await drawWords(paint, page, line, r.children[i].hasAttribute('data-right') ? left[i] + width[i] - pad - lineWidth(line) : left[i] + pad, y - pad - (j + 1) * lh + 3);
        }
        y -= h;
        from += fit;
      }
    }
    y -= 10;
  }

  async function block(el: Element, x: number): Promise<void> {
    const t = el.tagName;
    if (el.hasAttribute('data-page')) { if (y < PH - M) next(); }
    if (/^(SCRIPT|STYLE)$/.test(t)) return;
    if (/^H[1-6]$/.test(t)) {
      const size = [22, 18, 15, 13, 12, 11.5][Number(t[1]) - 1];
      need(size * 3);
      y -= size * 0.4;
      return para(el, size, { bold: true }, x);
    }
    if (t === 'UL' || t === 'OL') {
      const from = Number(el.getAttribute('start') ?? 1);
      for (const [i, li] of Array.from(el.children).entries()) {
        await para(li, 11, {}, x + 18, t === 'UL' ? '•' : `${from + i}.`, 3);
        for (const c of Array.from(li.children)) if (/^(UL|OL|TABLE|PRE)$/.test(c.tagName)) await block(c, x + 18);
        for (const img of Array.from(li.querySelectorAll('img'))) if (img.closest('li') === li) await image(img, x + 18);
      }
      y -= 5;
      return;
    }
    if (t === 'TABLE') return table(el, x);
    if (t === 'HR') {
      need(16);
      page.drawLine({ start: { x, y: y - 6 }, end: { x: PW - M, y: y - 6 }, thickness: 0.8, color: rgb(0.8, 0.83, 0.87) });
      y -= 16;
      return;
    }
    if (t === 'PRE') {
      const mono = !el.hasAttribute('data-prose');
      await verbatim((el.textContent ?? '').replace(/\n$/, ''), x, mono ? 9 : 11, { mono }, mono && !el.hasAttribute('data-plain'));
      y -= 10;
      return;
    }
    if (t === 'BLOCKQUOTE') {
      const startPage = page, top = y;
      for (const c of Array.from(el.children)) await block(c, x + 16);
      if (page === startPage && top - y > 10)
        page.drawRectangle({ x: x + 2, y: y + 6, width: 3, height: top - y - 8, color: rgb(0.75, 0.8, 0.88) });
      return;
    }
    if (Array.from(el.children).some((c) => BLOCKS.test(c.tagName))) {
      for (const c of Array.from(el.children)) await block(c, x);
      return;
    }
    await para(el, 11, {}, x);
    for (const img of Array.from(el.querySelectorAll('img'))) await image(img, x);
    if (t === 'IMG') await image(el, x);
  }

  for (const el of Array.from(root.children)) await block(el, M);
  return pdf.save();
}
