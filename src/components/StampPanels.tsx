import React, { useEffect, useRef, useState } from 'react';
import { ImagePlus } from 'lucide-react';
import { addPageNumbersToPdf, applyWatermarkToPdf, type Level, type Side } from '../services/pdf/stamp';
import type { PanelProps } from './ToolPanels';

const field = 'w-full px-3.5 py-2.5 rounded-xl bg-[var(--bg)] border border-[var(--bd)] text-sm font-semibold min-h-[42px]';
const label = 'block text-xs font-bold text-[var(--mut)] mb-1';
const choice = (on: boolean) => `flex-1 py-2 rounded-xl text-xs font-bold min-h-[40px] ${on ? 'bg-[var(--pr)] text-white' : 'bg-[var(--sf2)]'}`;
const primary = 'w-full py-3 rounded-2xl text-white font-bold text-sm min-h-[46px] disabled:opacity-45';

const SIDES: Side[] = ['left', 'center', 'right'];

const Check: React.FC<{ on: boolean; set: (v: boolean) => void; children: React.ReactNode }> = ({ on, set, children }) => (
  <label className="flex items-center gap-2.5 text-xs font-semibold min-h-[36px]">
    <input type="checkbox" checked={on} onChange={(e) => set(e.target.checked)} className="w-4 h-4 accent-[var(--pr)]" />
    {children}
  </label>
);

/** Tap a spot on a small page to choose where the mark goes. */
function SpotPicker<L extends Level>({ levels, x, y, onPick, disabled }: {
  levels: readonly L[]; x: Side; y: L; onPick: (x: Side, y: L) => void; disabled?: boolean;
}) {
  return (
    <div className={`grid grid-cols-3 gap-1.5 p-2 rounded-xl bg-[var(--bg)] border border-[var(--bd)] ${disabled ? 'opacity-40' : ''}`}>
      {levels.map((l) => SIDES.map((s) => (
        <button key={`${l}-${s}`} disabled={disabled} aria-label={`Place ${l} ${s}`} aria-pressed={x === s && y === l} onClick={() => onPick(s, l)}
          className="min-h-[34px] grid place-items-center rounded-lg bg-[var(--sf2)]">
          <span className={`block rounded-full ${x === s && y === l ? 'w-4 h-4 bg-[var(--pr)]' : 'w-2 h-2 bg-[var(--mut)] opacity-50'}`} />
        </button>
      )))}
    </div>
  );
}

const PagesField: React.FC<{ value: string; set: (v: string) => void; total: number }> = ({ value, set, total }) => (
  <label className="block">
    <span className={label}>Pages (of {total})</span>
    <input type="text" value={value} onChange={(e) => set(e.target.value)} placeholder="All pages, or 1-3, 5" className={field} />
  </label>
);

const COLOURS: Array<{ name: string; css: string; rgb: [number, number, number] }> = [
  { name: 'Blue grey', css: '#40598c', rgb: [0.25, 0.35, 0.55] },
  { name: 'Red', css: '#cc1f1f', rgb: [0.8, 0.12, 0.12] },
  { name: 'Green', css: '#148047', rgb: [0.08, 0.5, 0.28] },
  { name: 'Grey', css: '#808080', rgb: [0.5, 0.5, 0.5] },
  { name: 'Black', css: '#000000', rgb: [0, 0, 0] },
];

