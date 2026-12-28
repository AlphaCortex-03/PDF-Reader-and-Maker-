import React, { useEffect, useRef, useState } from 'react';
import { ArrowLeft, Check, Crop, Images, Loader2, RotateCw, SlidersHorizontal, Trash2 } from 'lucide-react';
import type { ImageAdjustments, ScanFilter, ScannedPage } from '../../types';
import { FULL_QUAD, isNeutral, SCAN_FILTERS } from '../../services/imaging';
import { renderPhoto } from '../../services/imaging/client';
import { AdjustSliders } from '../ImageControls';

type Edits = Partial<Pick<ScannedPage, 'filter' | 'rotation' | 'adjust'>>;

/** Every filter shown on a small copy of the current page. */
function useFilterThumbs(page: ScannedPage | null) {
  const [thumbs, setThumbs] = useState<Partial<Record<ScanFilter, string>>>({});
  const look = page && JSON.stringify([page.id, page.crop, page.rotation]);
  useEffect(() => {
    if (!page) return;
    let stopped = false;
    const urls: string[] = [];
    (async () => {
      try {
        const base = await renderPhoto(page.preview, { filter: 'original', rotation: page.rotation, crop: page.crop }, 220, 0.9);
        for (const { id } of SCAN_FILTERS) {
          if (stopped) return;
          const { blob } = await renderPhoto(base.blob, { filter: id, rotation: 0, crop: FULL_QUAD }, 220, 0.8);
          if (stopped) return;
          const url = URL.createObjectURL(blob);
          urls.push(url);
          setThumbs((t) => ({ ...t, [id]: url }));
        }
      } catch {
        // The names alone still work.
      }
    })();
    return () => {
      stopped = true;
      // Give the next page's pictures time to replace these first.
      setTimeout(() => urls.forEach((u) => URL.revokeObjectURL(u)), 4000);
    };
  }, [look]);
  return thumbs;
}

