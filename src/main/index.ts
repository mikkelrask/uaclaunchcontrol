import { app, shell, BrowserWindow, ipcMain, nativeImage, net } from 'electron'
import { join } from 'path'
import { existsSync } from 'fs'
import { electronApp, optimizer, is } from '@electron-toolkit/utils'
import { startServer } from './server'
import { autoUpdater } from 'electron-updater'
import { getIsFirstRun, getSettings } from './server/storage'
import { storedConfigPath } from './server/storage/protocol-configs'
import { registerModDownloadSession, startModDownload } from './server/services/modDownloadService'
import {
  getTrackedRegistryDownload,
  isGithubArchiveUrl,
  isGithubReleaseAsset,
  isInAppDownloadUrl,
  isModdbStartPage
} from '@shared/mod-download-url'
import { IInstallType } from '@shared/schema'
import { debug } from '@shared/debug'
import { REGISTRY_API_URL } from '@shared/registry-config'

import { createLogger } from '@shared/logger'
const log = createLogger('main')

let mainWindow: BrowserWindow | null = null
let lastCheckWasManual = false

function getLinuxIcon(): Electron.BrowserWindowConstructorOptions['icon'] | undefined {
  if (process.platform !== 'linux') return undefined

  let iconPath: string | undefined
  let iconSource = ''

  if (process.env.APPDIR) {
    iconPath = join(process.env.APPDIR, 'resources', 'app.asar.unpacked', 'resources', 'icon.png')
    iconSource = 'AppImage'
    if (!existsSync(iconPath)) {
      debug('[Icon] AppImage icon not found at:', iconPath)
      iconPath = undefined
    }
  }

  if (!iconPath) {
    iconPath = join(__dirname, '../../resources/icon.png')
    iconSource = 'dev/fallback'
    if (!existsSync(iconPath)) {
      debug('[Icon] Fallback icon not found at:', iconPath)
      return undefined
    }
  }

  debug('[Icon] Using icon from:', iconPath, '(source:', iconSource + ')')
  const img = nativeImage.createFromPath(iconPath)
  if (img.isEmpty()) {
    debug('[Icon] WARNING: Image is empty!')
    return undefined
  }
  debug('[Icon] Image dimensions:', img.getSize())
  return img
}

function getInstallType(): IInstallType {
  const isLinux = process.platform === 'linux'
  if (!isLinux) {
    debug('[InstallType] Not Linux, returning false for both')
    return { isAppImage: false, isSystemInstalled: false }
  }

  const execPath = process.execPath

  // Log ALL env vars that might indicate AppImage
  const envKeys = Object.keys(process.env).filter((k) => k.includes('APP'))
  debug(`[InstallType] Possible AppImage env vars: ${envKeys.join(', ')}`)
  debug(`[InstallType] APPDIR: ${process.env.APPDIR || 'NOT SET'}`)
  debug(`[InstallType] APPIMAGE: ${process.env.APPIMAGE || 'NOT SET'}`)
  debug(`[InstallType] execPath: ${execPath}`)
  debug(`[InstallType] execPath includes /tmp: ${execPath.includes('/tmp')}`)

  // Check if running AS AppImage (env vars)
  // AppImage typically sets APPDIR and APPIMAGE env vars
  const isAppImage = !!process.env.APPDIR || !!process.env.APPIMAGE || execPath.includes('/tmp')

  // Check if currently running FROM system location
  const isSystemInstalled = execPath.startsWith('/opt/') || execPath.startsWith('/usr/')

  debug(`[InstallType] Result: isAppImage=${isAppImage}, isSystemInstalled=${isSystemInstalled}`)

  return { isAppImage, isSystemInstalled }
}

