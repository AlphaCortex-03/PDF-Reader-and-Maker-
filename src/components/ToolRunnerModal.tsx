import React, { useEffect, useMemo, useRef, useState } from 'react';
import JSZip from 'jszip';
import {
  ArrowDown,
  ArrowUp,
  Check,
  Copy,
  Download,
  FilePlus,
  Lock,
  PenTool,
  RotateCw,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import { ALL_TOOLS, COMPRESSION_PROFILES, PROFILE_IDS } from '../constants/tools';
import type { CompressionProfile, PdfDocument, ToolId } from '../types';
import {
  addSignatureToPdfPage,
  compressPdfBytes,
  deletePdfPages,
  encryptPdfWithPassword,
  errorText,
  exportPdfToImages,
  extractFullTextPerPage,
  extractImageOcrText,
  insertBlankPdfPage,
  makeSearchablePdf,
  mergePdfDocuments,
  renderThumbnails,
  rotatePdfPages,
  splitPdfByGroups,
  type PageText,
} from '../services/pdfEngine';
import { blobBytes } from '../services/imaging';
import { openAccept, openAsPdf } from '../services/pdf/convert';
import { extractPictures, repairPdf } from '../services/pdf/rescue';
import { isNative, printFile, saveFile } from '../services/native';
import { useBack } from '../utils/backStack';
import { formatBytes, parsePageRanges } from '../utils/format';
import {
  CropPanel, EnhancePanel, FlattenPanel, HeaderFooterPanel, OrganizePanel, PagesPerSheetPanel, UnlockPanel, type PanelProps,
} from './ToolPanels';
import { PageNumbersPanel, WatermarkPanel } from './StampPanels';
import { SquircleIcon } from './SquircleIcon';
import { SignaturePadModal } from './SignaturePadModal';

const PANELS: Partial<Record<ToolId, React.FC<PanelProps>>> = {
  'Enhance PDF': EnhancePanel,
  Organize: OrganizePanel,
  'Crop PDF': CropPanel,
  'Unlock PDF': UnlockPanel,
  'Header & footer': HeaderFooterPanel,
  'Pages per sheet': PagesPerSheetPanel,
  'Flatten PDF': FlattenPanel,
  Watermark: WatermarkPanel,
  'Page numbers': PageNumbersPanel,
};
const NEEDS_THUMBS: ToolId[] = ['Delete pages', 'Rotate', 'Organize', 'Crop PDF', 'Signature'];
const WORKS_ON_LOCKED: ToolId[] = ['Unlock PDF', 'Rename'];

export const ToolRunnerModal: React.FC = () => {
  const {
    activeTool,
    closeTool,
    activeDocuments,
    folders,
    personalUnlocked,
    settings,
    saveNewPdf,
    updateDocumentBytes,
    snapshotDocument,
    saveSearchText,
    annotations,
    openTool,
    renameDocument,
    openReader,
    showToast,
  } = useApp();

  const selectableDocs = useMemo(
    () =>
      activeDocuments.filter(
        (d) => d.folderId !== 'folder-personal' || personalUnlocked,
      ),
    [activeDocuments, personalUnlocked],
  );

  const availableFolders = useMemo(
    () => folders.filter((f) => f.type !== 'personal' || personalUnlocked),
    [folders, personalUnlocked],
  );

  const toolDef = useMemo(
    () => ALL_TOOLS.find((t) => t.id === activeTool?.toolId) ?? null,
    [activeTool?.toolId],
  );

  const [selectedDocId, setSelectedDocId] = useState<string>('');
  const [targetFolderId, setTargetFolderId] = useState<string>(
    settings.defaultSaveFolderId || 'folder-education',
  );
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<{ current: number; total: number } | null>(null);
  const onProgress = (current: number, total: number) => setProgress({ current, total });

  // Import PDF state
  const importInputRef = useRef<HTMLInputElement | null>(null);
  const [importedFiles, setImportedFiles] = useState<File[]>([]);

  // Compress state
  const [compMode, setCompMode] = useState<'profile' | 'target'>('profile');
  const [compProfile, setCompProfile] = useState<CompressionProfile>(
    settings.defaultCompression,
  );
  const [targetKb, setTargetKb] = useState(500);
  const [compResult, setCompResult] = useState<{
    bytes: Uint8Array;
    warning: string | null;
  } | null>(null);

  // Merge state
  const [mergeIds, setMergeIds] = useState<string[]>([]);
  const [mergeName, setMergeName] = useState('Merged_Document.pdf');

  // Split state
  const [splitMode, setSplitMode] = useState<'ranges' | 'every'>('ranges');
  const [splitRangeText, setSplitRangeText] = useState('1-2');
  const [splitEvery, setSplitEvery] = useState(1);
  const [splitTogether, setSplitTogether] = useState(false);

  // Repair state
  const repairInputRef = useRef<HTMLInputElement | null>(null);
  const [repairFile, setRepairFile] = useState<File | null>(null);

  // PDF to JPG state
  const [jpgQuality, setJpgQuality] = useState<'standard' | 'high'>('high');
  const [jpgResults, setJpgResults] = useState<
    Array<{ pageNumber: number; dataUrl: string; blob: Blob }>
  >([]);
  const [imgFormat, setImgFormat] = useState<'jpg' | 'png'>('jpg');
  useEffect(() => () => jpgResults.forEach((r) => URL.revokeObjectURL(r.dataUrl)), [jpgResults]);

  // Rename state
  const [renameText, setRenameText] = useState('');

  // Page thumbnails for Delete pages & Rotate
  const [pageThumbs, setPageThumbs] = useState<string[]>([]);
  const [pagesToDelete, setPagesToDelete] = useState<number[]>([]);
  const [pageRotations, setPageRotations] = useState<Record<number, number>>({});

  // Blank page state
  const [blankPos, setBlankPos] = useState<'start' | 'after' | 'end'>('end');
  const [blankAfterPage, setBlankAfterPage] = useState(1);
  const [blankSize, setBlankSize] = useState<'match' | 'a4' | 'letter'>('match');

  // Signature tool state
  const [sigPadOpen, setSigPadOpen] = useState(false);
  const [sigDataUrl, setSigDataUrl] = useState<string | null>(null);
  const [sigPage, setSigPage] = useState(1);
  const [sigX, setSigX] = useState(0.55);
  const [sigY, setSigY] = useState(0.76);
  const [sigWidth, setSigWidth] = useState(0.32);

  // Password protect state
  const [pdfPass, setPdfPass] = useState('');
  const [pdfPassConfirm, setPdfPassConfirm] = useState('');

  // OCR state
  const [ocrText, setOcrText] = useState('');
  const [ocrPages, setOcrPages] = useState<PageText[]>([]);
  const ocrImgInputRef = useRef<HTMLInputElement | null>(null);

  // DOCX state
  const docxInputRef = useRef<HTMLInputElement | null>(null);
  const [docxFile, setDocxFile] = useState<File | null>(null);

  const selectedDoc: PdfDocument | null = useMemo(
    () => selectableDocs.find((d) => d.id === selectedDocId) ?? null,
    [selectableDocs, selectedDocId],
  );

  // Initialize defaults when tool opens
  useEffect(() => {
    if (!activeTool) return;
    const defaultId =
      activeTool.preselectedDocId || selectableDocs[0]?.id || '';
    setSelectedDocId(defaultId);
    setCompResult(null);
    setJpgResults([]);
    setPagesToDelete([]);
    setPageRotations({});
    setOcrText('');
    setOcrPages([]);
    setSigPage(1);
    setTargetFolderId(settings.defaultSaveFolderId);
    setCompProfile(settings.defaultCompression === 'max' ? 'high' : settings.defaultCompression);
    setImportedFiles([]);
    setDocxFile(null);
    setRepairFile(null);
    setSplitEvery(1);
    setSplitTogether(false);
    setPdfPass('');
    setPdfPassConfirm('');
    setSigDataUrl(null);
    setBusy(false);

    if (activeTool.toolId === 'Rename') {
      const d = selectableDocs.find((x) => x.id === defaultId);
      setRenameText(d ? d.name.replace(/\.pdf$/i, '') : '');
    }
    if (activeTool.toolId === 'Merge') {
      setMergeIds(selectableDocs.slice(0, 2).map((d) => d.id));
    }
  }, [activeTool?.toolId, activeTool?.preselectedDocId]);

  useBack(activeTool !== null, () => { if (!busy) closeTool(); });

  // Page pictures arrive one at a time, so long documents are usable right away.
  useEffect(() => {
    setPageThumbs([]);
    if (!activeTool || !selectedDoc || selectedDoc.isPasswordProtected || !NEEDS_THUMBS.includes(activeTool.toolId)) return;
    let cancelled = false;
    const size = activeTool.toolId === 'Crop PDF' || activeTool.toolId === 'Signature' ? 420 : 180;
    blobBytes(selectedDoc.pdfBytes)
      .then((b) => renderThumbnails(b, (i, url) => {
        if (!cancelled) setPageThumbs((prev) => { const n = [...prev]; n[i] = url; return n; });
      }, () => cancelled, size))
      .catch((e) => { if (!cancelled) showToast(errorText(e, 'Page previews are not available')); });
    return () => { cancelled = true; };
  }, [activeTool?.toolId, selectedDoc?.id, selectedDoc?.modifiedAt]);

  if (!activeTool || !toolDef) return null;

  const docPickerVisible = ![
    'Import PDF',
    'Merge',
    'DOCX to PDF',
    'Repair PDF',
  ].includes(toolDef.id);

  const folderId = availableFolders.some((f) => f.id === targetFolderId) ? targetFolderId : 'folder-office';

  /** Runs a job with the buttons disabled and turns any failure into a message. */
  const run = async (failure: string, job: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    try {
      await job();
    } catch (e) {
      console.warn(e);
      showToast(errorText(e, failure));
    } finally {
      setBusy(false);
      setProgress(null);
    }
  };

  const edit: PanelProps['edit'] = (label, fn, opts = {}) =>
    run('This change could not be made to the PDF', async () => {
      if (!selectedDoc) return;
      if (opts.movesContent && annotations.some((a) => a.documentId === selectedDoc.id)) {
        throw new Error('Open the PDF and tap Save to PDF first, so your notes stay in place');
      }
      const undo = snapshotDocument(selectedDoc.id);
      const bytes = await fn(await blobBytes(selectedDoc.pdfBytes));
      await updateDocumentBytes(selectedDoc.id, bytes, { pageMap: opts.pageMap });
      closeTool();
      showToast(label, 'Undo', undo);
    });

  const saveAs: PanelProps['saveAs'] = (suffix, fn) =>
    run('The new PDF could not be created', async () => {
      if (!selectedDoc) return;
      const bytes = await fn(await blobBytes(selectedDoc.pdfBytes));
      const saved = await saveNewPdf({
        name: selectedDoc.name.replace(/\.pdf$/i, `_${suffix}.pdf`),
        folderId: selectedDoc.folderId,
        bytes,
        collisionStrategy: 'keep-both',
      });
      closeTool();
      if (saved) showToast(`Saved ${saved.name}`, 'Open', () => openReader(saved.id));
    });

  const handleImportSubmit = () =>
    run('This file could not be opened', async () => {
      let last: PdfDocument | null = null;
      let done = 0, textOnly = false;
      const failed: string[] = [];
      for (const [i, file] of importedFiles.entries()) {
        onProgress(i + 1, importedFiles.length);
        try {
          const opened = await openAsPdf(file, importedFiles.length === 1 ? onProgress : undefined);
          const saved = await saveNewPdf({ name: opened.name, folderId, bytes: opened.bytes, isScan: false });
          if (saved) { last = saved; done++; textOnly ||= opened.textOnly; }
        } catch (e) {
          if ((e as Error).name === 'QuotaExceededError') throw e;
          failed.push(/^\S.*(password|cannot open|empty|too long|too old|RTF)/.test((e as Error).message) ? (e as Error).message : `${file.name} is damaged or cannot be read`);
        }
      }
      if (!last) {
        if (failed.length) throw new Error(failed[0]);
        return;
      }
      const opened = last;
      closeTool();
      if (importedFiles.length === 1) {
        openReader(opened.id);
        showToast(textOnly ? 'Old Office file: showing its text only' : `Opened ${opened.name}`);
        return;
      }
      showToast(
        `Added ${done} file${done > 1 ? 's' : ''}${failed.length ? `, ${failed.length} could not be read` : ''}`,
        'Open',
        () => openReader(opened.id),
      );
    });

  const handleRunCompress = () =>
    run('Compression failed for this PDF', async () => {
      if (!selectedDoc) return;
      setCompResult(await compressPdfBytes(await blobBytes(selectedDoc.pdfBytes), {
        profile: compProfile,
        targetSizeKb: compMode === 'target' ? targetKb : undefined,
        onProgress,
      }));
    });

  const handleSaveCompressed = (replaceOriginal: boolean) => {
    if (!compResult) return;
    const make = async () => compResult.bytes;
    return replaceOriginal
      ? edit(`Compressed to ${formatBytes(compResult.bytes.byteLength)}`, make)
      : saveAs('compressed', make);
  };

  const handleMerge = () =>
    run('Failed to merge selected PDFs', async () => {
      const parts = mergeIds
        .map((id) => selectableDocs.find((d) => d.id === id))
        .filter((d): d is PdfDocument => Boolean(d));
      if (parts.length < 2) throw new Error('Select at least 2 PDFs to merge');
      const locked = parts.find((d) => d.isPasswordProtected);
      if (locked) throw new Error(`${locked.name} has a password. Use Unlock PDF first.`);
      const bytes: Uint8Array[] = [];
      for (const d of parts) bytes.push(await blobBytes(d.pdfBytes));
      const saved = await saveNewPdf({
        name: mergeName,
        folderId,
        bytes: await mergePdfDocuments(bytes),
        collisionStrategy: 'keep-both',
      });
      closeTool();
      if (saved) showToast(`Merged into ${saved.name}`, 'Open', () => openReader(saved.id));
    });

  const handleSplit = () =>
    run('Split failed', async () => {
      if (!selectedDoc) return;
      const total = selectedDoc.pages;
      const ranges = parsePageRanges(splitRangeText, total);
      const groups =
        splitMode === 'every'
          ? Array.from({ length: Math.ceil(total / splitEvery) }, (_, g) =>
            Array.from({ length: Math.min(splitEvery, total - g * splitEvery) }, (_, i) => g * splitEvery + i))
          : splitTogether && ranges.length ? [ranges.flat()] : ranges;
      if (groups.length === 0) throw new Error('Enter valid page ranges (e.g. 1-2, 3)');
      const outputs = await splitPdfByGroups(await blobBytes(selectedDoc.pdfBytes), groups);
      const base = selectedDoc.name.replace(/\.pdf$/i, '');
      for (const [i, bytes] of outputs.entries()) {
        onProgress(i + 1, outputs.length);
        await saveNewPdf({
          name: `${base}_part${i + 1}.pdf`,
          folderId: selectedDoc.folderId,
          bytes,
          collisionStrategy: 'keep-both',
        });
      }
      closeTool();
      showToast(`Created ${outputs.length} split PDF file(s)`);
    });

  const handlePdfToJpg = () =>
    run('Could not export the pages', async () => {
      if (!selectedDoc) return;
      const res = await exportPdfToImages(await blobBytes(selectedDoc.pdfBytes), {
        dpi: jpgQuality === 'high' ? 300 : 150,
        quality: jpgQuality === 'high' ? 0.94 : 0.85,
        format: imgFormat,
        onProgress,
      });
      setJpgResults(res.map((r) => ({ ...r, dataUrl: URL.createObjectURL(r.blob) })));
    });

  const handleExtractPictures = () =>
    run('Could not take the pictures out', async () => {
      if (!selectedDoc) return;
      const found = await extractPictures(await blobBytes(selectedDoc.pdfBytes), onProgress);
      setJpgResults(found.map((blob, i) => ({ pageNumber: i + 1, blob, dataUrl: URL.createObjectURL(blob) })));
    });

  const handleRepair = () =>
    run('This file could not be repaired', async () => {
      if (!repairFile) return;
      const fixed = await repairPdf(await blobBytes(repairFile), onProgress);
      const saved = await saveNewPdf({
        name: `${repairFile.name.replace(/\.pdf$/i, '')}_repaired.pdf`, folderId, bytes: fixed.bytes, collisionStrategy: 'keep-both',
      });
      closeTool();
      if (saved) showToast(`Recovered ${fixed.pages} page(s)${fixed.asImages ? ' as pictures' : ''}`, 'Open', () => openReader(saved.id));
    });

  const itemWord = toolDef.id === 'Extract pictures' ? 'Picture' : 'Page';
  const imageName = (page: number, blob: Blob) =>
    `${selectedDoc?.name.replace(/\.pdf$/i, '')}_${itemWord.toLowerCase()}_${page}.${blob.type === 'image/png' ? 'png' : 'jpg'}`;

  const saveImage = (page: number, blob: Blob) =>
    run('Could not save the image', async () => {
      await saveFile(blob, imageName(page, blob));
      showToast(`${itemWord} ${page} saved to Downloads`);
    });

  const downloadJpgZip = () =>
    run('Could not save the images', async () => {
      if (!selectedDoc) return;
      const zip = new JSZip();
      for (const item of jpgResults) zip.file(imageName(item.pageNumber, item.blob), item.blob);
      const blob = await zip.generateAsync({ type: 'blob', mimeType: 'application/zip' });
      await saveFile(blob, `${selectedDoc.name.replace(/\.pdf$/i, '')}_images.zip`);
      showToast('Images saved to Downloads');
    });

  const handleRename = () =>
    run('Could not rename the PDF', async () => {
      if (!selectedDoc || !renameText.trim()) return;
      await renameDocument(selectedDoc.id, renameText.trim());
      closeTool();
    });

  const handleDeletePages = () => {
    const gone = new Set(pagesToDelete.map((i) => i + 1));
    return edit(`Deleted ${gone.size} page(s)`, (b) => deletePdfPages(b, pagesToDelete), {
      pageMap: (p) => (gone.has(p) ? null : p - [...gone].filter((g) => g < p).length),
    });
  };

  const handleBlankPage = () => {
    if (!selectedDoc) return;
    const at = blankPos === 'start' ? 0
      : blankPos === 'end' ? selectedDoc.pages
        : Math.max(0, Math.min(selectedDoc.pages, blankAfterPage));
    return edit('Inserted blank page', (b) => insertBlankPdfPage(b, at, blankSize), {
      pageMap: (p) => (p > at ? p + 1 : p),
    });
  };

  const handleSaveRotations = () =>
    edit('Saved rotated pages', (b) => rotatePdfPages(b, pageRotations), { movesContent: true });

  const handlePlaceSignature = () => {
    if (!sigDataUrl) return;
    return edit('Signature added', (b) => addSignatureToPdfPage(b, sigDataUrl, sigPage - 1, { x: sigX, y: sigY, width: sigWidth }));
  };

  const handleEncrypt = () =>
    run('Failed to encrypt PDF', async () => {
      if (!selectedDoc) return;
      if (pdfPass !== pdfPassConfirm) throw new Error('Passwords do not match');
      const encrypted = await encryptPdfWithPassword(await blobBytes(selectedDoc.pdfBytes), pdfPass);
      await updateDocumentBytes(selectedDoc.id, encrypted, { isPasswordProtected: true });
      closeTool();
      showToast(`Encrypted ${selectedDoc.name}`);
    });

  const handleRunOcrOnDoc = () =>
    run('Could not read text from this PDF', async () => {
      if (!selectedDoc) return;
      const pages = await extractFullTextPerPage(await blobBytes(selectedDoc.pdfBytes), onProgress);
      if (!pages.some((p) => p.text)) throw new Error('No text was found in this PDF');
      setOcrPages(pages);
      setOcrText(pages.map((p) => `--- Page ${p.page} ---\n${p.text}`).join('\n\n'));
    });

  const handleRunOcrOnImage = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    return run('Failed to process image', async () => {
      const text = await extractImageOcrText(file);
      if (!text) throw new Error('No text was found in this image');
      setOcrPages([]);
      setOcrText(text);
    });
  };

  const handleDocxConvert = () =>
    run('Failed to convert this file', async () => {
      if (!docxFile) return;
      const opened = await openAsPdf(docxFile, onProgress);
      const saved = await saveNewPdf({ name: opened.name, folderId, bytes: opened.bytes, collisionStrategy: 'keep-both' });
      closeTool();
      if (saved) showToast(`Converted ${saved.name}`, 'Open', () => openReader(saved.id));
    });

  const lockedOut = Boolean(docPickerVisible && selectedDoc?.isPasswordProtected && !WORKS_ON_LOCKED.includes(toolDef.id));
  const Panel = PANELS[toolDef.id];

  return (
    <div
      className="fixed inset-0 z-[70] flex items-end md:items-center justify-center bg-[#0a111f]/55 backdrop-blur-sm p-0 md:p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget && !busy) closeTool();
      }}
      role="dialog"
      aria-modal="true"
      aria-label={toolDef.name}
    >
      <div className="w-full md:max-w-2xl max-h-[min(92vh,calc(100dvh-var(--sat)-0.75rem))] flex flex-col rounded-t-[28px] md:rounded-[28px] bg-[var(--sf)] border border-[var(--bd)] shadow-2xl overflow-hidden">
        {/* Header */}
        <header className="flex items-center gap-3 px-5 py-4 border-b border-[var(--bd)] shrink-0">
          <SquircleIcon icon={toolDef.icon} color={toolDef.color} size={40} />
          <div className="min-w-0 flex-1">
            <h2 className="text-base font-extrabold">{toolDef.name}</h2>
            <p className="text-xs text-[var(--mut)]">{toolDef.subtitle}</p>
          </div>
          <button
            onClick={closeTool}
            disabled={busy}
            aria-label="Close"
            className="w-10 h-10 rounded-xl bg-[var(--sf2)] grid place-items-center"
          >
            <X className="w-4 h-4" />
          </button>
        </header>

        {/* Scrollable Tool Body */}
        <div
          className="flex-1 overflow-y-auto p-5 space-y-4"
          style={{ paddingBottom: 'calc(1.25rem + var(--sab))' }}
        >
          {docPickerVisible && (
            <div>
              <label className="block text-xs font-bold text-[var(--mut)] mb-1">
                Choose PDF
              </label>
              {selectableDocs.length === 0 ? (
                <p className="text-xs text-rose-500 font-semibold">
                  No unlocked PDFs available. Import or scan a PDF first.
                </p>
              ) : (
                <select
                  value={selectedDocId}
                  onChange={(e) => {
                    const id = e.target.value;
                    setSelectedDocId(id);
                    setCompResult(null);
                    setJpgResults([]);
                    setPagesToDelete([]);
                    setPageRotations({});
                    setOcrText('');
                    setOcrPages([]);
                    setSigPage(1);
                    const found = selectableDocs.find((d) => d.id === id);
                    if (found && toolDef.id === 'Rename') {
                      setRenameText(found.name.replace(/\.pdf$/i, ''));
                    }
                  }}
                  className="w-full px-3.5 py-2.5 rounded-xl bg-[var(--bg)] border border-[var(--bd)] text-sm font-semibold min-h-[44px]"
                >
                  {selectableDocs.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name} ({d.pages}p, {formatBytes(d.sizeBytes)})
                    </option>
                  ))}
                </select>
              )}
            </div>
          )}

          {progress && (
            <div className="space-y-1.5" role="status">
              <span className="block text-xs font-semibold tabular-nums">Working... {progress.current} / {progress.total}</span>
              <div className="h-2 rounded-full bg-[var(--sf2)] overflow-hidden">
                <div className="h-full bg-[var(--pr)] transition-all" style={{ width: `${(progress.current / progress.total) * 100}%` }} />
              </div>
            </div>
          )}

          {lockedOut && selectedDoc && (
            <div className="p-4 rounded-2xl bg-[var(--bg)] border border-[var(--bd)] space-y-3 text-sm">
              <p className="flex gap-2 font-semibold"><Lock className="w-4 h-4 mt-0.5" /> This PDF has a password.</p>
              <button
                onClick={() => openTool('Unlock PDF', selectedDoc.id)}
                className="w-full py-2.5 rounded-xl bg-[var(--pr)] text-white font-bold text-xs min-h-[44px]"
              >
                Remove the password first
              </button>
            </div>
          )}

          {!lockedOut && Panel && selectedDoc && (
            <Panel key={selectedDoc.id} doc={selectedDoc} busy={busy} thumbs={pageThumbs} edit={edit} saveAs={saveAs} onProgress={onProgress} />
          )}

          {!lockedOut && toolDef.id === 'Print' && selectedDoc && (
            <button
              onClick={() => run('Could not print this PDF', () => printFile(selectedDoc.pdfBytes, selectedDoc.name))}
              disabled={busy}
              className="w-full py-3 rounded-2xl text-white font-bold text-sm min-h-[46px]"
              style={{ background: 'var(--fab)' }}
            >
              Choose printer
            </button>
          )}

          {/* 1. IMPORT PDF */}
          {toolDef.id === 'Import PDF' && (
            <div className="space-y-4">
              <input
                ref={importInputRef}
                type="file"
                accept={openAccept}
                multiple
                className="hidden"
                onChange={(e) => setImportedFiles(Array.from(e.target.files || []))}
              />
              <button
                onClick={() => importInputRef.current?.click()}
                className="w-full p-6 rounded-2xl border-2 border-dashed border-[var(--bd)] bg-[var(--bg)] text-center space-y-2 hover:border-[var(--pr)] transition-colors"
              >
                <Upload className="w-7 h-7 text-[var(--pr)] mx-auto" />
                <b className="block text-sm">Choose files</b>
                <small className="block text-xs text-[var(--mut)]">
                  {importedFiles.length > 0
                    ? `${importedFiles.length} file(s): ${importedFiles.map((f) => f.name).join(', ')}`
                    : 'PDF, Word, Excel, PowerPoint, text, Markdown or CSV'}
                </small>
              </button>

              <div>
                <label className="block text-xs font-bold text-[var(--mut)] mb-1">
                  Destination folder
                </label>
                <select
                  value={folderId}
                  onChange={(e) => setTargetFolderId(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-xl bg-[var(--bg)] border border-[var(--bd)] text-sm font-semibold min-h-[44px]"
                >
                  {availableFolders.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.name}
                    </option>
                  ))}
                </select>
              </div>

              <button
                onClick={handleImportSubmit}
                disabled={importedFiles.length === 0 || busy}
                className="w-full py-3 rounded-2xl text-white font-bold text-sm min-h-[46px] disabled:opacity-45"
                style={{ background: 'var(--fab)' }}
              >
                {busy ? 'Opening...' : 'Open file'}
              </button>
            </div>
          )}

          {/* 2. COMPRESS */}
          {!lockedOut && toolDef.id === 'Compress' && selectedDoc && (
            <div className="space-y-4">
              <div className="flex gap-2">
                <button
                  onClick={() => { setCompMode('profile'); setCompResult(null); }}
                  className={`flex-1 py-2 rounded-xl text-xs font-bold min-h-[40px] ${
                    compMode === 'profile' ? 'bg-[var(--pr)] text-white' : 'bg-[var(--sf2)]'
                  }`}
                >
                  Quality profile
                </button>
                <button
                  onClick={() => { setCompMode('target'); setCompResult(null); }}
                  className={`flex-1 py-2 rounded-xl text-xs font-bold min-h-[40px] ${
                    compMode === 'target' ? 'bg-[var(--pr)] text-white' : 'bg-[var(--sf2)]'
                  }`}
                >
                  Target file size
                </button>
              </div>

              {compMode === 'profile' ? (
                <div className="grid grid-cols-3 gap-2">
                  {PROFILE_IDS.filter((x) => x !== 'max').map((prof) => {
                    const info = COMPRESSION_PROFILES[prof];
                    return (
                      <button
                        key={prof}
                        onClick={() => { setCompProfile(prof); setCompResult(null); }}
                        className={`p-3 rounded-2xl border text-center ${
                          compProfile === prof
                            ? 'border-[var(--pr)] bg-[var(--pr)]/10'
                            : 'border-[var(--bd)] bg-[var(--bg)]'
                        }`}
                      >
                        <b className="block text-xs">{info.label}</b>
                        <small className="block text-[10.5px] text-[var(--mut)]">
                          {info.dpiLabel}
                        </small>
                        <small className="block text-[10px] text-[var(--mut)] mt-0.5">
                          {info.rangeLabel}
                        </small>
                      </button>
                    );
                  })}
                </div>
              ) : (
                <div className="space-y-2">
                  <div className="flex gap-2">
                    {[100, 500, 1024].map((kb) => (
                      <button
                        key={kb}
                        onClick={() => { setTargetKb(kb); setCompResult(null); }}
                        className={`flex-1 py-2 rounded-xl text-xs font-bold tabular-nums ${
                          targetKb === kb ? 'bg-[var(--pr)] text-white' : 'bg-[var(--sf2)]'
                        }`}
                      >
                        {kb >= 1024 ? '1 MB' : `${kb} KB`}
                      </button>
                    ))}
                  </div>
                  <label className="block text-xs font-semibold text-[var(--mut)]">
                    Custom target (KB)
                    <input
                      type="number"
                      min={50}
                      max={50000}
                      value={targetKb}
                      onChange={(e) => { setTargetKb(Math.max(1, Number(e.target.value))); setCompResult(null); }}
                      className="mt-1 w-full px-3 py-2 rounded-xl bg-[var(--bg)] border border-[var(--bd)] text-sm font-bold tabular-nums"
                    />
                  </label>
                </div>
              )}

              {!compResult ? (
                <button
                  onClick={handleRunCompress}
                  disabled={busy}
                  className="w-full py-3 rounded-2xl text-white font-bold text-sm min-h-[46px]"
                  style={{ background: 'var(--fab)' }}
                >
                  {busy ? 'Compressing...' : 'Compress & Preview'}
                </button>
              ) : (
                <div className="p-4 rounded-2xl bg-[var(--bg)] border border-[var(--bd)] space-y-3">
                  <div className="grid grid-cols-2 gap-3 text-center">
                    <div className="p-2.5 rounded-xl bg-[var(--sf)]">
                      <small className="block text-[11px] text-[var(--mut)]">Original</small>
                      <b className="text-sm tabular-nums">{formatBytes(selectedDoc.sizeBytes)}</b>
                    </div>
                    <div className="p-2.5 rounded-xl bg-[var(--sf)]">
                      <small className="block text-[11px] text-[var(--mut)]">Compressed</small>
                      <b className="text-sm text-emerald-600 dark:text-emerald-400 tabular-nums">
                        {formatBytes(compResult.bytes.byteLength)}
                      </b>
                    </div>
                  </div>
                  {compResult.warning && (
                    <p className="text-xs font-semibold text-amber-600 dark:text-amber-400">
                      {compResult.warning}
                    </p>
                  )}
                  <div className="flex gap-2">
                    <button
                      onClick={() => handleSaveCompressed(false)}
                      className="flex-1 py-2.5 rounded-xl bg-[var(--pr)] text-white font-bold text-xs min-h-[44px]"
                    >
                      Save as new
                    </button>
                    <button
                      onClick={() => handleSaveCompressed(true)}
                      className="flex-1 py-2.5 rounded-xl bg-[var(--sf2)] font-bold text-xs min-h-[44px]"
                    >
                      Replace original
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* 3. MERGE */}
          {toolDef.id === 'Merge' && (
            <div className="space-y-4">
              <p className="text-xs font-bold text-[var(--mut)]">
                Select and order PDFs to combine ({mergeIds.length} selected)
              </p>
              <div className="space-y-2 max-h-56 overflow-y-auto pr-1">
                {selectableDocs.map((d) => {
                  const idx = mergeIds.indexOf(d.id);
                  const checked = idx >= 0;
                  return (
                    <div
                      key={d.id}
                      className={`flex items-center gap-2 p-2.5 rounded-xl border ${
                        checked
                          ? 'border-[var(--pr)] bg-[var(--pr)]/8'
                          : 'border-[var(--bd)] bg-[var(--bg)]'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() =>
                          setMergeIds((prev) =>
                            checked ? prev.filter((x) => x !== d.id) : [...prev, d.id],
                          )
                        }
                        className="w-4 h-4 accent-[var(--pr)]"
                      />
                      <span className="flex-1 text-xs font-semibold truncate">{d.name}</span>
                      {checked && (
                        <div className="flex items-center gap-1">
                          <span className="text-[11px] font-bold text-[var(--pr)] tabular-nums px-1">
                            #{idx + 1}
                          </span>
                          <button
                            onClick={() => {
                              if (idx <= 0) return;
                              setMergeIds((prev) => {
                                const c = [...prev];
                                [c[idx - 1], c[idx]] = [c[idx], c[idx - 1]];
                                return c;
                              });
                            }}
                            aria-label="Move up"
                            className="p-1 rounded bg-[var(--sf2)]"
                          >
                            <ArrowUp className="w-3.5 h-3.5" />
                          </button>
                          <button
                            onClick={() => {
                              if (idx >= mergeIds.length - 1) return;
                              setMergeIds((prev) => {
                                const c = [...prev];
                                [c[idx + 1], c[idx]] = [c[idx], c[idx + 1]];
                                return c;
                              });
                            }}
                            aria-label="Move down"
                            className="p-1 rounded bg-[var(--sf2)]"
                          >
                            <ArrowDown className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              <input
                type="text"
                value={mergeName}
                onChange={(e) => setMergeName(e.target.value)}
                placeholder="Merged file name"
                className="w-full px-3.5 py-2.5 rounded-xl bg-[var(--bg)] border border-[var(--bd)] text-sm font-semibold"
              />
              <button
                onClick={handleMerge}
                disabled={mergeIds.length < 2 || busy}
                className="w-full py-3 rounded-2xl text-white font-bold text-sm min-h-[46px] disabled:opacity-45"
                style={{ background: 'var(--fab)' }}
              >
                {busy ? 'Merging...' : `Merge ${mergeIds.length} PDFs`}
              </button>
            </div>
          )}

          {/* 4. SPLIT */}
          {!lockedOut && toolDef.id === 'Split' && selectedDoc && (
            <div className="space-y-4">
              <div className="flex gap-2">
                <button
                  onClick={() => setSplitMode('ranges')}
                  className={`flex-1 py-2 rounded-xl text-xs font-bold min-h-[40px] ${
                    splitMode === 'ranges' ? 'bg-[var(--pr)] text-white' : 'bg-[var(--sf2)]'
                  }`}
                >
                  Page ranges
                </button>
                <button
                  onClick={() => setSplitMode('every')}
                  className={`flex-1 py-2 rounded-xl text-xs font-bold min-h-[40px] ${
                    splitMode === 'every' ? 'bg-[var(--pr)] text-white' : 'bg-[var(--sf2)]'
                  }`}
                >
                  Every few pages
                </button>
              </div>
              {splitMode === 'ranges' ? (
                <div>
                  <label className="block text-xs font-bold text-[var(--mut)] mb-1">
                    Page ranges (total {selectedDoc.pages} pages)
                  </label>
                  <input
                    type="text"
                    value={splitRangeText}
                    onChange={(e) => setSplitRangeText(e.target.value)}
                    placeholder="e.g. 1-2, 3"
                    className="w-full px-3.5 py-2.5 rounded-xl bg-[var(--bg)] border border-[var(--bd)] text-sm font-semibold"
                  />
                  <label className="flex items-center gap-2.5 mt-2 text-xs font-semibold min-h-[36px]">
                    <input type="checkbox" checked={splitTogether} onChange={(e) => setSplitTogether(e.target.checked)} className="w-4 h-4 accent-[var(--pr)]" />
                    Put all these pages into one PDF
                  </label>
                </div>
              ) : (
                <label className="block text-xs font-bold text-[var(--mut)]">
                  Pages in each PDF
                  <input
                    type="number"
                    min={1}
                    max={selectedDoc.pages}
                    value={splitEvery}
                    onChange={(e) => setSplitEvery(Math.max(1, Math.min(selectedDoc.pages, Math.floor(Number(e.target.value)) || 1)))}
                    className="mt-1 w-full px-3.5 py-2.5 rounded-xl bg-[var(--bg)] border border-[var(--bd)] text-sm font-semibold tabular-nums"
                  />
                  <span className="block mt-2 font-medium">
                    Creates {Math.ceil(selectedDoc.pages / splitEvery)} PDF(s) in the same folder.
                  </span>
                </label>
              )}
              <button
                onClick={handleSplit}
                disabled={busy}
                className="w-full py-3 rounded-2xl text-white font-bold text-sm min-h-[46px]"
                style={{ background: 'var(--fab)' }}
              >
                {busy ? 'Splitting...' : 'Split PDF'}
              </button>
            </div>
          )}

          {/* 5. PDF TO JPG */}
          {!lockedOut && toolDef.id === 'PDF to JPG' && selectedDoc && (
            <div className="space-y-4">
              <div className="flex gap-2">
                {(['standard', 'high'] as const).map((q) => (
                  <button
                    key={q}
                    onClick={() => setJpgQuality(q)}
                    className={`flex-1 py-2 rounded-xl text-xs font-bold capitalize min-h-[40px] ${
                      jpgQuality === q ? 'bg-[var(--pr)] text-white' : 'bg-[var(--sf2)]'
                    }`}
                  >
                    {q === 'high' ? 'High (300 DPI)' : 'Standard (150 DPI)'}
                  </button>
                ))}
              </div>
              <div className="flex gap-2">
                {(['jpg', 'png'] as const).map((f) => (
                  <button
                    key={f}
                    onClick={() => { setImgFormat(f); setJpgResults([]); }}
                    className={`flex-1 py-2 rounded-xl text-xs font-bold uppercase min-h-[40px] ${
                      imgFormat === f ? 'bg-[var(--pr)] text-white' : 'bg-[var(--sf2)]'
                    }`}
                  >
                    {f}
                  </button>
                ))}
              </div>
              <button
                onClick={handlePdfToJpg}
                disabled={busy}
                className="w-full py-3 rounded-2xl text-white font-bold text-sm min-h-[46px]"
                style={{ background: 'var(--fab)' }}
              >
                {busy ? 'Working...' : `Export ${selectedDoc.pages} page(s) to ${imgFormat.toUpperCase()}`}
              </button>

            </div>
          )}

          {/* PICTURES INSIDE A PDF */}
          {!lockedOut && toolDef.id === 'Extract pictures' && selectedDoc && (
            <div className="space-y-4">
              <p className="text-xs text-[var(--mut)]">
                Takes out the photos and pictures stored in the PDF. Normal photos keep their original quality.
              </p>
              <button
                onClick={handleExtractPictures}
                disabled={busy}
                className="w-full py-3 rounded-2xl text-white font-bold text-sm min-h-[46px]"
                style={{ background: 'var(--fab)' }}
              >
                {busy ? 'Working...' : 'Find pictures'}
              </button>
            </div>
          )}

          {!lockedOut && (toolDef.id === 'PDF to JPG' || toolDef.id === 'Extract pictures') && selectedDoc && (
            <>
              {jpgResults.length > 0 && (
                <div className="space-y-3">
                  <button
                    onClick={downloadJpgZip}
                    className="w-full py-2.5 rounded-xl bg-emerald-600 text-white font-bold text-xs flex items-center justify-center gap-1.5 min-h-[42px]"
                  >
                    <Download className="w-4 h-4" /> Download all as ZIP ({jpgResults.length})
                  </button>
                  <div className="grid grid-cols-3 gap-2">
                    {jpgResults.map((img) => (
                      <button
                        key={img.pageNumber}
                        onClick={() => saveImage(img.pageNumber, img.blob)}
                        className="block rounded-xl overflow-hidden border border-[var(--bd)] bg-white"
                      >
                        <img
                          src={img.dataUrl}
                          alt={`${itemWord} ${img.pageNumber}`}
                          className="w-full h-28 object-cover"
                        />
                        <span className="block text-center py-1 text-[11px] font-bold text-slate-800">
                          {itemWord === 'Page' ? 'Save p.' : 'Save '}{img.pageNumber}
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </>
          )}

          {/* REPAIR */}
          {toolDef.id === 'Repair PDF' && (
            <div className="space-y-4">
              <div className="p-3 rounded-2xl bg-[var(--sf2)] text-xs text-[var(--mut)]">
                For PDFs that will not open or lost pages in a download. Whatever can still be read is saved
                as a new PDF. Your file is not changed.
              </div>
              <input
                ref={repairInputRef}
                type="file"
                accept={isNative ? '*/*' : '.pdf,application/pdf'}
                className="hidden"
                onChange={(e) => setRepairFile(e.target.files?.[0] || null)}
              />
              <button
                onClick={() => repairInputRef.current?.click()}
                className="w-full p-6 rounded-2xl border-2 border-dashed border-[var(--bd)] bg-[var(--bg)] text-center space-y-2"
              >
                <Upload className="w-7 h-7 text-[var(--pr)] mx-auto" />
                <b className="block text-sm truncate">{repairFile ? repairFile.name : 'Choose the damaged PDF'}</b>
              </button>
              <button
                onClick={handleRepair}
                disabled={!repairFile || busy}
                className="w-full py-3 rounded-2xl text-white font-bold text-sm min-h-[46px] disabled:opacity-45"
                style={{ background: 'var(--fab)' }}
              >
                {busy ? 'Repairing...' : 'Repair PDF'}
              </button>
            </div>
          )}

          {/* 6. RENAME */}
          {toolDef.id === 'Rename' && selectedDoc && (
            <div className="space-y-4">
              <div>
                <label className="block text-xs font-bold text-[var(--mut)] mb-1">
                  New file name
                </label>
                <input
                  type="text"
                  value={renameText}
                  onChange={(e) => setRenameText(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-xl bg-[var(--bg)] border border-[var(--bd)] text-sm font-semibold"
                />
              </div>
              <button
                onClick={handleRename}
                disabled={!renameText.trim()}
                className="w-full py-3 rounded-2xl text-white font-bold text-sm min-h-[46px]"
                style={{ background: 'var(--fab)' }}
              >
                Rename PDF
              </button>
            </div>
          )}

          {/* 7. DELETE PAGES */}
          {!lockedOut && toolDef.id === 'Delete pages' && selectedDoc && (
            <div className="space-y-4">
              <p className="text-xs text-[var(--mut)]">
                Tap pages to mark for removal ({pagesToDelete.length} selected).
              </p>
              <div className="grid grid-cols-3 sm:grid-cols-4 gap-2 max-h-64 overflow-y-auto">
                {Array.from({ length: selectedDoc.pages }, (_, idx) => {
                  const thumb = pageThumbs[idx];
                  const marked = pagesToDelete.includes(idx);
                  return (
                    <button
                      key={idx}
                      onClick={() =>
                        setPagesToDelete((prev) =>
                          marked ? prev.filter((x) => x !== idx) : [...prev, idx],
                        )
                      }
                      className={`relative rounded-xl overflow-hidden border-2 p-1 bg-white ${
                        marked ? 'border-rose-500 opacity-60' : 'border-transparent'
                      }`}
                    >
                      {!thumb ? <div className="w-full h-24 rounded bg-slate-100" /> : (
                        <img src={thumb} alt={`Page ${idx + 1}`} className="w-full h-24 object-contain" />
                      )}
                      <span className="block text-[11px] font-bold text-slate-800 text-center tabular-nums">
                        Page {idx + 1}
                      </span>
                      {marked && (
                        <span className="absolute top-1.5 right-1.5 w-6 h-6 rounded-full bg-rose-600 text-white grid place-items-center">
                          <Trash2 className="w-3.5 h-3.5" />
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
              <button
                onClick={handleDeletePages}
                disabled={pagesToDelete.length === 0 || busy}
                className="w-full py-3 rounded-2xl bg-rose-600 text-white font-bold text-sm min-h-[46px] disabled:opacity-45"
              >
                Delete {pagesToDelete.length} page(s)
              </button>
            </div>
          )}

          {/* 8. BLANK PAGE */}
          {!lockedOut && toolDef.id === 'Blank page' && selectedDoc && (
            <div className="space-y-4">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-[var(--mut)] mb-1">
                    Position
                  </label>
                  <select
                    value={blankPos}
                    onChange={(e) => setBlankPos(e.target.value as 'start' | 'after' | 'end')}
                    className="w-full px-3 py-2.5 rounded-xl bg-[var(--bg)] border border-[var(--bd)] text-xs font-semibold min-h-[42px]"
                  >
                    <option value="start">Before page 1</option>
                    <option value="after">After page...</option>
                    <option value="end">At end of PDF</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-bold text-[var(--mut)] mb-1">
                    Page size
                  </label>
                  <select
                    value={blankSize}
                    onChange={(e) => setBlankSize(e.target.value as 'match' | 'a4' | 'letter')}
                    className="w-full px-3 py-2.5 rounded-xl bg-[var(--bg)] border border-[var(--bd)] text-xs font-semibold min-h-[42px]"
                  >
                    <option value="match">Match document</option>
                    <option value="a4">A4</option>
                    <option value="letter">Letter</option>
                  </select>
                </div>
              </div>

              {blankPos === 'after' && (
                <label className="block text-xs font-bold text-[var(--mut)]">
                  Insert after page (1–{selectedDoc.pages})
                  <input
                    type="number"
                    min={1}
                    max={selectedDoc.pages}
                    value={blankAfterPage}
                    onChange={(e) => setBlankAfterPage(Number(e.target.value))}
                    className="mt-1 w-full px-3 py-2 rounded-xl bg-[var(--bg)] border border-[var(--bd)] text-sm font-bold tabular-nums"
                  />
                </label>
              )}

              <button
                onClick={handleBlankPage}
                disabled={busy}
                className="w-full py-3 rounded-2xl text-white font-bold text-sm flex items-center justify-center gap-2 min-h-[46px]"
                style={{ background: 'var(--fab)' }}
              >
                <FilePlus className="w-4 h-4" /> Insert blank page
              </button>
            </div>
          )}

          {/* 9. ROTATE */}
          {!lockedOut && toolDef.id === 'Rotate' && selectedDoc && (
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <span className="text-xs text-[var(--mut)]">Tap a page to rotate +90°</span>
                <button
                  onClick={() => {
                    const next: Record<number, number> = {};
                    for (let i = 0; i < selectedDoc.pages; i++) {
                      next[i] = ((pageRotations[i] || 0) + 90) % 360;
                    }
                    setPageRotations(next);
                  }}
                  className="px-3 py-1.5 rounded-xl bg-[var(--sf2)] text-xs font-bold"
                >
                  Rotate all +90°
                </button>
              </div>
              <div className="grid grid-cols-3 sm:grid-cols-4 gap-2 max-h-64 overflow-y-auto">
                {Array.from({ length: selectedDoc.pages }, (_, idx) => {
                  const thumb = pageThumbs[idx];
                  const deg = pageRotations[idx] || 0;
                  return (
                    <button
                      key={idx}
                      onClick={() =>
                        setPageRotations((prev) => ({
                          ...prev,
                          [idx]: ((prev[idx] || 0) + 90) % 360,
                        }))
                      }
                      className="rounded-xl border border-[var(--bd)] bg-white p-1.5 text-center"
                    >
                      {!thumb ? <div className="w-full h-24 rounded bg-slate-100" /> : (
                        <img
                          src={thumb}
                          alt={`Page ${idx + 1}`}
                          className="w-full h-24 object-contain transition-transform"
                          style={{ transform: `rotate(${deg}deg)` }}
                        />
                      )}
                      <span className="mt-1 flex items-center justify-center gap-1 text-[11px] font-bold text-slate-800 tabular-nums">
                        <RotateCw className="w-3 h-3" /> p.{idx + 1} ({deg}°)
                      </span>
                    </button>
                  );
                })}
              </div>
              <button
                onClick={handleSaveRotations}
                disabled={busy || !Object.values(pageRotations).some(Boolean)}
                className="w-full py-3 rounded-2xl text-white font-bold text-sm min-h-[46px]"
                style={{ background: 'var(--fab)' }}
              >
                Save rotated pages
              </button>
            </div>
          )}

          {/* 11. SIGNATURE */}
          {!lockedOut && toolDef.id === 'Signature' && selectedDoc && (
            <div className="space-y-4">
              <button
                onClick={() => setSigPadOpen(true)}
                className="w-full py-3 rounded-2xl bg-[var(--sf2)] font-bold text-xs flex items-center justify-center gap-2 min-h-[44px]"
              >
                <PenTool className="w-4 h-4 text-[var(--pr)]" />
                {sigDataUrl ? 'Change signature' : 'Draw or pick saved signature'}
              </button>

              {sigDataUrl && (
                <div className="space-y-3 p-3.5 rounded-2xl bg-[var(--bg)] border border-[var(--bd)]">
                  <div className="relative w-fit mx-auto overflow-hidden rounded-lg border border-[var(--bd)] bg-white">
                    {pageThumbs[sigPage - 1]
                      ? <img src={pageThumbs[sigPage - 1]} alt={`Page ${sigPage}`} className="block max-h-64" />
                      : <div className="w-44 h-60" />}
                    <img
                      src={sigDataUrl}
                      alt="Signature position"
                      className="absolute"
                      style={{ left: `${sigX * 100}%`, top: `${sigY * 100}%`, width: `${sigWidth * 100}%` }}
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-2 text-xs">
                    <label>
                      Page (1–{selectedDoc.pages})
                      <input
                        type="number"
                        min={1}
                        max={selectedDoc.pages}
                        value={sigPage}
                        onChange={(e) =>
                          setSigPage(Math.max(1, Math.min(selectedDoc.pages, Number(e.target.value))))
                        }
                        className="mt-1 w-full px-3 py-2 rounded-xl bg-[var(--sf)] border border-[var(--bd)] font-bold tabular-nums"
                      />
                    </label>
                    <label>
                      Size ({Math.round(sigWidth * 100)}%)
                      <input
                        type="range"
                        min={0.15}
                        max={0.55}
                        step={0.02}
                        value={sigWidth}
                        onChange={(e) => setSigWidth(Number(e.target.value))}
                        className="mt-2 w-full accent-[var(--pr)]"
                      />
                    </label>
                    <label>
                      Horizontal ({Math.round(sigX * 100)}%)
                      <input
                        type="range"
                        min={0.05}
                        max={0.75}
                        step={0.02}
                        value={sigX}
                        onChange={(e) => setSigX(Number(e.target.value))}
                        className="mt-1 w-full accent-[var(--pr)]"
                      />
                    </label>
                    <label>
                      Vertical ({Math.round(sigY * 100)}%)
                      <input
                        type="range"
                        min={0.05}
                        max={0.85}
                        step={0.02}
                        value={sigY}
                        onChange={(e) => setSigY(Number(e.target.value))}
                        className="mt-1 w-full accent-[var(--pr)]"
                      />
                    </label>
                  </div>
                </div>
              )}

              <button
                onClick={handlePlaceSignature}
                disabled={!sigDataUrl || busy}
                className="w-full py-3 rounded-2xl text-white font-bold text-sm min-h-[46px] disabled:opacity-45"
                style={{ background: 'var(--fab)' }}
              >
                Embed signature into PDF
              </button>
            </div>
          )}

          {/* 13. PASSWORD PROTECT */}
          {!lockedOut && toolDef.id === 'Password' && selectedDoc && (
            <div className="space-y-4">
              <div className="p-3 rounded-2xl bg-amber-500/15 border border-amber-500/30 text-xs font-semibold text-amber-800 dark:text-amber-200 flex gap-2">
                <Lock className="w-4 h-4 shrink-0 mt-0.5" />
                <span>
                  This applies standard PDF encryption. A lost password cannot be recovered.
                </span>
              </div>
              <input
                type="password"
                value={pdfPass}
                onChange={(e) => setPdfPass(e.target.value)}
                placeholder="Password (min 4 characters)"
                className="w-full px-3.5 py-2.5 rounded-xl bg-[var(--bg)] border border-[var(--bd)] text-sm"
              />
              <input
                type="password"
                value={pdfPassConfirm}
                onChange={(e) => setPdfPassConfirm(e.target.value)}
                placeholder="Confirm password"
                className="w-full px-3.5 py-2.5 rounded-xl bg-[var(--bg)] border border-[var(--bd)] text-sm"
              />
              <button
                onClick={handleEncrypt}
                disabled={busy || pdfPass.length < 4}
                className="w-full py-3 rounded-2xl text-white font-bold text-sm min-h-[46px] disabled:opacity-45"
                style={{ background: 'var(--fab)' }}
              >
                {busy ? 'Encrypting...' : 'Encrypt & lock PDF'}
              </button>
            </div>
          )}

          {/* 14. OCR */}
          {!lockedOut && toolDef.id === 'OCR' && (
            <div className="space-y-4">
              <p className="text-xs text-[var(--mut)]">Reads English text from scans and photos, on this phone. Straight, well-lit pages work best.</p>
              <input
                ref={ocrImgInputRef}
                type="file"
                accept="image/*"
                className="hidden"
                onChange={handleRunOcrOnImage}
              />
              <div className="flex flex-wrap gap-2">
                <button
                  onClick={handleRunOcrOnDoc}
                  disabled={!selectedDoc || busy}
                  className="flex-1 py-2.5 px-4 rounded-xl text-white font-bold text-xs min-h-[42px]"
                  style={{ background: 'var(--fab)' }}
                >
                  {busy ? 'Extracting...' : 'Extract text from PDF'}
                </button>
                <button
                  onClick={() => ocrImgInputRef.current?.click()}
                  disabled={busy}
                  className="py-2.5 px-4 rounded-xl bg-[var(--sf2)] font-bold text-xs min-h-[42px]"
                >
                  Scan image file
                </button>
              </div>

              {ocrText && (
                <div className="space-y-2.5">
                  <textarea
                    rows={8}
                    value={ocrText}
                    onChange={(e) => setOcrText(e.target.value)}
                    className="w-full p-3 rounded-2xl bg-[var(--bg)] border border-[var(--bd)] text-xs leading-relaxed"
                  />
                  <div className="flex flex-wrap gap-2">
                    <button
                      onClick={() => {
                        navigator.clipboard.writeText(ocrText).then(
                          () => showToast('Copied extracted text'),
                          () => showToast('Could not copy. Select the text and copy it by hand.'),
                        );
                      }}
                      className="px-3.5 py-2 rounded-xl bg-[var(--sf2)] text-xs font-bold flex items-center gap-1.5 min-h-[40px]"
                    >
                      <Copy className="w-3.5 h-3.5" /> Copy text
                    </button>
                    {selectedDoc && ocrPages.some((p) => p.source === 'ocr' && p.words.length > 0) && (
                      <button
                        onClick={() => saveAs('searchable', (b) => makeSearchablePdf(b, ocrPages))}
                        className="px-3.5 py-2 rounded-xl bg-[var(--pr)] text-white text-xs font-bold min-h-[40px]"
                      >
                        Save searchable PDF
                      </button>
                    )}
                    {selectedDoc && ocrPages.length > 0 && (
                      <button
                        onClick={() => run('Could not save the text', async () => {
                          await saveSearchText(selectedDoc.id, ocrText);
                          showToast('This PDF can now be found by its text');
                        })}
                        className="px-3.5 py-2 rounded-xl bg-emerald-600 text-white text-xs font-bold flex items-center gap-1.5 min-h-[40px]"
                      >
                        <Check className="w-3.5 h-3.5" /> Save to search index
                      </button>
                    )}
                    <button
                      onClick={() => {
                        run('Could not save the text', async () => {
                          await saveFile(new Blob([ocrText], { type: 'text/plain' }), `${ocrPages.length && selectedDoc ? selectedDoc.name.replace(/\.pdf$/i, '') : 'text'}.txt`);
                          showToast('Text saved to Downloads');
                        });
                      }}
                      className="px-3.5 py-2 rounded-xl bg-[var(--sf2)] text-xs font-bold flex items-center gap-1.5 min-h-[40px]"
                    >
                      <Download className="w-3.5 h-3.5" /> Export .txt
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* 15. DOCX TO PDF */}
          {toolDef.id === 'DOCX to PDF' && (
            <div className="space-y-4">
              <div className="p-3 rounded-2xl bg-[var(--sf2)] text-xs text-[var(--mut)]">
                Word files keep headings, lists, tables and pictures. Slides keep their layout, colours and
                pictures. Excel sheets become tables without charts. Old .doc and .ppt files keep their text only. Fonts can look a little different.
              </div>
              <input
                ref={docxInputRef}
                type="file"
                accept={openAccept}
                className="hidden"
                onChange={(e) => setDocxFile(e.target.files?.[0] || null)}
              />
              <button
                onClick={() => docxInputRef.current?.click()}
                className="w-full p-6 rounded-2xl border-2 border-dashed border-[var(--bd)] bg-[var(--bg)] text-center space-y-2"
              >
                <Upload className="w-7 h-7 text-amber-500 mx-auto" />
                <b className="block text-sm">
                  {docxFile ? docxFile.name : 'Choose a Word, Excel, PowerPoint or text file'}
                </b>
                <small className="block text-xs text-[var(--mut)]">
                  Processed offline with zero server uploads
                </small>
              </button>
              <button
                onClick={handleDocxConvert}
                disabled={!docxFile || busy}
                className="w-full py-3 rounded-2xl text-white font-bold text-sm min-h-[46px] disabled:opacity-45"
                style={{ background: 'var(--fab)' }}
              >
                {busy ? 'Converting...' : 'Convert to PDF'}
              </button>
            </div>
          )}
        </div>
      </div>

      <SignaturePadModal
        open={sigPadOpen}
        onClose={() => setSigPadOpen(false)}
        onSelectSignature={(url) => setSigDataUrl(url)}
      />
    </div>
  );
};
