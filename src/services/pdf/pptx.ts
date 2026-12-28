import JSZip from 'jszip';
import { degrees, PDFDocument, rgb } from '@cantoo/pdf-lib';
import { drawWords, embedPicture, lineWidth, splitWords, wrapWords, type Word } from './flow';
import { TextPainter, type TextStyle } from './text';

type RGB = [number, number, number];
type Box = { x: number; y: number; w: number; h: number; rot: number };
type Place = (b: Box) => Box;

const EMU = 12700; // per point
const kids = (e: Element | null | undefined, name?: string) =>
  Array.from(e?.children ?? []).filter((c) => !name || c.localName === name);
/** First descendant along a path of tag names. */
const get = (e: Element | null | undefined, ...path: string[]): Element | null => {
  let cur: Element | null = e ?? null;
  for (const n of path) cur = kids(cur, n)[0] ?? null;
  return cur;
};
const num = (e: Element | null, a: string, d = 0) => { const v = e?.getAttribute(a); return v == null ? d : Number(v); };
const rel = (e: Element | null | undefined, a: string) =>
  e?.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', a) ?? null;

interface Part { xml: Element; rels: Map<string, { target: string; type: string }> }

/** Draws each slide on its own page: background, shapes, pictures, tables and text in their real places. */
export async function convertPptxToPdf(data: ArrayBuffer, onSlide?: (n: number, of: number) => void): Promise<Uint8Array> {
  const zip = await JSZip.loadAsync(data);
  const parts = new Map<string, Part | null>();
  const parse = async (path: string) => {
    const f = zip.file(path);
    return f ? new DOMParser().parseFromString(await f.async('string'), 'application/xml').documentElement : null;
  };
  const load = async (path: string | undefined): Promise<Part | null> => {
    if (!path) return null;
    if (!parts.has(path)) {
      const xml = await parse(path);
      const dir = path.slice(0, path.lastIndexOf('/') + 1);
      const list = await parse(`${dir}_rels/${path.slice(dir.length)}.rels`);
      const rels = new Map<string, { target: string; type: string }>();
      for (const r of kids(list)) {
        if (r.getAttribute('TargetMode') === 'External') continue;
        const t = r.getAttribute('Target') ?? '';
        const full = decodeURIComponent(new URL(t, `http://x/${dir}`).pathname.slice(1));
        rels.set(r.getAttribute('Id') ?? '', { target: full, type: (r.getAttribute('Type') ?? '').split('/').pop()! });
      }
      parts.set(path, xml && { xml, rels });
    }
    return parts.get(path)!;
  };
  const linked = (p: Part | null, type: string) => load([...(p?.rels.values() ?? [])].find((r) => r.type === type)?.target);

  const deck = await load('ppt/presentation.xml');
  if (!deck) throw new Error('This PowerPoint file is damaged');
  const size = get(deck.xml, 'sldSz');
  const W = num(size, 'cx', 9144000) / EMU, H = num(size, 'cy', 6858000) / EMU;
  const pdf = await PDFDocument.create();
  const paint = new TextPainter(pdf);
  const pictures = new Map<string, Awaited<ReturnType<typeof embedPicture>>>();
  const slides = kids(get(deck.xml, 'sldIdLst'), 'sldId');
  if (!slides.length) throw new Error('This presentation has no slides');

  for (const [index, id] of slides.entries()) {
    onSlide?.(index + 1, slides.length);
    const page = pdf.addPage([W, H]);
    const slide = await load(deck.rels.get(rel(id, 'id') ?? '')?.target);
    if (!slide) continue;
    const layout = await linked(slide, 'slideLayout');
    const master = await linked(layout, 'slideMaster');
    const theme = await linked(master, 'theme');
    const scheme = get(theme?.xml, 'themeElements', 'clrScheme');
    const map = get(master?.xml, 'clrMap');

    const color = (holder: Element | null | undefined): RGB | null => {
      const c = kids(holder).find((x) => /Clr$/.test(x.localName));
      if (!c) return null;
      let hex: string | null = null;
      if (c.localName === 'srgbClr') hex = c.getAttribute('val');
      else if (c.localName === 'sysClr') hex = c.getAttribute('lastClr');
      else if (c.localName === 'prstClr') hex = { black: '000000', white: 'FFFFFF', red: 'FF0000', green: '008000', blue: '0000FF', yellow: 'FFFF00', gray: '808080' }[c.getAttribute('val') ?? ''] ?? '000000';
      else if (c.localName === 'schemeClr') {
        const v = c.getAttribute('val') ?? '';
        const real = map?.getAttribute(v) ?? v;
        const s = get(scheme, real);
        const base = color(s);
        if (!base) return null;
        hex = base.map((x) => Math.round(x * 255).toString(16).padStart(2, '0')).join('');
      }
      if (!hex || !/^[0-9a-f]{6}$/i.test(hex)) return null;
      let v = [0, 2, 4].map((i) => parseInt(hex!.slice(i, i + 2), 16) / 255) as RGB;
      for (const m of kids(c)) {
        const k = num(m, 'val', 100000) / 100000;
        if (m.localName === 'lumMod' || m.localName === 'shade') v = v.map((x) => x * k) as RGB;
        if (m.localName === 'lumOff') v = v.map((x) => Math.min(1, x + k)) as RGB;
        if (m.localName === 'tint') v = v.map((x) => x * k + (1 - k)) as RGB;
      }
      return v;
    };
    const opacity = (fill: Element | null) => {
      const a = fill?.getElementsByTagNameNS('*', 'alpha')[0];
      return a ? num(a, 'val', 100000) / 100000 : 1;
    };
    /** undefined: not stated here. null: explicitly none. */
    const fillOf = (pr: Element | null | undefined): { c: RGB; a: number } | null | undefined => {
      if (get(pr, 'noFill')) return null;
      const solid = get(pr, 'solidFill');
      if (solid) { const c = color(solid); return c && { c, a: opacity(solid) }; }
      const stops = kids(get(pr, 'gradFill', 'gsLst'), 'gs').map(color).filter((c): c is RGB => c !== null);
      if (stops.length) return { c: [0, 1, 2].map((i) => stops.reduce((s, c) => s + c[i], 0) / stops.length) as RGB, a: 1 };
      return undefined;
    };
    const picture = async (part: Part, blip: Element | null, crop?: Element | null) => {
      const path = part.rels.get(rel(blip, 'embed') ?? '')?.target;
      const f = path && zip.file(path);
      if (!f) return null;
      const c = { l: num(crop ?? null, 'l') / 1e5, t: num(crop ?? null, 't') / 1e5, r: num(crop ?? null, 'r') / 1e5, b: num(crop ?? null, 'b') / 1e5 };
      for (const k of ['l', 't', 'r', 'b'] as const) c[k] = Math.max(0, Math.min(0.95, c[k]));
      const key = `${path}|${Object.values(c)}`;
      if (!pictures.has(key)) {
        const ext = path!.split('.').pop()!.toLowerCase();
        const type = ext === 'svg' ? 'image/svg+xml' : `image/${ext === 'jpg' ? 'jpeg' : ext}`;
        pictures.set(key, await embedPicture(pdf, new Blob([await f.async('arraybuffer')], { type }), c));
      }
      return pictures.get(key)!;
    };

    // Background: the slide's own, else the layout's, else the master's.
    for (const part of [slide, layout, master]) {
      const bg = get(part?.xml, 'cSld', 'bg');
      if (!bg || !part) continue;
      const pr = get(bg, 'bgPr');
      const pic = await picture(part, get(pr, 'blipFill', 'blip'));
      const c = pr ? fillOf(pr)?.c : color(get(bg, 'bgRef'));
      if (pic) page.drawImage(pic, { x: 0, y: 0, width: W, height: H });
      else if (c) page.drawRectangle({ x: 0, y: 0, width: W, height: H, color: rgb(...c) });
      break;
    }

    const ph = (sp: Element) => kids(sp).flatMap((c) => kids(c, 'nvPr')).flatMap((c) => kids(c, 'ph'))[0] ?? null;
    const shapesOf = (p: Part | null) => Array.from(p?.xml.getElementsByTagNameNS('*', 'sp') ?? []);
    const kind = (t: string | null) => (t === 'ctrTitle' ? 'title' : t === 'subTitle' || !t || t === 'obj' ? 'body' : t);
    /** The matching placeholders in the layout and master, whose position and text style a slide inherits. */
    const parents = (sp: Element): Element[] => {
      const p = ph(sp);
      if (!p) return [];
      const idx = p.getAttribute('idx'), type = p.getAttribute('type');
      const inLayout = shapesOf(layout).find((s) => { const q = ph(s); return q && (idx !== null ? q.getAttribute('idx') === idx : kind(q.getAttribute('type')) === kind(type)); })
        ?? shapesOf(layout).find((s) => { const q = ph(s); return q && kind(q.getAttribute('type')) === kind(type); });
      const t = kind(type ?? ph(inLayout ?? sp)?.getAttribute('type') ?? null);
      const inMaster = shapesOf(master).find((s) => { const q = ph(s); return q && kind(q.getAttribute('type')) === t; });
      return [inLayout, inMaster].filter((x): x is Element => !!x);
    };
    const boxOf = (x: Element | null): Box | null => {
      const off = get(x, 'off'), ext = get(x, 'ext');
      return off && ext && {
        x: num(off, 'x') / EMU, y: num(off, 'y') / EMU, w: num(ext, 'cx') / EMU, h: num(ext, 'cy') / EMU, rot: num(x, 'rot') / 60000,
      };
    };

    const drawText = async (body: Element, box: Box, chain: Element[], isPh: string | null, tableText = false, base?: RGB) => {
      const bodies = [body, ...chain.map((c) => get(c, 'txBody')).filter((x): x is Element => !!x)];
      const prop = (a: string) => bodies.map((b) => get(b, 'bodyPr')?.getAttribute(a)).find((v) => v != null) ?? null;
      const inset = (a: string, d: number) => Number(prop(a) ?? d) / EMU;
      const L = inset('lIns', 91440), R = inset('rIns', 91440), T = inset('tIns', 45720), B = inset('bIns', 45720);
      const width = Math.max(10, box.w - L - R);
      const styles = get(master?.xml, 'txStyles');
      const general = isPh === 'title' ? get(styles, 'titleStyle') : isPh === 'body' ? get(styles, 'bodyStyle') : get(styles, 'otherStyle');
      const deckStyle = get(deck.xml, 'defaultTextStyle');
      const noWrap = prop('wrap') === 'none';
      const auto = get(body, 'bodyPr', 'normAutofit');
      const layoutAt = async (k: number) => {
        const lines: Array<{ words: Word[]; h: number; before: number; x: number; align: string; bullet?: Word }> = [];
        const counts: number[] = [];
        for (const p of kids(body, 'p')) {
          const pPr = get(p, 'pPr');
          const lvl = num(pPr, 'lvl');
          const levels = [pPr, ...[...bodies.map((b) => get(b, 'lstStyle')), general, deckStyle].map((s) => get(s, `lvl${lvl + 1}pPr`))].filter((x): x is Element => !!x);
          const attr = (a: string) => levels.map((l) => l.getAttribute(a)).find((v) => v != null) ?? null;
          const run = (r: Element | null, a: string) => [r, ...levels.map((l) => get(l, 'defRPr'))].map((e) => e?.getAttribute(a)).find((v) => v != null) ?? null;
          const runColor = (r: Element | null) => {
            // A shape's own style (white text on a coloured shape) outranks the deck's general defaults.
            const from = base ? [pPr, ...bodies.map((b) => get(b, 'lstStyle', `lvl${lvl + 1}pPr`))] : levels;
            for (const e of [r, ...from.map((l) => get(l, 'defRPr'))]) { const c = color(get(e, 'solidFill')); if (c) return c; }
            return base ?? textColor;
          };
          const words: Word[] = [];
          let tallest = 0;
          for (const r of kids(p)) {
            const rPr = get(r, 'rPr');
            const pt = (Number(run(rPr, 'sz') ?? (tableText ? 1400 : 1800)) / 100) * k;
            if (r.localName === 'br') { words.push({ text: '', size: pt, width: 0, space: false, br: true }); continue; }
            if (r.localName !== 'r' && r.localName !== 'fld') continue;
            tallest = Math.max(tallest, pt);
            const style: TextStyle = { bold: run(rPr, 'b') === '1', italic: run(rPr, 'i') === '1', color: runColor(rPr) };
            let t = get(r, 't')?.textContent ?? '';
            if (run(rPr, 'cap') === 'all') t = t.toUpperCase();
            if (r.localName === 'fld' && r.getAttribute('type') === 'slidenum') t = String(index + 1);
            await splitWords(paint, t, pt, style, words);
          }
          const pt = tallest || (Number(run(get(p, 'endParaRPr'), 'sz') ?? 1800) / 100) * k;
          const spacing = levels.map((l) => get(l, 'lnSpc', 'spcPct')).find(Boolean) ?? null;
          const lh = pt * 1.2 * Math.min(2, num(spacing, 'val', 100000) / 100000);
          const beforePts = levels.map((l) => get(l, 'spcBef')).find(Boolean) ?? null;
          const before = get(beforePts, 'spcPts') ? num(get(beforePts, 'spcPts'), 'val') / 100 * k : (num(get(beforePts, 'spcPct'), 'val') / 100000) * pt;
          const mar = Number(attr('marL') ?? 0) / EMU, ind = Number(attr('indent') ?? 0) / EMU;
          let bullet: Word | undefined;
          const bu = levels.map((l) => kids(l).find((c) => /^bu(None|Char|AutoNum)$/.test(c.localName))).find(Boolean);
          if (bu?.localName !== 'buAutoNum') counts.length = Math.min(counts.length, lvl);
          if (words.length && bu && bu.localName !== 'buNone') {
            counts[lvl] = (counts[lvl] ?? num(bu, 'startAt', 1) - 1) + 1;
            counts.length = lvl + 1;
            const ch = bu.localName === 'buAutoNum' ? `${counts[lvl]}.` : bu.getAttribute('char') ?? '•';
            // Bullets from symbol fonts have no meaning outside that font.
            const text = /^[\x20-\x7e•–—·\d.]+$/.test(ch) && !/^[a-zA-Z§]$/.test(ch) ? ch : '•';
            bullet = { ...words[0], bold: false, italic: false, text, space: false };
          }
          const x = mar + (bullet || !mar ? 0 : Math.min(0, ind));
          const wrapped = await wrapWords(paint, words, noWrap ? 1e6 : Math.max(10, width - x));
          for (const [i, line] of wrapped.entries())
            lines.push({ words: line, h: lh, before: i || !lines.length ? 0 : before, x, align: attr('algn') ?? 'l', bullet: i ? undefined : bullet && { ...bullet, width: ind } });
        }
        return { lines, height: lines.reduce((s, l) => s + l.h + l.before, 0) };
      };
      let k = num(auto, 'fontScale', 100000) / 100000;
      let done = await layoutAt(k);
      // Fonts here differ slightly from PowerPoint's, so shrink a little when the text would spill out.
      const room = box.h - T - B;
      while (!tableText && room > 20 && done.height > room * 1.04 && k > 0.45) done = await layoutAt((k *= 0.93));
      if (tableText) return done.height + T + B;
      const anchor = prop('anchor') ?? 't';
      const spare = Math.max(anchor === 't' ? 0 : -1e6, room - done.height);
      let y = H - box.y - T - (anchor === 'ctr' ? spare / 2 : anchor === 'b' ? spare : 0);
      for (const l of done.lines) {
        y -= l.before + l.h;
        const lw = lineWidth(l.words);
        const x0 = box.x + L + l.x;
        const x = l.align === 'ctr' ? box.x + L + (width - lw + l.x) / 2 : l.align === 'r' ? box.x + box.w - R - lw : x0;
        const baseline = y + l.h * 0.24;
        if (l.bullet) await paint.draw(page, l.bullet.text, { ...l.bullet, x: x + l.bullet.width, y: baseline });
        await drawWords(paint, page, l.words, x, baseline);
      }
      return done.height;
    };
    const textColor: RGB = color(kids(get(master?.xml, 'txStyles', 'otherStyle', 'lvl1pPr', 'defRPr'), 'solidFill')[0])
      ?? (() => { const c = get(scheme, map?.getAttribute('tx1') ?? 'dk1'); return color(c) ?? [0, 0, 0] as RGB; })();

    /** Bottom-left corner of a box after turning it about its own middle. */
    const turned = (b: Box) => {
      const a = (-b.rot * Math.PI) / 180, cx = b.x + b.w / 2, cy = H - b.y - b.h / 2;
      return {
        x: cx + (-b.w / 2) * Math.cos(a) - (-b.h / 2) * Math.sin(a),
        y: cy + (-b.w / 2) * Math.sin(a) + (-b.h / 2) * Math.cos(a), rotate: degrees(-b.rot),
      };
    };

    const drawShape = async (sp: Element, part: Part, place: Place) => {
      const chain = parents(sp);
      const pr = get(sp, 'spPr');
      const raw = boxOf(get(pr, 'xfrm')) ?? chain.map((c) => boxOf(get(c, 'spPr', 'xfrm'))).find(Boolean) ?? null;
      if (!raw) return;
      const b = place(raw);
      const style = get(sp, 'style');
      const own = fillOf(pr) ?? undefined;
      const fill = fillOf(pr) === null ? null : own
        ?? chain.map((c) => fillOf(get(c, 'spPr'))).find((f) => f !== undefined)
        ?? (num(get(style, 'fillRef'), 'idx') > 0 ? { c: color(get(style, 'fillRef')) ?? [1, 1, 1] as RGB, a: 1 } : null);
      const ln = get(pr, 'ln');
      const lineRef = get(style, 'lnRef');
      const stroke = get(ln, 'noFill') ? null : color(get(ln, 'solidFill')) ?? (num(lineRef, 'idx') > 0 ? color(lineRef) : null);
      const thick = Math.max(0.5, num(ln, 'w', 9525) / EMU);
      const geom = get(pr, 'prstGeom')?.getAttribute('prst') ?? 'rect';
      if (sp.localName === 'cxnSp' || /line|Connector/.test(geom)) {
        if (stroke) {
          const x = get(pr, 'xfrm'), fh = x?.getAttribute('flipH') === '1', fv = x?.getAttribute('flipV') === '1';
          page.drawLine({
            start: { x: fh ? b.x + b.w : b.x, y: H - (fv ? b.y + b.h : b.y) }, end: { x: fh ? b.x : b.x + b.w, y: H - (fv ? b.y : b.y + b.h) },
            thickness: thick, color: rgb(...stroke),
          });
        }
        return;
      }
      const pic = await picture(part, get(pr, 'blipFill', 'blip'));
      const paintIt = {
        color: fill ? rgb(...fill.c) : undefined, opacity: fill?.a,
        borderColor: stroke ? rgb(...stroke) : undefined, borderWidth: stroke ? thick : undefined,
      };
      if (pic) page.drawImage(pic, { ...turned(b), width: b.w, height: b.h });
      else if (fill || stroke) {
        if (geom === 'ellipse') page.drawEllipse({ x: b.x + b.w / 2, y: H - b.y - b.h / 2, xScale: b.w / 2, yScale: b.h / 2, ...paintIt });
        else {
          const w = b.w, h = b.h, r = Math.min(w, h) * 0.1667;
          const path = {
            roundRect: `M${r},0H${w - r}Q${w},0 ${w},${r}V${h - r}Q${w},${h} ${w - r},${h}H${r}Q0,${h} 0,${h - r}V${r}Q0,0 ${r},0Z`,
            triangle: `M${w / 2},0L${w},${h}H0Z`,
            diamond: `M${w / 2},0L${w},${h / 2}L${w / 2},${h}L0,${h / 2}Z`,
            rightArrow: `M0,${h / 4}H${w - Math.min(w, h) / 2}V0L${w},${h / 2}L${w - Math.min(w, h) / 2},${h}V${h * 0.75}H0Z`,
            leftArrow: `M${w},${h / 4}H${Math.min(w, h) / 2}V0L0,${h / 2}L${Math.min(w, h) / 2},${h}V${h * 0.75}H${w}Z`,
            downArrow: `M${w / 4},0V${h - Math.min(w, h) / 2}H0L${w / 2},${h}L${w},${h - Math.min(w, h) / 2}H${w * 0.75}V0Z`,
            chevron: `M0,0H${w - h / 2}L${w},${h / 2}L${w - h / 2},${h}H0L${h / 2},${h / 2}Z`,
          }[geom];
          if (path && !b.rot) page.drawSvgPath(path, { x: b.x, y: H - b.y, ...paintIt });
          else page.drawRectangle({ ...turned(b), width: w, height: h, ...paintIt });
        }
      }
      const body = get(sp, 'txBody');
      const p = ph(sp);
      const type = p ? kind(p.getAttribute('type') ?? ph(chain[0] ?? sp)?.getAttribute('type') ?? null) : null;
      if (body) await drawText(body, b, chain, type, false, color(get(style, 'fontRef')) ?? undefined);
    };

    const drawTable = async (tbl: Element, b: Box) => {
      const cols = kids(get(tbl, 'tblGrid'), 'gridCol').map((c) => num(c, 'w') / EMU);
      const k = b.w / (cols.reduce((x, c) => x + c, 0) || 1);
      let y = b.y;
      const styled = !!get(tbl, 'tblPr', 'tableStyleId') && get(tbl, 'tblPr')?.getAttribute('firstRow') === '1';
      const accent = color(get(scheme, 'accent1')) ?? [0.27, 0.45, 0.77];
      for (const [ri, tr] of kids(tbl, 'tr').entries()) {
        const cells = kids(tr, 'tc');
        const spans = cells.map((c, i) => cols.slice(i, i + num(c, 'gridSpan', 1)).reduce((x, v) => x + v, 0) * k);
        const head = styled && ri === 0;
        const ink: RGB | undefined = head ? [1, 1, 1] : undefined;
        let h = num(tr, 'h') / EMU;
        const visible = (c: Element) => c.getAttribute('hMerge') !== '1' && c.getAttribute('vMerge') !== '1';
        for (const [i, c] of cells.entries()) {
          const body = get(c, 'txBody');
          if (body && visible(c)) h = Math.max(h, await drawText(body, { x: 0, y: 0, w: spans[i], h: 0, rot: 0 }, [], null, true, ink));
        }
        let x = b.x;
        for (const [i, c] of cells.entries()) {
          const cell = { x, y, w: spans[i], h, rot: 0 };
          x += cols[i] * k;
          if (!visible(c)) continue;
          const own = fillOf(get(c, 'tcPr'));
          const f = own?.c ?? (own === null ? undefined : head ? accent : styled && ri % 2 ? accent.map((v) => v * 0.2 + 0.8) as RGB : undefined);
          page.drawRectangle({
            x: cell.x, y: H - y - h, width: cell.w, height: h, color: f && rgb(...f),
            borderColor: styled ? rgb(1, 1, 1) : rgb(0.6, 0.63, 0.68), borderWidth: 0.75,
          });
          const body = get(c, 'txBody');
          if (body) await drawText(body, { ...cell, h: h + 40 }, [], null, false, ink);
        }
        y += h;
      }
    };

    const walk = async (tree: Element | null, part: Part, place: Place, own: boolean): Promise<void> => {
      for (const e of kids(tree)) {
        if (e.localName === 'AlternateContent') {
          const alt = get(e, 'Fallback') ?? get(e, 'Choice');
          if (alt) await walk(alt, part, place, own);
          continue;
        }
        try {
          if (kids(e).flatMap((c) => kids(c, 'cNvPr'))[0]?.getAttribute('hidden') === '1') continue;
          if (e.localName === 'sp' || e.localName === 'cxnSp') {
            // Placeholders in the layout and master are only patterns; the slide fills them in.
            if (own || !ph(e)) await drawShape(e, part, place);
          } else if (e.localName === 'pic') {
            const raw = boxOf(get(e, 'spPr', 'xfrm')) ?? parents(e).map((c) => boxOf(get(c, 'spPr', 'xfrm'))).find(Boolean);
            const img = await picture(part, get(e, 'blipFill', 'blip'), get(e, 'blipFill', 'srcRect'));
            if (raw && img) { const b = place(raw); page.drawImage(img, { ...turned(b), width: b.w, height: b.h }); }
          } else if (e.localName === 'grpSp') {
            const x = get(e, 'grpSpPr', 'xfrm');
            const g = boxOf(x), co = get(x, 'chOff'), ce = get(x, 'chExt');
            const sx = g && num(ce, 'cx') ? g.w / (num(ce, 'cx') / EMU) : 1, sy = g && num(ce, 'cy') ? g.h / (num(ce, 'cy') / EMU) : 1;
            await walk(e, part, (b) => place(!g ? b : {
              x: g.x + (b.x - num(co, 'x') / EMU) * sx, y: g.y + (b.y - num(co, 'y') / EMU) * sy, w: b.w * sx, h: b.h * sy, rot: b.rot,
            }), own);
          } else if (e.localName === 'graphicFrame') {
            const raw = boxOf(get(e, 'xfrm'));
            if (!raw) continue;
            const b = place(raw);
            const gd = get(e, 'graphic', 'graphicData');
            const tbl = get(gd, 'tbl');
            if (tbl) { await drawTable(tbl, b); continue; }
            // SmartArt keeps a ready-made drawing next to its data.
            const art = [...part.rels.values()].filter((r) => r.type === 'diagramDrawing');
            const drawing = get(gd, 'relIds') ? await load(art[0]?.target) : null;
            if (drawing) {
              await walk(get(drawing.xml, 'spTree'), drawing, (c) => place({ ...c, x: c.x + raw.x, y: c.y + raw.y }), true);
              continue;
            }
            page.drawRectangle({ x: b.x, y: H - b.y - b.h, width: b.w, height: b.h, borderColor: rgb(0.7, 0.74, 0.8), borderWidth: 1, color: rgb(0.97, 0.98, 0.99) });
            await paint.draw(page, get(gd, 'chart') ? 'Chart (not shown)' : 'Object (not shown)', { x: b.x + 12, y: H - b.y - 24, size: 12, color: [0.4, 0.45, 0.52] });
          }
        } catch (err) {
          console.warn('Skipped one item on slide', index + 1, err);
        }
      }
    };
    const same: Place = (b) => b;
    const plain = slide.xml.getAttribute('showMasterSp') !== '0';
    if (plain && layout?.xml.getAttribute('showMasterSp') !== '0' && master) await walk(get(master.xml, 'cSld', 'spTree'), master, same, false);
    if (plain && layout) await walk(get(layout.xml, 'cSld', 'spTree'), layout, same, false);
    await walk(get(slide.xml, 'cSld', 'spTree'), slide, same, true);
  }
  return pdf.save();
}
