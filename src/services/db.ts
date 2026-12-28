import type {
  Annotation,
  AppSettings,
  Bookmark,
  Folder,
  PdfDocument,
  ReadingState,
  SavedSignature,
} from '../types';
import { createStarterPdf, inspectPdf } from './pdfEngine';

const DB_NAME = 'pdf_reader_maker_db';
const DB_VERSION = 1;

const STORES = {
  folders: 'folders',
  documents: 'documents',
  readingStates: 'readingStates',
  bookmarks: 'bookmarks',
  annotations: 'annotations',
  signatures: 'signatures',
  settings: 'settings',
} as const;

export const DEFAULT_SETTINGS: AppSettings = {
  theme: 'light',
  pinEnabled: false,
  pinHash: null,
  pinSalt: null,
  biometricEnabled: false,
  lockWholeApp: false,
  autoLockMinutes: 5,
  keepScreenAwake: false,
  defaultCompression: 'high',
  defaultSaveFolderId: 'folder-education',
  rememberSaveFolder: false,
  sortBy: 'modifiedAt',
  sortDir: 'desc',
  autoCapture: true,
  settingsVersion: 2,
};

let connection: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  connection ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORES.folders)) {
        db.createObjectStore(STORES.folders, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORES.documents)) {
        db.createObjectStore(STORES.documents, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORES.readingStates)) {
        db.createObjectStore(STORES.readingStates, { keyPath: 'documentId' });
      }
      if (!db.objectStoreNames.contains(STORES.bookmarks)) {
        db.createObjectStore(STORES.bookmarks, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORES.annotations)) {
        db.createObjectStore(STORES.annotations, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORES.signatures)) {
        db.createObjectStore(STORES.signatures, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORES.settings)) {
        db.createObjectStore(STORES.settings, { keyPath: 'key' });
      }
    };
    req.onsuccess = () => {
      // Android can drop the connection while the app is in the background; reopen on next use.
      req.result.onclose = () => { connection = null; };
      resolve(req.result);
    };
    req.onerror = () => { connection = null; reject(req.error); };
  });
  return connection;
}

/** Version 1 kept every PDF as raw bytes, which loaded the whole library into memory. Convert one at a time. */
async function migrateBytesToBlobs(): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORES.documents, 'readwrite');
    tx.objectStore(STORES.documents).openCursor().onsuccess = (e) => {
      const cursor = (e.target as IDBRequest<IDBCursorWithValue | null>).result;
      if (!cursor) return;
      const bytes = cursor.value.pdfBytes;
      if (!(bytes instanceof Blob)) {
        cursor.update({ ...cursor.value, pdfBytes: new Blob([bytes], { type: 'application/pdf' }) });
      }
      cursor.continue();
    };
    tx.oncomplete = () => resolve();
    tx.onerror = tx.onabort = () => reject(tx.error);
  });
}

async function getAll<T>(storeName: string): Promise<T[]> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readonly');
    const req = tx.objectStore(storeName).getAll();
    req.onsuccess = () => resolve(req.result as T[]);
    req.onerror = () => reject(req.error);
  });
}

async function putItem<T>(storeName: string, item: T): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    tx.objectStore(storeName).put(item);
    tx.oncomplete = () => resolve();
    tx.onerror = tx.onabort = () => reject(tx.error);
  });
}

async function deleteItem(storeName: string, key: string): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    tx.objectStore(storeName).delete(key);
    tx.oncomplete = () => resolve();
    tx.onerror = tx.onabort = () => reject(tx.error);
  });
}

export async function loadSettings(): Promise<AppSettings> {
  const db = await openDb();
  const record = await new Promise<{ key: string; value: AppSettings } | undefined>(
    (resolve, reject) => {
      const tx = db.transaction(STORES.settings, 'readonly');
      const req = tx.objectStore(STORES.settings).get('app_settings');
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    },
  );
  if (record?.value) {
    const saved: AppSettings = { ...DEFAULT_SETTINGS, settingsVersion: 1, ...(record.value as Partial<AppSettings>) };
    if (saved.settingsVersion < 2) {
      // "Medium" was the old default rather than a choice, and it is why PDFs looked soft.
      if (saved.defaultCompression === 'medium') saved.defaultCompression = 'high';
      saved.settingsVersion = 2;
      await saveSettings(saved);
    }
    return saved;
  }
  const prefersDark =
    typeof window !== 'undefined' &&
    window.matchMedia?.('(prefers-color-scheme: dark)').matches;
  const initial: AppSettings = {
    ...DEFAULT_SETTINGS,
    theme: prefersDark ? 'dark' : 'light',
  };
  await saveSettings(initial);
  return initial;
}