export const WatermarkPanel: React.FC<PanelProps> = ({ doc, busy, edit }) => {
  const [mode, setMode] = useState<'text' | 'picture'>('text');
  const [text, setText] = useState('CONFIDENTIAL');
  const [picture, setPicture] = useState<File | null>(null);
  const [pictureUrl, setPictureUrl] = useState('');
  const [opacity, setOpacity] = useState(0.25);
  const [size, setSize] = useState(42);
  const [width, setWidth] = useState(0.4);
  const [angle, setAngle] = useState(-45);
  const [colour, setColour] = useState(0);
  const [spot, setSpot] = useState<{ x: Side; y: Level }>({ x: 'center', y: 'middle' });
  const [tile, setTile] = useState(false);
  const [below, setBelow] = useState(false);
  const [pages, setPages] = useState('');
  const input = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!picture) return;
    const url = URL.createObjectURL(picture);
    setPictureUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [picture]);

  const isText = mode === 'text';
  return (
    <div className="space-y-4">
      <div className="flex gap-2">
        <button onClick={() => setMode('text')} className={choice(isText)}>Text</button>
        <button onClick={() => { setMode('picture'); if (isText) setAngle(0); }} className={choice(!isText)}>Picture or logo</button>
      </div>
      {isText ? (
        <>
          <label className="block"><span className={label}>Watermark text</span>
            <input type="text" value={text} onChange={(e) => setText(e.target.value)} className={field} /></label>
          <div className="flex gap-2.5" role="group" aria-label="Colour">
            {COLOURS.map((c, i) => (
              <button key={c.name} aria-label={c.name} aria-pressed={i === colour} onClick={() => setColour(i)}
                className={`w-9 h-9 rounded-full border-2 ${i === colour ? 'border-[var(--pr)] scale-110' : 'border-[var(--bd)]'}`} style={{ background: c.css }} />
            ))}
          </div>
        </>
      ) : (
        <>
          <input ref={input} type="file" accept="image/*" className="hidden" onChange={(e) => { setPicture(e.target.files?.[0] ?? null); e.target.value = ''; }} />
          <button onClick={() => input.current?.click()}
            className="w-full p-4 rounded-2xl border-2 border-dashed border-[var(--bd)] bg-[var(--bg)] text-center space-y-2">
            {picture && pictureUrl
              ? <img src={pictureUrl} alt="Chosen watermark" className="mx-auto max-h-24 max-w-full" />
              : <ImagePlus className="w-7 h-7 text-[var(--pr)] mx-auto" />}
            <b className="block text-sm truncate">{picture?.name ?? 'Choose a picture'}</b>
          </button>
        </>
      )}
      <div className="grid grid-cols-2 gap-3 text-xs">
        <label className="space-y-1"><span className="font-bold text-[var(--mut)]">Opacity ({Math.round(opacity * 100)}%)</span>
          <input type="range" min={0.1} max={1} step={0.05} value={opacity} onChange={(e) => setOpacity(Number(e.target.value))} className="w-full accent-[var(--pr)]" /></label>
        {isText ? (
          <label className="space-y-1"><span className="font-bold text-[var(--mut)]">Size ({size} pt)</span>
            <input type="range" min={12} max={96} step={2} value={size} onChange={(e) => setSize(Number(e.target.value))} className="w-full accent-[var(--pr)]" /></label>
        ) : (
          <label className="space-y-1"><span className="font-bold text-[var(--mut)]">Width ({Math.round(width * 100)}% of page)</span>
            <input type="range" min={0.1} max={1} step={0.05} value={width} onChange={(e) => setWidth(Number(e.target.value))} className="w-full accent-[var(--pr)]" /></label>
        )}
      </div>
      <div className="grid grid-cols-2 gap-3">
        <div><span className={label}>Position</span>
          <SpotPicker levels={['top', 'middle', 'bottom'] as const} {...spot} onPick={(x, y) => setSpot({ x, y })} disabled={tile} /></div>
        <div className="space-y-2">
          <label className="block"><span className={label}>Angle</span>
            <select value={angle} onChange={(e) => setAngle(Number(e.target.value))} className={field}>
              <option value={-45}>Diagonal down</option><option value={0}>Straight</option>
              <option value={45}>Diagonal up</option><option value={90}>Upright</option>
            </select></label>
          <Check on={tile} set={setTile}>Repeat over the page</Check>
          <Check on={below} set={setBelow}>Behind the text</Check>
        </div>
      </div>
      {below && <p className="text-xs text-[var(--mut)]">On scanned pages the page picture would cover it, so leave this off for scans.</p>}
      <PagesField value={pages} set={setPages} total={doc.pages} />
      <button disabled={busy || (isText ? !text.trim() : !picture)} className={primary} style={{ background: 'var(--fab)' }}
        onClick={() => edit('Watermark applied', (b) => applyWatermarkToPdf(b, {
          ...(isText ? { text } : { image: picture! }), opacity, fontSize: size, imageWidth: width, angle, color: COLOURS[colour].rgb, ...spot, tile, below, pages,
        }))}>
        {busy ? 'Applying...' : 'Apply watermark'}
      </button>
    </div>
  );
};

export const PageNumbersPanel: React.FC<PanelProps> = ({ doc, busy, edit }) => {
  const [spot, setSpot] = useState<{ x: Side; y: 'top' | 'bottom' }>({ x: 'center', y: 'bottom' });
  const [style, setStyle] = useState<'page-of' | 'slash' | 'number'>('page-of');
  const [start, setStart] = useState(1);
  const [size, setSize] = useState(10.5);
  const [skipCover, setSkipCover] = useState(false);
  const [facing, setFacing] = useState(false);
  const [pages, setPages] = useState('');
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3">
        <div><span className={label}>Position</span>
          <SpotPicker levels={['top', 'bottom'] as const} {...spot} onPick={(x, y) => setSpot({ x, y })} /></div>
        <label className="block"><span className={label}>Format</span>
          <select value={style} onChange={(e) => setStyle(e.target.value as typeof style)} className={field}>
            <option value="page-of">Page 1 of N</option><option value="slash">1 / N</option><option value="number">1, 2, 3...</option>
          </select></label>
        <label className="block"><span className={label}>Start numbering at</span>
          <input type="number" min={1} value={start} onChange={(e) => setStart(Math.max(1, Math.floor(Number(e.target.value)) || 1))} className={`${field} tabular-nums`} /></label>
        <label className="block"><span className={label}>Size ({size} pt)</span>
          <input type="range" min={7} max={20} step={0.5} value={size} onChange={(e) => setSize(Number(e.target.value))} className="w-full mt-3 accent-[var(--pr)]" /></label>
      </div>
      <div>
        <Check on={skipCover} set={setSkipCover}>First page is a cover: leave it without a number</Check>
        {spot.x !== 'center' && <Check on={facing} set={setFacing}>Book pages: swap left and right on every second page</Check>}
      </div>
      <PagesField value={pages} set={setPages} total={doc.pages} />
      <button disabled={busy} className={primary} style={{ background: 'var(--fab)' }}
        onClick={() => edit('Page numbers added', (b) => addPageNumbersToPdf(b, { ...spot, style, startNumber: start, size, skipCover, facing, pages }))}>
        {busy ? 'Adding...' : 'Add page numbers'}
      </button>
    </div>
  );
};
