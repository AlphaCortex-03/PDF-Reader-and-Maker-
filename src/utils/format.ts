export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${Math.round(kb)} KB`;
  const mb = kb / 1024;
  return `${mb.toFixed(1)} MB`;
}

export function formatRelativeTime(timestamp: number): string {
  const diffMs = Date.now() - timestamp;
  const mins = Math.floor(diffMs / 60000);
  if (mins < 1) return 'Just now';
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days === 1) return 'Yesterday';
  if (days < 7) return `${days} days ago`;
  const weeks = Math.floor(days / 7);
  if (weeks === 1) return 'Last week';
  return new Date(timestamp).toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
  });
}

export function generateScanFilename(date = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `Scan_${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())}_${p(
    date.getHours(),
  )}${p(date.getMinutes())}.pdf`;
}

export function ensurePdfExtension(name: string): string {
  const trimmed = name.trim() || 'Document';
  return trimmed.toLowerCase().endsWith('.pdf') ? trimmed : `${trimmed}.pdf`;
}

export function resolveUniqueName(desiredName: string, existingNames: string[]): string {
  const clean = ensurePdfExtension(desiredName);
  const lowerSet = new Set(existingNames.map((n) => n.toLowerCase()));
  if (!lowerSet.has(clean.toLowerCase())) return clean;

  const base = clean.replace(/\.pdf$/i, '');
  let counter = 2;
  while (lowerSet.has(`${base} (${counter}).pdf`.toLowerCase())) {
    counter++;
  }
  return `${base} (${counter}).pdf`;
}

export function parsePageRanges(rangeText: string, maxPages: number): number[][] {
  // Returns array of 0-based page index groups, e.g., "1-3, 4-5" => [[0,1,2],[3,4]]
  const groups: number[][] = [];
  const parts = rangeText
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean);

  for (const part of parts) {
    if (part.includes('-')) {
      const [startStr, endStr] = part.split('-').map((s) => s.trim());
      const start = Math.max(1, Math.min(maxPages, parseInt(startStr, 10) || 1));
      const end = Math.max(1, Math.min(maxPages, parseInt(endStr, 10) || maxPages));
      const lo = Math.min(start, end);
      const hi = Math.max(start, end);
      const pages: number[] = [];
      for (let i = lo; i <= hi; i++) pages.push(i - 1);
      if (pages.length > 0) groups.push(pages);
    } else {
      const p = parseInt(part, 10);
      if (Number.isFinite(p) && p >= 1 && p <= maxPages) {
        groups.push([p - 1]);
      }
    }
  }
  return groups;
}

/** Page numbers typed by a person, such as "1-3, 5" or "4-", as sorted 0-based indexes. Empty means every page. */
export function pickPages(text: string, total: number): number[] {
  if (!text.trim()) return Array.from({ length: total }, (_, i) => i);
  const found = new Set<number>();
  for (const part of text.split(',').map((p) => p.trim()).filter(Boolean)) {
    const m = /^(\d+)(?:\s*[-\u2013]\s*(\d*))?$/.exec(part);
    if (!m) throw new Error(`"${part.slice(0, 20)}" is not a page number. Write pages like 1-3, 5`);
    const from = Number(m[1]);
    const to = m[2] === undefined ? from : m[2] ? Number(m[2]) : total;
    if (from < 1 || to < from || to > total) throw new Error(`This PDF has pages 1 to ${total}, so "${part.slice(0, 20)}" does not fit`);
    for (let i = from; i <= to; i++) found.add(i - 1);
  }
  if (!found.size) throw new Error('Write pages like 1-3, 5');
  return [...found].sort((a, b) => a - b);
}
