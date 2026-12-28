import React, { useRef, useState } from 'react';
import { useApp } from '../context/AppContext';
import { useBack } from '../utils/backStack';
import { SquircleIcon } from './SquircleIcon';

export const CreateSheet: React.FC<{
  onRequestNewFolder: () => void;
}> = ({ onRequestNewFolder }) => {
  const { createSheetOpen, setCreateSheetOpen, openScanner, openTool } = useApp();
  const [dragY, setDragY] = useState(0);
  const startY = useRef<number | null>(null);

  useBack(createSheetOpen, () => setCreateSheetOpen(false));

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest('button')) return;
    startY.current = e.clientY;
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (startY.current === null) return;
    setDragY(Math.max(0, e.clientY - startY.current));
  };

  const handlePointerUp = () => {
    if (startY.current === null) return;
    if (dragY > 80) setCreateSheetOpen(false);
    startY.current = null;
    setDragY(0);
  };

  if (!createSheetOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end md:items-center justify-center bg-[#0a111f]/45 backdrop-blur-sm transition-opacity"
      onClick={(e) => {
        if (e.target === e.currentTarget) setCreateSheetOpen(false);
      }}
      role="dialog"
      aria-modal="true"
      aria-label="Create new"
    >
      <div
        className="w-full md:max-w-md rounded-t-[28px] md:rounded-[28px] bg-[var(--sf)] px-5 pt-3 shadow-2xl border border-[var(--bd)] touch-none"
        style={{
          paddingBottom: 'calc(1.5rem + var(--sab))',
          transform: dragY > 0 ? `translateY(${dragY}px)` : undefined,
          transition: startY.current === null ? 'transform 0.25s cubic-bezier(.32,.72,0,1)' : 'none',
        }}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
      >
        <div className="w-10 h-1 rounded-full bg-[var(--bd)] mx-auto mb-3.5 md:hidden" />
        <h2 className="text-[17px] font-extrabold mb-3 sheet-stagger" style={{ '--k': 0 } as React.CSSProperties}>
          Create new
        </h2>

        <div className="space-y-2.5">
          <button
            onClick={() => openScanner('camera')}
            className="w-full flex items-center gap-3 p-3 rounded-[18px] bg-[var(--bg)] border border-[var(--bd)] text-left tactile hover-lift sheet-stagger min-h-[56px]"
            style={{ '--k': 1 } as React.CSSProperties}
          >
            <SquircleIcon icon="scan" color="indigo" size={42} />
            <div className="min-w-0 flex-1">
              <b className="block text-[13.5px] font-bold">Scan with camera</b>
              <small className="block text-[11.5px] text-[var(--mut)]">
                Batch scan, edge crop, ID card mode
              </small>
            </div>
          </button>

          <button
            onClick={() => openScanner('gallery')}
            className="w-full flex items-center gap-3 p-3 rounded-[18px] bg-[var(--bg)] border border-[var(--bd)] text-left tactile hover-lift sheet-stagger min-h-[56px]"
            style={{ '--k': 2 } as React.CSSProperties}
          >
            <SquircleIcon icon="img" color="blue" size={42} />
            <div className="min-w-0 flex-1">
              <b className="block text-[13.5px] font-bold">Image to PDF</b>
              <small className="block text-[11.5px] text-[var(--mut)]">
                Pick up to 100 photos and reorder
              </small>
            </div>
          </button>

          <button
            onClick={() => openTool('Import PDF')}
            className="w-full flex items-center gap-3 p-3 rounded-[18px] bg-[var(--bg)] border border-[var(--bd)] text-left tactile hover-lift sheet-stagger min-h-[56px]"
            style={{ '--k': 3 } as React.CSSProperties}
          >
            <SquircleIcon icon="import" color="cyan" size={42} />
            <div className="min-w-0 flex-1">
              <b className="block text-[13.5px] font-bold">Open a file</b>
              <small className="block text-[11.5px] text-[var(--mut)]">
                PDF, Word, Excel, PowerPoint or text
              </small>
            </div>
          </button>

          <button
            onClick={() => {
              setCreateSheetOpen(false);
              onRequestNewFolder();
            }}
            className="w-full flex items-center gap-3 p-3 rounded-[18px] bg-[var(--bg)] border border-[var(--bd)] text-left tactile hover-lift sheet-stagger min-h-[56px]"
            style={{ '--k': 4 } as React.CSSProperties}
          >
            <SquircleIcon icon="folder" color="amber" size={42} />
            <div className="min-w-0 flex-1">
              <b className="block text-[13.5px] font-bold">New folder</b>
              <small className="block text-[11.5px] text-[var(--mut)]">
                Organize documents on this device
              </small>
            </div>
          </button>
        </div>

        <button
          onClick={() => setCreateSheetOpen(false)}
          className="w-full mt-3.5 py-3 rounded-[15px] bg-[var(--sf2)] font-bold text-center tactile min-h-[44px] sheet-stagger"
          style={{ '--k': 5 } as React.CSSProperties}
        >
          Close
        </button>
      </div>
    </div>
  );
};
