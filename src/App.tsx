import React, { useEffect, useState } from 'react';
import { App as NativeApp } from '@capacitor/app';
import { isNative } from './services/native';
import { goBack, useBack } from './utils/backStack';
import { AppProvider, useApp } from './context/AppContext';
import type { SquircleColor, TabId } from './types';
import { AppIcon, SquircleIcon } from './components/SquircleIcon';
import { HomeScreen } from './components/HomeScreen';
import { FilesScreen } from './components/FilesScreen';
import { ToolsScreen } from './components/ToolsScreen';
import { SettingsScreen } from './components/SettingsScreen';
import { StatusBarShade } from './components/StatusBarShade';
import { CreateSheet } from './components/CreateSheet';
import { ScannerFlow } from './components/ScannerFlow';
import { PdfReader } from './components/PdfReader';
import { ToolRunnerModal } from './components/ToolRunnerModal';
import { PinLockModal } from './components/PinLockModal';

const FOLDER_COLORS: SquircleColor[] = ['cyan', 'blue', 'amber', 'emerald', 'violet', 'rose'];

const AppShell: React.FC = () => {
  const {
    ready,
    activeTab,
    setActiveTab,
    setSelectedFolderId,
    setCreateSheetOpen,
    createFolder,
    toast,
    collisionPrompt,
    dismissCollision,
    appLocked,
  } = useApp();

  const [newFolderOpen, setNewFolderOpen] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');
  const [newFolderColor, setNewFolderColor] = useState<SquircleColor>('cyan');

  const handleOpenNewFolder = () => {
    setNewFolderName('');
    setNewFolderColor('cyan');
    setNewFolderOpen(true);
  };

  const handleCreateFolderSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newFolderName.trim()) return;
    const created = await createFolder(newFolderName, newFolderColor);
    setNewFolderOpen(false);
    setSelectedFolderId(created.id);
    setActiveTab('files');
  };

  useBack(newFolderOpen, () => setNewFolderOpen(false));

  // Phone back button: close the top layer, then return to Home, then leave the app.
  useEffect(() => {
    if (!isNative) return;
    const h = NativeApp.addListener('backButton', () => {
      if (goBack()) return;
      if (activeTab !== 'home' && !appLocked) setActiveTab('home');
      else NativeApp.minimizeApp();
    });
    return () => { h.then((x) => x.remove()); };
  }, [activeTab, appLocked, setActiveTab]);

  if (!ready) {
    return (
      <div className="min-h-screen ambient-bg flex items-center justify-center p-6">
        <div className="p-6 rounded-[28px] gl flex flex-col items-center gap-3 text-center">
          <SquircleIcon icon="doc" color="blue" size={54} />
          <b className="font-display text-base font-extrabold">PDF Reader &amp; Maker</b>
          <span className="text-xs text-[var(--mut)]">Loading local storage...</span>
        </div>
      </div>
    );
  }

  const navItems: Array<{ id: TabId; label: string; icon: 'home' | 'folder' | 'grid' | 'sliders' }> = [
    { id: 'home', label: 'Home', icon: 'home' },
    { id: 'files', label: 'Files', icon: 'folder' },
    { id: 'tools', label: 'Tools', icon: 'grid' },
    { id: 'set', label: 'Settings', icon: 'sliders' },
  ];

  return (
    <div className="min-h-screen ambient-bg flex flex-col md:flex-row">
      {/* Desktop Glass Navigation Sidebar */}
      <aside
        className="hidden md:flex md:flex-col md:w-64 lg:w-72 shrink-0 p-4 border-r border-[var(--bd)] gl rounded-none shadow-none"
        style={{ paddingTop: 'calc(1rem + var(--sat))' }}
      >
        <div className="flex items-center gap-3 px-2 py-2 mb-5">
          <SquircleIcon icon="doc" color="blue" size={40} />
          <div className="min-w-0">
            <b className="block font-display text-[15px] font-extrabold truncate">
              PDF Reader &amp; Maker
            </b>
            <small className="block text-[11px] text-[var(--mut)]">Works fully offline</small>
          </div>
        </div>

        <button
          onClick={() => setCreateSheetOpen(true)}
          className="w-full mb-5 py-3 px-4 rounded-[18px] text-white font-display font-bold text-sm flex items-center justify-center gap-2 shadow-lg tactile min-h-[48px]"
          style={{ background: 'var(--fab)' }}
        >
          <AppIcon name="plus" className="w-5 h-5" strokeWidth={2.5} />
          Create new
        </button>

        <nav className="space-y-1.5 flex-1" aria-label="Primary navigation">
          {navItems.map((item) => {
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                onClick={() => {
                  if (item.id === 'files') setSelectedFolderId(null);
                  setActiveTab(item.id);
                }}
                className={`w-full flex items-center gap-3 px-3.5 py-3 rounded-2xl text-sm font-bold transition-colors min-h-[46px] ${
                  active
                    ? 'bg-[var(--pr)]/12 text-[var(--pr)]'
                    : 'text-[var(--mut)] hover:text-[var(--ink)] hover:bg-[var(--sf2)]/60'
                }`}
              >
                <AppIcon name={item.icon} className="w-5 h-5" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="p-3 rounded-2xl bg-[var(--sf2)]/70 text-[11.5px] text-[var(--mut)]">
          100% on-device storage. Zero network uploads.
        </div>
      </aside>

      {/* Main Scrollable Viewport */}
      <main
        className="flex-1 min-w-0 overflow-y-auto"
        style={{
          paddingTop: 'var(--sat)',
          paddingBottom: 'calc(7rem + var(--sab))',
        }}
      >
        <div className="max-w-5xl mx-auto px-4 md:px-8 pt-3 md:pt-6">
          {!appLocked && (
            <>
              {activeTab === 'home' && <HomeScreen />}
              {activeTab === 'files' && (
                <FilesScreen onRequestNewFolder={handleOpenNewFolder} />
              )}
              {activeTab === 'tools' && <ToolsScreen />}
              {activeTab === 'set' && <SettingsScreen />}
            </>
          )}
        </div>
      </main>

      {/* Mobile Floating 5-Item Bottom Bar with Raised Create (+) FAB */}
      <nav
        className="md:hidden fixed z-30 left-3 right-3 h-[68px] rounded-[26px] gl grid grid-cols-[1fr_1fr_70px_1fr_1fr] items-center px-1.5"
        style={{ bottom: 'calc(0.75rem + var(--sab))' }}
        aria-label="Main navigation"
      >
        {navItems.slice(0, 2).map((item) => {
          const active = activeTab === item.id;
          return (
            <button
              key={item.id}
              onClick={() => {
                if (item.id === 'files') setSelectedFolderId(null);
                setActiveTab(item.id);
              }}
              className={`flex flex-col items-center justify-center gap-0.5 text-[10.5px] min-h-[48px] ${
                active ? 'text-[var(--pr)] font-bold' : 'text-[var(--mut)] font-semibold'
              }`}
            >
              <AppIcon name={item.icon} className="w-[21px] h-[21px]" />
              <span>{item.label}</span>
            </button>
          );
        })}

        <button
          onClick={() => setCreateSheetOpen(true)}
          aria-label="Create"
          className="w-[58px] h-[58px] justify-self-center rounded-[21px] text-white grid place-items-center -translate-y-4 border-2 border-white/75 shadow-xl tactile"
          style={{
            background: 'var(--fab)',
            boxShadow:
              '0 14px 24px -6px var(--pr), inset 0 2px 1px rgba(255,255,255,0.45)',
          }}
        >
          <AppIcon name="plus" className="w-[26px] h-[26px]" strokeWidth={2.6} />
        </button>

        {navItems.slice(2).map((item) => {
          const active = activeTab === item.id;
          return (
            <button
              key={item.id}
              onClick={() => setActiveTab(item.id)}
              className={`flex flex-col items-center justify-center gap-0.5 text-[10.5px] min-h-[48px] ${
                active ? 'text-[var(--pr)] font-bold' : 'text-[var(--mut)] font-semibold'
              }`}
            >
              <AppIcon name={item.icon} className="w-[21px] h-[21px]" />
              <span>{item.label}</span>
            </button>
          );
        })}
      </nav>

      {/* Overlays & Modals */}
      <StatusBarShade />
      <CreateSheet onRequestNewFolder={handleOpenNewFolder} />
      <ScannerFlow />
      <PdfReader />
      <ToolRunnerModal />
      <PinLockModal />

      {/* New Folder Dialog */}
      {newFolderOpen && (
        <div
          className="fixed inset-0 z-[75] bg-black/50 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) setNewFolderOpen(false);
          }}
        >
          <form
            onSubmit={handleCreateFolderSubmit}
            className="w-full max-w-xs p-5 rounded-[24px] bg-[var(--sf)] border border-[var(--bd)] shadow-2xl space-y-4"
          >
            <h2 className="text-base font-extrabold">New folder</h2>
            <input
              type="text"
              value={newFolderName}
              onChange={(e) => setNewFolderName(e.target.value)}
              placeholder="Folder name"
              autoFocus
              className="w-full px-3.5 py-2.5 rounded-xl bg-[var(--bg)] border border-[var(--bd)] text-sm font-semibold"
            />
            <div className="flex items-center justify-between gap-2">
              {FOLDER_COLORS.map((col) => (
                <button
                  key={col}
                  type="button"
                  onClick={() => setNewFolderColor(col)}
                  aria-label={`Select ${col} color`}
                  className={`p-1 rounded-2xl border-2 ${
                    newFolderColor === col ? 'border-[var(--pr)]' : 'border-transparent'
                  }`}
                >
                  <SquircleIcon icon="folder" color={col} size={32} />
                </button>
              ))}
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setNewFolderOpen(false)}
                className="flex-1 py-2.5 rounded-xl bg-[var(--sf2)] font-bold text-xs min-h-[42px]"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={!newFolderName.trim()}
                className="flex-1 py-2.5 rounded-xl bg-[var(--pr)] text-white font-bold text-xs min-h-[42px] disabled:opacity-45"
              >
                Create
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Duplicate Name Collision Dialog (PRD §8.3) */}
      {collisionPrompt && (
        <div className="fixed inset-0 z-[90] bg-black/55 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-sm p-5 rounded-[24px] bg-[var(--sf)] border border-[var(--bd)] shadow-2xl space-y-3">
            <h2 className="text-base font-extrabold">File already exists</h2>
            <p className="text-xs text-[var(--mut)]">
              A document named <strong>{collisionPrompt.desiredName}</strong> already exists in
              this folder.
            </p>
            <div className="flex flex-col gap-2 pt-1">
              <button
                onClick={() =>
                  collisionPrompt.onResolve('keep-both', collisionPrompt.desiredName)
                }
                className="w-full py-2.5 rounded-xl bg-[var(--pr)] text-white font-bold text-xs min-h-[42px]"
              >
                Keep both (add number)
              </button>
              <button
                onClick={() =>
                  collisionPrompt.onResolve('replace', collisionPrompt.desiredName)
                }
                className="w-full py-2.5 rounded-xl bg-[var(--sf2)] font-bold text-xs min-h-[42px]"
              >
                Replace existing file
              </button>
              <button
                onClick={() => {
                  collisionPrompt.onResolve('cancel', collisionPrompt.desiredName);
                  dismissCollision();
                }}
                className="w-full py-2.5 rounded-xl text-[var(--mut)] font-bold text-xs min-h-[40px]"
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Toast Notification */}
      {toast && (
        <div
          role="status"
          aria-live="polite"
          style={{ top: 'calc(var(--sat) + 0.75rem)' }}
          className="fixed z-[100] left-1/2 -translate-x-1/2 max-w-[92vw] px-4 py-2.5 rounded-2xl bg-[var(--ink)] text-[var(--bg)] text-[12.5px] font-semibold shadow-2xl flex items-center gap-3"
        >
          <span>{toast.message}</span>
          {toast.actionLabel && toast.onAction && (
            <button
              onClick={() => toast.onAction?.()}
              className="underline font-extrabold text-[var(--pr)]"
            >
              {toast.actionLabel}
            </button>
          )}
        </div>
      )}
    </div>
  );
};

export default function App() {
  return (
    <AppProvider>
      <AppShell />
    </AppProvider>
  );
}
