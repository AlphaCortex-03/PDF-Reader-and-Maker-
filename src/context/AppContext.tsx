import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type {
  Annotation,
  AppSettings,
  Bookmark,
  Folder,
  PdfDocument,
  ReadingState,
  SavedSignature,
  SquircleColor,
  TabId,
  ThemeMode,
  ToolId,
} from '../types';
import { dbApi, DEFAULT_SETTINGS, seedInitialDataIfEmpty } from '../services/db';
import { errorText, inspectPdf, pdfBlob } from '../services/pdfEngine';
import { openAsPdf } from '../services/pdf/convert';
import { confirmDeviceLock, onIncomingFiles, saveFile, setStatusIcons, shareFile, takeIncomingFiles } from '../services/native';
import { useBack } from '../utils/backStack';
import { ensurePdfExtension, resolveUniqueName } from '../utils/format';
import { generateSalt, hashPin, verifyPin } from '../utils/crypto';

export interface ToastState {
  message: string;
  actionLabel?: string;
  onAction?: () => void;
}

export interface CollisionPrompt {
  desiredName: string;
  folderId: string;
  existingDoc: PdfDocument;
  onResolve: (choice: 'replace' | 'keep-both' | 'cancel', resolvedName: string) => void;
}

export type PinModalMode = 'unlock-personal' | 'unlock-app' | 'setup-pin' | 'disable-pin' | null;

export interface EditOptions {
  isPasswordProtected?: boolean;
  /** Where each old page ends up (1-based), or null when it is gone. Keeps bookmarks and notes on the right page. */
  pageMap?: (oldPage: number) => number | null;
}

interface AppContextValue {
  ready: boolean;
  activeTab: TabId;
  setActiveTab: (tab: TabId) => void;
  selectedFolderId: string | null;
  setSelectedFolderId: (id: string | null) => void;
  focusSearchTrigger: number;
  triggerFilesSearch: () => void;

  folders: Folder[];
  documents: PdfDocument[];
  activeDocuments: PdfDocument[];
  trashedDocuments: PdfDocument[];
  readingStates: ReadingState[];
  bookmarks: Bookmark[];
  annotations: Annotation[];
  signatures: SavedSignature[];
  settings: AppSettings;

  // Modals & Overlays
  createSheetOpen: boolean;
  setCreateSheetOpen: (v: boolean) => void;
  readerDocId: string | null;
  openReader: (docId: string) => void;
  closeReader: () => void;
  scannerMode: 'camera' | 'gallery' | 'idcard' | null;
  openScanner: (mode: 'camera' | 'gallery' | 'idcard', files?: File[]) => void;
  /** Photos shared from another app, waiting for the scanner screen to pick them up. */
  takeScannerFiles: () => File[];
  closeScanner: () => void;
  activeTool: { toolId: ToolId; preselectedDocId?: string } | null;
  openTool: (toolId: ToolId, preselectedDocId?: string) => void;
  closeTool: () => void;

  // Security / PIN
  personalUnlocked: boolean;
  appLocked: boolean;
  pinModalMode: PinModalMode;
  setPinModalMode: (m: PinModalMode) => void;
  requestPersonalAccess: (onGranted?: () => void) => void;
  lockPersonalFolder: () => void;
  setupPin: (pin: string, enableBiometric: boolean) => Promise<void>;
  disablePin: () => void;
  /** Resolves to null when unlocked, otherwise to the message to show. */
  attemptPinUnlock: (pin: string) => Promise<string | null>;
  attemptBiometricUnlock: () => Promise<void>;
  resetPinViaDeviceLock: () => Promise<void>;

  // Toast & Collision
  toast: ToastState | null;
  showToast: (message: string, actionLabel?: string, onAction?: () => void) => void;
  collisionPrompt: CollisionPrompt | null;
  dismissCollision: () => void;

  // Settings & Theme
  updateSettings: (patch: Partial<AppSettings>) => Promise<void>;
  cycleTheme: () => void;

  // Folder Actions
  createFolder: (name: string, color?: SquircleColor) => Promise<Folder>;
  renameFolder: (folderId: string, newName: string) => Promise<boolean>;
  deleteFolder: (folderId: string) => Promise<boolean>;

