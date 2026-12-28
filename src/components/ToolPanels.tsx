import React, { useEffect, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, Copy, RotateCw, Trash2 } from 'lucide-react';
import type { ImageAdjustments, PdfDocument, ScanFilter } from '../types';
import {
  addHeaderFooter, cropPdf, enhancePdf, errorText, flattenPdf, organizePdf, pagesPerSheet, renderPagePreview, unlockPdf,
} from '../services/pdfEngine';
import { blobBytes, isNeutral, NEUTRAL_ADJUSTMENTS, processPixels } from '../services/imaging';
import { ImageControls } from './ImageControls';

export interface PanelProps {
  doc: PdfDocument;
  busy: boolean;
  thumbs: string[];
  /** Change the open document. Offers Undo afterwards. */
  edit: (
    label: string,
    fn: (bytes: Uint8Array) => Promise<Uint8Array>,
    opts?: { pageMap?: (p: number) => number | null; movesContent?: boolean },
  ) => Promise<void>;
  /** Write the result as a separate document next to the original. */
  saveAs: (suffix: string, fn: (bytes: Uint8Array) => Promise<Uint8Array>) => Promise<void>;
  onProgress: (current: number, total: number) => void;
}

const field = 'w-full px-3.5 py-2.5 rounded-xl bg-[var(--bg)] border border-[var(--bd)] text-sm font-semibold';
const label = 'block text-xs font-bold text-[var(--mut)] mb-1';

const Primary: React.FC<React.ButtonHTMLAttributes<HTMLButtonElement>> = (p) => (
  <button
    {...p}
    className="w-full py-3 rounded-2xl text-white font-bold text-sm min-h-[46px] disabled:opacity-45"
    style={{ background: 'var(--fab)' }}
  />
);

export const EnhancePanel: React.FC<PanelProps> = ({ doc, busy, edit, saveAs, onProgress }) => {
  const [filter, setFilter] = useState<ScanFilter>('auto');
  const [adjust, setAdjust] = useState<ImageAdjustments>(NEUTRAL_ADJUSTMENTS);
  const [page, setPage] = useState(1);
  const [source, setSource] = useState<ImageData | null>(null);
  const [error, setError] = useState('');
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => { setPage(1); }, [doc.id]);
  useEffect(() => {
    let cancelled = false;
    setError('');
    blobBytes(doc.pdfBytes)
      .then((b) => renderPagePreview(b, page))
      .then((d) => { if (!cancelled) setSource(d); })
      .catch((e) => { if (!cancelled) { setSource(null); setError(errorText(e, 'No preview for this page')); } });
    return () => { cancelled = true; };
  }, [doc.id, doc.modifiedAt, page]);

  useEffect(() => {
    if (!source) return;
    const t = window.setTimeout(() => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const img = new ImageData(new Uint8ClampedArray(source.data), source.width, source.height);
      processPixels(img, filter, adjust);
      canvas.width = img.width;
      canvas.height = img.height;
      canvas.getContext('2d')?.putImageData(img, 0, 0);
    }, 20);
    return () => window.clearTimeout(t);
  }, [source, filter, adjust]);

  const run = (b: Uint8Array) => enhancePdf(b, { filter, adjust }, onProgress);
  const nothing = filter === 'original' && isNeutral(adjust);

  return (
    <div className="space-y-4">
      <div className="rounded-2xl bg-slate-900 p-3 grid place-items-center min-h-[180px]">
        {error
          ? <p className="text-xs font-semibold text-slate-200">{error}</p>
          : <canvas ref={canvasRef} className="max-h-[300px] max-w-full rounded-lg bg-white" aria-label="Preview" />}
      </div>
      {doc.pages > 1 && (
        <label className="block text-xs font-semibold">
          Preview page {page} of {doc.pages}
          <input type="range" min={1} max={doc.pages} value={page} onChange={(e) => setPage(Number(e.target.value))}
            className="w-full accent-[var(--pr)]" />
        </label>
      )}
      <ImageControls filter={filter} adjust={adjust} onFilter={setFilter} onAdjust={setAdjust} />
      <p className="text-xs text-[var(--mut)]">
        Applies to every page. Pages are saved as 300 DPI images, so links and form fields will no longer work.
      </p>
      <Primary disabled={busy || nothing} onClick={() => saveAs('enhanced', run)}>
        {busy ? 'Enhancing...' : 'Save as new PDF'}
      </Primary>
      <button
        disabled={busy || nothing}
        onClick={() => edit('PDF enhanced', run)}
        className="w-full py-2.5 rounded-xl bg-[var(--sf2)] font-bold text-xs min-h-[44px] disabled:opacity-45"
      >
        Replace original
      </button>
    </div>
  );
};

