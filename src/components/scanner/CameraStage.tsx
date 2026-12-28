import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowLeft, ChevronRight, CreditCard, Grid2x2, Images, Loader2, MoreVertical, ScanLine, Zap, ZapOff } from 'lucide-react';
import type { CropQuad, ScannedPage } from '../../types';
import { canvasToBlob, DETECT_PX, newCanvas, releaseCanvas } from '../../services/imaging';
import { findPage } from '../../services/imaging/client';
import { useBack } from '../../utils/backStack';

const CORNERS = ['tl', 'tr', 'br', 'bl'] as const;

/** How far the furthest corner moved, as a fraction of the picture. */
const quadShift = (a: CropQuad, b: CropQuad) =>
  Math.max(...CORNERS.map((k) => Math.hypot(a[k].x - b[k].x, a[k].y - b[k].y)));

/** Part of the way from the outline on screen to the new one, so it glides instead of jumping. */
const glide = (from: CropQuad, to: CropQuad): CropQuad => {
  const mix = (k: (typeof CORNERS)[number]) => ({
    x: from[k].x + (to[k].x - from[k].x) * 0.6, y: from[k].y + (to[k].y - from[k].y) * 0.6,
  });
  return { tl: mix('tl'), tr: mix('tr'), br: mix('br'), bl: mix('bl') };
};

