// Preload for the local status window. CommonJS (.cts → .cjs) because sandboxed preloads
// cannot be ES modules. Channel names mirror ipc.ts CHANNELS.
import { contextBridge, ipcRenderer } from 'electron';
import type { DesktopUpdatesBridge, DesktopUpdateState } from '@ezychat/shared';

const updates: DesktopUpdatesBridge = {
  getState: () => ipcRenderer.invoke('wati:updates-state'),
  check: () => ipcRenderer.invoke('wati:updates-check'),
  openDownload: () => ipcRenderer.invoke('wati:updates-download'),
  openRelease: () => ipcRenderer.invoke('wati:updates-release'),
  installUpdate: () => ipcRenderer.invoke('wati:updates-install'),
  cancelDownload: () => ipcRenderer.invoke('wati:updates-cancel'),
  onChanged: (callback) => {
    const listener = (_event: unknown, state: DesktopUpdateState) => callback(state);
    ipcRenderer.on('wati:updates-changed', listener);
    return () => ipcRenderer.removeListener('wati:updates-changed', listener);
  },
};
contextBridge.exposeInMainWorld('watiUpdates', updates);

contextBridge.exposeInMainWorld('wati', {
  getStatus: () => ipcRenderer.invoke('wati:status'),
  enableService: () => ipcRenderer.invoke('wati:service-enable'),
  disableService: () => ipcRenderer.invoke('wati:service-disable'),
  startService: () => ipcRenderer.invoke('wati:service-start'),
  stopService: () => ipcRenderer.invoke('wati:service-stop'),
  resetAdmin: () => ipcRenderer.invoke('wati:reset-admin'),
  openMain: () => ipcRenderer.invoke('wati:open-main'),
  openLogs: () => ipcRenderer.invoke('wati:open-logs'),
  setKeepInTray: (keep: boolean) => ipcRenderer.invoke('wati:set-keep-in-tray', keep),
  setNightlyUpdates: (change: { enabled: boolean; time: string }) =>
    ipcRenderer.invoke('wati:set-nightly', { enabled: change.enabled, time: change.time }),
  // Edition sections (status-sections.ts): the page sends only ids and field values.
  getSections: () => ipcRenderer.invoke('wati:sections'),
  sectionAction: (request: {
    sectionId: string;
    buttonId: string;
    values: Record<string, string>;
  }) => ipcRenderer.invoke('wati:section-action', request),
  onSectionsChanged: (cb: (views: unknown) => void) => {
    const listener = (_event: unknown, views: unknown) => cb(views);
    ipcRenderer.on('wati:sections-changed', listener);
    return () => ipcRenderer.removeListener('wati:sections-changed', listener);
  },
  onStatusChanged: (cb: () => void) => {
    const listener = () => cb();
    ipcRenderer.on('wati:status-changed', listener);
    return () => ipcRenderer.removeListener('wati:status-changed', listener);
  },
});