function createWindow(): void {
  const linuxIcon = getLinuxIcon()

  mainWindow = new BrowserWindow({
    width: 1920,
    height: 1080,
    show: false,
    autoHideMenuBar: true,
    title: 'UAC Launch Control',
    ...(process.platform === 'linux' && linuxIcon ? { icon: linuxIcon } : {}),
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: true
    }
  })

  if (app.isPackaged) {
    mainWindow.removeMenu()
  }

  mainWindow.maximize()

  mainWindow.on('ready-to-show', () => {
    if (process.platform === 'linux' && linuxIcon) {
      mainWindow?.setIcon(linuxIcon)
      debug('[Icon] Icon set via setIcon() in ready-to-show')
    }
    mainWindow?.show()
  })

  mainWindow.webContents.setWindowOpenHandler((details) => {
    try {
      const url = new URL(details.url)
      const trackedDownload = getTrackedRegistryDownload(details.url, REGISTRY_API_URL)
      if (trackedDownload && isInAppDownloadUrl(trackedDownload.sourceUrl)) {
        // The registry's tracked link points at its redirect endpoint, which
        // hides the original host from the normal GitHub/ModDB download router.
        // Count it explicitly, then hand the source URL to the existing flow.
        void fetch(`${REGISTRY_API_URL}/api/downloads/mods/${trackedDownload.hash}`, {
          method: 'POST',
          keepalive: true
        }).catch(() => {})
        void startModDownload(trackedDownload.sourceUrl).catch((error: unknown) => {
          log.error('Registry mod download failed to start:', error)
          shell.openExternal(details.url)
        })
        return { action: 'deny' }
      }
      if (isGithubReleaseAsset(url) || isGithubArchiveUrl(url) || isModdbStartPage(url)) {
        void startModDownload(details.url)
      } else {
        shell.openExternal(details.url)
      }
    } catch {
      // Malformed URL — keep today's external-open behavior.
      shell.openExternal(details.url)
    }
    return { action: 'deny' }
  })

  if (is.dev && process.env['ELECTRON_RENDERER_URL']) {
    mainWindow.loadURL(process.env['ELECTRON_RENDERER_URL'])
  } else {
    mainWindow.loadFile(join(__dirname, '../renderer/index.html'))
  }
}

function setupAutoUpdater(): void {
  autoUpdater.autoDownload = false
  autoUpdater.autoInstallOnAppQuit = true

  autoUpdater.on('checking-for-update', () => {
    debug('[AutoUpdater] Checking for update...')
    mainWindow?.webContents.send('update-status', { status: 'checking' })
  })

  autoUpdater.on('update-available', (info) => {
    debug(`[AutoUpdater] Update available: ${info.version}`)
    mainWindow?.webContents.send('update-status', {
      status: 'available',
      version: info.version,
      releaseNotes: info.releaseNotes
    })
  })

  autoUpdater.on('update-not-available', () => {
    debug(`[AutoUpdater] Update NOT available. Current version: ${app.getVersion()}`)
    mainWindow?.webContents.send('update-status', {
      status: 'not-available',
      version: app.getVersion(),
      isManual: lastCheckWasManual
    })
  })

  autoUpdater.on('download-progress', (progress) => {
    mainWindow?.webContents.send('update-status', {
      status: 'downloading',
      percent: progress.percent
    })
  })

  autoUpdater.on('update-downloaded', (info) => {
    debug(`[AutoUpdater] Update downloaded: ${info.version}`)
    mainWindow?.webContents.send('update-status', {
      status: 'downloaded',
      version: info.version
    })
  })

  autoUpdater.on('error', (error) => {
    debug(`[AutoUpdater] Error: ${error.message}`)
    mainWindow?.webContents.send('update-status', {
      status: 'error',
      error: error.message
    })
  })
}

async function checkForUpdates(options: { manual?: boolean } = {}): Promise<void> {
  if (!is.dev) {
    lastCheckWasManual = options.manual ?? false
    debug(`[AutoUpdater] checkForUpdates called, manual: ${lastCheckWasManual}`)

    if (!options.manual) {
      try {
        const settings = await getSettings()
        if (settings.autoUpdateEnabled === false) {
          debug('[AutoUpdater] Skipping - disabled in settings')
          return
        }
      } catch {
        // Continue with update check if we can't read settings
      }
    }

    // For system installs (deb/AUR), electron-updater can't find updates
    // because it looks for AppImage files. So we call GitHub API directly.
    const installType = getInstallType()

    if (installType.isSystemInstalled && !installType.isAppImage) {
      // System install - check GitHub releases directly
      debug(`[AutoUpdater] System install detected, checking GitHub API directly`)
      checkGitHubRelease()
      return
    }

    // AppImage or other - use electron-updater
    debug(`[AutoUpdater] Calling autoUpdater.checkForUpdates()`)
    autoUpdater.checkForUpdates().catch((err: unknown) => {
      debug(`[AutoUpdater] Error: ${err instanceof Error ? err.message : String(err)}`)
    })
  } else {
    debug('[AutoUpdater] Skipped - running in dev mode')
  }
}

