import { contextBridge, ipcRenderer, webUtils } from 'electron'
import { electronAPI } from '@electron-toolkit/preload'
import { createLogger } from '@shared/logger'
import type { ModDownloadEvent } from '@shared/modDownload'

const log = createLogger('preload')

/** Return a disposer for this listener only; other subscribers share the channel. */
function subscribe<T>(channel: string, callback: (data: T) => void): () => void {
  const listener = (_event: Electron.IpcRendererEvent, data: T): void => callback(data)
  ipcRenderer.on(channel, listener)
  return () => {
    ipcRenderer.removeListener(channel, listener)
  }
}

const api = {
  /** First-run flag, resolved synchronously at preload load so the renderer can gate startup rendering without a round trip. */
  isFirstRun: ipcRenderer.sendSync('get-first-run') as boolean,
  onVersionsUpdated: (callback: (data?: unknown) => void) =>
    subscribe('doom-versions-updated', callback),
  onGameExited: (
    callback: (data: {
      protocolId?: string
      exitCode: number | null
      sessionSeconds: number
      clean: boolean
      logTail: string[]
      logFilePath?: string
    }) => void
  ) => subscribe('game-exited', callback),
  onGameEventDetected: (
    callback: (
      data: { protocolId?: string } & (
        { type: 'MAP_REACHED'; mapName: string } | { type: 'CHEAT_ACTIVATED'; cheat: string }
      )
    ) => void
  ) => subscribe('game-event-detected', callback),
  onUpdateStatus: (callback: (data: unknown) => void) => subscribe('update-status', callback),
  onModDownloadStatus: (callback: (data: ModDownloadEvent) => void) =>
    subscribe('mod-download-status', callback),
  cancelModDownload: (id: string) => ipcRenderer.invoke('cancel-mod-download', id),
  getAppVersion: () => ipcRenderer.invoke('get-app-version'),
  checkForUpdates: () => ipcRenderer.invoke('check-for-updates'),
  downloadUpdate: () => ipcRenderer.invoke('download-update'),
  installUpdate: () => ipcRenderer.invoke('install-update'),
  triggerFakeUpdate: () => ipcRenderer.invoke('trigger-fake-update'),
  getInstallType: () => ipcRenderer.invoke('get-install-type'),
  getPathForFile: (file: File) => webUtils.getPathForFile(file),
  openLogFile: (filePath: string) => ipcRenderer.invoke('open-log-file', filePath),
  openConfigFile: (fileName: string, reveal = false) =>
    ipcRenderer.invoke('open-config-file', fileName, reveal),
  setZoomFactor: (factor: number) => ipcRenderer.invoke('set-zoom-factor', factor)
}

// Use `contextBridge` APIs to expose Electron APIs to
// renderer only if context isolation is enabled, otherwise
// just add to the DOM global.
if (process.contextIsolated) {
  try {
    contextBridge.exposeInMainWorld('electron', electronAPI)
    contextBridge.exposeInMainWorld('api', api)
  } catch (error: unknown) {
    log.error(error)
  }
} else {
  // @ts-expect-error (define in dts)
  window.electron = electronAPI
  // @ts-expect-error (define in dts)
  window.api = api
}