export async function saveSettings(settings: AppSettings): Promise<void> {
  await putItem(STORES.settings, { key: 'app_settings', value: settings });
}

export async function seedInitialDataIfEmpty(): Promise<{
  folders: Folder[];
  documents: PdfDocument[];
  readingStates: ReadingState[];
  bookmarks: Bookmark[];
  annotations: Annotation[];
  signatures: SavedSignature[];
  settings: AppSettings;
}> {
  const existingFolders = await getAll<Folder>(STORES.folders);
  const settings = await loadSettings();

  if (existingFolders.length === 0) {
    const now = Date.now();
    const defaultFolders: Folder[] = [
      {
        id: 'folder-personal',
        name: 'Personal',
        type: 'personal',
        locked: true,
        color: 'indigo',
        icon: 'lock',
        createdAt: now - 86400000 * 10,
      },
      {
        id: 'folder-office',
        name: 'Office',
        type: 'office',
        locked: false,
        color: 'amber',
        icon: 'folder',
        createdAt: now - 86400000 * 9,
      },
      {
        id: 'folder-education',
        name: 'Education',
        type: 'default',
        locked: false,
        color: 'blue',
        icon: 'folder',
        createdAt: now - 86400000 * 8,
      },
      {
        id: 'folder-bills',
        name: 'Bills',
        type: 'default',
        locked: false,
        color: 'emerald',
        icon: 'folder',
        createdAt: now - 86400000 * 7,
      },
    ];

    for (const f of defaultFolders) {
      await putItem(STORES.folders, f);
    }

    const guide = await createStarterPdf('Quick guide', [
      {
        heading: 'Make a PDF',
        body: [
          'Tap the + button, then Scan with camera or Image to PDF. Pick a filter, fine-tune brightness and contrast under Adjust, and tap Save PDF.',
          'High quality prints at 300 DPI. Original keeps every pixel of an unedited photo.',
        ],
      },
      {
        heading: 'Work with PDFs',
        body: [
          'Open Tools to merge, split, organize, crop, compress, sign, protect or read the text in a scan.',
          'Everything happens on this phone. Your files are never uploaded.',
        ],
      },
    ]);
    const info = await inspectPdf(guide);
    await putItem<PdfDocument>(STORES.documents, {
      id: 'doc-guide',
      folderId: 'folder-education',
      name: 'Quick guide.pdf',
      pages: info.pages,
      sizeBytes: guide.byteLength,
      createdAt: now,
      modifiedAt: now,
      favorite: false,
      isScan: false,
      deletedAt: null,
      thumbnailDataUrl: info.thumbnailDataUrl,
      pdfBytes: new Blob([guide as Uint8Array<ArrayBuffer>], { type: 'application/pdf' }),
      extractedText: info.extractedText,
      isPasswordProtected: false,
    });
  }

  await migrateBytesToBlobs();

  // Purge Recycle Bin items older than 30 days (PRD §8.3)
  const thirtyDaysAgo = Date.now() - 30 * 24 * 60 * 60 * 1000;
  const allDocs = await getAll<PdfDocument>(STORES.documents);
  for (const d of allDocs) {
    if (d.deletedAt !== null && d.deletedAt < thirtyDaysAgo) {
      await deleteItem(STORES.documents, d.id);
    }
  }

  const [folders, documents, readingStates, bookmarks, annotations, signatures] =
    await Promise.all([
      getAll<Folder>(STORES.folders),
      getAll<PdfDocument>(STORES.documents),
      getAll<ReadingState>(STORES.readingStates),
      getAll<Bookmark>(STORES.bookmarks),
      getAll<Annotation>(STORES.annotations),
      getAll<SavedSignature>(STORES.signatures),
    ]);

  return { folders, documents, readingStates, bookmarks, annotations, signatures, settings };
}

export const dbApi = {
  saveFolder: (f: Folder) => putItem(STORES.folders, f),
  deleteFolder: (id: string) => deleteItem(STORES.folders, id),
  saveDocument: (d: PdfDocument) => putItem(STORES.documents, d),
  deleteDocumentPermanently: (id: string) => deleteItem(STORES.documents, id),
  saveReadingState: (r: ReadingState) => putItem(STORES.readingStates, r),
  saveBookmark: (b: Bookmark) => putItem(STORES.bookmarks, b),
  deleteBookmark: (id: string) => deleteItem(STORES.bookmarks, id),
  saveAnnotation: (a: Annotation) => putItem(STORES.annotations, a),
  deleteAnnotation: (id: string) => deleteItem(STORES.annotations, id),
  saveSignature: (s: SavedSignature) => putItem(STORES.signatures, s),
  deleteSignature: (id: string) => deleteItem(STORES.signatures, id),
  saveSettings,
};
