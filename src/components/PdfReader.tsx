import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Bookmark as BookmarkIcon,
  ChevronLeft,
  ChevronRight,
  Download,
  Highlighter,
  Lock,
  MessageSquarePlus,
  PenTool,
  Printer,
  RotateCw,
  Save,
  Search,
  Share2,
  SlidersHorizontal,
  Underline,
  Volume2,
  VolumeX,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import { useApp } from '../context/AppContext';
import {
  applyAnnotationsToPdfBytes,
  closePdfJsDoc,
  errorText,
  isPasswordError,
  loadPdfJsDoc,
  pageText,
  rotatePdfPages,
} from '../services/pdfEngine';
import { blobBytes, newCanvas, releaseCanvas } from '../services/imaging';
import { printFile, setKeepAwake, speak, stopSpeaking } from '../services/native';
import { boundsOf, pageWords, selectWords, type Rect } from '../services/pdf/words';
import { useBack } from '../utils/backStack';
import { SignaturePadModal } from './SignaturePadModal';

type ReaderMode = 'light' | 'sepia' | 'night';
type ActiveEditTool = 'none' | 'highlight' | 'underline' | 'note' | 'signature';

const MARK_COLORS = {
  highlight: ['#facc15', '#4ade80', '#60a5fa', '#f472b6', '#fb923c'],
  underline: ['#1a73e8', '#dc2626', '#16a34a', '#111827', '#9333ea'],
} as const;
const COLOR_NAMES: Record<string, string> = {
  '#facc15': 'Yellow', '#4ade80': 'Green', '#60a5fa': 'Blue', '#f472b6': 'Pink', '#fb923c': 'Orange',
  '#1a73e8': 'Blue', '#dc2626': 'Red', '#16a34a': 'Green', '#111827': 'Black', '#9333ea': 'Purple',
};

const Mark: React.FC<{ type: 'highlight' | 'underline'; color: string; rects: Rect[] }> = ({ type, color, rects }) => (
  <>
    {rects.map((r, i) => (
      <div
        key={i}
        data-mark={type}
        className="absolute pointer-events-none"
        style={{
          left: `${r.x * 100}%`, top: `${r.y * 100}%`, width: `${r.width * 100}%`, height: `${r.height * 100}%`,
          ...(type === 'highlight' ? { background: `${color}73`, borderRadius: 2 } : { borderBottom: `2.5px solid ${color}` }),
        }}
      />
    ))}
  </>
);