  // Document Actions
  saveNewPdf: (params: {
    name: string;
    folderId: string;
    bytes: Uint8Array;
    isScan?: boolean;
    extractedTextOverride?: string;
    collisionStrategy?: 'ask' | 'keep-both' | 'replace';
  }) => Promise<PdfDocument | null>;
  updateDocumentBytes: (
    docId: string,
    bytes: Uint8Array,
    opts?: EditOptions,
  ) => Promise<PdfDocument | null>;
  /** Remember a document as it is now. Calling the result puts everything back. */
  snapshotDocument: (docId: string) => () => Promise<void>;
  saveSearchText: (docId: string, text: string) => Promise<void>;
  renameDocument: (docId: string, newName: string) => Promise<boolean>;
  moveDocument: (docId: string, targetFolderId: string, copy?: boolean) => Promise<boolean>;
  toggleFavorite: (docId: string) => Promise<void>;
  softDeleteDocuments: (docIds: string[]) => Promise<void>;
  restoreDocuments: (docIds: string[]) => Promise<void>;
  permanentlyDeleteDocuments: (docIds: string[]) => Promise<void>;
  emptyRecycleBin: () => Promise<void>;
  shareDocument: (doc: PdfDocument) => Promise<void>;
  saveCopyToDevice: (doc: PdfDocument) => Promise<void>;

  // Reader Metadata Actions
  updateReadingState: (state: ReadingState) => Promise<void>;
  toggleBookmark: (docId: string, page: number, label?: string) => Promise<void>;
  addAnnotation: (ann: Omit<Annotation, 'id' | 'createdAt'>) => Promise<Annotation>;
  deleteAnnotation: (annId: string) => Promise<void>;
  clearDocAnnotations: (docId: string) => Promise<void>;
  saveSignature: (name: string, dataUrl: string) => Promise<SavedSignature>;
  deleteSignature: (sigId: string) => Promise<void>;

  // Reload after ZIP restore
  reloadFromDb: () => Promise<void>;
}

const AppContext = createContext<AppContextValue | null>(null);