async function checkGitHubRelease(): Promise<void> {
  const currentVersion = app.getVersion()
  debug(`[Updater] Checking GitHub for latest version (current: ${currentVersion})`)

  try {
    const response = await net.fetch(
      'https://api.github.com/repos/mikkelrask/uaclaunchcontrol/releases/latest',
      {
        method: 'GET',
        headers: {
          'User-Agent': 'UAC-Launch-Control/' + currentVersion,
          Accept: 'application/vnd.github+json'
        }
      }
    )

    if (!response.ok) {
      const body = await response.text()
      debug(`[Updater] GitHub API returned ${response.status}: ${body.slice(0, 300)}`)
      if (lastCheckWasManual) {
        mainWindow?.webContents.send('update-status', {
          status: 'not-available',
          version: currentVersion,
          isManual: true
        })
      }
      return
    }

    const release = (await response.json()) as {
      tag_name: string
      html_url: string
      body?: string
    }
    const latestVersion = (release.tag_name || '').replace(/^v/, '')
    debug(`[Updater] GitHub latest: ${latestVersion} | Current: ${currentVersion}`)

    if (latestVersion && latestVersion !== currentVersion) {
      debug(`[Updater] Update available: ${latestVersion}`)
      mainWindow?.webContents.send('update-status', {
        status: 'available',
        version: latestVersion,
        releaseNotes: release.body || ''
      })
    } else {
      debug(`[Updater] No update available (GitHub: ${latestVersion}, local: ${currentVersion})`)
      mainWindow?.webContents.send('update-status', {
        status: 'not-available',
        version: currentVersion,
        isManual: lastCheckWasManual
      })
    }
  } catch (err: unknown) {
    debug(`[Updater] GitHub API error: ${(err as Error).message}`)
    if (lastCheckWasManual) {
      mainWindow?.webContents.send('update-status', {
        status: 'not-available',
        version: currentVersion,
        isManual: true
      })
    }
  }
}

app.whenReady().then(async () => {
  await startServer()

  // Log install type on startup
  const installType = getInstallType()
  debug(`[Startup] Install type: ${JSON.stringify(installType)}`)
  debug(`[Startup] App version: ${app.getVersion()}`)
  debug(`[Startup] Platform: ${process.platform}, execPath: ${process.execPath}`)

  electronApp.setAppUserModelId('com.electron')

  app.on('browser-window-created', (_, window) => {
    optimizer.watchWindowShortcuts(window)
  })

  ipcMain.on('ping', () => debug('pong'))

  // Synchronous read for the renderer's startup gate — the preload resolves
  // it before the page renders, so the app shell never flashes behind the
  // onboarding wizard on first launch (initStorage has run by now:
  // startServer() precedes createWindow()).
  ipcMain.on('get-first-run', (event) => {
    event.returnValue = getIsFirstRun()
  })

  ipcMain.handle('get-app-version', () => {
    return app.getVersion()
  })

  ipcMain.handle('check-for-updates', async () => {
    await checkForUpdates({ manual: true })
  })

  ipcMain.handle('get-install-type', () => {
    debug('[IPC] get-install-type called')
    const result = getInstallType()
    debug('[IPC] get-install-type returning:', result)
    return result
  })

  ipcMain.handle('open-log-file', (_event, filePath: string) => shell.openPath(filePath))
  ipcMain.handle('open-config-file', async (_event, fileName: string, reveal: boolean) => {
    const filePath = storedConfigPath(fileName)
    if (!existsSync(filePath)) throw new Error('Configuration file is missing.')
    if (reveal) shell.showItemInFolder(filePath)
    else {
      const error = await shell.openPath(filePath)
      if (error) throw new Error(error)
    }
  })

  ipcMain.handle('download-update', () => {
    autoUpdater.downloadUpdate().catch((err: unknown) => {
      log.error('Error downloading update:', err)
    })
  })

  ipcMain.handle('install-update', () => {
    autoUpdater.quitAndInstall()
  })

  ipcMain.handle('set-zoom-factor', (_event, factor: number) => {
    BrowserWindow.getAllWindows().forEach((win) => {
      win.webContents.setZoomFactor(factor)
    })
  })

  ipcMain.handle('trigger-fake-update', () => {
    const installType = getInstallType()
    debug(`[FakeUpdate] Install type: ${JSON.stringify(installType)}`)

    mainWindow?.webContents.send('update-status', {
      status: 'available',
      version: '0.2.4',
      releaseNotes:
        '## Bug Fixes\n- Fixed crash when loading mods\n- Improved performance\n\n## Features\n- New dark theme option\n- Added auto-update system'
    })
  })

  createWindow()
  if (mainWindow) registerModDownloadSession(mainWindow)

  setupAutoUpdater()
  checkForUpdates()

  app.on('activate', function () {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit()
  }
})
