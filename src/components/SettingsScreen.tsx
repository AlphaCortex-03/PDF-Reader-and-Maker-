import React, { useMemo, useRef, useState } from 'react';
import { Archive, Download, ShieldCheck, Upload } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { COMPRESSION_PROFILES, PROFILE_IDS } from '../constants/tools';
import { errorText, exportLocalZipBackup, inspectPdf, parseZipBackup, pdfBlob } from '../services/pdfEngine';
import { saveFile } from '../services/native';
import { dbApi } from '../services/db';
import type { CompressionProfile } from '../types';
import { formatBytes } from '../utils/format';
import { SquircleIcon } from './SquircleIcon';

export const SettingsScreen: React.FC = () => {
  const {
    settings,
    updateSettings,
    folders,
    documents,
    activeDocuments,
    trashedDocuments,
    setPinModalMode,
    disablePin,
    personalUnlocked,
    requestPersonalAccess,
    emptyRecycleBin,
    reloadFromDb,
    showToast,
  } = useApp();

  const [includePersonalInBackup, setIncludePersonalInBackup] = useState(false);
  const [backupBusy, setBackupBusy] = useState(false);
  const restoreInputRef = useRef<HTMLInputElement | null>(null);

  const storageBreakdown = useMemo(() => {
    const totalActiveBytes = activeDocuments.reduce((s, d) => s + d.sizeBytes, 0);
    const trashBytes = trashedDocuments.reduce((s, d) => s + d.sizeBytes, 0);
    const byFolder = folders.map((f) => {
      const fDocs = activeDocuments.filter((d) => d.folderId === f.id);
      return {
        folder: f,
        count: fDocs.length,
        bytes: fDocs.reduce((s, d) => s + d.sizeBytes, 0),
      };
    });
    return {
      totalBytes: totalActiveBytes + trashBytes,
      trashBytes,
      byFolder,
    };
  }, [folders, activeDocuments, trashedDocuments]);

  const handleExportBackup = async () => {
    if (includePersonalInBackup && !personalUnlocked) {
      requestPersonalAccess(() => showToast('Unlocked. Tap Export ZIP again.'));
      return;
    }
    setBackupBusy(true);
    try {
      const blob = await exportLocalZipBackup(
        folders,
        documents,
        includePersonalInBackup,
      );
      const dateStr = new Date().toISOString().slice(0, 10);
      await saveFile(blob, `PDF_Reader_Maker_Backup_${dateStr}.zip`);
      showToast('Backup saved to Downloads');
    } catch (e) {
      showToast(errorText(e, 'Failed to create backup archive'));
    } finally {
      setBackupBusy(false);
    }
  };

  const handleRestoreBackup = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setBackupBusy(true);
    try {
      const parsed = await parseZipBackup(file);
      for (const f of parsed.folders) {
        if (!folders.some((x) => x.id === f.id)) await dbApi.saveFolder({ ...f, type: 'custom', locked: false });
      }
      const known = new Set([...folders, ...parsed.folders].map((f) => f.id));
      let restored = 0;
      let skipped = 0;
      for (const { meta, bytes } of parsed.docs) {
        const current = documents.find((d) => d.id === meta.id);
        if (current && current.deletedAt === null && current.sizeBytes === bytes.byteLength) { skipped++; continue; }
        const info = await inspectPdf(bytes).catch(() => null);
        if (!info) { skipped++; continue; }
        // A file that changed since the backup is kept, and the backed-up version is added next to it.
        const keepBoth = current && current.deletedAt === null;
        await dbApi.saveDocument({
          ...info,
          id: keepBoth ? `doc-${Date.now()}-${restored}` : meta.id,
          folderId: known.has(meta.folderId) ? meta.folderId : 'folder-office',
          name: keepBoth ? meta.name.replace(/(\.pdf)?$/i, ' (from backup).pdf') : meta.name,
          extractedText: meta.extractedText || info.extractedText,
          sizeBytes: bytes.byteLength,
          createdAt: Number(meta.createdAt) || Date.now(),
          modifiedAt: Number(meta.modifiedAt) || Date.now(),
          favorite: Boolean(meta.favorite),
          isScan: Boolean(meta.isScan),
          deletedAt: null,
          pdfBytes: pdfBlob(bytes),
        });
        restored++;
      }
      await reloadFromDb();
      showToast(`Restored ${restored} document(s)${skipped ? `, skipped ${skipped} already here or unreadable` : ''}`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to restore ZIP backup');
    } finally {
      setBackupBusy(false);
    }
  };

  return (
    <div className="screen-in space-y-5">
      <header className="pt-1">
        <h1 className="text-[19px] font-extrabold leading-tight">Settings</h1>
        <small className="block text-[11.5px] font-medium text-[var(--mut)]">
          Appearance, privacy and storage
        </small>
      </header>

      {/* Theme Selector */}
      <section>
        <h2 className="text-[15px] font-extrabold mb-2.5">Theme</h2>
        <div className="flex gap-2">
          {(
            [
              ['light', 'Porcelain'],
              ['golden', 'Golden'],
              ['dark', 'Midnight'],
            ] as const
          ).map(([th, label]) => (
            <button
              key={th}
              onClick={() => updateSettings({ theme: th })}
              className={`px-4 py-2 rounded-xl text-xs font-bold min-h-[40px] transition-colors ${
                settings.theme === th
                  ? 'bg-[var(--pr)] text-white'
                  : 'bg-[var(--sf2)] text-[var(--ink)]'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </section>

      {/* Security & Preferences Group */}
      <section className="rounded-[22px] gl overflow-hidden divide-y divide-[var(--bd)]">
        {/* PIN Lock Toggle */}
        <div className="flex items-center gap-3 p-3.5">
          <SquircleIcon icon="lock" color="indigo" size={36} />
          <div className="min-w-0 flex-1">
            <b className="block text-[13.5px] font-bold">PIN and biometric lock</b>
            <small className="block text-[11.5px] text-[var(--mut)]">
              Protects the Personal folder (access lock, not encryption)
            </small>
          </div>
          <button
            role="switch"
            aria-checked={settings.pinEnabled}
            aria-label="Toggle PIN lock"
            onClick={() => {
              if (settings.pinEnabled) disablePin();
              else setPinModalMode('setup-pin');
            }}
            className={`w-11 h-[26px] rounded-full relative transition-colors shrink-0 ${
              settings.pinEnabled ? 'bg-[var(--pr)]' : 'bg-[var(--sf2)]'
            }`}
          >
            <span
              className={`absolute top-[3px] left-[3px] w-5 h-5 rounded-full bg-white shadow transition-transform ${
                settings.pinEnabled ? 'translate-x-[18px]' : ''
              }`}
            />
          </button>
        </div>

        {settings.pinEnabled && (
          <>
            <div className="flex items-center justify-between gap-3 px-4 py-3 text-xs">
              <span className="font-semibold">Lock whole app on start</span>
              <input
                type="checkbox"
                checked={settings.lockWholeApp}
                onChange={(e) => updateSettings({ lockWholeApp: e.target.checked })}
                className="w-4 h-4 accent-[var(--pr)]"
              />
            </div>
            <div className="flex items-center justify-between gap-3 px-4 py-3 text-xs">
              <span className="font-semibold">Auto-lock timeout</span>
              <select
                value={settings.autoLockMinutes}
                onChange={(e) =>
                  updateSettings({ autoLockMinutes: Number(e.target.value) })
                }
                className="px-3 py-1.5 rounded-lg bg-[var(--bg)] border border-[var(--bd)] font-bold"
              >
                <option value={1}>1 min</option>
                <option value={5}>5 min</option>
                <option value={15}>15 min</option>
                <option value={0}>Never</option>
              </select>
            </div>
          </>
        )}

        {/* Keep Screen Awake */}
        <div className="flex items-center gap-3 p-3.5">
          <SquircleIcon icon="sun" color="amber" size={36} />
          <div className="min-w-0 flex-1">
            <b className="block text-[13.5px] font-bold">Keep screen awake</b>
            <small className="block text-[11.5px] text-[var(--mut)]">
              While you read a PDF
            </small>
          </div>
          <button
            role="switch"
            aria-checked={settings.keepScreenAwake}
            aria-label="Toggle keep screen awake"
            onClick={() => {
              const next = !settings.keepScreenAwake;
              updateSettings({ keepScreenAwake: next });
              showToast(`Keep screen awake ${next ? 'on' : 'off'}`);
            }}
            className={`w-11 h-[26px] rounded-full relative transition-colors shrink-0 ${
              settings.keepScreenAwake ? 'bg-[var(--pr)]' : 'bg-[var(--sf2)]'
            }`}
          >
            <span
              className={`absolute top-[3px] left-[3px] w-5 h-5 rounded-full bg-white shadow transition-transform ${
                settings.keepScreenAwake ? 'translate-x-[18px]' : ''
              }`}
            />
          </button>
        </div>

        {/* Default Compression */}
        <div className="flex items-center gap-3 p-3.5">
          <SquircleIcon icon="compress" color="emerald" size={36} />
          <div className="min-w-0 flex-1">
            <b className="block text-[13.5px] font-bold">Default compression</b>
            <small className="block text-[11.5px] text-[var(--mut)]">
              {COMPRESSION_PROFILES[settings.defaultCompression].label},{' '}
              {COMPRESSION_PROFILES[settings.defaultCompression].dpiLabel}
            </small>
          </div>
          <select
            aria-label="Default compression profile"
            value={settings.defaultCompression}
            onChange={(e) =>
              updateSettings({
                defaultCompression: e.target.value as CompressionProfile,
              })
            }
            className="px-3 py-1.5 rounded-xl bg-[var(--bg)] border border-[var(--bd)] text-xs font-bold min-h-[38px]"
          >
            {PROFILE_IDS.map((id) => (
              <option key={id} value={id}>{COMPRESSION_PROFILES[id].label}</option>
            ))}
          </select>
        </div>
      </section>

      {/* Storage Dashboard (PRD §7.5 & §8.5) */}
      <section className="p-4 rounded-[22px] gl space-y-3">
        <div className="flex items-center gap-3">
          <SquircleIcon icon="storage" color="slate" size={38} />
          <div className="flex-1">
            <h2 className="text-[14px] font-extrabold">Storage dashboard</h2>
            <p className="text-[11.5px] text-[var(--mut)] tabular-nums">
              {formatBytes(storageBreakdown.totalBytes)} on device · 0 bytes online
            </p>
          </div>
        </div>

        <div className="space-y-2 pt-1">
          {storageBreakdown.byFolder.map(({ folder, count, bytes }) => (
            <div key={folder.id} className="flex items-center justify-between text-xs">
              <span className="font-semibold">
                {folder.name} ({count})
              </span>
              <span className="text-[var(--mut)] tabular-nums">{formatBytes(bytes)}</span>
            </div>
          ))}
          {trashedDocuments.length > 0 && (
            <div className="flex items-center justify-between text-xs pt-1 border-t border-[var(--bd)]">
              <span className="font-semibold text-rose-500">
                Recycle Bin ({trashedDocuments.length})
              </span>
              <div className="flex items-center gap-2">
                <span className="text-[var(--mut)] tabular-nums">
                  {formatBytes(storageBreakdown.trashBytes)}
                </span>
                <button
                  onClick={emptyRecycleBin}
                  className="px-2.5 py-1 rounded-lg bg-rose-500/15 text-rose-600 dark:text-rose-400 font-bold"
                >
                  Clean up
                </button>
              </div>
            </div>
          )}
        </div>
      </section>

      {/* Local ZIP Backup & Restore (PRD §8.6 - manual only) */}
      <section className="p-4 rounded-[22px] gl space-y-3">
        <div className="flex items-center gap-2.5">
          <Archive className="w-5 h-5 text-[var(--pr)]" />
          <div>
            <h2 className="text-[14px] font-extrabold">Local ZIP backup &amp; restore</h2>
            <p className="text-[11.5px] text-[var(--mut)]">
              Manual only — never runs automatically or uploads online.
            </p>
          </div>
        </div>

        <label className="flex items-center gap-2 text-xs font-semibold cursor-pointer">
          <input
            type="checkbox"
            checked={includePersonalInBackup}
            onChange={(e) => setIncludePersonalInBackup(e.target.checked)}
            className="w-4 h-4 accent-[var(--pr)]"
          />
          Include Personal folder in ZIP export
        </label>

        <input
          ref={restoreInputRef}
          type="file"
          accept=".zip,application/zip"
          className="hidden"
          onChange={handleRestoreBackup}
        />

        <div className="flex gap-2">
          <button
            onClick={handleExportBackup}
            disabled={backupBusy}
            className="flex-1 py-2.5 px-3 rounded-xl bg-[var(--pr)] text-white font-bold text-xs flex items-center justify-center gap-1.5 min-h-[42px]"
          >
            <Download className="w-4 h-4" /> Export ZIP
          </button>
          <button
            onClick={() => restoreInputRef.current?.click()}
            disabled={backupBusy}
            className="flex-1 py-2.5 px-3 rounded-xl bg-[var(--sf2)] font-bold text-xs flex items-center justify-center gap-1.5 min-h-[42px]"
          >
            <Upload className="w-4 h-4" /> Restore ZIP
          </button>
        </div>
      </section>

      {/* About & Privacy */}
      <section className="p-4 rounded-[22px] gl space-y-1.5 text-xs text-[var(--mut)]">
        <div className="flex items-center gap-2 text-[var(--ink)] font-extrabold text-[13.5px]">
          <ShieldCheck className="w-4 h-4 text-emerald-500" />
          Offline Privacy &amp; Licenses
        </div>
        <p>
          PDF Reader &amp; Maker 2.3 scans, creates, compresses, reads text and stores your files on
          this device only. Nothing is uploaded.
        </p>
        <p className="text-[11px]">
          Powered by pdf-lib (MIT), PDF.js (Apache-2.0), JSZip (MIT), Mammoth (BSD-2-Clause),
          Tesseract (Apache-2.0), and the Inter and Plus Jakarta Sans fonts (OFL).
        </p>
      </section>
    </div>
  );
};