const PdfPageCanvas: React.FC<{
  pdfDoc: PDFDocumentProxy;
  pageNumber: number;
  /** Page width in CSS pixels at 100%. */
  fitWidth: number;
  defaultRatio: number;
  zoom: number;
  mode: ReaderMode;
  brightness: number;
  activeTool: ActiveEditTool;
  markColor: string;
  annotations: Array<{
    id: string;
    page: number;
    type: string;
    text: string;
    color: string;
    rects?: Rect[];
    x: number;
    y: number;
    width: number;
    height: number;
    imageDataUrl?: string;
  }>;
  onPlaceAnnotation: (page: number, x: number, y: number, rects?: Rect[]) => void;
  onDeleteAnnotation: (id: string) => void;
  registerRef: (page: number, el: HTMLDivElement | null) => void;
}> = ({
  pdfDoc,
  pageNumber,
  fitWidth,
  defaultRatio,
  zoom,
  mode,
  brightness,
  activeTool,
  markColor,
  annotations,
  onPlaceAnnotation,
  onDeleteAnnotation,
  registerRef,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const boxRef = useRef<HTMLDivElement | null>(null);
  const [ratio, setRatio] = useState(defaultRatio);
  const [near, setNear] = useState(false);
  const [drag, setDrag] = useState<{ x0: number; y0: number; x1: number; y1: number } | null>(null);
  const width = Math.round(fitWidth * zoom);

  // Only pages close to the screen are drawn, so a 500-page file needs no more memory than a short one.
  useEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const io = new IntersectionObserver(([e]) => setNear(e.isIntersecting), { rootMargin: '900px 0px' });
    io.observe(el);
    return () => io.disconnect();
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    if (!near) {
      canvas.width = canvas.height = 0;
      return;
    }
    let cancelled = false;
    let task: { cancel: () => void; promise: Promise<void> } | null = null;
    (async () => {
      try {
        const page = await pdfDoc.getPage(pageNumber);
        if (cancelled) return;
        const base = page.getViewport({ scale: 1 });
        setRatio(base.width / base.height);
        const sharp = (width / base.width) * Math.max(window.devicePixelRatio || 1, 1.5);
        const scale = Math.min(sharp, Math.sqrt(16_000_000 / (base.width * base.height)));
        const viewport = page.getViewport({ scale });
        // Draw off-screen first, so zooming never flashes a blank page.
        const [buffer, ctx] = newCanvas(viewport.width, viewport.height);
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, buffer.width, buffer.height);
        const t = page.render({ canvasContext: ctx, viewport, canvas: buffer });
        task = t;
        await t.promise;
        if (!cancelled) {
          canvas.width = buffer.width;
          canvas.height = buffer.height;
          canvas.getContext('2d')?.drawImage(buffer, 0, 0);
        }
        releaseCanvas(buffer);
      } catch {
        // cancelled or unmounted
      }
    })();
    return () => {
      cancelled = true;
      task?.cancel();
    };
  }, [pdfDoc, pageNumber, width, near]);

  const point = (e: React.PointerEvent) => {
    const r = boxRef.current!.getBoundingClientRect();
    return {
      x: Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)),
      y: Math.max(0, Math.min(1, (e.clientY - r.top) / r.height)),
    };
  };
  const drawable = activeTool === 'highlight' || activeTool === 'underline';

  // Word positions are read only once marking starts, and only for pages near the screen.
  const [words, setWords] = useState<Rect[]>([]);
  useEffect(() => {
    if (!drawable || !near || words.length) return;
    let cancelled = false;
    pageWords(pdfDoc, pageNumber).then((w) => { if (!cancelled) setWords(w); }).catch(() => {});
    return () => { cancelled = true; };
  }, [drawable, near, pdfDoc, pageNumber]);

  /** Follows the text under the finger. On a scanned page without text it is a plain box. */
  const marked = (d: NonNullable<typeof drag>): Rect[] => {
    const lines = selectWords(words, { x: d.x0, y: d.y0 }, { x: d.x1, y: d.y1 });
    if (lines) return lines;
    const width = Math.abs(d.x1 - d.x0);
    if (width < 0.02) return [];
    return [{ x: Math.min(d.x0, d.x1), y: Math.min(d.y0, d.y1), width, height: Math.max(0.018, Math.abs(d.y1 - d.y0)) }];
  };

  const pageAnns = annotations.filter((a) => a.page === pageNumber);

  const filterStyle = useMemo(() => {
    const b = `brightness(${brightness}%)`;
    if (mode === 'sepia') return `${b} sepia(0.32) contrast(0.96)`;
    if (mode === 'night') return `invert(0.88) hue-rotate(180deg) ${b}`;
    return b;
  }, [mode, brightness]);

  return (
    <div
      ref={(el) => { boxRef.current = el; registerRef(pageNumber, el); }}
      data-page={pageNumber}
      className="relative mx-auto rounded-xl overflow-hidden shadow-lg bg-white transition-[filter] duration-200 select-none"
      style={{ width, aspectRatio: ratio, touchAction: drawable ? 'none' : undefined }}
      onPointerDown={(e) => {
        if (!drawable || (e.target as HTMLElement).closest('button')) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        const p = point(e);
        setDrag({ x0: p.x, y0: p.y, x1: p.x, y1: p.y });
      }}
      onPointerMove={(e) => {
        if (!drag) return;
        const p = point(e);
        setDrag({ ...drag, x1: p.x, y1: p.y });
      }}
      onPointerCancel={() => setDrag(null)}
      onPointerUp={() => {
        if (!drag) return;
        setDrag(null);
        const rects = marked(drag);
        if (rects.length) onPlaceAnnotation(pageNumber, rects[0].x, rects[0].y, rects);
      }}
      onClick={(e) => {
        if (activeTool === 'none' || drawable) return;
        const rect = e.currentTarget.getBoundingClientRect();
        const nx = Math.max(0.04, Math.min(0.82, (e.clientX - rect.left) / rect.width));
        const ny = Math.max(0.04, Math.min(0.92, (e.clientY - rect.top) / rect.height));
        onPlaceAnnotation(pageNumber, nx, ny);
      }}
    >
      <canvas
        ref={canvasRef}
        className="block w-full h-full"
        style={{ filter: filterStyle }}
      />

      {drag && drawable && <Mark type={activeTool} color={markColor} rects={marked(drag)} />}

      {/* Rendered Annotation Overlays */}
      {pageAnns.map((ann) => (ann.type === 'highlight' || ann.type === 'underline') && (
        <Mark key={`${ann.id}-mark`} type={ann.type} color={ann.color} rects={ann.rects ?? [ann]} />
      ))}
      {pageAnns.map((ann) => (
        <div
          key={ann.id}
          style={{
            left: `${ann.x * 100}%`,
            top: `${ann.y * 100}%`,
            width: `${ann.width * 100}%`,
            height: `${ann.height * 100}%`,
          }}
          className="absolute group"
        >
          {ann.type === 'note' && (
            <div className="px-2.5 py-1.5 rounded-lg bg-amber-100 text-amber-950 border border-amber-300 text-[11px] font-semibold shadow-sm w-max max-w-[200px]">
              {ann.text}
            </div>
          )}
          {ann.type === 'signature' && ann.imageDataUrl && (
            <img
              src={ann.imageDataUrl}
              alt="Placed signature"
              className="w-full h-full object-contain pointer-events-none"
            />
          )}
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onDeleteAnnotation(ann.id);
            }}
            aria-label="Remove annotation"
            className="md:opacity-0 group-hover:opacity-100 focus:opacity-100 absolute -top-2 -right-2 w-5 h-5 rounded-full bg-rose-600 text-white text-[10px] grid place-items-center shadow"
          >
            ×
          </button>
        </div>
      ))}

      <span className="absolute bottom-2 right-2.5 px-2 py-0.5 rounded bg-black/55 text-white text-[10px] font-bold tabular-nums pointer-events-none">
        {pageNumber}
      </span>
    </div>
  );
};

