import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUpDown,
  ChevronLeft,
  FolderPlus,
  Lock,
  Pencil,
  RotateCcw,
  Share2,
  Trash2,
  X,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import type { SortField } from '../types';
import JSZip from 'jszip';
import { shareFile } from '../services/native';
import { useBack } from '../utils/backStack';
import { formatBytes, formatRelativeTime, resolveUniqueName } from '../utils/format';
import { AppIcon, SquircleIcon } from './SquircleIcon';
import { DocumentRow } from './DocumentRow';

export const FilesScreen: React.FC<{
  onRequestNewFolder: () => void;
}> = ({ onRequestNewFolder }) => {
  const {
    folders,
    activeDocuments,
    trashedDocuments,
    selectedFolderId,
    setSelectedFolderId,
    focusSearchTrigger,
    personalUnlocked,
    lockPersonalFolder,
    requestPersonalAccess,
    settings,
    updateSettings,
    renameFolder,
    deleteFolder,
    softDeleteDocuments,
    restoreDocuments,
    permanentlyDeleteDocuments,
    emptyRecycleBin,
    shareDocument,
    moveDocument,
    openTool,
    showToast,
  } = useApp();

  const [query, setQuery] = useState('');
  const [tab, setTab] = useState<'all' | 'recent' | 'favorites'>('all');
  const [selectMode, setSelectMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [recycleOpen, setRecycleOpen] = useState(false);
  const [sortMenuOpen, setSortMenuOpen] = useState(false);
  const [renamingFolderId, setRenamingFolderId] = useState<string | null>(null);
  const [folderNameInput, setFolderNameInput] = useState('');

  const searchInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (focusSearchTrigger > 0) {
      setTimeout(() => searchInputRef.current?.focus(), 60);
    }
  }, [focusSearchTrigger]);

  const currentFolder = useMemo(
    () => folders.find((f) => f.id === selectedFolderId) ?? null,
    [folders, selectedFolderId],
  );

  const folderDocCounts = useMemo(() => {
    const map: Record<string, number> = {};
    for (const d of activeDocuments) {
      map[d.folderId] = (map[d.folderId] || 0) + 1;
    }
    return map;
  }, [activeDocuments]);

  const filteredDocs = useMemo(() => {
    const q = query.trim().toLowerCase();
    const weekAgo = Date.now() - 7 * 24 * 60 * 60 * 1000;

    const list = activeDocuments.filter((doc) => {
      if (doc.folderId === 'folder-personal' && !personalUnlocked) return false;
      if (selectedFolderId && doc.folderId !== selectedFolderId) return false;
      if (tab === 'favorites' && !doc.favorite) return false;
      if (tab === 'recent' && doc.modifiedAt < weekAgo) return false;
      if (q) {
        const nameMatch = doc.name.toLowerCase().includes(q);
        const textMatch = doc.extractedText.toLowerCase().includes(q);
        if (!nameMatch && !textMatch) return false;
      }
      return true;
    });

    list.sort((a, b) => {
      const dir = settings.sortDir === 'asc' ? 1 : -1;
      if (settings.sortBy === 'name') return a.name.localeCompare(b.name) * dir;
      if (settings.sortBy === 'sizeBytes') return (a.sizeBytes - b.sizeBytes) * dir;
      if (settings.sortBy === 'createdAt') return (a.createdAt - b.createdAt) * dir;
      return (a.modifiedAt - b.modifiedAt) * dir;
    });

    return list;
  }, [
    activeDocuments,
    personalUnlocked,
    selectedFolderId,
    tab,
    query,
    settings.sortBy,
    settings.sortDir,
  ]);

  useBack(selectedFolderId !== null, () => setSelectedFolderId(null));
  useBack(selectMode, () => { setSelectMode(false); setSelectedIds([]); });
  useBack(recycleOpen, () => setRecycleOpen(false));

  const handleFolderTap = (folderId: string) => {
    if (folderId === 'folder-personal' && !personalUnlocked) {
      requestPersonalAccess(() => setSelectedFolderId(folderId));
      return;
    }
    setSelectedFolderId(folderId);
  };

  const toggleSelected = (id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );
  };

  const handleBatchShare = async () => {
    const chosen = activeDocuments.filter((d) => selectedIds.includes(d.id));
    if (chosen.length === 1) await shareDocument(chosen[0]);
    else if (chosen.length > 1) {
      try {
        const zip = new JSZip();
        const names: string[] = [];
        for (const d of chosen) {
          const name = resolveUniqueName(d.name, names);
          names.push(name);
          zip.file(name, d.pdfBytes);
        }
        await shareFile(await zip.generateAsync({ type: 'blob', mimeType: 'application/zip' }), `${chosen.length} PDFs.zip`);
      } catch {
        showToast('Could not share these files');
      }
    }
    setSelectMode(false);
    setSelectedIds([]);
  };

  const handleBatchDelete = async () => {
    await softDeleteDocuments(selectedIds);
    setSelectMode(false);
    setSelectedIds([]);
  };

  const handleBatchMoveToOffice = async () => {
    for (const id of selectedIds) {
      await moveDocument(id, 'folder-office', false);
    }
    setSelectMode(false);
    setSelectedIds([]);
    showToast('Moved selected files to Office');
  };

  return (
    <div className="screen-in space-y-4">
      {/* Header */}
      <header className="flex items-center gap-2.5 pt-1">
        {currentFolder ? (
          <button
            onClick={() => setSelectedFolderId(null)}
            aria-label="Back to all folders"
            className="w-10 h-10 rounded-[14px] gl grid place-items-center tactile"
          >
            <ChevronLeft className="w-5 h-5" />
          </button>
        ) : null}

        <div className="min-w-0 flex-1">
          <h1 className="text-[19px] font-extrabold leading-tight truncate">
            {currentFolder ? currentFolder.name : 'Files'}
          </h1>
          <small className="block text-[11.5px] font-medium text-[var(--mut)]">
            {currentFolder
              ? `${filteredDocs.length} document(s)`
              : 'Stored on this device'}
          </small>
        </div>

        {currentFolder?.type === 'personal' && personalUnlocked && (
          <button
            onClick={() => {
              lockPersonalFolder();
              setSelectedFolderId(null);
            }}
            className="px-3 py-2 rounded-xl gl text-xs font-bold flex items-center gap-1.5 min-h-[40px]"
          >
            <Lock className="w-3.5 h-3.5" /> Lock
          </button>
        )}

        <button
          onClick={() => setRecycleOpen(true)}
          aria-label="Recycle Bin"
          className="relative w-10 h-10 rounded-[14px] gl grid place-items-center tactile"
        >
          <Trash2 className="w-[18px] h-[18px]" />
          {trashedDocuments.length > 0 && (
            <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-rose-600 text-white text-[10px] font-bold grid place-items-center tabular-nums">
              {trashedDocuments.length}
            </span>
          )}
        </button>

        <button
          onClick={onRequestNewFolder}
          aria-label="New folder"
          className="w-10 h-10 rounded-[14px] gl grid place-items-center tactile"
        >
          <FolderPlus className="w-[18px] h-[18px]" />
        </button>
      </header>

      {/* Search Bar */}
      <label className="flex items-center gap-2.5 px-4 py-3 rounded-[18px] gl text-[13.5px]">
        <AppIcon name="search" className="w-[18px] h-[18px] text-[var(--mut)] shrink-0" />
        <input
          ref={searchInputRef}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search PDFs by name or extracted text"
          aria-label="Search PDFs"
          className="flex-1 min-w-0 bg-transparent outline-none text-[var(--ink)] placeholder:text-[var(--mut)]"
        />
        {query && (
          <button
            type="button"
            onClick={() => setQuery('')}
            aria-label="Clear search"
            className="text-[var(--mut)]"
          >
            <X className="w-4 h-4" />
          </button>
        )}
      </label>

      {/* Filter Tabs + Sort + Select */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex gap-2">
          {(
            [
              ['all', 'All'],
              ['recent', 'Recent'],
              ['favorites', 'Favorites'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              onClick={() => setTab(id)}
              className={`px-4 py-2 rounded-full text-[12.5px] font-semibold transition-colors min-h-[36px] ${
                tab === id
                  ? 'bg-[var(--ink)] text-[var(--bg)]'
                  : 'bg-[var(--sf2)] text-[var(--ink)]'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2 relative">
          <button
            onClick={() => setSortMenuOpen((v) => !v)}
            className="px-3 py-2 rounded-xl gl text-xs font-bold flex items-center gap-1.5 min-h-[36px]"
          >
            <ArrowUpDown className="w-3.5 h-3.5" />
            Sort
          </button>
          <button
            onClick={() => {
              setSelectMode((v) => !v);
              setSelectedIds([]);
            }}
            className={`px-3 py-2 rounded-xl text-xs font-bold min-h-[36px] ${
              selectMode ? 'bg-[var(--pr)] text-white' : 'gl'
            }`}
          >
            {selectMode ? 'Done' : 'Select'}
          </button>

          {sortMenuOpen && (
            <>
              <div className="fixed inset-0 z-30" onClick={() => setSortMenuOpen(false)} />
              <div className="absolute right-0 top-11 z-40 w-48 rounded-2xl bg-[var(--sf)] border border-[var(--bd)] shadow-2xl p-1.5 text-xs font-semibold space-y-0.5">
                {(
                  [
                    ['modifiedAt', 'Modified date'],
                    ['createdAt', 'Created date'],
                    ['name', 'Name'],
                    ['sizeBytes', 'File size'],
                  ] as Array<[SortField, string]>
                ).map(([field, label]) => (
                  <button
                    key={field}
                    onClick={() => {
                      const nextDir =
                        settings.sortBy === field && settings.sortDir === 'desc'
                          ? 'asc'
                          : 'desc';
                      updateSettings({ sortBy: field, sortDir: nextDir });
                      setSortMenuOpen(false);
                    }}
                    className={`w-full flex items-center justify-between px-3 py-2 rounded-xl hover:bg-[var(--sf2)] ${
                      settings.sortBy === field ? 'text-[var(--pr)] font-bold' : ''
                    }`}
                  >
                    <span>{label}</span>
                    {settings.sortBy === field && (
                      <span>{settings.sortDir === 'asc' ? '↑' : '↓'}</span>
                    )}
                  </button>
                ))}
              </div>
            </>
          )}
        </div>
      </div>

      {/* Multi-select Batch Bar */}
      {selectMode && selectedIds.length > 0 && (
        <div className="p-3 rounded-2xl gl flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs font-bold tabular-nums">
            {selectedIds.length} selected
          </span>
          <div className="flex items-center gap-2">
            <button
              onClick={handleBatchShare}
              className="px-3 py-1.5 rounded-xl bg-[var(--sf2)] text-xs font-bold flex items-center gap-1"
            >
              <Share2 className="w-3.5 h-3.5" /> Share
            </button>
            <button
              onClick={handleBatchMoveToOffice}
              className="px-3 py-1.5 rounded-xl bg-[var(--sf2)] text-xs font-bold"
            >
              Move to Office
            </button>
            {selectedIds.length >= 2 && (
              <button
                onClick={() => {
                  setSelectMode(false);
                  openTool('Merge');
                }}
                className="px-3 py-1.5 rounded-xl bg-[var(--pr)] text-white text-xs font-bold"
              >
                Merge
              </button>
            )}
            <button
              onClick={handleBatchDelete}
              className="px-3 py-1.5 rounded-xl bg-rose-600 text-white text-xs font-bold"
            >
              Delete
            </button>
          </div>
        </div>
      )}

      {/* Folder Rules Header if inside custom/default folder */}
      {currentFolder && currentFolder.type !== 'personal' && currentFolder.type !== 'office' && (
        <div className="flex items-center justify-between p-3 rounded-2xl gl text-xs">
          <span className="text-[var(--mut)] font-medium">Folder actions</span>
          <div className="flex items-center gap-2">
            <button
              onClick={() => {
                setRenamingFolderId(currentFolder.id);
                setFolderNameInput(currentFolder.name);
              }}
              className="px-3 py-1.5 rounded-xl bg-[var(--sf2)] font-bold flex items-center gap-1"
            >
              <Pencil className="w-3.5 h-3.5" /> Rename
            </button>
            <button
              onClick={() => {
                if (window.confirm(`Delete folder "${currentFolder.name}"? Files inside will move to Office.`)) {
                  deleteFolder(currentFolder.id);
                }
              }}
              className="px-3 py-1.5 rounded-xl bg-rose-500/15 text-rose-600 dark:text-rose-400 font-bold flex items-center gap-1"
            >
              <Trash2 className="w-3.5 h-3.5" /> Delete
            </button>
          </div>
        </div>
      )}

      {/* Folders Grid (only on root view) */}
      {!currentFolder && (
        <section>
          <h2 className="text-[15px] font-extrabold mb-2.5 px-0.5">Folders</h2>
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-2.5">
            {folders.map((folder) => {
              const count = folderDocCounts[folder.id] || 0;
              return (
                <div key={folder.id} className="relative group">
                  <button
                    onClick={() => handleFolderTap(folder.id)}
                    className="w-full flex items-center gap-2.5 p-3 rounded-[18px] gl text-left tactile hover-lift min-h-[64px]"
                  >
                    <SquircleIcon icon={folder.icon} color={folder.color} size={40} />
                    <div className="min-w-0 flex-1">
                      <b className="block text-[13px] font-bold truncate">{folder.name}</b>
                      <small className="block text-[11px] text-[var(--mut)] tabular-nums">
                        {folder.type === 'personal' && !personalUnlocked
                          ? `${count} files, locked`
                          : `${count} ${count === 1 ? 'PDF' : 'PDFs'}`}
                      </small>
                    </div>
                  </button>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Documents List */}
      <section>
        <h2 className="text-[15px] font-extrabold mb-2.5 px-0.5">Documents</h2>
        {filteredDocs.length === 0 ? (
          <div className="p-8 rounded-[22px] gl text-center space-y-2">
            <p className="text-[13px] text-[var(--mut)]">
              {query
                ? 'No PDFs match. Try another name.'
                : 'No PDFs in this view yet.'}
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
            {filteredDocs.map((doc) => (
              <DocumentRow
                key={doc.id}
                doc={doc}
                selectable={selectMode}
                selected={selectedIds.includes(doc.id)}
                onToggleSelect={() => toggleSelected(doc.id)}
              />
            ))}
          </div>
        )}
      </section>

      {/* Rename Folder Modal */}
      {renamingFolderId && (
        <div className="fixed inset-0 z-[75] bg-black/50 flex items-center justify-center p-4">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              await renameFolder(renamingFolderId, folderNameInput);
              setRenamingFolderId(null);
            }}
            className="w-full max-w-xs p-5 rounded-[24px] bg-[var(--sf)] border border-[var(--bd)] space-y-3 shadow-2xl"
          >
            <h3 className="text-sm font-extrabold">Rename folder</h3>
            <input
              type="text"
              value={folderNameInput}
              onChange={(e) => setFolderNameInput(e.target.value)}
              autoFocus
              className="w-full px-3.5 py-2.5 rounded-xl bg-[var(--bg)] border border-[var(--bd)] text-sm font-semibold"
            />
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setRenamingFolderId(null)}
                className="flex-1 py-2.5 rounded-xl bg-[var(--sf2)] font-bold text-xs"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="flex-1 py-2.5 rounded-xl bg-[var(--pr)] text-white font-bold text-xs"
              >
                Save
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Recycle Bin Modal (30-day retention per PRD §8.3) */}
      {recycleOpen && (
        <div
          className="fixed inset-0 z-[75] bg-black/55 backdrop-blur-sm flex items-end md:items-center justify-center p-0 md:p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) setRecycleOpen(false);
          }}
        >
          <div className="w-full md:max-w-lg max-h-[85vh] flex flex-col rounded-t-[28px] md:rounded-[28px] bg-[var(--sf)] border border-[var(--bd)] p-5 shadow-2xl">
            <div className="flex items-center justify-between mb-3">
              <div>
                <h2 className="text-base font-extrabold">Recycle Bin</h2>
                <p className="text-xs text-[var(--mut)]">
                  Deleted files stay here for 30 days before permanent removal.
                </p>
              </div>
              <button
                onClick={() => setRecycleOpen(false)}
                aria-label="Close Recycle Bin"
                className="w-10 h-10 rounded-xl bg-[var(--sf2)] grid place-items-center"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto space-y-2 my-2">
              {trashedDocuments.length === 0 ? (
                <p className="py-10 text-center text-xs text-[var(--mut)]">
                  Recycle Bin is empty.
                </p>
              ) : (
                trashedDocuments.map((doc) => (
                  <div
                    key={doc.id}
                    className="flex items-center gap-3 p-3 rounded-2xl bg-[var(--bg)] border border-[var(--bd)]"
                  >
                    <SquircleIcon icon="doc" color="slate" size={38} />
                    <div className="min-w-0 flex-1">
                      <b className="block text-xs font-bold truncate">{doc.name}</b>
                      <small className="block text-[11px] text-[var(--mut)] tabular-nums">
                        {formatBytes(doc.sizeBytes)} · Deleted{' '}
                        {formatRelativeTime(doc.deletedAt || doc.modifiedAt)}
                      </small>
                    </div>
                    <button
                      onClick={() => restoreDocuments([doc.id])}
                      aria-label={`Restore ${doc.name}`}
                      className="px-3 py-1.5 rounded-xl bg-[var(--pr)] text-white text-xs font-bold flex items-center gap-1"
                    >
                      <RotateCcw className="w-3.5 h-3.5" /> Restore
                    </button>
                    <button
                      onClick={() => permanentlyDeleteDocuments([doc.id])}
                      aria-label={`Permanently delete ${doc.name}`}
                      className="p-2 rounded-xl bg-rose-500/15 text-rose-600 dark:text-rose-400"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))
              )}
            </div>

            {trashedDocuments.length > 0 && (
              <button
                onClick={emptyRecycleBin}
                className="w-full py-3 rounded-2xl bg-rose-600 text-white font-bold text-xs min-h-[44px]"
              >
                Empty Recycle Bin
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
