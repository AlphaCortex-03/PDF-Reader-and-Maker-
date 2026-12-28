import React, { useState } from 'react';
import {
  Copy,
  Download,
  FolderInput,
  Lock,
  MoreVertical,
  Pencil,
  Share2,
  Shrink,
  Trash2,
} from 'lucide-react';
import type { PdfDocument } from '../types';
import { useApp } from '../context/AppContext';
import { useBack } from '../utils/backStack';
import { formatBytes, formatRelativeTime } from '../utils/format';
import { AppIcon, SquircleIcon } from './SquircleIcon';

export const DocumentRow: React.FC<{
  doc: PdfDocument;
  selectable?: boolean;
  selected?: boolean;
  onToggleSelect?: () => void;
}> = ({ doc, selectable = false, selected = false, onToggleSelect }) => {
  const {
    folders,
    personalUnlocked,
    openReader,
    toggleFavorite,
    openTool,
    moveDocument,
    shareDocument,
    saveCopyToDevice,
    softDeleteDocuments,
  } = useApp();

  const [starAnim, setStarAnim] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [moveOpen, setMoveOpen] = useState(false);

  useBack(menuOpen, () => { setMenuOpen(false); setMoveOpen(false); });

  const availableFolders = folders.filter(
    (f) => f.type !== 'personal' || personalUnlocked,
  );

  return (
    <div className="relative">
      <div
        role="button"
        tabIndex={0}
        onClick={() => {
          if (selectable && onToggleSelect) {
            onToggleSelect();
          } else {
            openReader(doc.id);
          }
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            if (selectable && onToggleSelect) onToggleSelect();
            else openReader(doc.id);
          }
        }}
        className={`w-full flex items-center gap-3 p-3 rounded-[18px] gl cursor-pointer tactile hover-lift min-h-[64px] ${
          selected ? 'ring-2 ring-[var(--pr)]' : ''
        }`}
      >
        {selectable && (
          <input
            type="checkbox"
            checked={selected}
            onChange={() => onToggleSelect?.()}
            onClick={(e) => e.stopPropagation()}
            aria-label={`Select ${doc.name}`}
            className="w-4 h-4 accent-[var(--pr)] shrink-0"
          />
        )}

        {doc.thumbnailDataUrl ? (
          <div className="w-[42px] h-[52px] rounded-xl overflow-hidden border border-[var(--bd)] bg-white shrink-0 shadow-sm">
            <img
              src={doc.thumbnailDataUrl}
              alt=""
              className="w-full h-full object-cover"
            />
          </div>
        ) : (
          <SquircleIcon icon="doc" color="rose" size={42} />
        )}

        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <b className="block text-[13.5px] font-bold truncate">{doc.name}</b>
            {doc.isPasswordProtected && (
              <Lock className="w-3.5 h-3.5 text-[var(--pr)] shrink-0" />
            )}
          </div>
          <small className="block text-[11.5px] text-[var(--mut)] tabular-nums truncate">
            {doc.pages} {doc.pages === 1 ? 'page' : 'pages'} · {formatBytes(doc.sizeBytes)} ·{' '}
            {formatRelativeTime(doc.modifiedAt)}
          </small>
        </div>

        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            setStarAnim(true);
            toggleFavorite(doc.id);
            setTimeout(() => setStarAnim(false), 420);
          }}
          aria-label={doc.favorite ? 'Remove from favorites' : 'Add to favorites'}
          className={`w-10 h-10 rounded-xl grid place-items-center shrink-0 transition-colors ${
            doc.favorite ? 'text-amber-500' : 'text-[var(--mut)]'
          } ${starAnim ? 'star-pop' : ''}`}
        >
          <AppIcon name="star" className="w-[18px] h-[18px]" filled={doc.favorite} />
        </button>

        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            setMenuOpen((v) => !v);
          }}
          aria-label={`More actions for ${doc.name}`}
          className="w-10 h-10 rounded-xl grid place-items-center text-[var(--mut)] hover:text-[var(--ink)] shrink-0"
        >
          <MoreVertical className="w-4 h-4" />
        </button>
      </div>

      {/* Overflow Action Menu */}
      {menuOpen && (
        <>
          <div
            className="fixed inset-0 z-40"
            onClick={() => {
              setMenuOpen(false);
              setMoveOpen(false);
            }}
          />
          <div className="absolute right-2 top-14 z-50 w-52 rounded-2xl bg-[var(--sf)] border border-[var(--bd)] shadow-2xl p-1.5 space-y-0.5 text-xs font-semibold">
            {!moveOpen ? (
              <>
                <button
                  onClick={() => {
                    setMenuOpen(false);
                    openTool('Rename', doc.id);
                  }}
                  className="w-full flex items-center gap-2.5 px-3 py-2.5 rounded-xl hover:bg-[var(--sf2)] text-left"
                >
                  <Pencil className="w-4 h-4 text-[var(--mut)]" /> Rename
                </button>
                <button
                  onClick={() => setMoveOpen(true)}
                  className="w-full flex items-center gap-2.5 px-3 py-2.5 rounded-xl hover:bg-[var(--sf2)] text-left"
                >
                  <FolderInput className="w-4 h-4 text-[var(--mut)]" /> Move / Copy
                </button>
                <button
                  onClick={() => {
                    setMenuOpen(false);
                    openTool('Compress', doc.id);
                  }}
                  className="w-full flex items-center gap-2.5 px-3 py-2.5 rounded-xl hover:bg-[var(--sf2)] text-left"
                >
                  <Shrink className="w-4 h-4 text-[var(--mut)]" /> Compress
                </button>
                <button
                  onClick={() => {
                    setMenuOpen(false);
                    shareDocument(doc);
                  }}
                  className="w-full flex items-center gap-2.5 px-3 py-2.5 rounded-xl hover:bg-[var(--sf2)] text-left"
                >
                  <Share2 className="w-4 h-4 text-[var(--mut)]" /> Share
                </button>
                <button
                  onClick={() => {
                    setMenuOpen(false);
                    saveCopyToDevice(doc);
                  }}
                  className="w-full flex items-center gap-2.5 px-3 py-2.5 rounded-xl hover:bg-[var(--sf2)] text-left"
                >
                  <Download className="w-4 h-4 text-[var(--mut)]" /> Save a copy
                </button>
                <button
                  onClick={() => {
                    setMenuOpen(false);
                    softDeleteDocuments([doc.id]);
                  }}
                  className="w-full flex items-center gap-2.5 px-3 py-2.5 rounded-xl hover:bg-rose-500/10 text-rose-600 dark:text-rose-400 text-left"
                >
                  <Trash2 className="w-4 h-4" /> Delete
                </button>
              </>
            ) : (
              <div className="p-1 space-y-1">
                <div className="px-2 py-1 text-[11px] font-bold text-[var(--mut)]">
                  Move or copy to...
                </div>
                {availableFolders.map((f) => (
                  <div key={f.id} className="flex items-center gap-1">
                    <button
                      onClick={() => {
                        moveDocument(doc.id, f.id, false);
                        setMenuOpen(false);
                        setMoveOpen(false);
                      }}
                      className="flex-1 px-2.5 py-2 rounded-lg hover:bg-[var(--sf2)] text-left truncate"
                    >
                      Move: {f.name}
                    </button>
                    <button
                      onClick={() => {
                        moveDocument(doc.id, f.id, true);
                        setMenuOpen(false);
                        setMoveOpen(false);
                      }}
                      aria-label={`Copy to ${f.name}`}
                      className="p-2 rounded-lg hover:bg-[var(--sf2)]"
                    >
                      <Copy className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
};