export const PdfReader: React.FC = () => {
  const {
    readerDocId,
    closeReader,
    documents,
    readingStates,
    bookmarks,
    annotations,
    settings,
    updateReadingState,
    toggleBookmark,
    addAnnotation,
    deleteAnnotation,
    clearDocAnnotations,
    updateDocumentBytes,
    snapshotDocument,
    shareDocument,
    saveCopyToDevice,
    showToast,
  } = useApp();

  const doc = useMemo(
    () => documents.find((d) => d.id === readerDocId) || null,
    [documents, readerDocId],
  );

  const [pdfProxy, setPdfProxy] = useState<PDFDocumentProxy | null>(null);
  const [totalPages, setTotalPages] = useState(1);
  const [currentPage, setCurrentPage] = useState(1);
  const [passwordNeeded, setPasswordNeeded] = useState(false);
  const [passwordInput, setPasswordInput] = useState('');
  const [loadError, setLoadError] = useState<string | null>(null);

  const [mode, setMode] = useState<ReaderMode>(
    settings.theme === 'dark' ? 'night' : 'light',
  );
  const [scrollMode, setScrollMode] = useState<'vertical' | 'paged'>('vertical');
  const [zoom, setZoom] = useState(1.0);
  const [brightness, setBrightness] = useState(100);
  const [showViewSettings, setShowViewSettings] = useState(false);

  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchMatches, setSearchMatches] = useState<number[]>([]);
  const [pageTexts, setPageTexts] = useState<string[]>([]);

  const [tocOpen, setTocOpen] = useState(false);
  const [outlineItems, setOutlineItems] = useState<Array<{ title: string; page: number }>>([]);

  const [activeEditTool, setActiveEditTool] = useState<ActiveEditTool>('none');
  const [markColors, setMarkColors] = useState<Record<'highlight' | 'underline', string>>({ highlight: '#facc15', underline: '#1a73e8' });
  const markColor = markColors[activeEditTool === 'underline' ? 'underline' : 'highlight'];
  const [pendingNoteText, setPendingNoteText] = useState('');
  const [notePromptOpen, setNotePromptOpen] = useState<{
    page: number;
    x: number;
    y: number;
  } | null>(null);
  const [sigPadOpen, setSigPadOpen] = useState(false);
  const [pendingSignatureUrl, setPendingSignatureUrl] = useState<string | null>(null);

  const [speaking, setSpeaking] = useState(false);
  const [goToPageInput, setGoToPageInput] = useState('');
  const [goToOpen, setGoToOpen] = useState(false);

  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const pageRefs = useRef<Record<number, HTMLDivElement | null>>({});

  const [fitWidth, setFitWidth] = useState(() => Math.min(window.innerWidth - 32, 820));
  const [firstRatio, setFirstRatio] = useState(0.707);
  useEffect(() => {
    const onResize = () => setFitWidth(Math.min(window.innerWidth - 32, 820));
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  useEffect(() => {
    if (!readerDocId || !settings.keepScreenAwake) return;
    return setKeepAwake(true);
  }, [readerDocId, settings.keepScreenAwake]);

  // Start each document fresh, and stop reading aloud when leaving.
  useEffect(() => {
    setZoom(1);
    setSearchOpen(false);
    setSearchQuery('');
    setActiveEditTool('none');
    setPasswordInput('');
    setTocOpen(false);
    return () => { stopSpeaking(); setSpeaking(false); };
  }, [readerDocId]);

  useBack(readerDocId !== null, closeReader);
  useBack(searchOpen, () => { setSearchOpen(false); setSearchQuery(''); });
  useBack(activeEditTool !== 'none', () => setActiveEditTool('none'));
  useBack(showViewSettings, () => setShowViewSettings(false));
  useBack(tocOpen, () => setTocOpen(false));
  useBack(goToOpen, () => setGoToOpen(false));
  useBack(notePromptOpen !== null, () => setNotePromptOpen(null));

  const loadRun = useRef(0);
  const loadDocument = useCallback(
    async (pw?: string) => {
      if (!doc) return;
      const run = ++loadRun.current;
      setLoadError(null);
      try {
        const proxy = await loadPdfJsDoc(await blobBytes(doc.pdfBytes), pw);
        const first = (await proxy.getPage(1)).getViewport({ scale: 1 });
        if (run !== loadRun.current) { closePdfJsDoc(proxy); return; }
        const saved = readingStates.find((r) => r.documentId === doc.id);
        const startPage = saved ? Math.max(1, Math.min(proxy.numPages, saved.lastPage)) : 1;
        setFirstRatio(first.width / first.height);
        setPageTexts([]);
        setPdfProxy(proxy);
        setTotalPages(proxy.numPages);
        setPasswordNeeded(false);
        setCurrentPage(startPage);
        if (startPage > 1) {
          setTimeout(() => pageRefs.current[startPage]?.scrollIntoView({ block: 'start' }), 60);
        }

        const items: Array<{ title: string; page: number }> = [];
        type Node = { title: string; dest: string | unknown[] | null; items: Node[] };
        const walk = async (nodes: Node[], depth: number) => {
          for (const n of nodes) {
            try {
              const dest = typeof n.dest === 'string' ? await proxy.getDestination(n.dest) : n.dest;
              if (dest?.[0]) {
                const page = typeof dest[0] === 'number' ? dest[0] + 1 : (await proxy.getPageIndex(dest[0] as never)) + 1;
                items.push({ title: `${'\u2003'.repeat(depth)}${n.title}`, page });
              }
            } catch {
              // Skip entries that point nowhere.
            }
            if (depth < 2 && items.length < 400) await walk(n.items ?? [], depth + 1);
          }
        };
        await walk(((await proxy.getOutline().catch(() => null)) ?? []) as Node[], 0);
        if (run === loadRun.current) setOutlineItems(items);
      } catch (err: unknown) {
        if (run !== loadRun.current) return;
        if (isPasswordError(err)) {
          setPasswordNeeded(true);
          if (pw) showToast('Incorrect PDF password');
        } else {
          setLoadError('This PDF could not be opened. The file may be damaged or unsupported.');
        }
      }
    },
    [doc, readingStates, showToast],
  );

  useEffect(() => {
    setPdfProxy(null);
    setPasswordNeeded(false);
    setLoadError(null);
    setOutlineItems([]);
    if (doc) loadDocument();
    return () => { loadRun.current++; };
  }, [doc?.id, doc?.modifiedAt]); // reload when document bytes change

  // Free the previous file's memory once a new one replaces it.
  useEffect(() => () => closePdfJsDoc(pdfProxy), [pdfProxy]);

  // Text is read only when searching, and results appear as pages are read.
  useEffect(() => {
    if (!searchOpen || !pdfProxy || pageTexts.length) return;
    let cancelled = false;
    (async () => {
      const texts: string[] = [];
      for (let p = 1; p <= pdfProxy.numPages && !cancelled; p++) {
        texts.push(await pageText(pdfProxy, p).catch(() => ''));
        if (!cancelled && (p % 20 === 0 || p === pdfProxy.numPages)) setPageTexts([...texts]);
      }
    })();
    return () => { cancelled = true; };
  }, [searchOpen, pdfProxy]);

  // Pinch to zoom: scale the view while the fingers move, then redraw sharply.
  const contentRef = useRef<HTMLDivElement | null>(null);
  const zoomRef = useRef(zoom);
  zoomRef.current = zoom;
  useEffect(() => {
    const box = scrollContainerRef.current;
    if (!box || !pdfProxy) return;
    let start: { dist: number; zoom: number; x: number; y: number } | null = null;
    let ratio = 1;
    const dist = (t: TouchList) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
    const down = (e: TouchEvent) => {
      if (e.touches.length !== 2) return;
      const r = box.getBoundingClientRect();
      start = {
        dist: dist(e.touches), zoom: zoomRef.current,
        x: (e.touches[0].clientX + e.touches[1].clientX) / 2 - r.left,
        y: (e.touches[0].clientY + e.touches[1].clientY) / 2 - r.top,
      };
      ratio = 1;
    };
    const move = (e: TouchEvent) => {
      if (!start || e.touches.length !== 2 || !contentRef.current) return;
      e.preventDefault();
      ratio = Math.max(0.5, Math.min(5, (start.zoom * dist(e.touches)) / start.dist)) / start.zoom;
      contentRef.current.style.transformOrigin = `${start.x + box.scrollLeft}px ${start.y + box.scrollTop}px`;
      contentRef.current.style.transform = `scale(${ratio})`;
    };
    const up = () => {
      if (!start || !contentRef.current) return;
      const { x, y, zoom: z } = start;
      start = null;
      contentRef.current.style.transform = '';
      if (Math.abs(ratio - 1) < 0.02) return;
      const left = (box.scrollLeft + x) * ratio - x;
      const top = (box.scrollTop + y) * ratio - y;
      setZoom(Number((z * ratio).toFixed(2)));
      requestAnimationFrame(() => requestAnimationFrame(() => box.scrollTo(left, top)));
    };
    box.addEventListener('touchstart', down, { passive: true });
    box.addEventListener('touchmove', move, { passive: false });
    box.addEventListener('touchend', up);
    box.addEventListener('touchcancel', up);
    return () => {
      box.removeEventListener('touchstart', down);
      box.removeEventListener('touchmove', move);
      box.removeEventListener('touchend', up);
      box.removeEventListener('touchcancel', up);
    };
  }, [pdfProxy]);

  // Persist reading state when page changes
  useEffect(() => {
    if (!doc || !pdfProxy) return;
    updateReadingState({
      documentId: doc.id,
      lastPage: currentPage,
      totalPages,
      scrollPercent: Math.round((currentPage / Math.max(1, totalPages)) * 100),
      lastOpenedAt: Date.now(),
    });
  }, [doc?.id, currentPage, totalPages, pdfProxy, updateReadingState]);

  const jumpToPage = useCallback(
    (pageNum: number) => {
      const clamped = Math.max(1, Math.min(totalPages, pageNum));
      setCurrentPage(clamped);
      if (scrollMode === 'vertical') {
        pageRefs.current[clamped]?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    },
    [totalPages, scrollMode],
  );

  // Track visible page in vertical scroll
  const handleScroll = () => {
    if (scrollMode !== 'vertical' || !scrollContainerRef.current) return;
    const containerTop = scrollContainerRef.current.getBoundingClientRect().top;
    let bestPage = currentPage;
    let bestDist = Infinity;
    for (let p = 1; p <= totalPages; p++) {
      const el = pageRefs.current[p];
      if (!el) continue;
      const dist = Math.abs(el.getBoundingClientRect().top - containerTop - 24);
      if (dist < bestDist) {
        bestDist = dist;
        bestPage = p;
      }
    }
    if (bestPage !== currentPage) setCurrentPage(bestPage);
  };

  // Search inside PDF
  useEffect(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) {
      setSearchMatches([]);
      return;
    }
    const matches: number[] = [];
    pageTexts.forEach((txt, idx) => {
      if (txt.toLowerCase().includes(q)) matches.push(idx + 1);
    });
    setSearchMatches(matches);
  }, [searchQuery, pageTexts]);

  const docBookmarks = useMemo(
    () => bookmarks.filter((b) => b.documentId === doc?.id).sort((a, b) => a.page - b.page),
    [bookmarks, doc?.id],
  );
  const isCurrentBookmarked = docBookmarks.some((b) => b.page === currentPage);

  const docAnnotations = useMemo(
    () => annotations.filter((a) => a.documentId === doc?.id),
    [annotations, doc?.id],
  );

  const handlePlaceAnnotation = async (
    page: number, nx: number, ny: number, rects?: Rect[],
  ) => {
    if (!doc) return;
    if (activeEditTool === 'highlight' || activeEditTool === 'underline') {
      if (!rects?.length) return;
      await addAnnotation({
        documentId: doc.id, page, type: activeEditTool, text: '', color: markColor, ...boundsOf(rects), rects,
      });
      showToast(activeEditTool === 'highlight' ? 'Highlight added' : 'Underline added');
    } else if (activeEditTool === 'note') {
      setPendingNoteText('');
      setNotePromptOpen({ page, x: nx, y: ny });
    } else if (activeEditTool === 'signature' && pendingSignatureUrl) {
      await addAnnotation({
        documentId: doc.id,
        page,
        type: 'signature',
        text: 'Signature',
        color: '#000',
        x: Math.max(0.05, nx - 0.12),
        y: Math.max(0.04, ny - 0.04),
        width: 0.26,
        height: 0.09,
        imageDataUrl: pendingSignatureUrl,
      });
      setActiveEditTool('none');
      setPendingSignatureUrl(null);
      showToast('Signature placed. Tap "Save to PDF" to embed permanently.');
    }
  };

  const editDoc = async (label: string, edit: (bytes: Uint8Array) => Promise<Uint8Array>, clearNotes = false) => {
    if (!doc || editing.current) return;
    editing.current = true;
    const undo = snapshotDocument(doc.id);
    try {
      await updateDocumentBytes(doc.id, await edit(await blobBytes(doc.pdfBytes)));
      if (clearNotes) await clearDocAnnotations(doc.id);
      showToast(label, 'Undo', undo);
    } catch (e) {
      showToast(errorText(e, 'This change could not be saved'));
    } finally {
      editing.current = false;
    }
  };
  const editing = useRef(false);

  const handleSaveAnnotationsToPdf = () =>
    editDoc('Your marks were saved into the PDF', (b) => applyAnnotationsToPdfBytes(b, docAnnotations), true);

  const handleRotateCurrentPage = () => {
    if (docAnnotations.some((a) => a.page === currentPage)) {
      showToast('Tap Save to PDF first, so your notes turn with the page');
      return;
    }
    return editDoc(`Rotated page ${currentPage}`, (b) => rotatePdfPages(b, { [currentPage - 1]: 90 }));
  };

  const toggleReadAloud = async () => {
    if (speaking) {
      stopSpeaking();
      setSpeaking(false);
      return;
    }
    if (!pdfProxy) return;
    const text = await pageText(pdfProxy, currentPage).catch(() => '');
    if (!text) {
      showToast('No readable text on this page. Run the OCR tool first.');
      return;
    }
    try {
      setSpeaking(true);
      await speak(text, () => setSpeaking(false));
    } catch (e) {
      setSpeaking(false);
      showToast(errorText(e, 'Read aloud is not available on this device'));
    }
  };

  if (!doc) return null;

  const readerBgClass =
    mode === 'sepia'
      ? 'bg-[#eadfc4]'
      : mode === 'night'
        ? 'bg-[#050a14]'
        : 'bg-[var(--sf2)]';

  return (
    <div
      className="fixed inset-0 z-[65] flex flex-col bg-[var(--bg)]"
      role="dialog"
      aria-modal="true"
      aria-label={`Reading ${doc.name}`}
    >
      {/* Top Bar */}
      <header
        className="flex items-center gap-2 px-3 py-2.5 bg-[var(--sf)] border-b border-[var(--bd)] shrink-0"
        style={{ paddingTop: 'calc(0.625rem + var(--sat))' }}
      >
        <button
          onClick={closeReader}
          aria-label="Back"
          className="w-10 h-10 rounded-xl bg-[var(--sf2)] grid place-items-center tactile shrink-0"
        >
          <ChevronLeft className="w-5 h-5" />
        </button>
        <div className="min-w-0 flex-1">
          <b className="block text-[14px] font-bold truncate">{doc.name}</b>
          <small className="block text-[11px] text-[var(--mut)] tabular-nums">
            Page {currentPage} of {totalPages}
          </small>
        </div>

        <button
          onClick={() => setSearchOpen((v) => !v)}
          aria-label="Search in PDF"
          className={`w-10 h-10 rounded-xl grid place-items-center tactile ${
            searchOpen ? 'bg-[var(--pr)] text-white' : 'bg-[var(--sf2)]'
          }`}
        >
          <Search className="w-4 h-4" />
        </button>

        <button
          onClick={() => toggleBookmark(doc.id, currentPage)}
          aria-label={isCurrentBookmarked ? 'Remove bookmark' : 'Bookmark page'}
          className={`w-10 h-10 rounded-xl grid place-items-center tactile ${
            isCurrentBookmarked ? 'bg-amber-500/20 text-amber-500' : 'bg-[var(--sf2)]'
          }`}
        >
          <BookmarkIcon
            className="w-4 h-4"
            fill={isCurrentBookmarked ? 'currentColor' : 'none'}
          />
        </button>

        <button
          onClick={() => setTocOpen((v) => !v)}
          aria-label="Bookmarks and view options"
          className="w-10 h-10 rounded-xl bg-[var(--sf2)] grid place-items-center tactile"
        >
          <SlidersHorizontal className="w-4 h-4" />
        </button>

        <button
          onClick={() => shareDocument(doc)}
          aria-label="Share PDF"
          className="w-10 h-10 rounded-xl bg-[var(--sf2)] grid place-items-center tactile"
        >
          <Share2 className="w-4 h-4" />
        </button>
      </header>

      {/* Search Bar */}
      {searchOpen && (
        <div className="px-4 py-2 bg-[var(--sf)] border-b border-[var(--bd)] flex items-center gap-2">
          <Search className="w-4 h-4 text-[var(--mut)] shrink-0" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Find text in document..."
            autoFocus
            className="flex-1 bg-transparent text-sm outline-none"
          />
          {searchQuery && (
            <span className="text-xs font-semibold text-[var(--mut)] tabular-nums">
              {searchMatches.length} page{searchMatches.length === 1 ? '' : 's'}
            </span>
          )}
          {searchMatches.map((p) => (
            <button
              key={p}
              onClick={() => jumpToPage(p)}
              className="px-2.5 py-1 rounded-lg bg-[var(--sf2)] text-xs font-bold tabular-nums"
            >
              p.{p}
            </button>
          ))}
          <button
            onClick={() => {
              setSearchOpen(false);
              setSearchQuery('');
            }}
            aria-label="Close search"
            className="p-1.5"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Main Content Area */}
      <div
        ref={scrollContainerRef}
        onScroll={handleScroll}
        className={`relative flex-1 overflow-auto p-4 transition-colors ${readerBgClass}`}
      >
        <div ref={contentRef} className="space-y-4 w-fit min-w-full">
        {passwordNeeded ? (
          <div className="max-w-sm mx-auto mt-12 p-6 rounded-[24px] bg-[var(--sf)] border border-[var(--bd)] shadow-xl text-center space-y-4">
            <div className="w-12 h-12 rounded-2xl bg-[var(--pr)]/15 text-[var(--pr)] grid place-items-center mx-auto">
              <Lock className="w-6 h-6" />
            </div>
            <div>
              <h2 className="text-base font-extrabold">Password required</h2>
              <p className="text-xs text-[var(--mut)] mt-1">
                This PDF is encrypted. Enter its password to view it.
              </p>
            </div>
            <input
              type="password"
              value={passwordInput}
              onChange={(e) => setPasswordInput(e.target.value)}
              placeholder="Enter PDF password"
              className="w-full px-4 py-2.5 rounded-xl bg-[var(--bg)] border border-[var(--bd)] text-sm"
            />
            <button
              onClick={() => loadDocument(passwordInput)}
              className="w-full py-2.5 rounded-xl bg-[var(--pr)] text-white font-bold text-sm min-h-[44px]"
            >
              Unlock PDF
            </button>
          </div>
        ) : loadError ? (
          <div className="max-w-sm mx-auto mt-12 p-6 rounded-[24px] bg-[var(--sf)] border border-[var(--bd)] text-center space-y-3">
            <p className="text-sm font-bold text-rose-500">{loadError}</p>
            <button
              onClick={closeReader}
              className="px-5 py-2.5 rounded-xl bg-[var(--sf2)] font-bold text-xs min-h-[42px]"
            >
              Return to Files
            </button>
          </div>
        ) : !pdfProxy ? (
          <div className="py-16 text-center text-sm text-[var(--mut)]">
            Rendering pages...
          </div>
        ) : scrollMode === 'vertical' ? (
          Array.from({ length: totalPages }, (_, idx) => idx + 1).map((pageNum) => (
            <PdfPageCanvas
              key={`${doc.id}-${pageNum}-${doc.modifiedAt}`}
              pdfDoc={pdfProxy}
              pageNumber={pageNum}
              fitWidth={fitWidth}
              defaultRatio={firstRatio}
              zoom={zoom}
              mode={mode}
              brightness={brightness}
              activeTool={activeEditTool}
              markColor={markColor}
              annotations={docAnnotations}
              onPlaceAnnotation={handlePlaceAnnotation}
              onDeleteAnnotation={deleteAnnotation}
              registerRef={(p, el) => {
                pageRefs.current[p] = el;
              }}
            />
          ))
        ) : (
          <div className="flex flex-col items-center gap-3">
            <PdfPageCanvas
              key={`${doc.id}-paged-${currentPage}-${doc.modifiedAt}`}
              pdfDoc={pdfProxy}
              pageNumber={currentPage}
              fitWidth={fitWidth}
              defaultRatio={firstRatio}
              zoom={zoom}
              mode={mode}
              brightness={brightness}
              activeTool={activeEditTool}
              markColor={markColor}
              annotations={docAnnotations}
              onPlaceAnnotation={handlePlaceAnnotation}
              onDeleteAnnotation={deleteAnnotation}
              registerRef={(p, el) => {
                pageRefs.current[p] = el;
              }}
            />
            <div className="flex items-center gap-3">
              <button
                onClick={() => jumpToPage(currentPage - 1)}
                disabled={currentPage <= 1}
                className="px-4 py-2 rounded-xl bg-[var(--sf)] font-bold text-xs disabled:opacity-40 flex items-center gap-1 min-h-[40px]"
              >
                <ChevronLeft className="w-4 h-4" /> Prev
              </button>
              <span className="text-xs font-bold tabular-nums px-2">
                {currentPage} / {totalPages}
              </span>
              <button
                onClick={() => jumpToPage(currentPage + 1)}
                disabled={currentPage >= totalPages}
                className="px-4 py-2 rounded-xl bg-[var(--sf)] font-bold text-xs disabled:opacity-40 flex items-center gap-1 min-h-[40px]"
              >
                Next <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          </div>
        )}

        </div>

        {/* Active annotation hint */}
        {activeEditTool !== 'none' && (
          <div className="sticky bottom-3 mx-auto w-fit px-4 py-2 rounded-full bg-[var(--ink)] text-[var(--bg)] text-xs font-bold shadow-lg flex items-center gap-2">
            {activeEditTool === 'highlight' || activeEditTool === 'underline' ? (
              <>
                <span>Drag over text</span>
                {MARK_COLORS[activeEditTool].map((c) => (
                  <button
                    key={c}
                    onClick={() => setMarkColors((m) => ({ ...m, [activeEditTool]: c }))}
                    aria-label={`${COLOR_NAMES[c]} ${activeEditTool}`}
                    aria-pressed={c === markColor}
                    className={`w-7 h-7 rounded-full border-2 ${c === markColor ? 'border-[var(--bg)] ring-2 ring-[var(--pr)]' : 'border-transparent'}`}
                    style={{ background: c }}
                  />
                ))}
              </>
            ) : (
              <span>Tap a page to place your {activeEditTool}</span>
            )}
            <button
              onClick={() => {
                setActiveEditTool('none');
                setPendingSignatureUrl(null);
              }}
              className="underline"
            >
              Done
            </button>
          </div>
        )}
      </div>

      {/* Page Slider + View Controls Row */}
      <div className="px-3 py-2 bg-[var(--sf)] border-t border-[var(--bd)] flex items-center gap-2 overflow-x-auto no-scrollbar">
        {(['light', 'sepia', 'night'] as const).map((m) => (
          <button
            key={m}
            onClick={() => setMode(m)}
            className={`px-3 py-1.5 rounded-xl text-xs font-bold capitalize whitespace-nowrap min-h-[36px] ${
              mode === m ? 'bg-[var(--pr)] text-white' : 'bg-[var(--sf2)]'
            }`}
          >
            {m}
          </button>
        ))}

        <button
          onClick={() => setGoToOpen(true)}
          className="px-3 py-1.5 rounded-xl bg-[var(--sf2)] text-xs font-bold whitespace-nowrap tabular-nums min-h-[36px]"
        >
          {currentPage} / {totalPages}
        </button>

        <button
          onClick={() => setZoom((z) => Math.max(0.5, Number((z - 0.25).toFixed(2))))}
          aria-label="Zoom out"
          className="w-9 h-9 rounded-xl bg-[var(--sf2)] grid place-items-center shrink-0"
        >
          <ZoomOut className="w-4 h-4" />
        </button>
        <span className="text-xs font-bold tabular-nums whitespace-nowrap">
          {Math.round(zoom * 100)}%
        </span>
        <button
          onClick={() => setZoom((z) => Math.min(5, Number((z + 0.25).toFixed(2))))}
          aria-label="Zoom in"
          className="w-9 h-9 rounded-xl bg-[var(--sf2)] grid place-items-center shrink-0"
        >
          <ZoomIn className="w-4 h-4" />
        </button>

        <button
          onClick={toggleReadAloud}
          className={`px-3 py-1.5 rounded-xl text-xs font-bold flex items-center gap-1.5 whitespace-nowrap min-h-[36px] ${
            speaking ? 'bg-[var(--pr)] text-white' : 'bg-[var(--sf2)]'
          }`}
        >
          {speaking ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
          {speaking ? 'Stop' : 'Read aloud'}
        </button>

        <button
          onClick={() => setShowViewSettings((v) => !v)}
          className="px-3 py-1.5 rounded-xl bg-[var(--sf2)] text-xs font-bold whitespace-nowrap min-h-[36px]"
        >
          {scrollMode === 'vertical' ? 'Continuous' : 'Paged'}
        </button>
      </div>

      {/* Annotation & Edit Toolbar */}
      <div
        className="px-3 pt-1.5 pb-3 bg-[var(--sf)] border-t border-[var(--bd)] flex items-center gap-2 overflow-x-auto no-scrollbar"
        style={{ paddingBottom: 'calc(0.75rem + var(--sab))' }}
      >
        <button
          onClick={() =>
            setActiveEditTool((t) => (t === 'highlight' ? 'none' : 'highlight'))
          }
          className={`px-3 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 whitespace-nowrap min-h-[38px] ${
            activeEditTool === 'highlight' ? 'bg-[var(--pr)] text-white' : 'bg-[var(--sf2)]'
          }`}
        >
          <Highlighter className="w-3.5 h-3.5" /> Highlight
        </button>
        <button
          onClick={() =>
            setActiveEditTool((t) => (t === 'underline' ? 'none' : 'underline'))
          }
          className={`px-3 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 whitespace-nowrap min-h-[38px] ${
            activeEditTool === 'underline' ? 'bg-[var(--pr)] text-white' : 'bg-[var(--sf2)]'
          }`}
        >
          <Underline className="w-3.5 h-3.5" /> Underline
        </button>
        <button
          onClick={() => setActiveEditTool((t) => (t === 'note' ? 'none' : 'note'))}
          className={`px-3 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 whitespace-nowrap min-h-[38px] ${
            activeEditTool === 'note' ? 'bg-[var(--pr)] text-white' : 'bg-[var(--sf2)]'
          }`}
        >
          <MessageSquarePlus className="w-3.5 h-3.5" /> Add note
        </button>
        <button
          onClick={() => setSigPadOpen(true)}
          className={`px-3 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 whitespace-nowrap min-h-[38px] ${
            activeEditTool === 'signature' ? 'bg-[var(--pr)] text-white' : 'bg-[var(--sf2)]'
          }`}
        >
          <PenTool className="w-3.5 h-3.5" /> Sign
        </button>
        <button
          onClick={handleRotateCurrentPage}
          className="px-3 py-2 rounded-xl bg-[var(--sf2)] text-xs font-bold flex items-center gap-1.5 whitespace-nowrap min-h-[38px]"
        >
          <RotateCw className="w-3.5 h-3.5" /> Rotate
        </button>
        <button
          onClick={() => saveCopyToDevice(doc)}
          className="px-3 py-2 rounded-xl bg-[var(--sf2)] text-xs font-bold flex items-center gap-1.5 whitespace-nowrap min-h-[38px]"
        >
          <Download className="w-3.5 h-3.5" /> Save copy
        </button>
        <button
          onClick={() => printFile(doc.pdfBytes, doc.name).catch((e) => showToast(errorText(e, 'Could not print')))}
          className="px-3 py-2 rounded-xl bg-[var(--sf2)] text-xs font-bold flex items-center gap-1.5 whitespace-nowrap min-h-[38px]"
        >
          <Printer className="w-3.5 h-3.5" /> Print
        </button>

        {docAnnotations.length > 0 && (
          <button
            onClick={handleSaveAnnotationsToPdf}
            className="px-3.5 py-2 rounded-xl bg-emerald-600 text-white text-xs font-bold flex items-center gap-1.5 whitespace-nowrap min-h-[38px] ml-auto"
          >
            <Save className="w-3.5 h-3.5" /> Save to PDF ({docAnnotations.length})
          </button>
        )}
      </div>

      {/* View Settings Popover (Brightness & Scroll Mode) */}
      {showViewSettings && (
        <div style={{ bottom: 'calc(8rem + var(--sab))' }}
          className="fixed inset-x-4 md:left-auto md:right-6 md:w-80 z-[70] p-4 rounded-2xl bg-[var(--sf)] border border-[var(--bd)] shadow-2xl space-y-3">
          <div className="flex items-center justify-between">
            <b className="text-xs font-extrabold">Display &amp; Scroll</b>
            <button onClick={() => setShowViewSettings(false)} aria-label="Close display settings">
              <X className="w-4 h-4" />
            </button>
          </div>
          <label className="block space-y-1">
            <span className="text-xs text-[var(--mut)] font-semibold">
              Brightness ({brightness}%)
            </span>
            <input
              type="range"
              min={60}
              max={120}
              value={brightness}
              onChange={(e) => setBrightness(Number(e.target.value))}
              className="w-full accent-[var(--pr)]"
            />
          </label>
          <div className="flex gap-2">
            <button
              onClick={() => setScrollMode('vertical')}
              className={`flex-1 py-2 rounded-xl text-xs font-bold ${
                scrollMode === 'vertical' ? 'bg-[var(--pr)] text-white' : 'bg-[var(--sf2)]'
              }`}
            >
              Vertical scroll
            </button>
            <button
              onClick={() => setScrollMode('paged')}
              className={`flex-1 py-2 rounded-xl text-xs font-bold ${
                scrollMode === 'paged' ? 'bg-[var(--pr)] text-white' : 'bg-[var(--sf2)]'
              }`}
            >
              Page by page
            </button>
          </div>
        </div>
      )}

      {/* Bookmarks & Table of Contents Drawer */}
      {tocOpen && (
        <div
          className="fixed inset-0 z-[75] bg-black/45 flex justify-end"
          onClick={(e) => {
            if (e.target === e.currentTarget) setTocOpen(false);
          }}
        >
          <div
            className="w-80 max-w-full bg-[var(--sf)] h-full p-5 overflow-y-auto space-y-5 shadow-2xl"
            style={{ paddingTop: 'calc(1.25rem + var(--sat))', paddingBottom: 'calc(1.25rem + var(--sab))' }}
          >
            <div className="flex items-center justify-between">
              <h2 className="text-base font-extrabold">Bookmarks &amp; Outline</h2>
              <button onClick={() => setTocOpen(false)} aria-label="Close drawer">
                <X className="w-5 h-5" />
              </button>
            </div>

            <div>
              <h3 className="text-xs font-bold text-[var(--mut)] mb-2">Bookmarks</h3>
              {docBookmarks.length === 0 ? (
                <p className="text-xs text-[var(--mut)]">
                  Tap the bookmark icon in the top bar to save any page.
                </p>
              ) : (
                <div className="space-y-1.5">
                  {docBookmarks.map((b) => (
                    <button
                      key={b.id}
                      onClick={() => {
                        jumpToPage(b.page);
                        setTocOpen(false);
                      }}
                      className="w-full flex items-center justify-between p-2.5 rounded-xl bg-[var(--bg)] border border-[var(--bd)] text-xs font-bold"
                    >
                      <span>{b.label}</span>
                      <span className="text-[var(--mut)] tabular-nums">Page {b.page}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div>
              <h3 className="text-xs font-bold text-[var(--mut)] mb-2">Table of contents</h3>
              {outlineItems.length === 0 ? (
                <p className="text-xs text-[var(--mut)]">No embedded outline in this PDF.</p>
              ) : (
                <div className="space-y-1.5">
                  {outlineItems.map((item, i) => (
                    <button
                      key={i}
                      onClick={() => {
                        jumpToPage(item.page);
                        setTocOpen(false);
                      }}
                      className="w-full flex items-center justify-between p-2.5 rounded-xl bg-[var(--bg)] border border-[var(--bd)] text-xs font-semibold text-left"
                    >
                      <span className="truncate pr-2">{item.title}</span>
                      <span className="text-[var(--mut)] tabular-nums shrink-0">
                        p.{item.page}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Go to Page Dialog */}
      {goToOpen && (
        <div
          className="fixed inset-0 z-[80] bg-black/50 flex items-center justify-center p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) setGoToOpen(false);
          }}
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const num = parseInt(goToPageInput, 10);
              if (Number.isFinite(num)) jumpToPage(num);
              setGoToOpen(false);
              setGoToPageInput('');
            }}
            className="w-full max-w-xs p-5 rounded-[24px] bg-[var(--sf)] border border-[var(--bd)] space-y-3 shadow-2xl"
          >
            <h3 className="text-sm font-extrabold">Go to page (1–{totalPages})</h3>
            <input
              type="number"
              min={1}
              max={totalPages}
              value={goToPageInput}
              onChange={(e) => setGoToPageInput(e.target.value)}
              placeholder={`Enter 1 to ${totalPages}`}
              autoFocus
              className="w-full px-3.5 py-2.5 rounded-xl bg-[var(--bg)] border border-[var(--bd)] text-sm font-bold tabular-nums"
            />
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setGoToOpen(false)}
                className="flex-1 py-2.5 rounded-xl bg-[var(--sf2)] font-bold text-xs"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="flex-1 py-2.5 rounded-xl bg-[var(--pr)] text-white font-bold text-xs"
              >
                Jump
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Add Note Dialog */}
      {notePromptOpen && (
        <div className="fixed inset-0 z-[80] bg-black/50 flex items-center justify-center p-4">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (!pendingNoteText.trim()) return;
              await addAnnotation({
                documentId: doc.id,
                page: notePromptOpen.page,
                type: 'note',
                text: pendingNoteText.trim(),
                color: '#fef08a',
                x: notePromptOpen.x,
                y: notePromptOpen.y,
                width: 0.3,
                height: 0.05,
              });
              setNotePromptOpen(null);
              showToast('Note added');
            }}
            className="w-full max-w-xs p-5 rounded-[24px] bg-[var(--sf)] border border-[var(--bd)] space-y-3 shadow-2xl"
          >
            <h3 className="text-sm font-extrabold">Add note on page {notePromptOpen.page}</h3>
            <textarea
              rows={3}
              value={pendingNoteText}
              onChange={(e) => setPendingNoteText(e.target.value)}
              placeholder="Write your note..."
              autoFocus
              className="w-full p-3 rounded-xl bg-[var(--bg)] border border-[var(--bd)] text-sm"
            />
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setNotePromptOpen(null)}
                className="flex-1 py-2.5 rounded-xl bg-[var(--sf2)] font-bold text-xs"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="flex-1 py-2.5 rounded-xl bg-[var(--pr)] text-white font-bold text-xs"
              >
                Add note
              </button>
            </div>
          </form>
        </div>
      )}

      <SignaturePadModal
        open={sigPadOpen}
        onClose={() => setSigPadOpen(false)}
        onSelectSignature={(dataUrl) => {
          setPendingSignatureUrl(dataUrl);
          setActiveEditTool('signature');
          showToast('Tap anywhere on the page to place your signature');
        }}
      />
    </div>
  );
};