export const OrganizePanel: React.FC<PanelProps> = ({ doc, busy, thumbs, edit }) => {
  const fresh = () => Array.from({ length: doc.pages }, (_, index) => ({ index, turn: 0, key: `${index}` }));
  const [items, setItems] = useState(fresh);
  const [selected, setSelected] = useState(0);
  const copies = useRef(0);
  useEffect(() => { setItems(fresh()); setSelected(0); }, [doc.id, doc.pages]);

  const sel = Math.min(selected, items.length - 1);
  const move = (to: number) => {
    if (to < 0 || to >= items.length) return;
    const next = [...items];
    next.splice(to, 0, next.splice(sel, 1)[0]);
    setItems(next);
    setSelected(to);
  };
  const tool = 'px-3 py-2 rounded-xl bg-[var(--sf2)] text-xs font-bold flex items-center gap-1.5 min-h-[40px] disabled:opacity-40';

  return (
    <div className="space-y-4">
      <p className="text-xs text-[var(--mut)]">Tap a page, then move, turn, copy or remove it.</p>
      <div className="flex flex-wrap gap-2">
        <button className={tool} disabled={sel <= 0} onClick={() => move(sel - 1)}><ArrowUp className="w-3.5 h-3.5" /> Earlier</button>
        <button className={tool} disabled={sel >= items.length - 1} onClick={() => move(sel + 1)}><ArrowDown className="w-3.5 h-3.5" /> Later</button>
        <button className={tool} onClick={() => setItems(items.map((x, i) => (i === sel ? { ...x, turn: (x.turn + 90) % 360 } : x)))}>
          <RotateCw className="w-3.5 h-3.5" /> Turn
        </button>
        <button className={tool} onClick={() => setItems([...items.slice(0, sel + 1), { ...items[sel], key: `c${copies.current++}` }, ...items.slice(sel + 1)])}>
          <Copy className="w-3.5 h-3.5" /> Copy
        </button>
        <button className={tool} disabled={items.length < 2} onClick={() => setItems(items.filter((_, i) => i !== sel))}>
          <Trash2 className="w-3.5 h-3.5" /> Remove
        </button>
        <button className={tool} onClick={() => setItems([...items].reverse())}>Reverse</button>
      </div>
      <div className="grid grid-cols-3 sm:grid-cols-4 gap-2 max-h-72 overflow-y-auto">
        {items.map((it, i) => (
          <button
            key={it.key}
            onClick={() => setSelected(i)}
            aria-label={`Position ${i + 1}, page ${it.index + 1}`}
            aria-pressed={i === sel}
            className={`rounded-xl border-2 bg-white p-1.5 text-center ${i === sel ? 'border-[var(--pr)]' : 'border-transparent'}`}
          >
            {thumbs[it.index]
              ? <img src={thumbs[it.index]} alt="" className="w-full h-24 object-contain" style={{ transform: `rotate(${it.turn}deg)` }} />
              : <div className="w-full h-24 bg-slate-100 rounded" />}
            <span className="block text-[11px] font-bold text-slate-800 tabular-nums">{i + 1} (was {it.index + 1})</span>
          </button>
        ))}
      </div>
      <Primary
        disabled={busy}
        onClick={() => edit('Pages reorganized', (b) => organizePdf(b, items), {
          pageMap: (old) => { const i = items.findIndex((x) => x.index === old - 1); return i < 0 ? null : i + 1; },
          movesContent: items.some((x) => x.turn !== 0),
        })}
      >
        {busy ? 'Saving...' : 'Save new order'}
      </Primary>
    </div>
  );
};

export const CropPanel: React.FC<PanelProps> = ({ doc, busy, thumbs, edit }) => {
  const [m, setM] = useState({ left: 0, right: 0, top: 0, bottom: 0 });
  useEffect(() => setM({ left: 0, right: 0, top: 0, bottom: 0 }), [doc.id]);
  return (
    <div className="space-y-4">
      <div className="grid place-items-center rounded-2xl bg-slate-900 p-3 min-h-[160px]">
        {thumbs[0] && (
          <div className="relative overflow-hidden">
            <img src={thumbs[0]} alt="First page" className="block max-h-56" />
            <div
              className="absolute border-2 border-sky-400"
              style={{
                left: `${m.left * 100}%`, right: `${m.right * 100}%`, top: `${m.top * 100}%`, bottom: `${m.bottom * 100}%`,
                boxShadow: '0 0 0 999px rgba(10,17,31,0.6)',
              }}
            />
          </div>
        )}
      </div>
      <div className="grid grid-cols-2 gap-3 text-xs">
        {(['left', 'right', 'top', 'bottom'] as const).map((k) => (
          <label key={k} className="block">
            <span className="font-bold text-[var(--mut)] capitalize">{k} ({Math.round(m[k] * 100)}%)</span>
            <input type="range" min={0} max={0.45} step={0.01} value={m[k]}
              onChange={(e) => setM({ ...m, [k]: Number(e.target.value) })} className="w-full accent-[var(--pr)]" />
          </label>
        ))}
      </div>
      <p className="text-xs text-[var(--mut)]">
        Trims every page. The hidden edges stay inside the file, so do not use this to remove private information.
      </p>
      <Primary disabled={busy || !(m.left + m.right + m.top + m.bottom)}
        onClick={() => edit('Pages cropped', (b) => cropPdf(b, m), { movesContent: true })}>
        {busy ? 'Cropping...' : 'Crop all pages'}
      </Primary>
    </div>
  );
};

