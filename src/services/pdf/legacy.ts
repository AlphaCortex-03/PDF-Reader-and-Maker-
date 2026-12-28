/** Text of old binary Office files (Word and PowerPoint 97-2003). Pictures and formatting are not read. */

const u16 = (d: DataView, o: number) => d.getUint16(o, true);
const u32 = (d: DataView, o: number) => d.getUint32(o, true);
const view = (b: Uint8Array) => new DataView(b.buffer, b.byteOffset, b.byteLength);
const utf16 = new TextDecoder('utf-16le');
const ansi = new TextDecoder('windows-1252');

/** The "file system inside a file" that these formats are stored in. Returns each stream by name. */
export function readCompoundFile(bytes: Uint8Array): Map<string, () => Uint8Array> {
  const d = view(bytes);
  const size = 1 << u16(d, 30), mini = 1 << u16(d, 32), cutoff = u32(d, 56);
  const at = (s: number) => (s + 1) * size;
  const END = 0xfffffffa;
  const chain = (start: number, table: Uint32Array) => {
    const list: number[] = [];
    for (let s = start; s < END && list.length <= table.length; s = table[s] ?? END) list.push(s);
    return list;
  };
  const join = (parts: Uint8Array[]) => {
    const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
    let o = 0;
    for (const p of parts) { out.set(p, o); o += p.length; }
    return out;
  };
  const sector = (s: number) => bytes.subarray(at(s), at(s) + size);
  const numbers = (b: Uint8Array) => { const v = view(b); return Uint32Array.from({ length: b.length >> 2 }, (_, i) => u32(v, i * 4)); };

  const fatSectors: number[] = [];
  for (let i = 0; i < 109; i++) { const s = u32(d, 76 + i * 4); if (s < END) fatSectors.push(s); }
  for (let s = u32(d, 68), left = u32(d, 72); s < END && left > 0; left--) {
    const list = numbers(sector(s));
    for (const v of list.subarray(0, -1)) if (v < END) fatSectors.push(v);
    s = list[list.length - 1];
  }
  const fat = numbers(join(fatSectors.map(sector)));
  const whole = (start: number) => join(chain(start, fat).map(sector));
  const miniFat = numbers(whole(u32(d, 60)));
  const dir = whole(u32(d, 48));
  const dv = view(dir);
  const files = new Map<string, () => Uint8Array>();
  let store: Uint8Array | null = null;
  const rootStart = u32(dv, 116);
  for (let o = 0; o + 128 <= dir.length; o += 128) {
    if (dir[o + 66] !== 2) continue;
    const name = utf16.decode(dir.subarray(o, o + Math.max(0, u16(dv, o + 64) - 2)));
    const start = u32(dv, o + 116), length = u32(dv, o + 120);
    files.set(name, () => {
      if (length >= cutoff) return whole(start).subarray(0, length);
      store ??= whole(rootStart);
      return join(chain(start, miniFat).map((s) => store!.subarray(s * mini, (s + 1) * mini))).subarray(0, length);
    });
  }
  return files;
}

const escape = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export function docToHtml(files: Map<string, () => Uint8Array>): string {
  const main = files.get('WordDocument')!();
  const d = view(main);
  const flags = u16(d, 10);
  if (flags & 0x100) throw new Error('This Word file has a password. Remove it in Word first.');
  if (u16(d, 2) < 0xc1) throw new Error('This Word file is too old to read. Save it as .docx first.');
  const table = files.get(flags & 0x200 ? '1Table' : '0Table')?.();
  if (!table) throw new Error('This Word file is damaged');
  const t = view(table);
  let o = u32(d, 0x1a2);
  while (table[o] === 1) o += 3 + u16(t, o + 1);
  if (table[o] !== 2) throw new Error('This Word file is damaged');
  const size = u32(t, o + 1), base = o + 5, n = (size - 4) / 12;
  let text = '';
  for (let i = 0; i < n; i++) {
    const chars = u32(t, base + (i + 1) * 4) - u32(t, base + i * 4);
    const fc = u32(t, base + (n + 1) * 4 + i * 8 + 2);
    const from = fc & 0x40000000 ? (fc & 0x3fffffff) >> 1 : fc;
    text += fc & 0x40000000 ? ansi.decode(main.subarray(from, from + chars)) : utf16.decode(main.subarray(from, from + chars * 2));
  }
  text = text.slice(0, u32(d, 0x4c)); // the body only, without headers and footnotes
  // Hidden field instructions such as HYPERLINK "..." sit between marks 0x13 and 0x14.
  for (let i = 0; i < 4; i++) text = text.replace(/\x13[^\x13\x14\x15]*(?:\x14([^\x13\x15]*))?\x15/g, '$1');
  const html: string[] = [];
  let rows: string[] = [], cells: string[] = [];
  const endTable = () => { if (rows.length) html.push(`<table>${rows.join('')}</table>`); rows = []; };
  for (const [, body, end] of text.matchAll(/([^\r\x07\x0c]*)([\r\x07\x0c]|$)/g)) {
    const line = escape(body.replace(/\x1e/g, '-').replace(/[\x00-\x08\x0e-\x1f]/g, '')).replace(/\x0b/g, '<br>');
    if (end === '\x07') {
      if (!line && cells.length) { rows.push(`<tr>${cells.map((c) => `<td>${c}</td>`).join('')}</tr>`); cells = []; }
      else cells.push(line);
      continue;
    }
    endTable();
    if (line.trim()) html.push(`<p>${line}</p>`);
    if (end === '\x0c') html.push('<div data-page></div>');
  }
  endTable();
  return html.join('');
}