export const CameraStage: React.FC<{
  pages: ScannedPage[];
  busy: boolean;
  idCardMode: boolean;
  idFrontTaken: boolean;
  autoCapture: boolean;
  onAutoCapture: (on: boolean) => void;
  onIdCard: (on: boolean) => void;
  onPhoto: (photo: Blob) => Promise<void>;
  onError: (e: unknown) => void;
  onPickPhotos: () => void;
  onPhoneCamera: () => void;
  onReview: (index: number) => void;
  onBack: () => void;
}> = (p) => {
  const [active, setActive] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [torch, setTorch] = useState<boolean | null>(null); // null: this camera has no light
  const [grid, setGrid] = useState(false);
  const [menu, setMenu] = useState(false);
  const [taking, setTaking] = useState(false);
  const [waitNext, setWaitNext] = useState(false); // this page is done; waiting for another
  const [flash, setFlash] = useState(0);
  const [live, setLive] = useState<{ quad: CropQuad; w: number; h: number } | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const busyRef = useRef(false);
  useBack(menu, () => setMenu(false));

  // The camera runs only while this screen is showing.
  useEffect(() => {
    let closed = false;
    (async () => {
      if (!navigator.mediaDevices?.getUserMedia) {
        setError('The live camera is not available here.');
        return;
      }
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          // 4:3 is the shape of the sensor itself, so nothing is cut off.
          video: { facingMode: { ideal: 'environment' }, width: { ideal: 4096 }, height: { ideal: 3072 } },
          audio: false,
        });
        if (closed) { stream.getTracks().forEach((t) => t.stop()); return; }
        streamRef.current = stream;
        videoRef.current!.srcObject = stream;
        await videoRef.current!.play();
        const caps = stream.getVideoTracks()[0]?.getCapabilities?.() as { torch?: boolean } | undefined;
        if (closed) return;
        setTorch(caps?.torch ? false : null);
        setActive(true);
      } catch {
        if (!closed) setError('Camera permission was denied or no camera was found.');
      }
    })();
    return () => {
      closed = true;
      streamRef.current?.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    };
  }, []);

  const grabPhoto = async (): Promise<Blob> => {
    const video = videoRef.current!;
    const track = streamRef.current?.getVideoTracks()[0];
    type Capture = new (t: MediaStreamTrack) => { takePhoto: () => Promise<Blob> };
    const ImageCaptureApi = (window as unknown as { ImageCapture?: Capture }).ImageCapture;
    if (ImageCaptureApi && track) {
      // A real still uses the full sensor, which is far sharper than a video frame.
      try {
        const photo = await Promise.race([
          new ImageCaptureApi(track).takePhoto(),
          new Promise<never>((_, rej) => setTimeout(() => rej(new Error('timeout')), 5000)),
        ]);
        const bmp = await createImageBitmap(photo);
        const better = bmp.width * bmp.height >= video.videoWidth * video.videoHeight;
        bmp.close();
        if (better) return photo;
      } catch {
        // Fall through to the video frame.
      }
    }
    const [canvas, ctx] = newCanvas(video.videoWidth, video.videoHeight);
    ctx.drawImage(video, 0, 0);
    const blob = await canvasToBlob(canvas, 'image/jpeg', 0.96);
    releaseCanvas(canvas);
    return blob;
  };

  const capture = async () => {
    if (!active) { p.onPhoneCamera(); return; }
    if (busyRef.current) return;
    busyRef.current = true;
    setTaking(true);
    setFlash((n) => n + 1);
    try {
      await p.onPhoto(await grabPhoto());
    } catch (e) {
      p.onError(e);
    } finally {
      busyRef.current = false;
      setTaking(false);
    }
  };
  const captureRef = useRef(capture);
  captureRef.current = capture;

  // Outline the page live. With auto-capture on, take the photo once it has been steady for about a second.
  const { autoCapture } = p;
  useEffect(() => {
    if (!active) return;
    let stopped = false;
    let last: CropQuad | null = null, steadySince = 0, lost = 0;
    let taken: CropQuad | null = null;
    let timer = 0;
    const look = async () => {
      const v = videoRef.current;
      if (v?.videoWidth && !busyRef.current && !document.hidden) {
        try {
          const k = (DETECT_PX * 2) / Math.max(v.videoWidth, v.videoHeight);
          const frame = await createImageBitmap(v, {
            resizeWidth: Math.round(v.videoWidth * k), resizeHeight: Math.round(v.videoHeight * k),
          });
          const quad = await findPage(frame);
          if (stopped) return;
          const now = performance.now();
          if (quad) {
            lost = 0;
            setLive((s) => ({ quad: s && quadShift(s.quad, quad) < 0.25 ? glide(s.quad, quad) : quad, w: v.videoWidth, h: v.videoHeight }));
            if (!last || quadShift(quad, last) > 0.025) steadySince = now;
            last = quad;
          } else if (++lost >= 3) { // One missed frame is not a lost page.
            last = null;
            setLive(null);
          }
          // After a photo, wait until the page is moved or swapped before taking another.
          if (taken && (!last || quadShift(last, taken) > 0.12)) { taken = null; setWaitNext(false); }
          if (autoCapture && last && !taken && now - steadySince > 1100) {
            taken = last;
            setWaitNext(true);
            captureRef.current();
          }
        } catch {
          // A frame that could not be read; the next one will do.
        }
      }
      if (!stopped) timer = window.setTimeout(look, 90);
    };
    setWaitNext(false);
    look();
    return () => { stopped = true; window.clearTimeout(timer); };
  }, [active, autoCapture]);

  const toggleTorch = async () => {
    try {
      await streamRef.current?.getVideoTracks()[0]
        .applyConstraints({ advanced: [{ torch: !torch } as MediaTrackConstraintSet] });
      setTorch(!torch);
    } catch (e) {
      p.onError(e);
    }
  };

  const hint = p.idCardMode
    ? p.idFrontTaken ? 'Now the back of the card' : 'Front of the card'
    : autoCapture && active ? (waitNext ? 'Page taken. Show the next one' : live ? 'Hold steady' : 'Point at a page') : null;
  const lastPage = p.pages[p.pages.length - 1];
  const blocked = taking || p.busy;
  const top = 'w-12 h-12 grid place-items-center rounded-full active:bg-white/10';
  const setVideo = useCallback((v: HTMLVideoElement | null) => { videoRef.current = v; }, []);

  return (
    <>
      <header className="flex items-center justify-between px-2 h-14 shrink-0">
        <button onClick={p.onBack} aria-label="Back" className={top}><ArrowLeft className="w-6 h-6" /></button>
        <div className="flex items-center gap-1">
          {torch !== null && (
            <button onClick={toggleTorch} aria-label="Flash light" aria-pressed={torch} className={`${top} ${torch ? 'text-amber-300' : ''}`}>
              {torch ? <Zap className="w-6 h-6" fill="currentColor" /> : <ZapOff className="w-6 h-6" />}
            </button>
          )}
          <button onClick={() => setGrid((v) => !v)} aria-label="Grid" aria-pressed={grid} className={`${top} ${grid ? '' : 'text-white/55'}`}>
            <Grid2x2 className="w-6 h-6" />
          </button>
          <button
            onClick={() => p.onAutoCapture(!autoCapture)}
            aria-label="Auto capture"
            aria-pressed={autoCapture}
            className={`h-8 px-3 rounded-full text-xs font-bold ${autoCapture ? 'bg-white text-[#1e1f25]' : 'border border-white/40 text-white/70'}`}
          >
            Auto
          </button>
        </div>
        <button onClick={() => setMenu(true)} aria-label="More options" className={top}><MoreVertical className="w-6 h-6" /></button>
      </header>

      <div className="relative flex-1 min-h-0 bg-black grid place-items-center overflow-hidden">
        <video ref={setVideo} playsInline muted className={`absolute inset-0 w-full h-full object-contain ${active ? '' : 'invisible'}`} />
        {!active && (
          <div className="text-center px-8 max-w-xs">
            {error ? <ScanLine className="w-9 h-9 mx-auto text-white/60" /> : <Loader2 className="w-8 h-8 mx-auto animate-spin text-white/60" />}
            {error && <p className="mt-3 text-sm font-semibold">{error}</p>}
            {error && <p className="mt-1 text-xs text-white/60">Tap the round button to use your phone's camera app.</p>}
          </div>
        )}
        {live && !taking && (
          <svg viewBox={`0 0 ${live.w} ${live.h}`} data-live-page className="absolute inset-0 w-full h-full pointer-events-none">
            <polygon
              points={CORNERS.map((k) => `${live.quad[k].x * live.w},${live.quad[k].y * live.h}`).join(' ')}
              fill="rgba(59,130,246,0.18)" stroke="#3b82f6" strokeWidth="3" strokeLinejoin="round" vectorEffect="non-scaling-stroke"
            />
          </svg>
        )}
        {grid && (
          <div aria-hidden="true" className="absolute inset-0 pointer-events-none">
            {[33.33, 66.66].map((v) => (
              <React.Fragment key={v}>
                <i className="absolute inset-y-0 w-px bg-white/35" style={{ left: `${v}%` }} />
                <i className="absolute inset-x-0 h-px bg-white/35" style={{ top: `${v}%` }} />
              </React.Fragment>
            ))}
          </div>
        )}
        {flash > 0 && <div key={flash} aria-hidden="true" className="absolute inset-0 bg-white pointer-events-none shutter-flash" />}
        {hint && (
          <span className="absolute bottom-4 px-3.5 py-1.5 rounded-full bg-black/60 text-xs font-semibold">{hint}</span>
        )}
      </div>

      <footer className="shrink-0 grid grid-cols-3 items-center px-6 py-6" style={{ paddingBottom: 'calc(1.5rem + var(--sab))' }}>
        <div className="justify-self-start">
          {lastPage ? (
            <button onClick={() => p.onReview(p.pages.length - 1)} aria-label={`Review ${p.pages.length} page(s)`} className="relative block">
              <img src={lastPage.editedUrl} alt="" className="w-14 h-14 rounded-lg object-cover border-2 border-white/70" />
              <span className="absolute -top-2.5 -right-2.5 min-w-6 h-6 px-1.5 rounded-full bg-blue-600 text-xs font-bold grid place-items-center tabular-nums">
                {p.pages.length}
              </span>
            </button>
          ) : (
            <button onClick={p.onPickPhotos} aria-label="Choose photos" className="w-14 h-14 rounded-lg bg-white/10 grid place-items-center active:bg-white/20">
              <Images className="w-6 h-6" />
            </button>
          )}
        </div>
        <button
          onClick={capture}
          disabled={blocked}
          aria-label="Take photo"
          className="justify-self-center w-[78px] h-[78px] rounded-full border-[6px] border-white/30 bg-white bg-clip-padding grid place-items-center active:scale-95 transition-transform"
        >
          {blocked && <Loader2 className="w-7 h-7 animate-spin text-[#1e1f25]" />}
        </button>
        {p.pages.length > 0 && (
          <button
            onClick={() => p.onReview(0)}
            disabled={blocked}
            aria-label="Next"
            className="justify-self-end w-14 h-14 rounded-full bg-blue-600 grid place-items-center active:bg-blue-700 disabled:opacity-50"
          >
            <ChevronRight className="w-7 h-7" />
          </button>
        )}
      </footer>

      {menu && (
        <div className="absolute inset-0 z-20 bg-black/50 flex items-end" onClick={() => setMenu(false)}>
          <div className="w-full bg-[#2a2b33] rounded-t-3xl p-3" style={{ paddingBottom: 'calc(0.75rem + var(--sab))' }}>
            <button onClick={p.onPickPhotos} className="w-full flex items-center gap-4 px-4 h-14 rounded-xl active:bg-white/10 text-sm font-semibold">
              <Images className="w-5 h-5" /> Choose photos
            </button>
            <button onClick={() => p.onIdCard(!p.idCardMode)} aria-pressed={p.idCardMode} className="w-full flex items-center gap-4 px-4 h-14 rounded-xl active:bg-white/10 text-sm font-semibold">
              <CreditCard className="w-5 h-5" /> ID card (front and back on one page)
              <span className={`ml-auto text-xs ${p.idCardMode ? 'text-blue-400' : 'text-white/50'}`}>{p.idCardMode ? 'On' : 'Off'}</span>
            </button>
          </div>
        </div>
      )}
    </>
  );
};