export function AppProvider({ children }: { children: React.ReactNode }) {
  const [ready, setReady] = useState(false);
  const [activeTab, setActiveTab] = useState<TabId>('home');
  const [selectedFolderId, setSelectedFolderId] = useState<string | null>(null);
  const [focusSearchTrigger, setFocusSearchTrigger] = useState(0);

  const [folders, setFolders] = useState<Folder[]>([]);
  const [documents, setDocumentsState] = useState<PdfDocument[]>([]);
  // The ref is always current, so several saves in a row see each other's names.
  const documentsRef = useRef<PdfDocument[]>([]);
  const setDocuments = useCallback(
    (next: PdfDocument[] | ((prev: PdfDocument[]) => PdfDocument[])) => {
      documentsRef.current = typeof next === 'function' ? next(documentsRef.current) : next;
      setDocumentsState(documentsRef.current);
    },
    [],
  );
  const [readingStates, setReadingStates] = useState<ReadingState[]>([]);
  const [bookmarks, setBookmarks] = useState<Bookmark[]>([]);
  const [annotations, setAnnotations] = useState<Annotation[]>([]);
  const [signatures, setSignatures] = useState<SavedSignature[]>([]);
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_SETTINGS);

  const [createSheetOpen, setCreateSheetOpen] = useState(false);
  const [readerDocId, setReaderDocId] = useState<string | null>(null);
  const [scannerMode, setScannerMode] = useState<'camera' | 'gallery' | 'idcard' | null>(null);
  const [activeTool, setActiveTool] = useState<{
    toolId: ToolId;
    preselectedDocId?: string;
  } | null>(null);

  const [personalSession, setPersonalUnlocked] = useState(false);
  const personalUnlocked = personalSession || !settings.pinEnabled;
  const [appLocked, setAppLocked] = useState(false);
  const [pinModalMode, setPinModalModeState] = useState<PinModalMode>(null);
  const pendingPersonalCallback = useRef<(() => void) | null>(null);
  const setPinModalMode = useCallback((m: PinModalMode) => {
    // Closing the dialog, or locking the app, drops whatever was waiting for the PIN.
    if (m === null || m === 'unlock-app') pendingPersonalCallback.current = null;
    setPinModalModeState(m);
  }, []);

  const [toast, setToast] = useState<ToastState | null>(null);
  const toastTimer = useRef<number | null>(null);
  const [collisionPrompt, setCollisionPrompt] = useState<CollisionPrompt | null>(null);

  const showToast = useCallback(
    (message: string, actionLabel?: string, onAction?: () => void) => {
      setToast({ message, actionLabel, onAction });
      if (toastTimer.current) window.clearTimeout(toastTimer.current);
      toastTimer.current = window.setTimeout(() => {
        setToast(null);
      }, actionLabel ? 4200 : 2400);
    },
    [],
  );

  const applyThemeToDom = useCallback((theme: ThemeMode) => {
    document.documentElement.dataset.theme = theme;
    setStatusIcons(theme === 'dark');
  }, []);

  const booted = useRef(false);
  const [bootError, setBootError] = useState(false);
  const reloadFromDb = useCallback(async () => {
    const data = await seedInitialDataIfEmpty();
    setFolders(data.folders);
    setDocuments(data.documents);
    setReadingStates(data.readingStates);
    setBookmarks(data.bookmarks);
    setAnnotations(data.annotations);
    setSignatures(data.signatures);
    setSettings(data.settings);
    applyThemeToDom(data.settings.theme);
    if (!booted.current && data.settings.pinEnabled && data.settings.lockWholeApp) {
      setAppLocked(true);
      setPinModalMode('unlock-app');
    }
    booted.current = true;
    setReady(true);
  }, [applyThemeToDom, setDocuments, setPinModalMode]);

  useEffect(() => {
    reloadFromDb().catch((e) => { console.error(e); setBootError(true); });
    navigator.storage?.persist?.().catch(() => {});
  }, [reloadFromDb]);

  // Lock again after the chosen time without a touch, including time spent in other apps.
  useEffect(() => {
    if (!settings.pinEnabled || settings.autoLockMinutes <= 0 || appLocked) return;
    if (!personalSession && !settings.lockWholeApp) return;
    let last = Date.now();
    const check = () => {
      if (Date.now() - last < settings.autoLockMinutes * 60_000) return;
      setPersonalUnlocked(false);
      const open = documentsRef.current.find((d) => d.id === readerDocId);
      if (settings.lockWholeApp) {
        setAppLocked(true);
        setPinModalMode('unlock-app');
      } else if (open?.folderId === 'folder-personal') setReaderDocId(null);
    };
    const touch = () => { check(); last = Date.now(); };
    const onShow = () => { if (!document.hidden) check(); };
    const timer = window.setInterval(check, 5000);
    window.addEventListener('pointerdown', touch, true);
    document.addEventListener('visibilitychange', onShow);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('pointerdown', touch, true);
      document.removeEventListener('visibilitychange', onShow);
    };
  }, [personalSession, appLocked, readerDocId, setPinModalMode,
    settings.pinEnabled, settings.autoLockMinutes, settings.lockWholeApp]);

  const activeDocuments = useMemo(
    () => documents.filter((d) => d.deletedAt === null),
    [documents],
  );

  const trashedDocuments = useMemo(
    () => documents.filter((d) => d.deletedAt !== null),
    [documents],
  );

  const updateSettings = useCallback(
    async (patch: Partial<AppSettings>) => {
      setSettings((prev) => {
        const next = { ...prev, ...patch };
        dbApi.saveSettings(next);
        if (patch.theme) applyThemeToDom(patch.theme);
        return next;
      });
    },
    [applyThemeToDom],
  );

  const cycleTheme = useCallback(() => {
    const order: ThemeMode[] = ['light', 'golden', 'dark'];
    const labels: Record<ThemeMode, string> = {
      light: 'Porcelain theme',
      golden: 'Golden theme',
      dark: 'Midnight theme',
    };
    const next = order[(order.indexOf(settings.theme) + 1) % order.length];
    updateSettings({ theme: next });
    showToast(labels[next]);
  }, [settings.theme, updateSettings, showToast]);

  const triggerFilesSearch = useCallback(() => {
    setActiveTab('files');
    setFocusSearchTrigger((c) => c + 1);
  }, []);

  const openReader = useCallback(
    (docId: string) => {
      // The current list: a file saved a moment ago is not in the last render's copy yet.
      const doc = documentsRef.current.find((d) => d.id === docId);
      if (!doc) return;
      if (doc.folderId === 'folder-personal' && settings.pinEnabled && !personalUnlocked) {
        pendingPersonalCallback.current = () => setReaderDocId(docId);
        setPinModalMode('unlock-personal');
        return;
      }
      setReaderDocId(docId);
    },
    [settings.pinEnabled, personalUnlocked],
  );

  const closeReader = useCallback(() => setReaderDocId(null), []);

  const scannerFiles = useRef<File[]>([]);
  const takeScannerFiles = useCallback(() => scannerFiles.current.splice(0), []);
  const openScanner = useCallback((mode: 'camera' | 'gallery' | 'idcard', files: File[] = []) => {
    scannerFiles.current = files;
    setCreateSheetOpen(false);
    setScannerMode(mode);
  }, []);

  const closeScanner = useCallback(() => setScannerMode(null), []);

  const openTool = useCallback((toolId: ToolId, preselectedDocId?: string) => {
    setCreateSheetOpen(false);
    if (toolId === 'Image to PDF') {
      setScannerMode('gallery');
      return;
    }
    setActiveTool({ toolId, preselectedDocId });
  }, []);

  const closeTool = useCallback(() => setActiveTool(null), []);

  // PIN & Security
  const requestPersonalAccess = useCallback(
    (onGranted?: () => void) => {
      if (!settings.pinEnabled) {
        if (onGranted) {
          onGranted();
        } else {
          setPinModalMode('setup-pin');
        }
        return;
      }
      if (personalUnlocked) {
        onGranted?.();
        return;
      }
      pendingPersonalCallback.current = onGranted || null;
      setPinModalMode('unlock-personal');
    },
    [settings.pinEnabled, personalUnlocked],
  );

  const lockPersonalFolder = useCallback(() => {
    setPersonalUnlocked(false);
    showToast('Personal folder locked');
  }, [showToast]);

  const setupPin = useCallback(
    async (pin: string, enableBiometric: boolean) => {
      const salt = generateSalt();
      const hash = await hashPin(pin, salt);
      await updateSettings({
        pinEnabled: true,
        pinHash: hash,
        pinSalt: salt,
        biometricEnabled: enableBiometric,
      });
      const cb = pendingPersonalCallback.current;
      setPersonalUnlocked(true);
      setAppLocked(false);
      setPinModalMode(null);
      showToast('PIN lock enabled for Personal folder');
      cb?.();
    },
    [updateSettings, showToast],
  );

  const finishUnlock = useCallback(() => {
    const cb = pendingPersonalCallback.current;
    setPersonalUnlocked(true);
    setAppLocked(false);
    setPinModalMode(null);
    cb?.();
  }, [setPinModalMode]);

  /** Turning the lock off needs the current PIN first. */
  const disablePin = useCallback(() => {
    pendingPersonalCallback.current = () => {
      updateSettings({
        pinEnabled: false, pinHash: null, pinSalt: null, biometricEnabled: false, lockWholeApp: false,
      });
      showToast('PIN lock disabled');
    };
    setPinModalMode('disable-pin');
  }, [updateSettings, showToast, setPinModalMode]);

  const attemptPinUnlock = useCallback(
    async (pin: string): Promise<string | null> => {
      if (!settings.pinHash || !settings.pinSalt) return 'No PIN is set';
      const tries = JSON.parse(localStorage.getItem('pin_tries') || '{"count":0,"until":0}');
      const wait = Math.ceil((tries.until - Date.now()) / 1000);
      if (wait > 0) return `Too many attempts. Try again in ${wait} seconds.`;
      if (await verifyPin(pin, settings.pinSalt, settings.pinHash)) {
        localStorage.removeItem('pin_tries');
        finishUnlock();
        return null;
      }
      const count = tries.count + 1;
      // From the fifth miss on, each further miss doubles the wait, up to an hour.
      const until = count >= 5 ? Date.now() + Math.min(3600, 30 * 2 ** (count - 5)) * 1000 : 0;
      localStorage.setItem('pin_tries', JSON.stringify({ count, until }));
      return 'Incorrect PIN. Try again.';
    },
    [settings.pinHash, settings.pinSalt, finishUnlock],
  );

  const attemptBiometricUnlock = useCallback(async () => {
    const r = await confirmDeviceLock('PDF Reader & Maker', 'Confirm it is you');
    if (r === 'ok') finishUnlock();
    else if (r === 'unavailable') showToast('Set up a screen lock in your phone settings first');
  }, [finishUnlock, showToast]);

  /** The old PIN stays in force until a new one has been saved. */
  const resetPinViaDeviceLock = useCallback(async () => {
    const r = await confirmDeviceLock('Reset PIN', 'Confirm your phone screen lock');
    if (r === 'ok') {
      localStorage.removeItem('pin_tries');
      setPinModalMode('setup-pin');
    } else {
      showToast(r === 'unavailable'
        ? 'This needs a phone screen lock, and none is set up'
        : 'Screen lock was not confirmed');
    }
  }, [showToast, setPinModalMode]);

  // Folder Operations (strictly adhering to PRD §8.3)
  const createFolder = useCallback(
    async (name: string, color: SquircleColor = 'cyan'): Promise<Folder> => {
      const trimmed = name.trim() || `Folder ${folders.length + 1}`;
      const newFolder: Folder = {
        id: `folder-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        name: trimmed,
        type: 'custom',
        locked: false,
        color,
        icon: 'folder',
        createdAt: Date.now(),
      };
      await dbApi.saveFolder(newFolder);
      setFolders((prev) => [...prev, newFolder]);
      showToast(`Created folder "${trimmed}"`);
      return newFolder;
    },
    [folders.length, showToast],
  );

  const renameFolder = useCallback(
    async (folderId: string, newName: string): Promise<boolean> => {
      const folder = folders.find((f) => f.id === folderId);
      if (!folder) return false;
      if (folder.type === 'personal' || folder.type === 'office') {
        showToast(`${folder.name} folder cannot be renamed`);
        return false;
      }
      const trimmed = newName.trim();
      if (!trimmed) return false;
      const updated: Folder = { ...folder, name: trimmed };
      await dbApi.saveFolder(updated);
      setFolders((prev) => prev.map((f) => (f.id === folderId ? updated : f)));
      showToast(`Renamed folder to "${trimmed}"`);
      return true;
    },
    [folders, showToast],
  );

  const deleteFolder = useCallback(
    async (folderId: string): Promise<boolean> => {
      const folder = folders.find((f) => f.id === folderId);
      if (!folder) return false;
      if (folder.type === 'personal' || folder.type === 'office') {
        showToast(`${folder.name} folder cannot be deleted`);
        return false;
      }
      // Move contained documents to Office before deleting folder so zero data loss occurs
      const docsInFolder = documents.filter((d) => d.folderId === folderId);
      for (const d of docsInFolder) {
        const moved = { ...d, folderId: 'folder-office', modifiedAt: Date.now() };
        await dbApi.saveDocument(moved);
      }
      setDocuments((prev) =>
        prev.map((d) =>
          d.folderId === folderId ? { ...d, folderId: 'folder-office', modifiedAt: Date.now() } : d,
        ),
      );
      await dbApi.deleteFolder(folderId);
      setFolders((prev) => prev.filter((f) => f.id !== folderId));
      if (selectedFolderId === folderId) setSelectedFolderId(null);
      showToast(
        docsInFolder.length > 0
          ? `Deleted "${folder.name}" (moved ${docsInFolder.length} file(s) to Office)`
          : `Deleted folder "${folder.name}"`,
      );
      return true;
    },
    [folders, documents, selectedFolderId, showToast],
  );

  const dismissCollision = useCallback(() => setCollisionPrompt(null), []);

  // Document Operations
  const saveNewPdf = useCallback(
    async (params: {
      name: string;
      folderId: string;
      bytes: Uint8Array;
      isScan?: boolean;
      extractedTextOverride?: string;
      collisionStrategy?: 'ask' | 'keep-both' | 'replace';
    }): Promise<PdfDocument | null> => {
      // A remembered folder may have been deleted since.
      if (!folders.some((f) => f.id === params.folderId)) params = { ...params, folderId: 'folder-office' };
      const targetName = ensurePdfExtension(params.name);
      const folderDocs = documentsRef.current.filter(
        (d) => d.folderId === params.folderId && d.deletedAt === null,
      );
      const existing = folderDocs.find(
        (d) => d.name.toLowerCase() === targetName.toLowerCase(),
      );

      let finalName = targetName;
      let replaceDoc: PdfDocument | null = null;

      if (existing) {
        const strategy = params.collisionStrategy ?? 'ask';
        if (strategy === 'keep-both') {
          finalName = resolveUniqueName(
            targetName,
            folderDocs.map((d) => d.name),
          );
        } else if (strategy === 'replace') {
          replaceDoc = existing;
        } else {
          const decision = await new Promise<{
            choice: 'replace' | 'keep-both' | 'cancel';
            resolvedName: string;
          }>((resolve) => {
            setCollisionPrompt({
              desiredName: targetName,
              folderId: params.folderId,
              existingDoc: existing,
              onResolve: (choice, resolvedName) => {
                setCollisionPrompt(null);
                resolve({ choice, resolvedName });
              },
            });
          });
          if (decision.choice === 'cancel') return null;
          if (decision.choice === 'replace') replaceDoc = existing;
          else {
            finalName = resolveUniqueName(
              decision.resolvedName || targetName,
              folderDocs.map((d) => d.name),
            );
          }
        }
      }

      const inspected = await inspectPdf(params.bytes);
      const now = Date.now();
      const doc: PdfDocument = replaceDoc
        ? {
            ...replaceDoc,
            name: finalName,
            pages: inspected.pages,
            sizeBytes: params.bytes.byteLength,
            modifiedAt: now,
            isScan: params.isScan ?? replaceDoc.isScan,
            thumbnailDataUrl: inspected.thumbnailDataUrl,
            pdfBytes: pdfBlob(params.bytes),
            extractedText: params.extractedTextOverride ?? inspected.extractedText,
            isPasswordProtected: inspected.isPasswordProtected,
          }
        : {
            id: `doc-${now}-${Math.random().toString(36).slice(2, 7)}`,
            folderId: params.folderId,
            name: finalName,
            pages: inspected.pages,
            sizeBytes: params.bytes.byteLength,
            createdAt: now,
            modifiedAt: now,
            favorite: false,
            isScan: Boolean(params.isScan),
            deletedAt: null,
            thumbnailDataUrl: inspected.thumbnailDataUrl,
            pdfBytes: pdfBlob(params.bytes),
            extractedText: params.extractedTextOverride ?? inspected.extractedText,
            isPasswordProtected: inspected.isPasswordProtected,
          };

      await dbApi.saveDocument(doc);
      setDocuments((prev) =>
        replaceDoc ? prev.map((d) => (d.id === doc.id ? doc : d)) : [doc, ...prev],
      );
      return doc;
    },
    [folders, setDocuments],
  );

  const updateDocumentBytes = useCallback(
    async (docId: string, bytes: Uint8Array, opts: EditOptions = {}): Promise<PdfDocument | null> => {
      const existing = documentsRef.current.find((d) => d.id === docId);
      if (!existing) return null;
      // Encrypting also clears the preview and search text, which would otherwise reveal the content.
      const info = opts.isPasswordProtected
        ? { pages: existing.pages, thumbnailDataUrl: null, extractedText: '', isPasswordProtected: true }
        : await inspectPdf(bytes);
      const updated: PdfDocument = {
        ...existing,
        ...info,
        sizeBytes: bytes.byteLength,
        modifiedAt: Date.now(),
        pdfBytes: pdfBlob(bytes),
      };
      await dbApi.saveDocument(updated);
      setDocuments((prev) => prev.map((d) => (d.id === docId ? updated : d)));

      if (opts.pageMap) {
        const map = opts.pageMap;
        const remap = async <T extends { documentId: string; page: number; id: string }>(
          list: T[], save: (x: T) => Promise<void>, remove: (id: string) => Promise<void>,
        ): Promise<T[]> => {
          const out: T[] = [];
          for (const item of list) {
            if (item.documentId !== docId) { out.push(item); continue; }
            const page = map(item.page);
            if (page === null) { await remove(item.id); continue; }
            const moved = page === item.page ? item : { ...item, page };
            if (moved !== item) await save(moved);
            out.push(moved);
          }
          return out;
        };
        setBookmarks(await remap(bookmarks, dbApi.saveBookmark, dbApi.deleteBookmark));
        setAnnotations(await remap(annotations, dbApi.saveAnnotation, dbApi.deleteAnnotation));
      }
      return updated;
    },
    [bookmarks, annotations, setDocuments],
  );

  const snapshotDocument = useCallback(
    (docId: string) => {
      const doc = documentsRef.current.find((d) => d.id === docId);
      const marks = bookmarks.filter((b) => b.documentId === docId);
      const notes = annotations.filter((a) => a.documentId === docId);
      return async () => {
        if (!doc) return;
        try {
          await dbApi.saveDocument(doc);
          for (const b of marks) await dbApi.saveBookmark(b);
          for (const a of notes) await dbApi.saveAnnotation(a);
          setDocuments((prev) => prev.map((d) => (d.id === docId ? doc : d)));
          setBookmarks((prev) => [...prev.filter((b) => b.documentId !== docId), ...marks]);
          setAnnotations((prev) => [...prev.filter((a) => a.documentId !== docId), ...notes]);
          showToast('Change undone');
        } catch (e) {
          showToast(errorText(e, 'Could not undo the change'));
        }
      };
    },
    [bookmarks, annotations, setDocuments, showToast],
  );

  const saveSearchText = useCallback(
    async (docId: string, text: string) => {
      const doc = documentsRef.current.find((d) => d.id === docId);
      if (!doc) return;
      const updated = { ...doc, extractedText: text };
      await dbApi.saveDocument(updated);
      setDocuments((prev) => prev.map((d) => (d.id === docId ? updated : d)));
    },
    [setDocuments],
  );

  const renameDocument = useCallback(
    async (docId: string, newName: string): Promise<boolean> => {
      const doc = documentsRef.current.find((d) => d.id === docId);
      if (!doc) return false;
      const cleanName = ensurePdfExtension(newName);
      const siblings = documentsRef.current.filter(
        (d) => d.id !== docId && d.folderId === doc.folderId && d.deletedAt === null,
      );
      const conflict = siblings.find(
        (d) => d.name.toLowerCase() === cleanName.toLowerCase(),
      );
      const finalName = conflict
        ? resolveUniqueName(
            cleanName,
            siblings.map((s) => s.name),
          )
        : cleanName;

      const updated: PdfDocument = { ...doc, name: finalName, modifiedAt: Date.now() };
      await dbApi.saveDocument(updated);
      setDocuments((prev) => prev.map((d) => (d.id === docId ? updated : d)));
      showToast(`Renamed to ${finalName}`);
      return true;
    },
    [showToast],
  );

  const moveDocument = useCallback(
    async (docId: string, targetFolderId: string, copy = false): Promise<boolean> => {
      const doc = documentsRef.current.find((d) => d.id === docId);
      if (!doc) return false;
      const targetDocs = documentsRef.current.filter(
        (d) => d.folderId === targetFolderId && d.deletedAt === null && d.id !== docId,
      );
      const finalName = resolveUniqueName(
        doc.name,
        targetDocs.map((d) => d.name),
      );

      if (copy) {
        const now = Date.now();
        const cloned: PdfDocument = {
          ...doc,
          id: `doc-${now}-${Math.random().toString(36).slice(2, 7)}`,
          folderId: targetFolderId,
          name: finalName,
          createdAt: now,
          modifiedAt: now,
        };
        await dbApi.saveDocument(cloned);
        setDocuments((prev) => [cloned, ...prev]);
        showToast(`Copied "${finalName}"`);
      } else {
        const moved: PdfDocument = {
          ...doc,
          folderId: targetFolderId,
          name: finalName,
          modifiedAt: Date.now(),
        };
        await dbApi.saveDocument(moved);
        setDocuments((prev) => prev.map((d) => (d.id === docId ? moved : d)));
        const folderName = folders.find((f) => f.id === targetFolderId)?.name ?? 'folder';
        showToast(`Moved to ${folderName}`);
      }
      return true;
    },
    [folders, showToast],
  );

  const toggleFavorite = useCallback(
    async (docId: string) => {
      const doc = documentsRef.current.find((d) => d.id === docId);
      if (!doc) return;
      const updated = { ...doc, favorite: !doc.favorite };
      await dbApi.saveDocument(updated);
      setDocuments((prev) => prev.map((d) => (d.id === docId ? updated : d)));
      showToast(updated.favorite ? 'Added to favorites' : 'Removed from favorites');
    },
    [showToast],
  );

  const restoreDocuments = useCallback(
    async (docIds: string[]) => {
      const idSet = new Set(docIds);
      const updatedList: PdfDocument[] = [];
      for (const d of documentsRef.current) {
        if (idSet.has(d.id)) {
          const restored = { ...d, deletedAt: null };
          await dbApi.saveDocument(restored);
          updatedList.push(restored);
        } else {
          updatedList.push(d);
        }
      }
      setDocuments(updatedList);
      showToast(`Restored ${docIds.length} file${docIds.length > 1 ? 's' : ''}`);
    },
    [showToast],
  );

  const softDeleteDocuments = useCallback(
    async (docIds: string[]) => {
      const idSet = new Set(docIds);
      const now = Date.now();
      const updatedList: PdfDocument[] = [];
      for (const d of documentsRef.current) {
        if (idSet.has(d.id)) {
          const trashed = { ...d, deletedAt: now };
          await dbApi.saveDocument(trashed);
          updatedList.push(trashed);
        } else {
          updatedList.push(d);
        }
      }
      setDocuments(updatedList);
      showToast(
        `Moved ${docIds.length} file${docIds.length > 1 ? 's' : ''} to Recycle Bin`,
        'Undo',
        () => restoreDocuments(docIds),
      );
    },
    [restoreDocuments, showToast],
  );

  const permanentlyDeleteDocuments = useCallback(
    async (docIds: string[]) => {
      const idSet = new Set(docIds);
      for (const id of docIds) {
        await dbApi.deleteDocumentPermanently(id);
      }
      setDocuments((prev) => prev.filter((d) => !idSet.has(d.id)));
      showToast('Permanently deleted');
    },
    [showToast],
  );

  const emptyRecycleBin = useCallback(async () => {
    const ids = trashedDocuments.map((d) => d.id);
    await permanentlyDeleteDocuments(ids);
  }, [trashedDocuments, permanentlyDeleteDocuments]);

  const saveCopyToDevice = useCallback(
    async (doc: PdfDocument) => {
      try {
        await saveFile(doc.pdfBytes, ensurePdfExtension(doc.name));
        showToast(`Saved ${doc.name} to Downloads`);
      } catch (e) {
        showToast(errorText(e, 'Could not save the file'));
      }
    },
    [showToast],
  );

  const shareDocument = useCallback(
    async (doc: PdfDocument) => {
      try {
        const shared = await shareFile(doc.pdfBytes, ensurePdfExtension(doc.name));
        if (!shared) showToast(`Sharing is not available here, so ${doc.name} was saved to Downloads`);
      } catch (e) {
        showToast(errorText(e, 'Could not share the file'));
      }
    },
    [showToast],
  );

  // Files opened with, or shared to, this app.
  const [incoming, setIncoming] = useState(0);
  useEffect(() => onIncomingFiles(() => setIncoming((n) => n + 1)), []);
  useEffect(() => {
    if (!ready || appLocked) return;
    (async () => {
      try {
        const files = await takeIncomingFiles();
        const images = files.filter((f) => f.type.startsWith('image/'));
        const pdfs = files.filter((f) => !f.type.startsWith('image/'));
        let last: PdfDocument | null = null;
        for (const f of pdfs) {
          const opened = await openAsPdf(f);
          last = await saveNewPdf({
            name: opened.name, folderId: settings.defaultSaveFolderId, bytes: opened.bytes, collisionStrategy: 'keep-both',
          });
          if (opened.textOnly) showToast('Old Office file: showing its text only');
        }
        if (images.length) openScanner('gallery', images);
        else if (last) setReaderDocId(last.id);
      } catch (e) {
        showToast(errorText(e, 'That file could not be opened'));
      }
    })();
  }, [ready, appLocked, incoming]);

  const updateReadingState = useCallback(async (state: ReadingState) => {
    await dbApi.saveReadingState(state);
    setReadingStates((prev) => {
      const idx = prev.findIndex((r) => r.documentId === state.documentId);
      if (idx >= 0) {
        const next = [...prev];
        next[idx] = state;
        return next;
      }
      return [...prev, state];
    });
  }, []);

  const toggleBookmark = useCallback(
    async (docId: string, page: number, label?: string) => {
      const existing = bookmarks.find((b) => b.documentId === docId && b.page === page);
      if (existing) {
        await dbApi.deleteBookmark(existing.id);
        setBookmarks((prev) => prev.filter((b) => b.id !== existing.id));
        showToast(`Removed bookmark on page ${page}`);
      } else {
        const b: Bookmark = {
          id: `bm-${Date.now()}`,
          documentId: docId,
          page,
          label: label || `Page ${page}`,
          createdAt: Date.now(),
        };
        await dbApi.saveBookmark(b);
        setBookmarks((prev) => [...prev, b]);
        showToast(`Bookmarked page ${page}`);
      }
    },
    [bookmarks, showToast],
  );

  const addAnnotation = useCallback(
    async (ann: Omit<Annotation, 'id' | 'createdAt'>): Promise<Annotation> => {
      const created: Annotation = {
        ...ann,
        id: `ann-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        createdAt: Date.now(),
      };
      await dbApi.saveAnnotation(created);
      setAnnotations((prev) => [...prev, created]);
      return created;
    },
    [],
  );

  const deleteAnnotation = useCallback(async (annId: string) => {
    await dbApi.deleteAnnotation(annId);
    setAnnotations((prev) => prev.filter((a) => a.id !== annId));
  }, []);

  const clearDocAnnotations = useCallback(
    async (docId: string) => {
      const target = annotations.filter((a) => a.documentId === docId);
      for (const a of target) await dbApi.deleteAnnotation(a.id);
      setAnnotations((prev) => prev.filter((a) => a.documentId !== docId));
    },
    [annotations],
  );

  const saveSignature = useCallback(
    async (name: string, dataUrl: string): Promise<SavedSignature> => {
      const sig: SavedSignature = {
        id: `sig-${Date.now()}`,
        name: name.trim() || 'My Signature',
        dataUrl,
        createdAt: Date.now(),
      };
      await dbApi.saveSignature(sig);
      setSignatures((prev) => [sig, ...prev]);
      return sig;
    },
    [],
  );

  const deleteSignature = useCallback(async (sigId: string) => {
    await dbApi.deleteSignature(sigId);
    setSignatures((prev) => prev.filter((s) => s.id !== sigId));
  }, []);

  useBack(collisionPrompt !== null, () => collisionPrompt?.onResolve('cancel', ''));

  if (bootError) {
    return (
      <div className="min-h-screen grid place-items-center p-6 text-center text-sm">
        <div className="space-y-3">
          <p className="font-bold">Your files could not be loaded.</p>
          <p className="text-[var(--mut)]">They have not been deleted. Check that the device has free storage.</p>
          <button onClick={() => window.location.reload()} className="px-5 py-2.5 rounded-xl bg-[var(--pr)] text-white font-bold">
            Try again
          </button>
        </div>
      </div>
    );
  }

  const value: AppContextValue = {
    ready,
    activeTab,
    setActiveTab,
    selectedFolderId,
    setSelectedFolderId,
    focusSearchTrigger,
    triggerFilesSearch,
    folders,
    documents,
    activeDocuments,
    trashedDocuments,
    readingStates,
    bookmarks,
    annotations,
    signatures,
    settings,
    createSheetOpen,
    setCreateSheetOpen,
    readerDocId,
    openReader,
    closeReader,
    scannerMode,
    openScanner,
    takeScannerFiles,
    closeScanner,
    activeTool,
    openTool,
    closeTool,
    personalUnlocked,
    appLocked,
    pinModalMode,
    setPinModalMode,
    requestPersonalAccess,
    lockPersonalFolder,
    setupPin,
    disablePin,
    attemptPinUnlock,
    attemptBiometricUnlock,
    resetPinViaDeviceLock,
    toast,
    showToast,
    collisionPrompt,
    dismissCollision,
    updateSettings,
    cycleTheme,
    createFolder,
    renameFolder,
    deleteFolder,
    saveNewPdf,
    updateDocumentBytes,
    snapshotDocument,
    saveSearchText,
    renameDocument,
    moveDocument,
    toggleFavorite,
    softDeleteDocuments,
    restoreDocuments,
    permanentlyDeleteDocuments,
    emptyRecycleBin,
    shareDocument,
    saveCopyToDevice,
    updateReadingState,
    toggleBookmark,
    addAnnotation,
    deleteAnnotation,
    clearDocAnnotations,
    saveSignature,
    deleteSignature,
    reloadFromDb,
  };

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

export function useApp() {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp must be used inside AppProvider');
  return ctx;
}