export function pptToHtml(files: Map<string, () => Uint8Array>): string {
  const b = files.get('PowerPoint Document')!();
  const d = view(b);
  const cur = files.get('Current User')?.();
  if (!cur) throw new Error('This PowerPoint file is damaged');
  // Follow the chain of saves back, so only the latest version of each slide is read.
  const where = new Map<number, number>();
  let docId = 0;
  for (let e = u32(view(cur), 16), guard = 0; e && e + 28 <= b.length && guard < 500; guard++) {
    if (u16(d, e + 2) !== 4085) break;
    docId ||= u32(d, e + 24);
    const p = u32(d, e + 20), end = p + 8 + u32(d, p + 4);
    for (let q = p + 8; q + 4 <= end; ) {
      const v = u32(d, q);
      q += 4;
      for (let i = 0; i < v >>> 20; i++, q += 4) if (!where.has((v & 0xfffff) + i)) where.set((v & 0xfffff) + i, u32(d, q));
    }
    e = u32(d, e + 16);
  }
  type Rec = { type: number; inst: number; from: number; to: number; box: boolean };
  const inside = function* (from: number, to: number): Generator<Rec> {
    for (let o = from; o + 8 <= to; ) {
      const v = u16(d, o), len = u32(d, o + 4);
      yield { type: u16(d, o + 2), inst: v >> 4, from: o + 8, to: Math.min(to, o + 8 + len), box: (v & 15) === 15 };
      o += 8 + len;
    }
  };
  const textOf = (r: Rec) =>
    r.type === 4000 ? utf16.decode(b.subarray(r.from, r.to)) : r.type === 4008 ? ansi.decode(b.subarray(r.from, r.to)) : null;
  const deep = (from: number, to: number, out: string[]) => {
    for (const r of inside(from, to)) {
      const t = textOf(r);
      if (t !== null) out.push(t);
      else if (r.box || r.type === 0xf00d) deep(r.from, r.to, out);
    }
    return out;
  };
  const start = where.get(docId);
  if (start === undefined) throw new Error('This PowerPoint file is damaged or has a password');
  const slides: string[][] = [];
  for (const r of inside(start + 8, start + 8 + u32(d, start + 4))) {
    if (r.type !== 4080 || r.inst !== 0) continue;
    let now: string[] | null = null;
    const flush = (id: number) => {
      const at = where.get(id);
      if (now && at !== undefined) for (const t of deep(at + 8, at + 8 + u32(d, at + 4), [])) if (!now.includes(t)) now.push(t);
    };
    let last = -1;
    for (const x of inside(r.from, r.to)) {
      if (x.type === 1011) { flush(last); last = u32(d, x.from); slides.push((now = [])); }
      const t = textOf(x);
      if (t !== null) now?.push(t);
    }
    flush(last);
  }
  if (!slides.length) throw new Error('No slides were found in this file');
  return slides.map((texts, i) => {
    const [title, ...rest] = texts.map((t) => t.replace(/[\x00-\x08\x0e-\x1f]/g, '').trim()).filter((t) => t && t !== '*');
    const items = rest.flatMap((t) => t.split(/[\r\n]+/)).filter((t) => t.trim());
    return `<section ${i ? 'data-page' : ''}><h1>${escape((title ?? `Slide ${i + 1}`).replace(/[\r\x0b]/g, ' '))}</h1>${
      items.length ? `<ul>${items.map((t) => `<li>${escape(t).replace(/\x0b/g, '<br>')}</li>`).join('')}</ul>` : ''}</section>`;
  }).join('');
}
