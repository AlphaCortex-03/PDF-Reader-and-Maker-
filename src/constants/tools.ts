import type { ToolDefinition } from '../types';

export const ALL_TOOLS: ToolDefinition[] = [
  { id: 'Image to PDF', name: 'Image to PDF', subtitle: 'Gallery photos', icon: 'img', color: 'blue', priority: 'P0' },
  { id: 'Import PDF', name: 'Open file', subtitle: 'PDF, Word, Excel', icon: 'import', color: 'cyan', priority: 'P0' },
  { id: 'Compress', name: 'Compress', subtitle: 'Target size', icon: 'compress', color: 'emerald', priority: 'P0' },
  { id: 'Merge', name: 'Merge', subtitle: 'Combine files', icon: 'merge', color: 'violet', priority: 'P1' },
  { id: 'Split', name: 'Split', subtitle: 'Page ranges', icon: 'split', color: 'rose', priority: 'P1' },
  { id: 'PDF to JPG', name: 'PDF to JPG', subtitle: 'Export pages', icon: 'img', color: 'amber', priority: 'P1' },
  { id: 'Rename', name: 'Rename', subtitle: 'File name', icon: 'rename', color: 'slate', priority: 'P0' },
  { id: 'Delete pages', name: 'Delete pages', subtitle: 'Remove pages', icon: 'trash', color: 'rose', priority: 'P1' },
  { id: 'Blank page', name: 'Blank page', subtitle: 'Insert a page', icon: 'blank', color: 'blue', priority: 'P1' },
  { id: 'Rotate', name: 'Rotate', subtitle: 'Fix orientation', icon: 'rotate', color: 'cyan', priority: 'P1' },
  { id: 'Watermark', name: 'Watermark', subtitle: 'Text or logo', icon: 'water', color: 'indigo', priority: 'P1' },
  { id: 'Signature', name: 'Signature', subtitle: 'Draw and place', icon: 'sign', color: 'violet', priority: 'P1' },
  { id: 'Page numbers', name: 'Page numbers', subtitle: 'Auto numbering', icon: 'hash', color: 'slate', priority: 'P1' },
  { id: 'Password', name: 'Password', subtitle: 'Lock a PDF', icon: 'lock', color: 'indigo', priority: 'P2' },
  { id: 'OCR', name: 'OCR', subtitle: 'Extract text', icon: 'ocr', color: 'emerald', priority: 'P2' },
  { id: 'DOCX to PDF', name: 'Office to PDF', subtitle: 'Word, Excel, slides', icon: 'doc', color: 'amber', priority: 'P3' },
  { id: 'Enhance PDF', name: 'Enhance PDF', subtitle: 'Filters and adjust', icon: 'sliders', color: 'violet', priority: 'P1' },
  { id: 'Organize', name: 'Organize', subtitle: 'Reorder pages', icon: 'grid', color: 'blue', priority: 'P1' },
  { id: 'Crop PDF', name: 'Crop PDF', subtitle: 'Trim margins', icon: 'scan', color: 'cyan', priority: 'P1' },
  { id: 'Unlock PDF', name: 'Unlock PDF', subtitle: 'Remove password', icon: 'lock', color: 'emerald', priority: 'P2' },
  { id: 'Header & footer', name: 'Header & footer', subtitle: 'Text on each page', icon: 'rename', color: 'indigo', priority: 'P2' },
  { id: 'Pages per sheet', name: 'Pages per sheet', subtitle: '2 or 4 on one', icon: 'merge', color: 'amber', priority: 'P2' },
  { id: 'Flatten PDF', name: 'Flatten PDF', subtitle: 'Lock form fields', icon: 'compress', color: 'slate', priority: 'P2' },
  { id: 'Print', name: 'Print', subtitle: 'Send to printer', icon: 'doc', color: 'rose', priority: 'P2' },
  { id: 'Extract pictures', name: 'Extract pictures', subtitle: 'Full quality', icon: 'img', color: 'emerald', priority: 'P2' },
  { id: 'Repair PDF', name: 'Repair PDF', subtitle: 'Fix damaged files', icon: 'sliders', color: 'blue', priority: 'P2' },
];

// Default 7 tools shown on Home per PRD §7.1
export const HOME_TOOL_IDS = [
  'Image to PDF',
  'Import PDF',
  'Compress',
  'Merge',
  'Split',
  'Signature',
  'OCR',
] as const;

/** DPI is measured on the long edge of an A4 page (11.69 in). */
export const COMPRESSION_PROFILES = {
  small: { label: 'Small', maxDim: 1240, dpiLabel: '105 DPI', quality: 0.7, rangeLabel: 'Smallest file' },
  medium: { label: 'Medium', maxDim: 1754, dpiLabel: '150 DPI', quality: 0.82, rangeLabel: 'Good for sharing' },
  high: { label: 'High', maxDim: 3508, dpiLabel: '300 DPI', quality: 0.92, rangeLabel: 'Print quality' },
  max: { label: 'Original', maxDim: 6000, dpiLabel: 'Full photo', quality: 0.95, rangeLabel: 'Largest file' },
} as const;

export const PROFILE_IDS = ['small', 'medium', 'high', 'max'] as const;
