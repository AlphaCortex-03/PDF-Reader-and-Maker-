import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useApp } from '../context/AppContext';
import { COMPRESSION_PROFILES } from '../constants/tools';
import type { ScanFilter, ScannedPage } from '../types';
import { buildPdfFromImages, errorText } from '../services/pdfEngine';
import { combineIdCard, FULL_QUAD, isUnedited, NEUTRAL_ADJUSTMENTS, quadSize } from '../services/imaging';
import { findPage, preparePhoto, renderPhoto } from '../services/imaging/client';
import { setStatusIcons } from '../services/native';
import { useBack } from '../utils/backStack';
import { formatBytes, generateScanFilename } from '../utils/format';
import { CameraStage } from './scanner/CameraStage';
import { CropStage } from './scanner/CropStage';
import { ReviewStage } from './scanner/ReviewStage';
import { SaveStage, type SaveOptions } from './scanner/SaveStage';

const PREVIEW_PX = 1300;
const MAX_PAGES = 100;
type Edits = Partial<Pick<ScannedPage, 'filter' | 'rotation' | 'crop' | 'adjust'>>;
type Stage = 'camera' | 'review' | 'crop' | 'save';

const editKey = (p: ScannedPage) => JSON.stringify([p.filter, p.rotation, p.crop, p.adjust]);

const forget = (p: ScannedPage) => {
  URL.revokeObjectURL(p.previewUrl);
  if (p.editedUrl !== p.previewUrl) URL.revokeObjectURL(p.editedUrl);
};

