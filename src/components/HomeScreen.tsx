import React, { useMemo, useState } from 'react';
import { useApp } from '../context/AppContext';
import { ALL_TOOLS, HOME_TOOL_IDS } from '../constants/tools';
import { formatBytes } from '../utils/format';
import { AppIcon, SquircleIcon } from './SquircleIcon';
import { DocumentRow } from './DocumentRow';

export const HomeScreen: React.FC = () => {
  const {
    folders,
    activeDocuments,
    readingStates,
    personalUnlocked,
    settings,
    cycleTheme,
    triggerFilesSearch,
    openReader,
    openScanner,
    openTool,
    setActiveTab,
    setSelectedFolderId,
    requestPersonalAccess,
  } = useApp();

  const [recentFilter, setRecentFilter] = useState<'recent' | 'favorites' | 'scans'>('recent');

  // Latest reading state for Continue Reading card (PRD §7.1)
  const continueItem = useMemo(() => {
    const sorted = [...readingStates].sort((a, b) => b.lastOpenedAt - a.lastOpenedAt);
    for (const st of sorted) {
      const doc = activeDocuments.find(
        (d) =>
          d.id === st.documentId &&
          (d.folderId !== 'folder-personal' || personalUnlocked),
      );
      if (doc) return { state: st, doc };
    }
    return null;
  }, [readingStates, activeDocuments, personalUnlocked]);

  const homeTools = useMemo(
    () =>
      HOME_TOOL_IDS.map((id) => ALL_TOOLS.find((t) => t.id === id)!).filter(Boolean),
    [],
  );

  const personalStats = useMemo(() => {
    const personalDocs = activeDocuments.filter((d) => d.folderId === 'folder-personal');
    const totalBytes = personalDocs.reduce((acc, d) => acc + d.sizeBytes, 0);
    return { count: personalDocs.length, totalBytes };
  }, [activeDocuments]);

  const visibleRecentDocs = useMemo(() => {
    const accessible = activeDocuments.filter(
      (d) => d.folderId !== 'folder-personal' || personalUnlocked,
    );
    const filtered = accessible.filter((d) => {
      if (recentFilter === 'favorites') return d.favorite;
      if (recentFilter === 'scans') return d.isScan;
      return true;
    });
    return filtered.sort((a, b) => b.modifiedAt - a.modifiedAt).slice(0, 6);
  }, [activeDocuments, personalUnlocked, recentFilter]);

  const folderCounts = useMemo(() => {
    const map: Record<string, number> = {};
    for (const d of activeDocuments) {
      map[d.folderId] = (map[d.folderId] || 0) + 1;
    }
    return map;
  }, [activeDocuments]);

  const handleOpenFolder = (folderId: string) => {
    if (folderId === 'folder-personal') {
      requestPersonalAccess(() => {
        setSelectedFolderId(folderId);
        setActiveTab('files');
      });
      return;
    }
    setSelectedFolderId(folderId);
    setActiveTab('files');
  };

  return (
    <div className="screen-in space-y-5">
      {/* 1. Header */}
      <header className="flex items-center gap-3 pt-1">
        <SquircleIcon icon="doc" color="blue" size={42} />
        <div className="min-w-0 flex-1">
          <h1 className="text-[19px] font-extrabold leading-tight truncate">
            PDF Reader &amp; Maker
          </h1>
          <small className="block text-[11.5px] font-medium text-[var(--mut)]">
            Works fully offline
          </small>
        </div>
        <button
          onClick={cycleTheme}
          aria-label="Change theme"
          className="w-11 h-11 rounded-[14px] gl grid place-items-center tactile shrink-0"
        >
          <AppIcon name="sun" className="w-[19px] h-[19px]" />
        </button>
      </header>

      {/* 2. Search Bar */}
      <button
        onClick={triggerFilesSearch}
        className="w-full flex items-center gap-2.5 px-4 py-3 rounded-[18px] gl text-[var(--mut)] text-[13.5px] text-left tactile min-h-[46px]"
      >
        <AppIcon name="search" className="w-[18px] h-[18px] shrink-0" />
        <span>Search documents and folders</span>
      </button>

      {/* Top Desktop Grid: Continue Reading + Scan Hero */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">
        {/* 4. Scan Hero */}
        <section
          className={`hero-card rounded-[28px] p-5 flex items-center justify-between gap-3 ${
            continueItem ? 'lg:col-span-7' : 'lg:col-span-12'
          }`}
        >
          <div className="relative z-10">
            <h2 className="text-[26px] leading-[1.08] font-extrabold text-balance">
              Scan it.
              <br />
              Make it PDF.
            </h2>
            <p className="text-[12.5px] opacity-90 mt-2 mb-4 max-w-[210px]">
              Auto edges, magic color and batches of up to 100 pages.
            </p>
            <div className="flex items-center gap-2">
              <button
                onClick={() => openScanner('camera')}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-[14px] bg-white text-[var(--prd)] font-extrabold text-[13px] shadow-lg tactile min-h-[42px]"
              >
                <AppIcon name="scan" className="w-[17px] h-[17px]" />
                Scan
              </button>
              <button
                onClick={() => openScanner('gallery')}
                aria-label="Pick photos from gallery"
                className="w-[42px] h-[42px] rounded-[14px] grid place-items-center bg-white/20 border border-white/40 backdrop-blur-md tactile"
              >
                <AppIcon name="img" className="w-[19px] h-[19px]" />
              </button>
            </div>
          </div>

          <div className="relative w-24 h-28 shrink-0" aria-hidden="true">
            <div className="absolute top-1.5 right-1 w-[88px] h-[88px] rounded-[28px] grid place-items-center overflow-hidden bg-gradient-to-br from-white/55 to-white/10 border border-white/60 backdrop-blur-md shadow-xl">
              <AppIcon name="scan" className="w-11 h-11" strokeWidth={1.5} />
              <span className="beam" />
            </div>
            <span className="absolute right-0 bottom-0.5 px-2.5 py-1 rounded-full text-[10.5px] font-bold bg-white/20 border border-white/45 backdrop-blur-sm">
              Auto edges
            </span>
          </div>
        </section>

        {/* 3. Continue Reading Card */}
        {continueItem && (
          <button
            onClick={() => openReader(continueItem.doc.id)}
            className="lg:col-span-5 flex items-center gap-3.5 p-4 rounded-[24px] gl text-left tactile hover-lift"
          >
            <div className="w-[58px] h-[74px] rounded-[12px] grid place-items-center text-white font-display font-extrabold text-[17px] bg-gradient-to-br from-teal-500 to-teal-800 shadow-lg shrink-0">
              {continueItem.doc.name.slice(0, 2).toUpperCase()}
            </div>
            <div className="min-w-0 flex-1">
              <small className="block text-[11.5px] text-[var(--mut)]">
                Continue reading
              </small>
              <b className="block font-display text-[15px] font-extrabold truncate my-0.5">
                {continueItem.doc.name.replace(/\.pdf$/i, '')}
              </b>
              <small className="block text-[11.5px] text-[var(--mut)] tabular-nums">
                Page {continueItem.state.lastPage} of {continueItem.state.totalPages}
              </small>
              <div className="h-[5px] rounded-full bg-[var(--sf2)] mt-2.5 overflow-hidden">
                <div
                  className="h-full rounded-full transition-all"
                  style={{
                    width: `${Math.max(
                      6,
                      Math.round(
                        (continueItem.state.lastPage /
                          Math.max(1, continueItem.state.totalPages)) *
                          100,
                      ),
                    )}%`,
                    background: 'linear-gradient(90deg, #0f766e, var(--pr))',
                  }}
                />
              </div>
            </div>
            <SquircleIcon icon="play" color="blue" size={38} />
          </button>
        )}
      </div>

      {/* 5. Tool Grid */}
      <section>
        <div className="flex items-center justify-between mb-2.5 px-0.5">
          <h2 className="text-[15px] font-extrabold">Tools</h2>
          <button
            onClick={() => setActiveTab('tools')}
            className="text-xs font-bold text-[var(--pr)] min-h-[36px] px-1"
          >
            All {ALL_TOOLS.length}
          </button>
        </div>
        <div className="grid grid-cols-4 lg:grid-cols-8 gap-2.5">
          {homeTools.map((tool) => (
            <button
              key={tool.id}
              onClick={() => openTool(tool.id)}
              className="flex flex-col items-center gap-1.5 py-3 px-1 rounded-[20px] gl text-[10.5px] font-semibold text-center tactile hover-lift min-h-[84px]"
            >
              <SquircleIcon icon={tool.icon} color={tool.color} size={44} />
              <span className="line-clamp-2 leading-tight">{tool.name}</span>
            </button>
          ))}
          <button
            onClick={() => setActiveTab('tools')}
            className="flex flex-col items-center gap-1.5 py-3 px-1 rounded-[20px] gl text-[10.5px] font-semibold text-center tactile hover-lift min-h-[84px]"
          >
            <SquircleIcon icon="grid" color="slate" size={44} />
            <span>More</span>
          </button>
        </div>
      </section>

      {/* 6. Personal Folder Card */}
      <button
        onClick={() => handleOpenFolder('folder-personal')}
        className="w-full flex items-center gap-3.5 p-4 rounded-[24px] gl text-left tactile hover-lift"
      >
        <SquircleIcon icon="lock" color="indigo" size={56} />
        <div className="min-w-0 flex-1">
          <b className="block font-display text-[16px] font-extrabold">
            Personal folder
          </b>
          <small className="block text-[12px] text-[var(--mut)] mt-0.5">
            {!settings.pinEnabled
              ? 'No PIN set. Turn one on in Settings'
              : personalUnlocked
                ? 'Unlocked for this session'
                : 'Locked with your PIN'}
          </small>
          <small className="block text-[12px] text-[var(--mut)] tabular-nums">
            {personalStats.count} private {personalStats.count === 1 ? 'file' : 'files'},{' '}
            {formatBytes(personalStats.totalBytes)}, on this device only
          </small>
          <span className="inline-flex items-center gap-1.5 mt-2.5 px-3.5 py-2 rounded-[13px] bg-[var(--pr)] text-white font-bold text-[12.5px] shadow-md">
            Open folder
            <AppIcon name="arrow" className="w-[15px] h-[15px]" />
          </span>
        </div>
      </button>

      {/* 7. Recent Files */}
      <section>
        <div className="flex items-center justify-between mb-2.5 px-0.5">
          <h2 className="text-[15px] font-extrabold">Recent files</h2>
          <button
            onClick={() => {
              setSelectedFolderId(null);
              setActiveTab('files');
            }}
            className="text-xs font-bold text-[var(--pr)] min-h-[36px] px-1"
          >
            See all
          </button>
        </div>

        <div className="flex gap-2 mb-3">
          {(
            [
              ['recent', 'Recent'],
              ['favorites', 'Favorites'],
              ['scans', 'Scans'],
            ] as const
          ).map(([fid, label]) => (
            <button
              key={fid}
              onClick={() => setRecentFilter(fid)}
              className={`px-4 py-2 rounded-full text-[12.5px] font-semibold transition-colors min-h-[36px] ${
                recentFilter === fid
                  ? 'bg-[var(--ink)] text-[var(--bg)]'
                  : 'bg-[var(--sf2)] text-[var(--ink)]'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {visibleRecentDocs.length === 0 ? (
          <div className="p-6 rounded-[20px] gl text-center space-y-3">
            <p className="text-[13px] text-[var(--mut)]">
              Nothing here yet. Scan or import a PDF to start this list.
            </p>
            <button
              onClick={() => openScanner('camera')}
              className="px-4 py-2 rounded-xl bg-[var(--pr)] text-white font-bold text-xs min-h-[40px]"
            >
              Scan
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
            {visibleRecentDocs.map((doc) => (
              <DocumentRow key={doc.id} doc={doc} />
            ))}
          </div>
        )}
      </section>

      {/* 8. Folders Strip */}
      <section>
        <div className="flex items-center justify-between mb-2.5 px-0.5">
          <h2 className="text-[15px] font-extrabold">Folders</h2>
          <button
            onClick={() => {
              setSelectedFolderId(null);
              setActiveTab('files');
            }}
            className="text-xs font-bold text-[var(--pr)] min-h-[36px] px-1"
          >
            Manage
          </button>
        </div>

        <div className="flex gap-2.5 overflow-x-auto no-scrollbar pb-2">
          {folders.map((folder) => {
            const count = folderCounts[folder.id] || 0;
            const lockedLabel =
              folder.type === 'personal' && !personalUnlocked
                ? `${count} files, locked`
                : `${count} ${count === 1 ? 'PDF' : 'PDFs'}`;
            return (
              <button
                key={folder.id}
                onClick={() => handleOpenFolder(folder.id)}
                className="flex items-center gap-2.5 p-3 rounded-[18px] gl min-w-[164px] shrink-0 text-left tactile hover-lift"
              >
                <SquircleIcon icon={folder.icon} color={folder.color} size={40} />
                <div className="min-w-0">
                  <b className="block text-[13px] font-bold truncate">{folder.name}</b>
                  <small className="block text-[11px] text-[var(--mut)] tabular-nums">
                    {lockedLabel}
                  </small>
                </div>
              </button>
            );
          })}
        </div>
      </section>
    </div>
  );
};