export const ReviewStage: React.FC<{
  pages: ScannedPage[];
  index: number;
  adding: string | null;
  onIndex: (i: number) => void;
  onEdit: (patch: Edits) => void;
  onApplyAll: () => void;
  onRemove: () => void;
  onCrop: () => void;
  onAddPage: () => void;
  onPickPhotos: () => void;
  onDone: () => void;
  onBack: () => void;
}> = (p) => {
  const page = p.pages[p.index] ?? null;
  const thumbs = useFilterThumbs(page);
  const [adjusting, setAdjusting] = useState(false);
  const [shift, setShift] = useState(0);
  const swipe = useRef<{ x: number; y: number } | null>(null);
  const stripRef = useRef<HTMLDivElement | null>(null);

  // Keep the chosen filter in view.
  useEffect(() => {
    stripRef.current?.querySelector('[aria-pressed=true]')?.scrollIntoView({ block: 'nearest', inline: 'center' });
  }, [page?.id, adjusting]);

  const endSwipe = () => {
    if (swipe.current) {
      if (shift < -60 && p.index < p.pages.length - 1) p.onIndex(p.index + 1);
      if (shift > 60 && p.index > 0) p.onIndex(p.index - 1);
    }
    swipe.current = null;
    setShift(0);
  };

  const tool = 'flex flex-col items-center gap-1.5 w-[74px] py-1 rounded-xl text-xs font-medium active:bg-white/10 disabled:opacity-40';

  return (
    <>
      <header className="flex items-center px-2 h-14 shrink-0">
        <button onClick={p.onBack} aria-label="Back" className="w-12 h-12 grid place-items-center rounded-full active:bg-white/10">
          <ArrowLeft className="w-6 h-6" />
        </button>
        <span className="ml-1 text-sm font-semibold tabular-nums text-white/80">
          {p.adding ?? (p.pages.length ? `${p.index + 1} / ${p.pages.length}` : 'Image to PDF')}
        </span>
        {page && (
          <>
            <button onClick={p.onRemove} aria-label="Remove page" className="ml-auto w-12 h-12 grid place-items-center rounded-full active:bg-white/10">
              <Trash2 className="w-5 h-5" />
            </button>
            <button onClick={p.onAddPage} className="h-12 px-3 text-sm font-bold tracking-wide rounded-xl active:bg-white/10">ADD PAGE</button>
          </>
        )}
      </header>

      <div
        className="relative flex-1 min-h-0 grid place-items-center bg-[#17181d] overflow-hidden touch-pan-y select-none"
        onPointerDown={(e) => { if (p.pages.length > 1) swipe.current = { x: e.clientX, y: e.clientY }; }}
        onPointerMove={(e) => { if (swipe.current) setShift(e.clientX - swipe.current.x); }}
        onPointerUp={endSwipe}
        onPointerCancel={endSwipe}
        onPointerLeave={endSwipe}
      >
        {page ? (
          <img
            src={page.editedUrl}
            alt={`Page ${p.index + 1}`}
            draggable={false}
            className="absolute inset-0 w-full h-full object-contain p-2 pointer-events-none"
            style={{ transform: `translateX(${shift}px)`, transition: shift ? 'none' : 'transform 160ms ease-out' }}
          />
        ) : p.adding ? (
          <Loader2 className="w-8 h-8 animate-spin text-white/60" />
        ) : (
          <button onClick={p.onPickPhotos} className="flex flex-col items-center gap-3 p-8 text-sm font-semibold">
            <span className="w-16 h-16 rounded-2xl bg-white/10 grid place-items-center"><Images className="w-7 h-7" /></span>
            Choose photos
          </button>
        )}
        {p.pages.length > 1 && p.pages.length <= 12 && (
          <div aria-hidden="true" className="absolute bottom-2 flex gap-1.5">
            {p.pages.map((x, i) => <i key={x.id} className={`w-1.5 h-1.5 rounded-full ${i === p.index ? 'bg-blue-500' : 'bg-white/40'}`} />)}
          </div>
        )}
      </div>

      {page && (
        <>
          {adjusting ? (
            <div className="shrink-0 max-h-[34dvh] overflow-y-auto px-5 pt-3 pb-1">
              <AdjustSliders adjust={page.adjust} onAdjust={(adjust: ImageAdjustments) => p.onEdit({ adjust })} />
            </div>
          ) : (
            <div ref={stripRef} role="group" aria-label="Filters" className="shrink-0 flex gap-3 overflow-x-auto no-scrollbar px-4 pt-4 pb-1">
              {SCAN_FILTERS.map(({ id, label }) => {
                const on = page.filter === id;
                return (
                  <button key={id} onClick={() => p.onEdit({ filter: id })} aria-pressed={on} aria-label={label} className="w-[68px] shrink-0 text-center">
                    <span className={`relative block w-[68px] h-[68px] rounded-xl overflow-hidden bg-white/10 ${on ? 'ring-2 ring-blue-500' : ''}`}>
                      {thumbs[id] && <img src={thumbs[id]} alt="" className="w-full h-full object-cover" />}
                      {on && (
                        <span className="absolute inset-0 bg-black/35 grid place-items-center">
                          <span className="w-7 h-7 rounded-full bg-white text-blue-600 grid place-items-center"><Check className="w-4 h-4" strokeWidth={3} /></span>
                        </span>
                      )}
                    </span>
                    <span className={`block mt-1.5 text-[11px] leading-tight ${on ? 'font-bold' : 'text-white/75'}`}>{label}</span>
                  </button>
                );
              })}
            </div>
          )}
          {p.pages.length > 1 && (
            <button onClick={p.onApplyAll} className="shrink-0 self-center mt-1 h-9 px-4 rounded-full text-xs font-semibold text-blue-400 active:bg-white/10">
              Apply to all pages
            </button>
          )}
          <footer className="shrink-0 flex items-center justify-between px-4 pt-3" style={{ paddingBottom: 'calc(1.25rem + var(--sab))' }}>
            <button onClick={p.onCrop} className={tool}><Crop className="w-6 h-6" /> Borders</button>
            <button onClick={() => p.onEdit({ rotation: ((page.rotation + 90) % 360) as ScannedPage['rotation'] })} className={tool}>
              <RotateCw className="w-6 h-6" /> Rotate
            </button>
            <button onClick={() => setAdjusting((v) => !v)} aria-pressed={adjusting} className={`${tool} ${adjusting || !isNeutral(page.adjust) ? 'text-blue-400' : ''}`}>
              <SlidersHorizontal className="w-6 h-6" /> Adjust
            </button>
            <button
              onClick={p.onDone} disabled={p.adding !== null} aria-label="Done editing"
              className="w-16 h-14 rounded-xl bg-blue-600 grid place-items-center active:bg-blue-700 disabled:opacity-50"
            >
              <Check className="w-7 h-7" />
            </button>
          </footer>
        </>
      )}
    </>
  );
};
