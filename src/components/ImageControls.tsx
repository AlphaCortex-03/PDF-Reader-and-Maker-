import React, { useState } from 'react';
import { ChevronDown, RotateCcw, SlidersHorizontal } from 'lucide-react';
import type { ImageAdjustments, ScanFilter } from '../types';
import { isNeutral, NEUTRAL_ADJUSTMENTS, SCAN_FILTERS } from '../services/imaging/filters';

const SLIDERS: ReadonlyArray<[keyof ImageAdjustments, string]> = [
  ['brightness', 'Brightness'],
  ['contrast', 'Contrast'],
  ['exposure', 'Exposure'],
  ['highlights', 'Highlights'],
  ['shadows', 'Shadows'],
  ['saturation', 'Saturation'],
  ['warmth', 'Warmth'],
  ['sharpness', 'Sharpness'],
];

/** Brightness, contrast and the rest. Double-tap a slider's name to put it back to zero. */
export const AdjustSliders: React.FC<{ adjust: ImageAdjustments; onAdjust: (a: ImageAdjustments) => void }> = ({ adjust, onAdjust }) => (
  <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-5 gap-y-2.5">
      {SLIDERS.map(([key, label]) => (
        <label key={key} className="block text-xs">
          <span className="flex justify-between font-semibold" onDoubleClick={() => onAdjust({ ...adjust, [key]: 0 })}>
            <span>{label}</span>
            <span className="opacity-70 tabular-nums">
              {adjust[key] > 0 && key !== 'sharpness' ? '+' : ''}
              {adjust[key]}
            </span>
          </span>
          <input
            type="range"
            min={key === 'sharpness' ? 0 : -100}
            max={100}
            value={adjust[key]}
            aria-label={label}
            onChange={(e) => onAdjust({ ...adjust, [key]: Number(e.target.value) })}
            className="w-full h-7 accent-[var(--pr)]"
          />
        </label>
      ))}
  </div>
);

/** Filter chips and adjustment sliders, shared by the scanner and Enhance PDF. */
export const ImageControls: React.FC<{
  filter: ScanFilter;
  adjust: ImageAdjustments;
  onFilter: (f: ScanFilter) => void;
  onAdjust: (a: ImageAdjustments) => void;
  onApplyAll?: () => void;
}> = ({ filter, adjust, onFilter, onAdjust, onApplyAll }) => {
  const [open, setOpen] = useState(false);
  const edited = !isNeutral(adjust);

  return (
    <div className="space-y-2">
      <span className="block text-[11.5px] font-bold text-[var(--mut)] px-0.5">Document Filters</span>
      <div className="flex gap-2 overflow-x-auto no-scrollbar py-1">
        {SCAN_FILTERS.map(({ id, label }) => (
          <button
            key={id}
            type="button"
            aria-pressed={filter === id}
            onClick={() => onFilter(id)}
            className={`px-3.5 py-2 rounded-xl text-xs font-bold whitespace-nowrap min-h-[38px] transition-colors ${
              filter === id
                ? 'bg-[var(--pr)] text-white shadow-sm'
                : 'bg-[var(--sf2)] text-[var(--ink)] hover:bg-[var(--sf2)]/80'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen((v) => !v)}
          className={`px-3 py-2 rounded-xl border text-xs font-bold flex items-center gap-1.5 min-h-[40px] ${
            open || edited ? 'border-[var(--pr)] bg-[var(--pr)]/10' : 'border-[var(--bd)] bg-[var(--sf)]'
          }`}
        >
          <SlidersHorizontal className="w-3.5 h-3.5" /> Adjust
          <ChevronDown className={`w-3.5 h-3.5 transition-transform ${open ? 'rotate-180' : ''}`} />
        </button>
        {edited && (
          <button
            type="button"
            onClick={() => onAdjust(NEUTRAL_ADJUSTMENTS)}
            className="px-3 py-2 rounded-xl bg-[var(--sf2)] text-xs font-bold flex items-center gap-1.5 min-h-[40px]"
          >
            <RotateCcw className="w-3.5 h-3.5" /> Reset
          </button>
        )}
        {onApplyAll && (
          <button
            type="button"
            onClick={onApplyAll}
            className="px-3 py-2 rounded-xl bg-[var(--sf2)] text-xs font-bold min-h-[40px]"
          >
            Apply to all pages
          </button>
        )}
      </div>

      {open && (
        <div className="p-3.5 rounded-2xl bg-[var(--sf)] border border-[var(--bd)]">
          <AdjustSliders adjust={adjust} onAdjust={onAdjust} />
        </div>
      )}
    </div>
  );
};