/** Camera, borders, filters and saving: everything between a sheet of paper and a PDF. */
export const ScannerFlow: React.FC = () => {
  const {
    scannerMode, closeScanner, takeScannerFiles, folders, settings, personalUnlocked,
    updateSettings, saveNewPdf, showToast, openReader, setActiveTab,
  } = useApp();

  const [pages, setPagesState] = useState<ScannedPage[]>([]);
  // Always-current copy: photos are added one after another while React may not have re-rendered yet.
  const pagesRef = useRef<ScannedPage[]>([]);
  const setPages = useCallback((fn: (prev: ScannedPage[]) => ScannedPage[]) => {
    pagesRef.current = fn(pagesRef.current);
    setPagesState(pagesRef.current);
  }, []);
  const [index, setIndex] = useState(0);
  const [stage, setStage] = useState<Stage>('camera');
  const [adding, setAdding] = useState<string | null>(null);
  const [idCardMode, setIdCardMode] = useState(false);
  // Both sides can arrive before React re-renders, so the current value lives in a ref.
  const idFront = useRef<Blob | null>(null);
  const [idFrontTaken, setIdFrontTaken] = useState(false);
  const setIdFront = useCallback((b: Blob | null) => { idFront.current = b; setIdFrontTaken(b !== null); }, []);

  const [options, setOptionsState] = useState<SaveOptions>(() => ({
    fileName: generateScanFilename(), compression: settings.defaultCompression, pageSize: 'a4', orientation: 'auto',
    useMargins: true, folderId: settings.defaultSaveFolderId, rememberFolder: settings.rememberSaveFolder,
  }));
  const setOptions = useCallback((patch: Partial<SaveOptions>) => setOptionsState((o) => ({ ...o, ...patch })), []);
  const [saving, setSaving] = useState(false);
  const [progress, setProgress] = useState<{ current: number; total: number } | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const cameraInputRef = useRef<HTMLInputElement | null>(null);

  const addImage = useCallback(async (source: Blob, filter: ScanFilter, detect: boolean) => {
    const { width, height, crop, preview } = await preparePhoto(source, PREVIEW_PX, detect);
    const previewUrl = URL.createObjectURL(preview);
    setPages((prev) => [...prev, {
      id: `pg-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      source, sourceWidth: width, sourceHeight: height, preview, previewUrl, editedUrl: previewUrl,
      rotation: 0, filter, adjust: NEUTRAL_ADJUSTMENTS, crop: crop ?? FULL_QUAD,
    }]);
    setIndex(pagesRef.current.length - 1);
  }, [setPages]);

  const addFiles = useCallback(async (files: File[]) => {
    const room = MAX_PAGES - pagesRef.current.length;
    let failed = 0;
    for (const [i, file] of files.slice(0, room).entries()) {
      setAdding(files.length > 1 ? `Adding ${i + 1} of ${Math.min(files.length, room)}` : 'Adding photo');
      // Chosen photos stay exactly as they are until the user edits them.
      try { await addImage(file, 'original', false); } catch { failed++; }
    }
    setAdding(null);
    if (failed) showToast(`${failed} file(s) could not be read as photos`);
    else if (files.length > room) showToast(`Added ${room} photos (${MAX_PAGES}-page limit)`);
  }, [addImage, showToast]);

  useEffect(() => {
    if (!scannerMode) {
      pagesRef.current.forEach(forget);
      setPages(() => []);
      setIndex(0);
      setIdFront(null);
      setIdCardMode(false);
      return;
    }
    setOptions({
      fileName: generateScanFilename(), compression: settings.defaultCompression, folderId: settings.defaultSaveFolderId,
    });
    if (scannerMode === 'gallery') {
      setStage('review');
      const shared = takeScannerFiles();
      if (shared.length) addFiles(shared);
      else setTimeout(() => fileInputRef.current?.click(), 180);
    } else {
      setIdCardMode(scannerMode === 'idcard');
      setStage('camera');
    }
  }, [scannerMode]);

  // White clock and battery icons over the dark screens.
  const dark = scannerMode !== null && stage !== 'save';
  useEffect(() => {
    if (!dark) return;
    setStatusIcons(true);
    return () => setStatusIcons(document.documentElement.dataset.theme === 'dark');
  }, [dark]);

  const leave = () => {
    if (saving) { abortRef.current?.abort(); return; }
    if (stage === 'crop' || stage === 'save') { setStage('review'); return; }
    if (stage === 'review' && scannerMode !== 'gallery') { setStage('camera'); return; }
    const n = pagesRef.current.length;
    if (n && !window.confirm(`Discard ${n} page(s) without saving?`)) return;
    closeScanner();
  };
  useBack(scannerMode !== null, leave);

  /** One side of an ID card, or one page. */
  const acceptPhoto = async (photo: Blob) => {
    if (pagesRef.current.length >= MAX_PAGES) {
      showToast(`Maximum ${MAX_PAGES} pages reached`);
      return;
    }
    if (!idCardMode) return addImage(photo, 'magic', true);
    if (!idFront.current) {
      setIdFront(photo);
      showToast('Front taken. Now the back.');
      return;
    }
    const sheet = await combineIdCard(idFront.current, photo);
    setIdFront(null);
    await addImage(sheet, 'original', false);
    setStage('review');
  };

  const handleFiles = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const input = e.target;
    const files = Array.from(input.files || []);
    input.value = '';
    if (!files.length) return;
    if (idCardMode || input === cameraInputRef.current) {
      setAdding('Adding photo');
      try {
        for (const f of files) await acceptPhoto(f);
      } catch (err) {
        showToast(errorText(err, 'Could not read the photo'));
      } finally {
        setAdding(null);
      }
      return;
    }
    setStage('review');
    await addFiles(files);
  };

  const page = pages[index] ?? null;
  const updatePage = (patch: Edits) => setPages((prev) => prev.map((p, i) => (i === index ? { ...p, ...patch } : p)));

  const applyToAll = () => {
    if (!page) return;
    const { filter, adjust } = page;
    setPages((prev) => prev.map((p) => ({ ...p, filter, adjust })));
    showToast(`Applied to ${pages.length} page(s)`);
  };

  // Redraw previews whose edits changed, the visible page first, one at a time.
  const drawn = useRef(new Map<string, string>());
  const drawing = useRef(false);
  const [drawTick, setDrawTick] = useState(0);
  useEffect(() => {
    if (drawing.current) return;
    const stale = (p: ScannedPage | null) => p !== null && drawn.current.get(p.id) !== editKey(p);
    const next = stale(page) ? page : pages.find(stale);
    if (!next) return;
    drawing.current = true;
    const key = editKey(next);
    (async () => {
      let url = next.previewUrl;
      try {
        if (!isUnedited(next) || next.rotation) url = URL.createObjectURL((await renderPhoto(next.preview, next, PREVIEW_PX, 0.88)).blob);
      } catch {
        // Keep showing the plain photo.
      }
      drawn.current.set(next.id, key);
      const old = pagesRef.current.find((p) => p.id === next.id);
      if (!old) { if (url !== next.previewUrl) URL.revokeObjectURL(url); }
      else {
        setPages((prev) => prev.map((p) => (p.id === next.id ? { ...p, editedUrl: url } : p)));
        if (old.editedUrl !== old.previewUrl) setTimeout(() => URL.revokeObjectURL(old.editedUrl), 1000);
      }
      drawing.current = false;
      setDrawTick((n) => n + 1);
    })();
  }, [pages, page, setPages, drawTick]);

  const movePage = (from: number, to: number) => {
    if (to < 0 || to >= pages.length) return;
    setPages((prev) => {
      const copy = [...prev];
      copy.splice(to, 0, ...copy.splice(from, 1));
      return copy;
    });
    setIndex(to);
  };

  const removePage = (i: number) => {
    const gone = pagesRef.current[i];
    if (!gone) return;
    setPages((prev) => prev.filter((p) => p !== gone));
    setTimeout(() => forget(gone), 1000);
    const left = pagesRef.current.length;
    setIndex(Math.max(0, Math.min(i, left - 1)));
    if (!left) setStage(scannerMode === 'gallery' ? 'review' : 'camera');
  };

  const { compression } = options;
  const estimatedBytes = useMemo(() => {
    const { maxDim } = COMPRESSION_PROFILES[compression];
    const perPixel = { small: 0.12, medium: 0.16, high: 0.2, max: 0.3 }[compression];
    return pages.reduce((sum, p) => {
      const size = quadSize(p.crop, p.sourceWidth, p.sourceHeight);
      const longest = Math.max(size.width, size.height);
      if (isUnedited(p) && p.source.type === 'image/jpeg' && (compression === 'max' || (compression === 'high' && longest <= maxDim)))
        return sum + p.source.size;
      const k = Math.min(1, maxDim / longest);
      return sum + size.width * size.height * k * k * perPixel;
    }, 0);
  }, [pages, compression]);

  const openFolders = folders.filter((f) => f.type !== 'personal' || personalUnlocked);
  const folderId = openFolders.some((f) => f.id === options.folderId) ? options.folderId : 'folder-office';

  const savePdf = async () => {
    if (!pages.length || saving) return;
    setSaving(true);
    const controller = new AbortController();
    abortRef.current = controller;
    const { rememberFolder } = options;
    try {
      if (rememberFolder !== settings.rememberSaveFolder || rememberFolder) {
        await updateSettings({
          rememberSaveFolder: rememberFolder,
          ...(rememberFolder ? { defaultSaveFolderId: folderId } : {}),
        });
      }
      const bytes = await buildPdfFromImages(pages, {
        compression,
        pageSize: options.pageSize,
        orientation: options.orientation,
        marginPt: options.useMargins ? 18 : 0,
        onProgress: (current, total) => setProgress({ current, total }),
        signal: controller.signal,
      });
      const saved = await saveNewPdf({ name: options.fileName, folderId, bytes, isScan: scannerMode !== 'gallery' });
      if (saved) {
        closeScanner();
        setActiveTab('files');
        showToast(`Saved ${saved.name} (${formatBytes(saved.sizeBytes)})`, 'Open', () => openReader(saved.id));
      }
    } catch (err) {
      const msg = errorText(err, 'Failed to create PDF');
      showToast(msg === 'Cancelled by user' ? 'Cancelled. Your pages are still here.' : msg);
    } finally {
      setSaving(false);
      setProgress(null);
      abortRef.current = null;
    }
  };

  if (!scannerMode) return null;

  const pickPhotos = () => fileInputRef.current?.click();
  const addPage = () => (scannerMode === 'gallery' ? pickPhotos() : setStage('camera'));

  return (
    <div
      className={`fixed inset-0 z-[65] flex flex-col ${dark ? 'bg-[#1e1f25] text-white' : 'bg-[var(--bg)]'}`}
      style={{ paddingTop: 'var(--sat)' }}
      role="dialog"
      aria-modal="true"
      aria-label="Scan and Make PDF"
    >
      <input ref={fileInputRef} type="file" accept="image/*" multiple className="hidden" onChange={handleFiles} />
      <input ref={cameraInputRef} type="file" accept="image/*" capture="environment" className="hidden" onChange={handleFiles} />

      {stage === 'camera' && (
        <CameraStage
          pages={pages}
          busy={adding !== null}
          idCardMode={idCardMode}
          idFrontTaken={idFrontTaken}
          autoCapture={settings.autoCapture}
          onAutoCapture={(on) => updateSettings({ autoCapture: on })}
          onIdCard={(on) => { setIdCardMode(on); setIdFront(null); }}
          onPhoto={acceptPhoto}
          onError={(e) => showToast(errorText(e, 'Could not take the photo'))}
          onPickPhotos={pickPhotos}
          onPhoneCamera={() => cameraInputRef.current?.click()}
          onReview={(i) => { setIndex(i); setStage('review'); }}
          onBack={leave}
        />
      )}
      {stage === 'review' && (
        <ReviewStage
          pages={pages}
          index={index}
          adding={adding}
          onIndex={setIndex}
          onEdit={updatePage}
          onApplyAll={applyToAll}
          onRemove={() => removePage(index)}
          onCrop={() => setStage('crop')}
          onAddPage={addPage}
          onPickPhotos={pickPhotos}
          onDone={() => setStage('save')}
          onBack={leave}
        />
      )}
      {stage === 'crop' && page && (
        <CropStage
          url={page.previewUrl}
          crop={page.crop}
          onDetect={() => findPage(page.preview)}
          onDone={(crop) => { updatePage({ crop }); setStage('review'); }}
          onBack={leave}
        />
      )}
      {stage === 'save' && (
        <SaveStage
          pages={pages}
          options={{ ...options, folderId }}
          onOptions={setOptions}
          folders={openFolders}
          estimatedBytes={estimatedBytes}
          progress={progress}
          saving={saving}
          onMove={movePage}
          onRemove={removePage}
          onOpenPage={(i) => { setIndex(i); setStage('review'); }}
          onAddPage={() => { setStage('review'); addPage(); }}
          onSave={savePdf}
          onBack={leave}
        />
      )}
    </div>
  );
};
