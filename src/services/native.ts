import { Capacitor, registerPlugin, SystemBars, SystemBarsStyle, type PluginListenerHandle } from '@capacitor/core';

export interface IncomingFile { name: string; mime: string; path: string }

interface DeviceBridge {
  fileBegin(o: { name: string }): Promise<{ id: string }>;
  fileAppend(o: { id: string; data: string }): Promise<void>;
  fileFinish(o: { id: string; action: 'save' | 'share' | 'print'; mime: string }): Promise<void>;
  takeIncoming(): Promise<{ files: IncomingFile[] }>;
  confirmDeviceLock(o: { title: string; message: string }): Promise<{ ok: boolean; available: boolean }>;
  speak(o: { text: string }): Promise<void>;
  stopSpeaking(): Promise<void>;
  keepAwake(o: { on: boolean }): Promise<void>;
  insets(): Promise<{ top: number; bottom: number }>;
  addListener(event: 'incoming' | 'speechEnd', fn: () => void): Promise<PluginListenerHandle>;
}

export const isNative = Capacitor.isNativePlatform();
const bridge = registerPlugin<DeviceBridge>('DeviceBridge');

/**
 * Asks the phone for the status and navigation bar heights. The page asks, rather than waiting to be told,
 * because a value sent before the page has loaded is lost and the header ends up under the clock.
 */
export function applyInsets() {
  if (!isNative) return;
  const measure = async (tries = 10): Promise<void> => {
    try {
      const { top, bottom } = await bridge.insets();
      document.documentElement.style.setProperty('--sat-px', `${top}px`);
      document.documentElement.style.setProperty('--sab-px', `${bottom}px`);
    } catch {
      if (tries > 0) setTimeout(() => measure(tries - 1), 100);
    }
  };
  measure();
  window.addEventListener('resize', () => measure());
  document.addEventListener('visibilitychange', () => { if (!document.hidden) measure(); });
}

/** Clock and battery icons must suit the app's theme, which can differ from the phone's. */
export function setStatusIcons(darkBackground: boolean) {
  if (isNative) {
    SystemBars.setStyle({ style: darkBackground ? SystemBarsStyle.Dark : SystemBarsStyle.Light }).catch(() => {});
  }
}

/** A multiple of 3 bytes, so every chunk is complete base64 on its own. */
const CHUNK = 3 * 256 * 1024;

function toBase64(b: Uint8Array): string {
  let s = '';
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(s);
}

async function send(blob: Blob, name: string, action: 'save' | 'share' | 'print') {
  const { id } = await bridge.fileBegin({ name });
  for (let i = 0; i < blob.size; i += CHUNK)
    await bridge.fileAppend({ id, data: toBase64(new Uint8Array(await blob.slice(i, i + CHUNK).arrayBuffer())) });
  await bridge.fileFinish({ id, action, mime: blob.type || 'application/octet-stream' });
}

export async function saveFile(blob: Blob, name: string): Promise<void> {
  if (isNative) return send(blob, name, 'save');
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

/** Resolves to false when sharing is not possible here and the file was saved instead. */
export async function shareFile(blob: Blob, name: string): Promise<boolean> {
  if (isNative) { await send(blob, name, 'share'); return true; }
  const file = new File([blob], name, { type: blob.type });
  if (navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ title: name, files: [file] });
      return true;
    } catch (e) {
      if (e instanceof Error && e.name === 'AbortError') return true;
    }
  }
  await saveFile(blob, name);
  return false;
}

export async function printFile(blob: Blob, name: string): Promise<void> {
  if (isNative) return send(blob, name, 'print');
  const frame = document.createElement('iframe');
  frame.style.cssText = 'position:fixed;width:0;height:0;border:0';
  frame.src = URL.createObjectURL(blob);
  frame.onload = () => frame.contentWindow?.print();
  document.body.appendChild(frame);
  setTimeout(() => { URL.revokeObjectURL(frame.src); frame.remove(); }, 300_000);
}

/** Files another app opened with, or shared to, this one. */
export async function takeIncomingFiles(): Promise<File[]> {
  if (!isNative) return [];
  const { files } = await bridge.takeIncoming();
  return Promise.all(files.map(async (f) =>
    new File([await (await fetch(Capacitor.convertFileSrc(f.path))).blob()], f.name, { type: f.mime })));
}

export function onIncomingFiles(fn: () => void): () => void {
  if (!isNative) return () => {};
  const h = bridge.addListener('incoming', fn);
  return () => { h.then((x) => x.remove()); };
}

/** Asks for the phone's own fingerprint, face, PIN or pattern. Never succeeds without a real check. */
export async function confirmDeviceLock(title: string, message: string): Promise<'ok' | 'failed' | 'unavailable'> {
  if (!isNative) return 'unavailable';
  const r = await bridge.confirmDeviceLock({ title, message });
  return !r.available ? 'unavailable' : r.ok ? 'ok' : 'failed';
}

export function setKeepAwake(on: boolean): () => void {
  if (isNative) {
    bridge.keepAwake({ on }).catch(() => {});
    return () => { bridge.keepAwake({ on: false }).catch(() => {}); };
  }
  let lock: WakeLockSentinel | null = null;
  let released = false;
  if (on) navigator.wakeLock?.request('screen').then((l) => { if (released) l.release(); else lock = l; }).catch(() => {});
  return () => { released = true; lock?.release().catch(() => {}); };
}

let webSpeechEnd: (() => void) | null = null;

export async function speak(text: string, onEnd: () => void): Promise<void> {
  if (isNative) {
    const h = await bridge.addListener('speechEnd', () => { h.remove(); onEnd(); });
    try { await bridge.speak({ text }); } catch (e) { h.remove(); throw e; }
    return;
  }
  if (!('speechSynthesis' in window)) throw new Error('Read aloud is not available on this device');
  window.speechSynthesis.cancel();
  webSpeechEnd = onEnd;
  const u = new SpeechSynthesisUtterance(text);
  u.onend = u.onerror = () => { webSpeechEnd?.(); webSpeechEnd = null; };
  window.speechSynthesis.speak(u);
}

export function stopSpeaking() {
  if (isNative) bridge.stopSpeaking().catch(() => {});
  else if ('speechSynthesis' in window) window.speechSynthesis.cancel();
}
