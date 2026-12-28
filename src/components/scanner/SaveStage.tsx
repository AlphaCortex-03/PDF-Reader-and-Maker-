import React, { useState } from 'react';
import { ArrowLeft, ArrowRight, Check, ChevronLeft, Plus, X } from 'lucide-react';
import { COMPRESSION_PROFILES, PROFILE_IDS } from '../../constants/tools';
import type { CompressionProfile, Folder, ScannedPage } from '../../types';
import { formatBytes } from '../../utils/format';

export interface SaveOptions {
  fileName: string;
  compression: CompressionProfile;
  pageSize: 'a4' | 'letter' | 'fit';
  orientation: 'auto' | 'portrait' | 'landscape';
  useMargins: boolean;
  folderId: string;
  rememberFolder: boolean;
}

export const SaveStage: React.FC<{
  pages: ScannedPage[];
  options: SaveOptions;
  onOptions: (patch: Partial<SaveOptions>) => void;
  folders: Folder[];
  estimatedBytes: number;
  progress: { current: number; total: number } | null;
  saving: boolean;
  onMove: (from: number, to: number) => void;
  onRemove: (index: number) => void;
  onOpenPage: (index: number) => void;
  onAddPage: () => void;
  onSave: () => void;
  onBack: () => void;
}> = (p) => {
  const [selected, setSelected] = useState<number | null>(null);
  const v = p.options, set = p.onOptions;
  const move = (to: number) => { p.onMove(selected!, to); setSelected(to); };

  return (
    <>
      <header className="flex items-center gap-1 px-2 h-14 shrink-0">
        <button onClick={p.onBack} aria-label="Back" className="w-12 h-12 grid place-items-center rounded-full active:bg-[var(--sf2)]">
          <ChevronLeft className="w-6 h-6" />
        </button>
        <h1 className="text-[17px] font-extrabold">Save PDF</h1>
        <span className="ml-auto pr-3 text-xs text-[var(--mut)] tabular-nums">{p.pages.length} page(s)</span>
      </header>

      <div className="flex-1 min-h-0 overflow-y-auto px-4 pb-4">
        <div className="max-w-xl mx-auto space-y-4">
          <section aria-label="Pages">
            <div className="flex gap-2.5 overflow-x-auto no-scrollbar py-1">
              {p.pages.map((page, i) => (
                <button
                  key={page.id}
                  onClick={() => (selected === i ? p.onOpenPage(i) : setSelected(i))}
                  aria-label={`Page ${i + 1}`}
                  aria-pressed={selected === i}
                  className={`relative w-[72px] h-[96px] rounded-xl overflow-hidden shrink-0 bg-white border-2 ${selected === i ? 'border-[var(--pr)]' : 'border-[var(--bd)]'}`}
                >
                  <img src={page.editedUrl} alt="" loading="lazy" className="w-full h-full object-cover" />
                  <span className="absolute bottom-1 right-1 px-1.5 rounded bg-black/70 text-white text-[10px] font-bold tabular-nums">{i + 1}</span>
                </button>
              ))}
              <button onClick={p.onAddPage} aria-label="Add page" className="w-[72px] h-[96px] rounded-xl border-2 border-dashed border-[var(--bd)] grid place-items-center text-[var(--mut)] shrink-0">
                <Plus className="w-6 h-6" />
              </button>
            </div>
            {selected !== null && p.pages[selected] ? (
              <div className="flex gap-2 mt-2">
                <button onClick={() => move(selected - 1)} disabled={selected === 0} className="h-10 px-3 rounded-xl bg-[var(--sf2)] text-xs font-bold flex items-center gap-1.5 disabled:opacity-40">
                  <ArrowLeft className="w-4 h-4" /> Move left
                </button>
                <button onClick={() => move(selected + 1)} disabled={selected >= p.pages.length - 1} className="h-10 px-3 rounded-xl bg-[var(--sf2)] text-xs font-bold flex items-center gap-1.5 disabled:opacity-40">
                  Move right <ArrowRight className="w-4 h-4" />
                </button>
                <button onClick={() => { p.onRemove(selected); setSelected(null); }} className="ml-auto h-10 px-3 rounded-xl bg-rose-500/10 text-rose-600 dark:text-rose-400 text-xs font-bold flex items-center gap-1.5">
                  <X className="w-4 h-4" /> Remove
                </button>
              </div>
            ) : p.pages.length > 1 && (
              <p className="mt-1 text-[11px] text-[var(--mut)]">Tap a page to move or remove it.</p>
            )}
          </section>

          <div className="p-4 rounded-[22px] gl space-y-4">
        <div>
          <label className="block text-xs font-bold text-[var(--mut)] mb-1">
            File name
          </label>
          <input
            type="text"
            value={v.fileName}
            onChange={(e) => set({ fileName: e.target.value })}
            className="w-full px-3.5 py-2.5 rounded-xl bg-[var(--bg)] border border-[var(--bd)] text-sm font-semibold"
          />
        </div>

        {/* Compression Profile */}
        <div>
          <div className="flex items-center justify-between mb-2">
            <span className="text-xs font-bold">Quality</span>
            <span className="text-xs text-[var(--mut)] tabular-nums">
              Est. {formatBytes(p.estimatedBytes)}
            </span>
          </div>
          <div className="grid grid-cols-4 gap-1.5">
            {PROFILE_IDS.map((prof) => {
              const info = COMPRESSION_PROFILES[prof];
              const active = v.compression === prof;
              return (
                <button
                  key={prof}
                  onClick={() => set({ compression: prof })}
                  className={`px-1 py-2.5 rounded-2xl border text-center transition-colors min-h-[60px] ${
                    active
                      ? 'border-[var(--pr)] bg-[var(--pr)]/10'
                      : 'border-[var(--bd)] bg-[var(--sf)]'
                  }`}
                >
                  <b className="block text-[13px]">{info.label}</b>
                  <small className="block text-[10.5px] text-[var(--mut)]">
                    {info.dpiLabel}
                  </small>
                </button>
              );
            })}
          </div>
        </div>

        {/* Page Size & Orientation (PRD M-09) */}
        <div className="grid grid-cols-2 gap-2">
          <div>
            <label className="block text-xs font-bold text-[var(--mut)] mb-1">
              Page size
            </label>
            <select
              value={v.pageSize}
              onChange={(e) => set({ pageSize: e.target.value as SaveOptions['pageSize'] })}
              className="w-full px-3 py-2 rounded-xl bg-[var(--bg)] border border-[var(--bd)] text-xs font-semibold min-h-[40px]"
            >
              <option value="a4">A4</option>
              <option value="letter">Letter</option>
              <option value="fit">Fit to image</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-bold text-[var(--mut)] mb-1">
              Orientation
            </label>
            <select
              value={v.orientation}
              onChange={(e) =>
                set({ orientation: e.target.value as SaveOptions['orientation'] })
              }
              disabled={v.pageSize === 'fit'}
              className="w-full px-3 py-2 rounded-xl bg-[var(--bg)] border border-[var(--bd)] text-xs font-semibold min-h-[40px] disabled:opacity-50"
            >
              <option value="auto">Auto</option>
              <option value="portrait">Portrait</option>
              <option value="landscape">Landscape</option>
            </select>
          </div>
        </div>

        <label className="flex items-center justify-between text-xs font-semibold cursor-pointer">
          <span>Page margins</span>
          <input
            type="checkbox"
            checked={v.useMargins}
            onChange={(e) => set({ useMargins: e.target.checked })}
            className="w-4 h-4 accent-[var(--pr)]"
          />
        </label>

        {/* Save Destination */}
        <div>
          <label className="block text-xs font-bold text-[var(--mut)] mb-1">
            Save to folder
          </label>
          <select
            value={v.folderId}
            onChange={(e) => set({ folderId: e.target.value })}
            className="w-full px-3 py-2.5 rounded-xl bg-[var(--bg)] border border-[var(--bd)] text-xs font-semibold min-h-[42px]"
          >
            {p.folders.map((f) => (
              <option key={f.id} value={f.id}>
                {f.name}
              </option>
            ))}
          </select>
          <label className="flex items-center gap-2 mt-2 text-xs text-[var(--mut)] cursor-pointer">
            <input
              type="checkbox"
              checked={v.rememberFolder}
              onChange={(e) => set({ rememberFolder: e.target.checked })}
              className="w-4 h-4 accent-[var(--pr)]"
            />
            Remember my choice
          </label>
        </div>

          </div>
        </div>
      </div>

      <footer className="shrink-0 px-4 pt-3 border-t border-[var(--bd)] bg-[var(--sf)]" style={{ paddingBottom: 'calc(1rem + var(--sab))' }}>
        <div className="max-w-xl mx-auto space-y-2">
          {p.saving && p.progress && (
            <div className="h-1.5 rounded-full bg-[var(--sf2)] overflow-hidden">
              <div className="h-full bg-[var(--pr)] transition-all" style={{ width: `${(p.progress.current / p.progress.total) * 100}%` }} />
            </div>
          )}
          <button
            onClick={p.onSave}
            disabled={!p.pages.length || p.saving}
            className="w-full h-13 min-h-[52px] rounded-2xl text-white font-extrabold text-[15px] flex items-center justify-center gap-2 disabled:opacity-60 tactile"
            style={{ background: 'var(--fab)' }}
          >
            <Check className="w-5 h-5" />
            {p.saving ? `Creating page ${p.progress?.current ?? 1} of ${p.pages.length}...` : 'Save PDF'}
          </button>
        </div>
      </footer>
    </>
  );
};