export const UnlockPanel: React.FC<PanelProps> = ({ doc, busy, edit }) => {
  const [password, setPassword] = useState('');
  useEffect(() => setPassword(''), [doc.id]);
  if (!doc.isPasswordProtected) return <p className="text-sm">This PDF has no password.</p>;
  return (
    <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); edit('Password removed', (b) => unlockPdf(b, password)); }}>
      <label className="block">
        <span className={label}>Current password</span>
        <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} className={field} />
      </label>
      <Primary type="submit" disabled={busy || !password}>{busy ? 'Unlocking...' : 'Remove password'}</Primary>
    </form>
  );
};

export const HeaderFooterPanel: React.FC<PanelProps> = ({ busy, edit }) => {
  const [header, setHeader] = useState('');
  const [footer, setFooter] = useState('{page} / {total}');
  const [align, setAlign] = useState<'left' | 'center' | 'right'>('center');
  const [size, setSize] = useState(10);
  return (
    <div className="space-y-4">
      <label className="block"><span className={label}>Header</span>
        <input value={header} onChange={(e) => setHeader(e.target.value)} placeholder="Text at the top" className={field} /></label>
      <label className="block"><span className={label}>Footer</span>
        <input value={footer} onChange={(e) => setFooter(e.target.value)} placeholder="Text at the bottom" className={field} /></label>
      <p className="text-xs text-[var(--mut)]">{'{page}, {total} and {date} are filled in for you.'}</p>
      <div className="grid grid-cols-2 gap-3">
        <label className="block"><span className={label}>Position</span>
          <select value={align} onChange={(e) => setAlign(e.target.value as typeof align)} className={field}>
            <option value="left">Left</option><option value="center">Center</option><option value="right">Right</option>
          </select></label>
        <label className="block"><span className={label}>Size ({size} pt)</span>
          <input type="range" min={7} max={18} value={size} onChange={(e) => setSize(Number(e.target.value))} className="w-full mt-3 accent-[var(--pr)]" /></label>
      </div>
      <Primary disabled={busy || !(header.trim() || footer.trim())}
        onClick={() => edit('Header and footer added', (b) => addHeaderFooter(b, { header, footer, align, size }))}>
        {busy ? 'Adding...' : 'Add to every page'}
      </Primary>
    </div>
  );
};

export const PagesPerSheetPanel: React.FC<PanelProps> = ({ doc, busy, saveAs }) => {
  const [count, setCount] = useState<2 | 4>(2);
  return (
    <div className="space-y-4">
      <div className="flex gap-2">
        {([2, 4] as const).map((n) => (
          <button key={n} onClick={() => setCount(n)}
            className={`flex-1 py-2 rounded-xl text-xs font-bold min-h-[40px] ${count === n ? 'bg-[var(--pr)] text-white' : 'bg-[var(--sf2)]'}`}>
            {n} per sheet
          </button>
        ))}
      </div>
      <p className="text-xs text-[var(--mut)]">{doc.pages} page(s) will fit on {Math.ceil(doc.pages / count)} A4 sheet(s).</p>
      <Primary disabled={busy} onClick={() => saveAs(`${count}up`, (b) => pagesPerSheet(b, count))}>
        {busy ? 'Working...' : 'Create new PDF'}
      </Primary>
    </div>
  );
};

export const FlattenPanel: React.FC<PanelProps> = ({ busy, saveAs }) => (
  <div className="space-y-4">
    <p className="text-xs text-[var(--mut)]">
      Turns filled-in form fields into normal page content, so nobody can change the answers.
    </p>
    <Primary disabled={busy} onClick={() => saveAs('flattened', flattenPdf)}>{busy ? 'Working...' : 'Flatten form'}</Primary>
  </div>
);
