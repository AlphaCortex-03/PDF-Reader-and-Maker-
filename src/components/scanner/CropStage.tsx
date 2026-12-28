import React, { useEffect, useRef, useState } from 'react';
import { ArrowLeft, Check, Maximize, ScanLine } from 'lucide-react';
import type { CropQuad } from '../../types';
import { FULL_QUAD, isConvexQuad, unitToQuad } from '../../services/imaging';

type Corner = keyof CropQuad;
type Pt = { x: number; y: number };
/** Each side is named by the two corners it moves. */
const SIDES: ReadonlyArray<[Corner, Corner, string]> = [
  ['tl', 'tr', 'Top side'], ['tr', 'br', 'Right side'], ['br', 'bl', 'Bottom side'], ['bl', 'tl', 'Left side'],
];
const CORNERS: ReadonlyArray<[Corner, string]> = [
  ['tl', 'Top left corner'], ['tr', 'Top right corner'], ['br', 'Bottom right corner'], ['bl', 'Bottom left corner'],
];
const clamp = (v: number) => Math.min(1, Math.max(0, v));
const PAD = 22;

export const CropStage: React.FC<{
  url: string;
  crop: CropQuad;
  onDetect: () => Promise<CropQuad | null>;
  onDone: (crop: CropQuad) => void;
  onBack: () => void;
}> = ({ url, crop, onDetect, onDone, onBack }) => {
  const [quad, setQuad] = useState(crop);
  const [ratio, setRatio] = useState(0.75);
  const [room, setRoom] = useState({ w: 0, h: 0 });
  const [note, setNote] = useState<string | null>(null);
  const [looking, setLooking] = useState(false);
  const [lens, setLens] = useState<Pt | null>(null);
  const areaRef = useRef<HTMLDivElement | null>(null);
  const drag = useRef<{ corners: Corner[]; from: Pt; quad: CropQuad } | null>(null);

  useEffect(() => {
    const el = areaRef.current!;
    const see = new ResizeObserver(() => setRoom({ w: el.clientWidth - PAD * 2, h: el.clientHeight - PAD * 2 }));
    see.observe(el);
    return () => see.disconnect();
  }, []);
  const w = Math.max(0, Math.min(room.w, room.h * ratio));
  const h = w / ratio;

  const start = (corners: Corner[], e: React.PointerEvent) => {
    e.preventDefault();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    drag.current = { corners, from: { x: e.clientX, y: e.clientY }, quad };
    setNote(null);
    if (corners.length === 1) setLens(quad[corners[0]]);
  };
  const move = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    // Move by how far the finger went, so the corner never jumps under it.
    const dx = (e.clientX - d.from.x) / w, dy = (e.clientY - d.from.y) / h;
    const next = { ...d.quad };
    for (const c of d.corners) next[c] = { x: clamp(d.quad[c].x + dx), y: clamp(d.quad[c].y + dy) };
    if (!isConvexQuad(next)) return;
    setQuad(next);
    if (d.corners.length === 1) setLens(next[d.corners[0]]);
  };
  const end = () => { drag.current = null; setLens(null); };

  const detect = async () => {
    setLooking(true);
    try {
      const found = await onDetect();
      if (found) setQuad(found);
      setNote(found ? 'Page edges found' : 'No clear edges. Drag the corners.');
    } catch {
      setNote('No clear edges. Drag the corners.');
    } finally {
      setLooking(false);
    }
  };

  // Guide lines follow the page's own perspective.
  const m = unitToQuad(quad);
  const at = (u: number, v: number) => {
    const z = m[6] * u + m[7] * v + 1;
    return `${((m[0] * u + m[1] * v + m[2]) / z) * w},${((m[3] * u + m[4] * v + m[5]) / z) * h}`;
  };
  const outline = CORNERS.map(([k]) => `${quad[k].x * w},${quad[k].y * h}`).join(' ');
  const LENS = 112, ZOOM = 2.6;
  const tool = 'flex flex-col items-center gap-1.5 w-28 py-1 rounded-xl text-xs font-medium active:bg-white/10';

  return (
    <>
      <header className="flex items-center px-2 h-14 shrink-0">
        <button onClick={onBack} aria-label="Back" className="w-12 h-12 grid place-items-center rounded-full active:bg-white/10">
          <ArrowLeft className="w-6 h-6" />
        </button>
        <h1 className="text-[15px] font-bold ml-1">Borders</h1>
      </header>

      <div ref={areaRef} className="relative flex-1 min-h-0 grid place-items-center bg-[#17181d] overflow-hidden">
        <div className="relative select-none touch-none" style={{ width: w, height: h }} onPointerMove={move} onPointerUp={end} onPointerCancel={end}>
          <img
            src={url} alt="Photo to crop" draggable={false} className="w-full h-full pointer-events-none"
            onLoad={(e) => setRatio(e.currentTarget.naturalWidth / e.currentTarget.naturalHeight)}
          />
          {w > 0 && (
            <svg width={w} height={h} className="absolute inset-0 overflow-visible pointer-events-none">
              <path fillRule="evenodd" fill="rgba(0,0,0,0.45)" d={`M0,0H${w}V${h}H0ZM${outline.replaceAll(' ', 'L')}Z`} />
              {[1 / 3, 2 / 3].map((t) => (
                <React.Fragment key={t}>
                  <polyline points={`${at(t, 0)} ${at(t, 1)}`} stroke="#3b82f6" strokeWidth="1.5" strokeDasharray="8 6" />
                  <polyline points={`${at(0, t)} ${at(1, t)}`} stroke="#3b82f6" strokeWidth="1.5" strokeDasharray="8 6" />
                </React.Fragment>
              ))}
              <polygon points={outline} fill="none" stroke="#3b82f6" strokeWidth="3" strokeLinejoin="round" />
            </svg>
          )}
          {SIDES.map(([a, b, label]) => (
            <div
              key={label} aria-label={label} onPointerDown={(e) => start([a, b], e)}
              className="absolute w-11 h-11 -translate-x-1/2 -translate-y-1/2 grid place-items-center"
              style={{ left: ((quad[a].x + quad[b].x) / 2) * w, top: ((quad[a].y + quad[b].y) / 2) * h }}
            >
              <span
                className="w-7 h-2 rounded-full bg-white border-2 border-blue-500"
                style={{ transform: `rotate(${Math.atan2((quad[b].y - quad[a].y) * h, (quad[b].x - quad[a].x) * w)}rad)` }}
              />
            </div>
          ))}
          {CORNERS.map(([k, label]) => (
            <div
              key={k} aria-label={label} onPointerDown={(e) => start([k], e)}
              className="absolute w-12 h-12 -translate-x-1/2 -translate-y-1/2 grid place-items-center"
              style={{ left: quad[k].x * w, top: quad[k].y * h }}
            >
              <span className="w-5 h-5 rounded-full bg-white border-[3px] border-blue-500 shadow" />
            </div>
          ))}
        </div>
        {/* Magnifier, on the side away from the finger */}
        {lens && (
          <div
            aria-hidden="true"
            className={`absolute top-3 ${lens.x < 0.5 ? 'right-3' : 'left-3'} rounded-full border-2 border-white shadow-xl pointer-events-none overflow-hidden bg-black`}
            style={{
              width: LENS, height: LENS, backgroundImage: `url(${url})`, backgroundRepeat: 'no-repeat',
              backgroundSize: `${w * ZOOM}px ${h * ZOOM}px`,
              backgroundPosition: `${LENS / 2 - lens.x * w * ZOOM}px ${LENS / 2 - lens.y * h * ZOOM}px`,
            }}
          >
            <i className="absolute left-1/2 top-1/2 w-6 h-0.5 -ml-3 -mt-px bg-blue-500" />
            <i className="absolute left-1/2 top-1/2 h-6 w-0.5 -mt-3 -ml-px bg-blue-500" />
          </div>
        )}
        {note && <span role="status" className="absolute bottom-3 px-3.5 py-1.5 rounded-full bg-black/70 text-xs font-semibold">{note}</span>}
      </div>

      <footer className="shrink-0 flex items-center justify-between px-5 pt-4" style={{ paddingBottom: 'calc(1.25rem + var(--sab))' }}>
        <button onClick={() => { setQuad(FULL_QUAD); setNote(null); }} className={tool}><Maximize className="w-6 h-6" /> Full border</button>
        <button onClick={detect} disabled={looking} className={tool}>
          <ScanLine className={`w-6 h-6 ${looking ? 'animate-pulse' : ''}`} /> Detect border
        </button>
        <button onClick={() => onDone(quad)} aria-label="Apply borders" className="w-16 h-14 rounded-xl bg-blue-600 grid place-items-center active:bg-blue-700">
          <Check className="w-7 h-7" />
        </button>
      </footer>
    </>
  );
};
