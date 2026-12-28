import React, { useEffect, useRef, useState } from 'react';
import { Check, Eraser, Trash2, X } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { useBack } from '../utils/backStack';

/** Cut away the empty border so the signature lands where it is placed. */
function trimInk(canvas: HTMLCanvasElement): string {
  const { width: w, height: h } = canvas;
  const { data } = canvas.getContext('2d')!.getImageData(0, 0, w, h);
  let x0 = w, y0 = h, x1 = 0, y1 = 0;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++)
      if (data[(y * w + x) * 4 + 3] > 8) {
        x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
      }
  const pad = 8;
  x0 = Math.max(0, x0 - pad); y0 = Math.max(0, y0 - pad); x1 = Math.min(w, x1 + pad); y1 = Math.min(h, y1 + pad);
  const out = document.createElement('canvas');
  out.width = Math.max(1, x1 - x0);
  out.height = Math.max(1, y1 - y0);
  out.getContext('2d')!.drawImage(canvas, -x0, -y0);
  return out.toDataURL('image/png');
}

export const SignaturePadModal: React.FC<{
  open: boolean;
  onClose: () => void;
  onSelectSignature: (dataUrl: string) => void;
}> = ({ open, onClose, onSelectSignature }) => {
  const { signatures, saveSignature, deleteSignature, showToast } = useApp();
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const drawing = useRef(false);
  const [hasInk, setHasInk] = useState(false);
  const [sigName, setSigName] = useState('My Signature');
  const [inkColor, setInkColor] = useState('#0f172a');

  useEffect(() => {
    if (!open || !canvasRef.current) return;
    const canvas = canvasRef.current;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
    }
    setHasInk(false);
  }, [open]);

  useBack(open, onClose);

  if (!open) return null;

  const getCoords = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current!;
    const rect = canvas.getBoundingClientRect();
    return {
      x: ((e.clientX - rect.left) / rect.width) * canvas.width,
      y: ((e.clientY - rect.top) / rect.height) * canvas.height,
    };
  };

  const handleDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    const ctx = canvasRef.current?.getContext('2d');
    if (!ctx) return;
    const { x, y } = getCoords(e);
    ctx.strokeStyle = inkColor;
    ctx.lineWidth = 11;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(x, y);
    drawing.current = true;
    setHasInk(true);
  };

  const handleMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!drawing.current) return;
    const ctx = canvasRef.current?.getContext('2d');
    if (!ctx) return;
    const { x, y } = getCoords(e);
    ctx.lineTo(x, y);
    ctx.stroke();
  };

  const handleUp = () => {
    drawing.current = false;
  };

  const clearCanvas = () => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (canvas && ctx) {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      setHasInk(false);
    }
  };

  const handleUseDrawn = async () => {
    if (!canvasRef.current || !hasInk) return;
    const dataUrl = trimInk(canvasRef.current);
    await saveSignature(sigName, dataUrl);
    showToast('Signature saved locally');
    onSelectSignature(dataUrl);
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-[85] flex items-end md:items-center justify-center bg-[#0a111f]/60 backdrop-blur-sm p-0 md:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Signature pad"
    >
      <div
        className="w-full md:max-w-lg rounded-t-[28px] md:rounded-[28px] bg-[var(--sf)] border border-[var(--bd)] p-5 shadow-2xl space-y-4"
        style={{ paddingBottom: 'calc(1.25rem + var(--sab))' }}
      >
        <div className="flex items-center justify-between">
          <h2 className="text-base font-extrabold">Signature</h2>
          <button
            onClick={onClose}
            aria-label="Close"
            className="w-10 h-10 rounded-xl bg-[var(--sf2)] grid place-items-center"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {signatures.length > 0 && (
          <div>
            <p className="text-xs font-bold text-[var(--mut)] mb-2">Saved signatures</p>
            <div className="flex gap-2 overflow-x-auto no-scrollbar pb-1">
              {signatures.map((sig) => (
                <div
                  key={sig.id}
                  className="relative shrink-0 rounded-2xl border border-[var(--bd)] bg-white p-2 flex items-center gap-2"
                >
                  <button
                    onClick={() => {
                      onSelectSignature(sig.dataUrl);
                      onClose();
                    }}
                    className="h-12 px-2 flex items-center"
                    aria-label={`Use ${sig.name}`}
                  >
                    <img src={sig.dataUrl} alt={sig.name} className="h-10 w-auto object-contain" />
                  </button>
                  <button
                    onClick={() => deleteSignature(sig.id)}
                    aria-label={`Delete ${sig.name}`}
                    className="w-7 h-7 rounded-lg bg-rose-50 text-rose-600 grid place-items-center"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}

        <div>
          <div className="flex items-center justify-between mb-1.5">
            <span className="text-xs font-bold text-[var(--mut)]">Draw new signature</span>
            <div className="flex items-center gap-2">
              {['#0f172a', '#1a73e8', '#047857'].map((col) => (
                <button
                  key={col}
                  type="button"
                  onClick={() => setInkColor(col)}
                  aria-label={`Ink color ${col}`}
                  className={`w-6 h-6 rounded-full border-2 ${
                    inkColor === col ? 'border-[var(--pr)] scale-110' : 'border-transparent'
                  }`}
                  style={{ background: col }}
                />
              ))}
              <button
                type="button"
                onClick={clearCanvas}
                className="px-2.5 py-1 rounded-lg bg-[var(--sf2)] text-xs font-semibold flex items-center gap-1"
              >
                <Eraser className="w-3.5 h-3.5" /> Clear
              </button>
            </div>
          </div>

          <canvas
            ref={canvasRef}
            width={1560}
            height={600}
            onPointerDown={handleDown}
            onPointerMove={handleMove}
            onPointerUp={handleUp}
            onPointerCancel={handleUp}
            className="w-full aspect-[13/5] rounded-2xl bg-white border-2 border-dashed border-slate-300 touch-none cursor-crosshair"
          />
        </div>

        <div className="flex items-center gap-2">
          <input
            type="text"
            value={sigName}
            onChange={(e) => setSigName(e.target.value)}
            placeholder="Signature label"
            className="flex-1 px-3 py-2.5 rounded-xl bg-[var(--bg)] border border-[var(--bd)] text-xs font-semibold min-h-[42px]"
          />
          <button
            onClick={handleUseDrawn}
            disabled={!hasInk}
            className="px-5 py-2.5 rounded-xl text-white font-bold text-xs flex items-center gap-1.5 min-h-[42px] disabled:opacity-45"
            style={{ background: 'var(--fab)' }}
          >
            <Check className="w-4 h-4" />
            Save &amp; Place
          </button>
        </div>
      </div>
    </div>
  );
};
