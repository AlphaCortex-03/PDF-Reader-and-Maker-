export type ThemeMode = 'light' | 'golden' | 'dark';

export type TabId = 'home' | 'files' | 'tools' | 'set';

export type FolderType = 'personal' | 'office' | 'default' | 'custom';

export type SquircleColor =
  | 'blue'
  | 'indigo'
  | 'emerald'
  | 'amber'
  | 'rose'
  | 'cyan'
  | 'violet'
  | 'slate';

export type IconName =
  | 'doc'
  | 'scan'
  | 'img'
  | 'import'
  | 'compress'
  | 'merge'
  | 'split'
  | 'rename'
  | 'trash'
  | 'blank'
  | 'rotate'
  | 'water'
  | 'sign'
  | 'hash'
  | 'lock'
  | 'ocr'
  | 'folder'
  | 'star'
  | 'search'
  | 'plus'
  | 'home'
  | 'grid'
  | 'sliders'
  | 'back'
  | 'play'
  | 'sun'
  | 'arrow'
  | 'share'
  | 'storage';

export interface Folder {
  id: string;
  name: string;
  type: FolderType;
  locked: boolean;
  color: SquircleColor;
  icon: IconName;
  createdAt: number;
}

export interface PdfDocument {
  id: string;
  folderId: string;
  name: string;
  pages: number;
  sizeBytes: number;
  createdAt: number;
  modifiedAt: number;
  favorite: boolean;
  isScan: boolean;
  deletedAt: number | null;
  thumbnailDataUrl: string | null;
  /** A Blob stays on disk until it is read, so a large library does not fill memory. */
  pdfBytes: Blob;
  extractedText: string;
  isPasswordProtected: boolean;
}

export interface ReadingState {
  documentId: string;
  lastPage: number;
  totalPages: number;
  scrollPercent: number;
  lastOpenedAt: number;
}

export interface Bookmark {
  id: string;
  documentId: string;
  page: number;
  label: string;
  createdAt: number;
}

export type AnnotationType = 'highlight' | 'underline' | 'note' | 'signature';

export interface Annotation {
  id: string;
  documentId: string;
  page: number; // 1-based
  type: AnnotationType;
  text: string;
  color: string;
  x: number; // normalized 0..1
  y: number; // normalized 0..1
  width: number; // normalized 0..1
  height: number; // normalized 0..1
  imageDataUrl?: string;
  /** Marked text: one box per line, inside the box above. */
  rects?: Array<{ x: number; y: number; width: number; height: number }>;
  createdAt: number;
}

export interface SavedSignature {
  id: string;
  name: string;
  dataUrl: string;
  createdAt: number;
}

export type CompressionProfile = 'small' | 'medium' | 'high' | 'max';

export type SortField = 'modifiedAt' | 'createdAt' | 'name' | 'sizeBytes';
export type SortDirection = 'asc' | 'desc';

export interface AppSettings {
  theme: ThemeMode;
  pinEnabled: boolean;
  pinHash: string | null;
  pinSalt: string | null;
  biometricEnabled: boolean;
  lockWholeApp: boolean;
  autoLockMinutes: number;
  keepScreenAwake: boolean;
  defaultCompression: CompressionProfile;
  defaultSaveFolderId: string;
  rememberSaveFolder: boolean;
  sortBy: SortField;
  sortDir: SortDirection;
  autoCapture: boolean;
  settingsVersion: number;
}

export type ToolId =
  | 'Image to PDF'
  | 'Import PDF'
  | 'Compress'
  | 'Merge'
  | 'Split'
  | 'PDF to JPG'
  | 'Rename'
  | 'Delete pages'
  | 'Blank page'
  | 'Rotate'
  | 'Watermark'
  | 'Signature'
  | 'Page numbers'
  | 'Password'
  | 'OCR'
  | 'DOCX to PDF'
  | 'Enhance PDF'
  | 'Organize'
  | 'Crop PDF'
  | 'Unlock PDF'
  | 'Header & footer'
  | 'Pages per sheet'
  | 'Flatten PDF'
  | 'Print'
  | 'Repair PDF'
  | 'Extract pictures';

export interface ToolDefinition {
  id: ToolId;
  name: string;
  subtitle: string;
  icon: IconName;
  color: SquircleColor;
  priority: 'P0' | 'P1' | 'P2' | 'P3';
}

export type ScanFilter =
  | 'original' | 'auto' | 'magic' | 'noshadow' | 'document' | 'bw' | 'photocopy' | 'grayscale'
  | 'lighten' | 'inksaver' | 'vivid' | 'warm' | 'cool' | 'sepia' | 'vintage' | 'blueprint' | 'invert';

export interface ImageAdjustments {
  brightness: number;
  contrast: number;
  exposure: number;
  highlights: number;
  shadows: number;
  saturation: number;
  warmth: number;
  sharpness: number;
}

export interface CropQuad {
  tl: { x: number; y: number };
  tr: { x: number; y: number };
  br: { x: number; y: number };
  bl: { x: number; y: number };
}

export interface ScannedPage {
  id: string;
  /** Untouched full-resolution photo. The PDF is always built from this, never from a preview. */
  source: Blob;
  sourceWidth: number;
  sourceHeight: number;
  /** Screen-size copy of the unedited photo, and object URLs for it and for the edited version. */
  preview: Blob;
  previewUrl: string;
  editedUrl: string;
  rotation: 0 | 90 | 180 | 270;
  filter: ScanFilter;
  adjust: ImageAdjustments;
  crop: CropQuad;
}
