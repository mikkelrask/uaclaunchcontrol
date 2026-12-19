// Exercise protocol file selection with a disposable profile and fixture APIs.
// This never starts the real backend or reads/writes the user's collection.
const { app, BrowserWindow, ipcMain, session } = require('electron')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const assert = require('node:assert/strict')
const root = path.resolve(__dirname, '../..')
const renderer = path.join(root, 'out/renderer/index.html')
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'uac-protocols-electron-'))
const screenshotDirectory = process.env.UAC_PROTOCOLS_SCREENSHOT_DIR
app.setPath('userData', profile)
app.disableHardwareAcceleration()
const deadline = setTimeout(() => app.exit(1), 120000)
let window
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
async function evaluate(expression) {
  try {
    return await window.webContents.executeJavaScript(expression)
  } catch (error) {
    throw new Error(`Renderer expression failed: ${expression.slice(0, 600)}`, { cause: error })
  }
}
async function waitFor(expression, description = expression) {
  const end = Date.now() + 10000
  while (Date.now() < end) {
    if (await evaluate(expression)) return
    await pause(40)
  }
  throw new Error(`Timed out: ${description}`)
}
async function click(selector, text) {
  // Form preparation can temporarily disable a control after typing (for
  // example, the debounced save-folder lookup). Wait before hit-testing it.
  await waitFor(
    `(() => {
    const element = [...document.querySelectorAll(${JSON.stringify(selector)})].find(el => el.getClientRects().length && (${JSON.stringify(text)} === undefined || el.textContent.trim() === ${JSON.stringify(text)}))
    return element && !element.matches(':disabled') && element.getAttribute('aria-disabled') !== 'true'
  })()`,
    `Enabled fixture control: ${text || selector}`
  )
  const point = await evaluate(`(async () => {
    const element = [...document.querySelectorAll(${JSON.stringify(selector)})].find(el => el.getClientRects().length && (${JSON.stringify(text)} === undefined || el.textContent.trim() === ${JSON.stringify(text)}))
    if (!element) throw new Error('Missing fixture control: ' + ${JSON.stringify(selector)})
    const animations = []
    for (let parent = element; parent; parent = parent.parentElement) {
      animations.push(...parent.getAnimations().filter(animation => animation.effect?.getTiming().iterations !== Infinity))
    }
    await Promise.allSettled(animations.map(animation => animation.finished))
    element.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    const rect = element.getBoundingClientRect()
    const hit = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2)
    if (!element.contains(hit)) throw new Error('Fixture control covered by: ' + hit?.outerHTML.slice(0, 250))
    return { x: Math.round(rect.x + rect.width / 2), y: Math.round(rect.y + rect.height / 2) }
  })()`)
  const zoom = window.webContents.getZoomFactor()
  const inputPoint = { x: Math.round(point.x * zoom), y: Math.round(point.y * zoom) }
  window.webContents.sendInputEvent({ type: 'mouseMove', ...inputPoint })
  window.webContents.sendInputEvent({
    type: 'mouseDown',
    button: 'left',
    clickCount: 1,
    ...inputPoint
  })
  window.webContents.sendInputEvent({
    type: 'mouseUp',
    button: 'left',
    clickCount: 1,
    ...inputPoint
  })
  await pause(50)
}
async function fill(selector, value) {
  await click(selector)
  window.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'A', modifiers: ['control'] })
  window.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'A', modifiers: ['control'] })
  await waitFor(
    `(() => { const input = document.querySelector(${JSON.stringify(selector)}); return input === document.activeElement && input.selectionStart === 0 && input.selectionEnd === input.value.length })()`
  )
  if (value) await window.webContents.insertText(value)
  else {
    window.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Backspace' })
    window.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Backspace' })
  }
  await waitFor(
    `document.querySelector(${JSON.stringify(selector)})?.value === ${JSON.stringify(value)}`
  )
}
async function rectangle(selector) {
  return evaluate(`(() => {
    const element = document.querySelector(${JSON.stringify(selector)})
    if (!element?.getClientRects().length) throw new Error('Hidden or missing: ' + ${JSON.stringify(selector)})
    const { x, y, width, height } = element.getBoundingClientRect()
    return { x, y, width, height }
  })()`)
}
async function settleLayout() {
  await evaluate(`(async () => {
    const animations = document.getAnimations().filter(animation => animation.effect?.getTiming().iterations !== Infinity)
    await Promise.allSettled(animations.map(animation => animation.finished))
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
  })()`)
}
async function capture(name) {
  if (!screenshotDirectory) return
  await settleLayout()
  fs.mkdirSync(screenshotDirectory, { recursive: true })
  // Offscreen Chromium can retire a compositor surface during native resize or
  // zoom. Retry that transient capture failure; interaction assertions still fail normally.
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const screenshot = await window.webContents.capturePage()
      fs.writeFileSync(path.join(screenshotDirectory, `${name}.png`), screenshot.toPNG())
      return
    } catch (error) {
      if (!String(error).includes('UnknownVizError') || attempt === 2) throw error
      await pause(100)
    }
  }
}

async function key(keyCode) {
  window.webContents.sendInputEvent({ type: 'keyDown', keyCode })
  window.webContents.sendInputEvent({ type: 'keyUp', keyCode })
  await pause(60)
}

const picker = '[data-testid="mod-file-picker"]'
const rows = '[data-testid="protocol-file-list"] [data-drag-index]'
const modCatalog = '[data-testid="mod-file-catalog"]'
const base = {
  id: 1,
  name: 'Project Brutality',
  version: '3.0',
  fileType: 'PK3',
  fileName: 'Project_Brutality.pk3',
  filePath: 'files/Project_Brutality.pk3',
  hashValue: 'base',
  url: 'https://example.com/pb',
  category: 'gameplay',
  configTemplate: { configFile: 'pb.cfg', md5Hash: 'cfg' }
}
const addon = {
  id: 2,
  name: 'Flashlight',
  version: '1.2',
  fileType: 'PK3',
  fileName: 'Flashlight.pk3',
  filePath: 'files/Flashlight.pk3',
  hashValue: 'addon',
  loadOrder: { base: 1, addon: 2 },
  url: 'https://example.com/flashlight',
  category: 'asset_pack'
}
const sidecar = {
  id: 3,
  name: 'PB Compatibility Patch',
  fileType: 'PK3',
  sidecarOnly: true,
  fileName: 'PB_Patch.pk3',
  filePath: 'files/PB_Patch.pk3',
  hashValue: 'patch',
  loadOrder: { base: 1, patch: 2 }
}
const hud = {
  id: 4,
  name: 'Minimal HUD',
  fileName: 'hud.pk3',
  filePath: 'files/hud.pk3',
  hashValue: 'hud',
  fileType: 'PK3',
  category: 'hud'
}
const stale = {
  id: 5,
  name: 'Removed during selection',
  fileName: 'old.wad',
  filePath: 'files/old.wad',
  hashValue: 'old',
  category: 'mapset'
}
const missing = {
  id: 6,
  name: 'Missing dependency example',
  fileName: 'missing.pk3',
  filePath: 'files/missing.pk3',
  hashValue: 'missing',
  category: 'mapset'
}
let catalog = [base, addon, sidecar, hud, stale, missing]
let failCatalog = false
let failNextCatalogImport = false
let cleanupOutcome = 'trashed'
let archiveHasSkipped = false
let failNextSelection = false
let delayNextSelection = 0
let nextPickerResult = { canceled: true, filePaths: [] }
const archiveScans = []
const archiveFiles = [
  {
    tempPath: '/fixture/extracted/map.wad',
    fileName: 'map.wad',
    relativePath: 'map.wad',
    fileType: 'WAD',
    hashValue: 'disk-map',
    name: 'Disk map',
    isReferencedByBat: false
  },
  {
    tempPath: '/fixture/extracted/music.pk3',
    fileName: 'music.pk3',
    relativePath: 'music.pk3',
    fileType: 'PK3',
    hashValue: 'disk-music',
    name: 'Disk music',
    isReferencedByBat: false
  }
]
let nextCatalogId = 100
const storeImportedFile = (file) => {
  const existing = catalog.find((entry) => entry.hashValue === file.hashValue)
  if (existing) return { file: existing, existing: true }
  const created = { ...file, id: nextCatalogId++, filePath: `files/${file.fileName}` }
  catalog.push(created)
  return { file: created, existing: false }
}
const selections = []
const writes = []
const errors = []
const settings = {
  language: 'en',
  theme: 'dark',
  uiScale: 100,
  defaultView: 'grid',
  modsDirectory: '/fixture/mods',
  wadFilesDirectory: '/fixture/wads',
  savegamesPath: '/fixture/saves',
  configPath: '/fixture/uac',
  sourcePorts: [{ id: 'gzdoom', name: 'GZDoom', executablePath: '/fixture/gzdoom' }],
  defaultSourcePortId: 'gzdoom',
  defaultDoomVersionId: 'doom2',
  registryLookupEnabled: false,
  autoUpdateEnabled: false,
  showLaunchPreview: true,
  databaseLinkPresets: []
}
const versions = [
  { id: 'doom2', name: 'Doom II', slug: 'doom2', defaultIwad: '/fixture/doom2.wad' }
]
const player = { rank: 'cadet', achievements: {}, stats: {} }

async function setSearch(value) {
  await evaluate(`(() => {
    const input = document.querySelector(${JSON.stringify(`${picker} input`)})
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, ${JSON.stringify(value)})
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })()`)
  await pause(80)
}

const categoryTrigger = `${picker} [data-testid="mod-file-category-filter"]`

async function selectCategory(value) {
  await click(categoryTrigger)
  await waitFor(`!!document.querySelector('[role="listbox"]')`)
  await click(`[role="option"][data-category-filter="${value}"]`)
  await waitFor(`!document.querySelector('[role="listbox"]')`)
}

async function categoryLabel(value) {
  await click(categoryTrigger)
  await waitFor(`!!document.querySelector('[role="listbox"]')`)
  const label = await evaluate(
    `document.querySelector('[role="option"][data-category-filter="${value}"]').textContent.trim()`
  )
  await key('Escape')
  await waitFor(`!document.querySelector('[role="listbox"]')`)
  return label
}

async function check(id) {
  await click(`${picker} [data-mod-file-id="${id}"] [role="checkbox"]`)
}

async function chooseDisk(filePath) {
  nextPickerResult = { canceled: false, filePaths: [filePath] }
  await click('button', 'Add files')
  await waitFor(`!!document.querySelector('${picker}')`)
  await click(`${picker} button`, 'Add file from disk')
}

async function dismissToasts() {
  while (
    await evaluate(
      `!!document.querySelector('li[data-state="open"][data-swipe-direction] [toast-close]')`
    )
  ) {
    await click('li[data-state="open"][data-swipe-direction] [toast-close]')
  }
  await waitFor(`!document.querySelector('li[data-swipe-direction]')`)
}

async function selectCatalogFilter(label, option) {
  await click(`${modCatalog} [role="combobox"][aria-label="${label}"]`)
  await waitFor(`!!document.querySelector('[role="listbox"]')`)
  await click('[role="option"]', option)
  await waitFor(`!document.querySelector('[role="listbox"]')`)
}

ipcMain.on('get-first-run', (event) => {
  event.returnValue = false
})
ipcMain.handle('get-app-version', () => '1.1.0')
ipcMain.handle('get-install-type', () => ({ isAppImage: false, isSystemInstalled: true }))
ipcMain.handle('set-zoom-factor', () => {})

app.whenReady().then(async () => {
  try {
    const isolated = session.fromPartition('protocols-smoke')
    isolated.webRequest.onBeforeRequest(
      { urls: ['http://*/*', 'https://*/*'] },
      (details, callback) => {
        callback({ cancel: !details.url.startsWith('http://localhost:7666/') })
      }
    )
    await isolated.protocol.handle('http', async (request) => {
      const url = new URL(request.url)
      assert.equal(url.origin, 'http://localhost:7666')
      let result = []
      let status = 200
      if (request.method === 'OPTIONS') result = {}
      else if (url.pathname === '/api/settings') result = settings
      else if (url.pathname === '/api/versions') result = versions
      else if (url.pathname === '/api/first-run') result = { isFirstRun: false }
      else if (url.pathname.startsWith('/api/player-data')) result = player
      else if (url.pathname === '/api/dialog/open') {
        const options = await request.json()
        if (!nextPickerResult.canceled) assert(options.filters[0].extensions.includes('zip'))
        result = nextPickerResult
        nextPickerResult = { canceled: true, filePaths: [] }
      } else if (url.pathname === '/api/mod-files/hash') {
        const { filePath } = await request.json()
        result = filePath.includes('/cleanup-')
          ? `cleanup-${path.basename(filePath)}`
          : filePath.endsWith('/target.pk3')
            ? 'disk-target'
            : filePath.endsWith('.pk3')
              ? 'disk-plain'
              : 'disk-archive'
      } else if (url.pathname === '/api/mod-files/archive-scan') {
        const data = await request.json()
        archiveScans.push(data)
        result = {
          tempDir: '/fixture/extracted',
          supported: archiveFiles,
          skipped: archiveHasSkipped
            ? [{ fileName: 'readme.txt', relativePath: 'readme.txt', reason: 'Unsupported' }]
            : []
        }
      } else if (url.pathname === '/api/mod-files/catalog' && request.method === 'POST') {
        const data = await request.json()
        if (!data.hashValue) data.hashValue = 'disk-archive'
        writes.push({ path: url.pathname, data })
        if (failNextCatalogImport) {
          failNextCatalogImport = false
          status = 500
          result = { message: 'Fixture import failure' }
        } else {
          const { trashOriginal, ...fileData } = data
          result = {
            ...storeImportedFile(fileData),
            ...(trashOriginal ? { sourceCleanup: { outcome: cleanupOutcome } } : {})
          }
        }
      } else if (url.pathname === '/api/mod-files/archive-import') {
        const data = await request.json()
        writes.push({ path: url.pathname, data })
        result = data.filesToImport.map((file) => {
          const scanned = archiveFiles.find((entry) => entry.tempPath === file.tempPath)
          return storeImportedFile({
            ...file,
            fileName: scanned.fileName,
            hashValue: scanned.hashValue,
            fileType: scanned.fileType
          }).file
        })
        if (typeof data.trashOriginal === 'boolean')
          result = {
            files: result,
            ...(data.trashOriginal ? { sourceCleanup: { outcome: cleanupOutcome } } : {})
          }
      } else if (url.pathname === '/api/mod-files/catalog' && request.method === 'GET') {
        status = failCatalog ? 500 : 200
        result = failCatalog ? { message: 'Fixture catalog failure' } : catalog
      } else if (url.pathname === '/api/mod-files/selection') {
        const { fileIds } = await request.json()
        selections.push(fileIds)
        if (delayNextSelection) {
          const delay = delayNextSelection
          delayNextSelection = 0
          await pause(delay)
        }
        if (failNextSelection) {
          failNextSelection = false
          status = 503
          result = { message: 'Fixture selection failure' }
        } else if (fileIds.includes(5)) {
          catalog = catalog.filter((file) => file.id !== 5)
          status = 409
          result = { message: 'Fixture stale selection' }
        } else {
          let files
          if (fileIds.join(',') === '2,3') files = [base, addon, sidecar]
          else if (fileIds.join(',') === '2') files = [base, addon]
          else if (fileIds.join(',') === '2,4') files = [base, addon, hud]
          else if (fileIds.join(',') === '3,2') files = [base, sidecar, addon]
          else files = fileIds.map((id) => catalog.find((file) => file.id === id))
          assert(files.every(Boolean), 'Unexpected selection request')
          result = {
            files: files.map((file) => ({ ...file, isRequired: true })),
            missingFileIds: [],
            missingDependencyHashes: fileIds.includes(6) ? ['absent'] : []
          }
        }
      } else if (url.pathname === '/api/configs/prepare') {
        writes.push({ path: url.pathname, data: await request.json() })
        result = { configFile: 'protocol.cfg', templateHash: 'cfg' }
      } else if (url.pathname === '/api/protocols' && request.method === 'POST') {
        const data = await request.json()
        writes.push({ path: url.pathname, data })
        result = { ...data.protocol, id: 'created' }
      } else if (request.method !== 'GET') {
        writes.push({ path: url.pathname, data: await request.json() })
        result = {}
      }
      return new Response(JSON.stringify(result), {
        status,
        headers: {
          'Content-Type': 'application/json',
          'Access-Control-Allow-Origin': '*',
          'Access-Control-Allow-Methods': 'GET, PUT, POST, OPTIONS',
          'Access-Control-Allow-Headers': 'Content-Type'
        }
      })
    })
    window = new BrowserWindow({
      show: false,
      width: 1280,
      height: 900,
      webPreferences: {
        session: isolated,
        sandbox: true,
        contextIsolation: true,
        offscreen: true,
        backgroundThrottling: false,
        preload: path.join(root, 'out/preload/index.js')
      }
    })
    window.webContents.on('render-process-gone', (_event, details) => errors.push(details))
    await window.loadFile(renderer)
    if (process.env.UAC_NOTIFICATION_LAYOUT_SMOKE === '1') {
      await evaluate("location.hash = '/install'")
      await waitFor(
        `[...document.querySelectorAll('[role="tab"]')].some(tab => tab.textContent.trim() === 'Mod Files')`
      )
      await click('[role="tab"]', 'Mod Files')
      nextPickerResult = { canceled: false, filePaths: ['/fixture/lights.pk3'] }
      await click(`${modCatalog} .border-dashed`)
      await waitFor(`!!document.querySelector('[data-testid="mod-file-import-dialog"]')`)
      await click('[data-testid="mod-file-import-dialog"] button', 'Add to Catalog')
      const notice =
        'li[data-state="open"][data-swipe-direction]:has([data-testid="create-protocol-notification"])'
      await waitFor(
        `!document.querySelector('[data-testid="mod-file-import-dialog"]') && !!document.querySelector('${notice}')`
      )
      for (const [width, height, zoom] of [
        [1280, 900, 1],
        [820, 680, 1.25]
      ]) {
        window.setContentSize(width, height)
        window.webContents.setZoomFactor(zoom)
        await waitFor(`innerWidth === ${width / zoom} && innerHeight === ${height / zoom}`)
        await capture(`import-notification-${width}-${zoom}`)
        const layout = await evaluate(`(() => {
          const notice = document.querySelector('${notice}')
          const action = notice.querySelector('[data-testid="create-protocol-notification"]')
          const text = notice.firstElementChild
          const title = text.firstElementChild
          const description = text.lastElementChild
          const rect = notice.getBoundingClientRect()
          const range = document.createRange()
          range.selectNodeContents(title)
          return {
            actionBelowText: action.getBoundingClientRect().top >= description.getBoundingClientRect().bottom + 8,
            titleText: title.textContent,
            titleLines: new Set([...range.getClientRects()].map(rect => Math.round(rect.top))).size,
            fits: rect.left >= 0 && rect.right <= innerWidth && rect.top >= 0 && rect.bottom <= innerHeight,
            noOverflow: notice.scrollWidth <= notice.clientWidth,
            textWidth: text.getBoundingClientRect().width,
            toastWidth: rect.width
          }
        })()`)
        assert.equal(
          layout.actionBelowText,
          true,
          'Protocol action should sit below the full-width message'
        )
        assert.equal(
          layout.titleText,
          'SYSTEM: add_success',
          'The standard notification title was changed'
        )
        assert.equal(layout.titleLines, 1, 'The notification title is squeezed onto multiple lines')
        assert.equal(
          layout.fits && layout.noOverflow,
          true,
          'Import notification leaves the viewport or overflows'
        )
        assert(
          layout.textWidth > layout.toastWidth * 0.75,
          'Message is squeezed into a narrow column'
        )
      }
      console.log('Import notification layout passed at normal size and 125% zoom.')
      clearTimeout(deadline)
      app.exit(0)
      return
    }
    const checkImportCleanup = async () => {
      catalog = [base, addon, hud]
      delete settings.trashOriginalsByDefault
      await window.loadFile(renderer)
      await evaluate("location.hash = '/install'")
      await waitFor(
        `[...document.querySelectorAll('[role="tab"]')].some(tab => tab.textContent.trim() === 'Mod Files')`
      )
      await click('[role="tab"]', 'Mod Files')
      const fileDialog = '[data-testid="mod-file-import-dialog"]'
      const archive = '[data-testid="archive-import-dialog"]'
      const cleanup = '[data-testid="trash-import-original"]'
      const browse = async (filePath) => {
        nextPickerResult = { canceled: false, filePaths: [filePath] }
        await click(`${modCatalog} .border-dashed`)
      }
      const waitFile = async () =>
        waitFor(
          `!!document.querySelector('${fileDialog} ${cleanup}') && !document.querySelector('${fileDialog} ${cleanup}').disabled`
        )
      const latestImport = () =>
        writes.filter((write) => write.path === '/api/mod-files/catalog').at(-1).data
      await browse('/fixture/cleanup-cancel.pk3')
      await waitFile()
      assert.equal(
        await evaluate(
          `document.querySelector('${fileDialog} ${cleanup}').getAttribute('data-state')`
        ),
        'unchecked'
      )
      const beforeCancel = writes.length
      await click(`${fileDialog} button`, 'Cancel')
      await waitFor(`!document.querySelector('${fileDialog}')`)
      assert.equal(writes.length, beforeCancel)

      settings.trashOriginalsByDefault = true
      await browse('/fixture/cleanup-override.pk3')
      await waitFile()
      assert.equal(
        await evaluate(
          `document.querySelector('${fileDialog} ${cleanup}').getAttribute('data-state')`
        ),
        'checked'
      )
      await click(`${fileDialog} ${cleanup}`)
      await click(`${fileDialog} button`, 'Add to Catalog')
      await waitFor(`!document.querySelector('${fileDialog}')`)
      assert.equal(latestImport().trashOriginal, false)
      assert.equal(settings.trashOriginalsByDefault, true)
      await dismissToasts()

      await browse('/fixture/cleanup-success.pk3')
      await waitFile()
      assert.equal(
        await evaluate(
          `document.querySelector('${fileDialog} ${cleanup}').getAttribute('data-state')`
        ),
        'checked'
      )
      await evaluate(
        `document.querySelector('${fileDialog} ${cleanup}').scrollIntoView({ block: 'nearest' })`
      )
      assert.equal(
        await evaluate(
          `document.querySelector('${fileDialog} ${cleanup}').parentElement.getBoundingClientRect().height <= 24`
        ),
        true,
        'Source cleanup should stay a compact checkbox row'
      )
      await capture('import-cleanup-enabled')
      await click(`${fileDialog} button`, 'Add to Catalog')
      await waitFor(
        `!document.querySelector('${fileDialog}') && document.body.textContent.includes('Original moved to the system bin.')`
      )
      assert.equal(latestImport().trashOriginal, true)
      assert.equal(
        await evaluate(`document.body.textContent.includes('SYSTEM: add_success')`),
        true
      )
      await dismissToasts()

      cleanupOutcome = 'failed'
      await browse('/fixture/cleanup-bin-failure.pk3')
      await waitFile()
      await click(`${fileDialog} button`, 'Add to Catalog')
      await waitFor(
        `!document.querySelector('${fileDialog}') && document.body.textContent.includes('The import succeeded, but the original could not be moved')`
      )
      assert(catalog.some((file) => file.fileName === 'cleanup-bin-failure.pk3'))
      cleanupOutcome = 'trashed'
      await dismissToasts()

      await browse('/fixture/cleanup-pack.zip')
      await waitFor(
        `!!document.querySelector('${archive} ${cleanup}') && !document.querySelector('${archive} ${cleanup}').disabled`
      )
      assert.equal(
        await evaluate(
          `document.querySelector('${archive} ${cleanup}').getAttribute('data-state')`
        ),
        'checked'
      )
      // Leave one mod unselected: cleanup becomes unavailable and the request keeps the archive.
      await click(`${archive} [data-drag-index="0"] input[type="checkbox"]`)
      await waitFor(`document.querySelector('${archive} ${cleanup}').disabled`)
      assert.equal(
        await evaluate(
          `document.querySelector('${archive} ${cleanup}').getAttribute('data-state')`
        ),
        'unchecked'
      )
      await capture('import-cleanup-partial-archive')
      await click(`${archive} button`, 'Import 1 file')
      await waitFor(`!document.querySelector('${archive}')`)
      assert.equal(
        writes.filter((write) => write.path === '/api/mod-files/archive-import').at(-1).data
          .trashOriginal,
        false
      )
      await dismissToasts()

      archiveHasSkipped = true
      await browse('/fixture/cleanup-readme.zip')
      await waitFor(
        `!!document.querySelector('${archive} ${cleanup}') && !document.querySelector('${archive} ${cleanup}').disabled`
      )
      assert.equal(
        await evaluate(`document.querySelector('${archive} ${cleanup}').disabled`),
        false
      )
      assert.equal(
        await evaluate(
          `document.querySelector('${archive} ${cleanup}').getAttribute('data-state')`
        ),
        'checked'
      )
      await click(`${archive} button`, 'Import 2 files')
      await waitFor(`!document.querySelector('${archive}')`)
      assert.equal(
        writes.filter((write) => write.path === '/api/mod-files/archive-import').at(-1).data
          .trashOriginal,
        true
      )
      archiveHasSkipped = false
      await dismissToasts()

      await browse('/fixture/cleanup-complete.zip')
      await waitFor(
        `!!document.querySelector('${archive} ${cleanup}') && !document.querySelector('${archive} ${cleanup}').disabled`
      )
      await capture('import-cleanup-complete-archive')
      await click(`${archive} button`, 'Import 2 files')
      await waitFor(`!document.querySelector('${archive}')`)
      assert.equal(
        writes.filter((write) => write.path === '/api/mod-files/archive-import').at(-1).data
          .trashOriginal,
        true
      )
      await dismissToasts()
      delete settings.trashOriginalsByDefault
      console.log(
        'Import cleanup checks passed: off initially, saved default, per-import override, bin failure, cancellation, and partial/full archives.'
      )
    }
    if (process.env.UAC_IMPORT_CLEANUP_SMOKE === '1') {
      await checkImportCleanup()
      clearTimeout(deadline)
      app.exit(0)
      return
    }
    const checkRegistryNotifications = async () => {
      catalog = [base, addon]
      const writesBefore = writes.filter((write) => write.path === '/api/protocols').length
      await window.loadFile(renderer)
      await evaluate("location.hash = '/registry'")
      await waitFor(`!!document.querySelector('iframe[title="UAC Registry"]')`)
      window.webContents.send('mod-download-status', {
        state: 'completed',
        id: 'registry-mod',
        filePath: '/fixture/Flashlight.pk3',
        catalogEntry: addon
      })
      const card = '[data-testid="mod-download-card"]'
      await waitFor(`document.querySelector('${card}')?.textContent.includes('Download complete')`)
      await waitFor(
        `!!document.querySelector('${card} button:not([aria-label])')`,
        'Registry mod success notification offers Create Protocol'
      )
      await capture('registry-mod-success-notification')
      await click(`${card} button`, 'Create Protocol')
      await waitFor(`document.querySelectorAll('${rows}').length === 2`)
      assert.deepEqual(selections.at(-1), [addon.id])
      assert.deepEqual(
        await evaluate(
          `[...document.querySelectorAll('${rows} [data-mod-name]')].map(element => element.textContent.trim())`
        ),
        [base.name, addon.name]
      )

      // A completed registry notification is replayable after the toast and renderer are gone.
      await window.loadFile(renderer)
      await evaluate("location.hash = '/registry'")
      await waitFor(`!!document.querySelector('iframe[title="UAC Registry"]')`)
      await click('button[aria-label="Notifications"]')
      await waitFor(`!!document.querySelector('[data-testid="notification-history"]')`)
      await capture('registry-mod-notification-history')
      await click('[data-testid="notification-history"] button', 'Create Protocol')
      await waitFor(`document.querySelectorAll('${rows}').length === 2`)
      assert.deepEqual(selections.at(-1), [addon.id])

      // Already-catalogued downloads offer the saved entry as well.
      window.webContents.send('mod-download-status', {
        state: 'completed',
        id: 'registry-existing',
        filePath: '',
        catalogEntry: addon,
        alreadyInCatalog: true
      })
      await waitFor(`document.querySelector('${card}')?.textContent.includes('Already in catalog')`)
      const count = selections.length
      await click(`${card} button`, 'Create Protocol')
      await waitFor(`!document.querySelector('${card}')`)
      assert.equal(selections.length, count + 1)

      // Downloaded archives offer extracted records only after import succeeds.
      await evaluate("location.hash = '/registry'")
      await waitFor(`!!document.querySelector('iframe[title="UAC Registry"]')`)
      window.webContents.send('mod-download-status', {
        state: 'completed',
        id: 'registry-archive',
        filePath: '/fixture/registry-pack.zip',
        registry: { name: 'Registry pack', version: '1.0' }
      })
      const archive = '[data-testid="archive-import-dialog"]'
      await waitFor(`!!document.querySelector('${archive}')`)
      assert.equal(
        await evaluate(`!!document.querySelector('[data-testid="create-protocol-notification"]')`),
        false
      )
      await click(`${archive} button`, 'Import 2 files')
      await waitFor(
        `!document.querySelector('${archive}') && !!document.querySelector('[data-testid="create-protocol-notification"]')`
      )
      await capture('registry-archive-import-notification')
      await click('[data-testid="create-protocol-notification"]')
      await waitFor(`document.querySelectorAll('${rows}').length === 2`)
      assert.deepEqual(
        selections.at(-1),
        catalog
          .filter((file) => ['disk-map', 'disk-music'].includes(file.hashValue))
          .map((file) => file.id)
      )
      assert.equal(
        await evaluate(
          `document.querySelector('[data-testid="protocol-file-list"]').textContent.includes('Registry pack')`
        ),
        true
      )
      assert.equal(writes.filter((write) => write.path === '/api/protocols').length, writesBefore)
      console.log(
        'Registry notification checks passed: direct mods, existing entries, downloaded archives, and replay after reload.'
      )
    }
    if (process.env.UAC_REGISTRY_IMPORT_SMOKE === '1') {
      await checkRegistryNotifications()
      clearTimeout(deadline)
      app.exit(0)
      return
    }
    await evaluate("location.hash = '/install'")
    await waitFor(
      "[...document.querySelectorAll('button')].some(button => button.textContent.trim() === 'Add files')"
    )

    await click('button', 'Add files')
    await waitFor(`document.querySelectorAll('${picker} [role="checkbox"]').length === 6`)
    assert.equal(await categoryLabel('mapset'), 'Mapset (2)')
    assert.equal(await categoryLabel('uncategorized'), 'Uncategorized (1)')
    await selectCategory('mapset')
    await waitFor(`document.querySelectorAll('${picker} [role="checkbox"]').length === 2`)
    await click(`${picker} button`, 'Select visible')
    await setSearch('Removed')
    assert.equal(
      await evaluate(`document.querySelectorAll('${picker} [role="checkbox"]').length`),
      1
    )
    assert(
      (await evaluate(`document.querySelector('${picker}').textContent`)).includes('2 selected')
    )
    assert.equal(await categoryLabel('mapset'), 'Mapset (2)', 'Search changed collection totals')
    await selectCategory('gameplay')
    await waitFor(
      `document.querySelector('${picker}').textContent.includes('No mod files match these filters.')`
    )
    await setSearch('')
    await check(1)
    await selectCategory('uncategorized')
    await waitFor(`document.querySelectorAll('${picker} [role="checkbox"]').length === 1`)
    await check(3)
    assert(
      (await evaluate(`document.querySelector('${picker}').textContent`)).includes('4 selected')
    )
    await selectCategory('mapset')
    assert.equal(
      await evaluate(
        `document.querySelectorAll('${picker} [role="checkbox"][data-state="checked"]').length`
      ),
      2,
      'Switching categories lost selections'
    )
    await selectCategory('all')
    await click(`${picker} button`, 'Clear selection')
    await selectCategory('asset_pack')
    await setSearch('flash')
    await check(2)
    await selectCategory('uncategorized')
    await setSearch('compatibility')
    await check(3)
    await selectCategory('all')
    await setSearch('no matching file')
    await waitFor(`document.querySelector('${picker}').textContent.includes('No mod files match')`)
    assert(
      (await evaluate(`document.querySelector('${picker}').textContent`)).includes('2 selected')
    )
    await setSearch('')
    await capture('bulk-picker')
    window.setSize(1024, 640)
    await waitFor('innerHeight === 640')
    await settleLayout()
    await waitFor(`(() => {
      const bounds = document.querySelector('${picker}').getBoundingClientRect()
      return bounds.y >= 0 && bounds.bottom <= innerHeight + 1
    })()`)
    const modalBounds = await rectangle(picker)
    assert(
      modalBounds.y >= 0 && modalBounds.y + modalBounds.height <= 640,
      'Picker overflows a compact window'
    )
    const searchBounds = await rectangle(`${picker} input`)
    const categoryBounds = await rectangle(categoryTrigger)
    assert(
      Math.abs(searchBounds.y - categoryBounds.y) < 1,
      'Search and category filter are not on one row'
    )
    assert.equal(
      searchBounds.height,
      categoryBounds.height,
      'Filter controls have different heights'
    )
    await capture('bulk-picker-compact')
    window.setSize(1280, 900)
    await waitFor('innerHeight === 900')
    assert.equal(writes.length, 0, 'Selecting files wrote to storage')
    await click(`${picker} button`, 'Add selected (2)')
    await waitFor(`!document.querySelector('${picker}')`)
    await waitFor(`document.querySelectorAll('${rows}').length === 3`)
    assert.deepEqual(selections[0], [2, 3])
    assert(
      (await evaluate(`document.querySelector('${rows}').textContent`)).includes('(3.0)'),
      'Lost version metadata'
    )
    assert(
      (await evaluate(`document.querySelector('${rows} [data-mod-name]').textContent.trim()`)) ===
        'Project Brutality',
      'Lost dependency'
    )
    await capture('protocol-files')

    await click('button', 'Add files')
    await waitFor(`!!document.querySelector('${picker}')`)
    assert.equal(
      await evaluate(
        `document.querySelector('${picker} [data-mod-file-id="1"] [role="checkbox"]').disabled`
      ),
      true
    )
    assert.equal(
      await evaluate(`document.querySelector('${categoryTrigger}').textContent.trim()`),
      'All categories (6)',
      'Reopening retained the category filter'
    )
    await setSearch('HUD')
    await click(`${picker} button`, 'Select visible')
    await click(`${picker} button`, 'Cancel')
    await waitFor(`!document.querySelector('${picker}')`)
    assert.equal(await evaluate(`document.querySelectorAll('${rows}').length`), 3)

    await click('button', 'Add files')
    await waitFor(`!!document.querySelector('${picker}')`)
    assert(
      (await evaluate(`document.querySelector('${picker}').textContent`)).includes('0 selected'),
      'Cancel retained selections'
    )
    await setSearch('HUD')
    await click(`${picker} button`, 'Select visible')
    await click(`${picker} button`, 'Add selected (1)')
    await waitFor(`document.querySelectorAll('${rows}').length === 4`)
    await waitFor(`!document.querySelector('${picker}')`)

    // A catalogue deletion between selection and confirmation is recoverable.
    await click('button', 'Add files')
    await waitFor(`!!document.querySelector('${picker}')`)
    await check(5)
    await click(`${picker} button`, 'Add selected (1)')
    await waitFor(`!!document.querySelector('${picker} [role="alert"]')`)
    await waitFor(`!document.querySelector('${picker} [data-mod-file-id="5"]')`)
    assert.equal(
      await categoryLabel('mapset'),
      'Mapset (1)',
      'Stale-entry refresh did not update category counts'
    )
    assert(
      (await evaluate(`document.querySelector('${picker}').textContent`)).includes('0 selected')
    )
    await click(`${picker} button`, 'Cancel')
    await waitFor(`!document.querySelector('${picker}')`)
    assert.equal(await evaluate(`document.querySelectorAll('${rows}').length`), 4)

    // Native browsing remains available, and cancelling it adds no empty row.
    await click('button', 'Add files')
    await waitFor(`!!document.querySelector('${picker}')`)
    await click(`${picker} button`, 'Add file from disk')
    await pause(200)
    assert.equal(await evaluate(`document.querySelectorAll('${rows}').length`), 4)
    assert.equal(writes.length, 0, 'Adding catalogue files persisted data before Create Protocol')

    assert.equal(
      await evaluate(
        `document.querySelectorAll('${rows} input, ${rows} [role="combobox"]').length`
      ),
      0,
      'Protocol rows still contain metadata editors'
    )
    await fill('input[name="title"]', 'Bulk selection smoke')
    await click('button', 'Create Protocol')
    await waitFor("location.hash === '#/'")
    const saved = writes.find((write) => write.path === '/api/protocols').data
    assert.deepEqual(
      saved.files.map((file) => file.hashValue),
      ['base', 'addon', 'patch', 'hud']
    )
    assert.equal(saved.files[0].configTemplate.md5Hash, 'cfg', 'Lost config template')
    assert.equal(saved.files[0].url, base.url, 'Lost download URL')
    assert.equal(saved.files[0].category, 'gameplay', 'Lost category')
    assert(
      !writes.some((write) => /^\/api\/mod-files\/catalog\/\d+$/.test(write.path)),
      'Saving a protocol edited catalogue metadata'
    )

    assert(
      writes.some((write) => write.path === '/api/configs/prepare'),
      'Config template was not seeded'
    )
    // Disk imports must use the regular dialogs, and add only their result to this draft.
    await window.loadFile(renderer)
    await evaluate("location.hash = '/install'")
    await waitFor(
      "[...document.querySelectorAll('button')].some(button => button.textContent.trim() === 'Add files')"
    )
    await chooseDisk('/fixture/modpack.zip')
    await waitFor(
      `!!document.querySelector('[data-testid="archive-import-dialog"]')`,
      'ZIP selection should open the archive import dialog instead of copying the ZIP'
    )
    assert.equal(archiveScans.length, 1)
    assert.equal(await evaluate(`document.querySelectorAll('${rows}').length`), 0)
    await click('[data-testid="archive-import-dialog"] button', 'Cancel')
    await waitFor(`!document.querySelector('[data-testid="archive-import-dialog"]')`)

    const archiveDialog = '[data-testid="archive-import-dialog"]'
    const fileDialog = '[data-testid="mod-file-import-dialog"]'
    const catalogBeforeImport = catalog.length
    await click('button', 'Add files')
    await waitFor(`!!document.querySelector('${picker}')`)
    await check(1)
    await click(`${picker} button`, 'Add selected (1)')
    await waitFor(`!document.querySelector('${picker}')`)
    await chooseDisk('/fixture/modpack.zip')
    await waitFor(`!!document.querySelector('${archiveDialog}')`)
    assert.equal(
      catalog.length,
      catalogBeforeImport,
      'Opening import copied a file before confirmation'
    )
    await click(`${archiveDialog} [data-drag-index="1"] input[type="checkbox"]`)
    await capture('archive-import-and-add')
    await click(`${archiveDialog} button`, 'Import and add')
    await waitFor(`!document.querySelector('${archiveDialog}')`)
    await waitFor(`document.querySelectorAll('${rows}').length === 2`)
    assert.equal(
      await evaluate(`document.querySelector('${rows} [data-mod-name]').textContent.trim()`),
      base.name,
      'Import replaced the existing protocol list'
    )
    assert.equal(catalog.length, catalogBeforeImport + 1, 'An unchecked archive entry was imported')

    // A later import can add a remaining file without duplicating previous files.
    await chooseDisk('/fixture/modpack.zip')
    await waitFor(`!!document.querySelector('${archiveDialog}')`)
    await click(`${archiveDialog} button`, 'Import and add')
    await waitFor(`!document.querySelector('${archiveDialog}')`)
    assert.equal(await evaluate(`document.querySelectorAll('${rows}').length`), 3)
    assert.equal(catalog.length, catalogBeforeImport + 2)

    // Keeping a supported archive intact remains an explicit choice.
    await chooseDisk('/fixture/modpack.zip')
    await waitFor(`!!document.querySelector('${archiveDialog}')`)
    await click(`${archiveDialog} input[type="checkbox"]`)
    await waitFor(`!!document.querySelector('${archiveDialog} #archive-as-name')`)
    await click(`${archiveDialog} button`, 'Import and add')
    await waitFor(`!document.querySelector('${archiveDialog}')`)
    await waitFor(`document.querySelectorAll('${rows}').length === 4`)

    // PK3 is a mod, not a distribution archive. Use the ordinary metadata form.
    await chooseDisk('/fixture/plain.pk3')
    await waitFor(`!!document.querySelector('${fileDialog}')`)
    await click(`${fileDialog} button`, 'Cancel')
    await waitFor(`!document.querySelector('${fileDialog}')`)
    assert.equal(await evaluate(`document.querySelectorAll('${rows}').length`), 4)
    await chooseDisk('/fixture/plain.pk3')
    await waitFor(`!!document.querySelector('${fileDialog}')`)
    await fill(`${fileDialog} #add-name`, 'My imported mod')
    await fill(`${fileDialog} #add-version`, '2.5')
    await capture('file-import-and-add')
    await click(`${fileDialog} button`, 'Import and add')
    await waitFor(`!document.querySelector('${fileDialog}')`)
    await waitFor(`document.querySelectorAll('${rows}').length === 5`)
    const plainImport = catalog.find((file) => file.hashValue === 'disk-plain')
    assert.equal(plainImport.name, 'My imported mod')
    assert.equal(plainImport.version, '2.5')
    await chooseDisk('/fixture/plain.pk3')
    await waitFor(`!!document.querySelector('${fileDialog}')`)
    await click(`${fileDialog} button`, 'Import and add')
    await waitFor(`!document.querySelector('${fileDialog}')`)
    assert.equal(
      await evaluate(`document.querySelectorAll('${rows}').length`),
      5,
      'Duplicate file was appended again'
    )

    for (const extension of ['rar', '7z']) {
      await chooseDisk(`/fixture/modpack.${extension}`)
      await waitFor(`!!document.querySelector('${archiveDialog}')`)
      await click(`${archiveDialog} button`, 'Cancel')
      await waitFor(`!document.querySelector('${archiveDialog}')`)
      assert.equal(await evaluate(`document.querySelectorAll('${rows}').length`), 5)
    }
    await dismissToasts()
    await evaluate(
      `document.querySelector('[data-testid="protocol-file-list"]').scrollIntoView({ block: 'center' })`
    )
    await capture('imported-protocol-files')

    // Missing files can be located, but the same filename with another hash is rejected.
    await evaluate(`(() => {
      const pack = {
        format: 'uac-modpack', version: '1.1',
        game: { title: 'Locate test', doomVersionSlug: 'doom2', sourcePort: 'gzdoom' },
        files: [{ name: 'plain.pk3', hashValue: 'disk-target' }]
      }
      const transfer = new DataTransfer()
      transfer.items.add(new File([JSON.stringify(pack)], 'missing.json', { type: 'application/json' }))
      document.querySelector('input[name="title"]').dispatchEvent(new DragEvent('drop', { bubbles: true, dataTransfer: transfer }))
    })()`)
    await waitFor(
      `document.querySelectorAll('${rows}').length === 1 && document.querySelector('${rows}').textContent.includes('missing')`
    )
    await dismissToasts()
    nextPickerResult = { canceled: false, filePaths: ['/fixture/plain.pk3'] }
    await click(`${rows} button`, 'Locate file')
    await waitFor(`!!document.querySelector('${fileDialog}')`)
    await click(`${fileDialog} button`, 'Import and add')
    await waitFor(`document.body.textContent.includes('These files do not match')`)
    assert.equal(await evaluate(`document.querySelectorAll('${rows}').length`), 1)
    assert((await evaluate(`document.querySelector('${rows}').textContent`)).includes('missing'))
    await click(`${fileDialog} button`, 'Cancel')
    await waitFor(`!document.querySelector('${fileDialog}')`)
    nextPickerResult = { canceled: false, filePaths: ['/fixture/target.pk3'] }
    await click(`${rows} button`, 'Locate file')
    await waitFor(`!!document.querySelector('${fileDialog}')`)
    await click(`${fileDialog} button`, 'Import and add')
    await waitFor(`!document.querySelector('${fileDialog}')`)
    await waitFor(`!document.querySelector('${rows}').textContent.includes('missing')`)
    assert.equal(
      await evaluate(`document.querySelectorAll('${rows}').length`),
      1,
      'Locating a missing file appended another row'
    )
    assert.equal(
      await evaluate(
        `document.querySelectorAll('${rows} input, ${rows} [role="combobox"]').length`
      ),
      0
    )
    await dismissToasts()
    await click(`${rows} button[aria-label^="Remove "]`)
    await waitFor(`document.querySelectorAll('${rows}').length === 0`)
    assert(
      catalog.some((file) => file.hashValue === 'disk-target'),
      'Removing a protocol row deleted the catalogue file'
    )
    catalog = [base, addon, sidecar, hud, missing]

    // Fetch failures, missing dependencies and an empty collection have usable states.
    failCatalog = true
    await window.loadFile(renderer)
    await evaluate("location.hash = '/install'")
    await waitFor(
      "[...document.querySelectorAll('button')].some(button => button.textContent.trim() === 'Add files')"
    )
    await click('button', 'Add files')
    await waitFor(
      `document.querySelector('${picker}')?.textContent.includes('Could not load your mod files.')`
    )
    failCatalog = false
    await click(`${picker} button`, 'Retry')
    await waitFor(`document.querySelectorAll('${picker} [role="checkbox"]').length === 5`)
    await check(6)
    await click(`${picker} button`, 'Add selected (1)')
    await waitFor(`!document.querySelector('${picker}')`)
    await waitFor("document.body.textContent.includes('Some dependencies are missing')")
    assert.equal(await evaluate(`document.querySelectorAll('${rows}').length`), 1)
    await click('button', 'Add files')
    await waitFor(`!!document.querySelector('${picker}')`)
    await key('Escape')
    await waitFor(`!document.querySelector('${picker}')`)

    // Exercise browsing at the size of a substantial existing collection.
    const categories = [
      'total_conversion',
      'expansion',
      'weapon',
      'mapset',
      'asset_pack',
      'gameplay',
      'hud',
      'other',
      undefined
    ]
    catalog = Array.from({ length: 294 }, (_, index) => ({
      id: 1000 + index,
      name: `${categories[index % categories.length] || 'Uncategorized'} ${String(index + 1).padStart(3, '0')}`,
      fileName: `collection-${index + 1}.pk3`,
      filePath: `files/collection-${index + 1}.pk3`,
      hashValue: `collection-${index + 1}`,
      fileType: 'PK3',
      category: categories[index % categories.length]
    }))
    await window.loadFile(renderer)
    await evaluate("location.hash = '/install'")
    await waitFor(
      "[...document.querySelectorAll('button')].some(button => button.textContent.trim() === 'Add files')"
    )
    await click('button', 'Add files')
    await waitFor(`document.querySelectorAll('${picker} [role="checkbox"]').length === 294`)
    assert.equal(await categoryLabel('all'), 'All categories (294)')
    await selectCategory('mapset')
    await waitFor(`document.querySelectorAll('${picker} [role="checkbox"]').length === 33`)
    await click(`${picker} button`, 'Select visible')
    await selectCategory('hud')
    await waitFor(`document.querySelectorAll('${picker} [role="checkbox"]').length === 32`)
    await check(1006)
    await selectCategory('mapset')
    assert.equal(
      await evaluate(
        `document.querySelectorAll('${picker} [role="checkbox"][data-state="checked"]').length`
      ),
      33
    )
    await setSearch('013')
    assert.equal(
      await evaluate(`document.querySelectorAll('${picker} [role="checkbox"]').length`),
      1
    )
    assert(
      (await evaluate(`document.querySelector('${picker}').textContent`)).includes('34 selected')
    )
    await setSearch('')
    await capture('category-filters-294')
    await click(categoryTrigger)
    await waitFor(`!!document.querySelector('[role="listbox"]')`)
    await capture('category-dropdown-294')
    await key('Escape')
    await waitFor(`!document.querySelector('[role="listbox"]')`)
    await key('Escape')
    await waitFor(`!document.querySelector('${picker}')`)

    // Catalogue selection is tied to file IDs, across pages, search, sorting and filters.
    await click('[role="tab"]', 'Mod Files')
    await waitFor(`!!document.querySelector('${modCatalog} [data-row-id="1000"]')`)
    await click(`${modCatalog} [data-row-id="1000"] [role="checkbox"]`)
    await click(`${modCatalog} [aria-label="Go to next page"]`)
    await waitFor(`!!document.querySelector('${modCatalog} [data-row-id="1020"]')`)
    assert.equal(
      await evaluate(
        `document.querySelector('${modCatalog} [data-row-id="1020"] [role="checkbox"]').getAttribute('data-state')`
      ),
      'unchecked',
      'Selection leaked to the same row index on another page'
    )
    await click(`${modCatalog} [data-row-id="1020"] [role="checkbox"]`)
    await waitFor(
      `!!document.querySelector('${modCatalog} [data-row-id="1020"]')`,
      'Selecting a row reset pagination'
    )
    assert(
      (await evaluate(`document.querySelector('${modCatalog}').textContent`)).includes('2 selected')
    )
    await click(`${modCatalog} [aria-label="Go to previous page"]`)
    await waitFor(`!!document.querySelector('${modCatalog} [data-row-id="1000"]')`)
    assert.equal(
      await evaluate(
        `document.querySelector('${modCatalog} [data-row-id="1000"] [role="checkbox"]').getAttribute('data-state')`
      ),
      'checked'
    )
    assert.equal(
      await evaluate(
        `document.querySelector('${modCatalog} [aria-label="Select all files on this page"]').getAttribute('data-state')`
      ),
      'indeterminate'
    )
    await click(`${modCatalog} [aria-label="Select all files on this page"]`)
    assert(
      (await evaluate(`document.querySelector('${modCatalog}').textContent`)).includes(
        '21 selected'
      )
    )
    await click(`${modCatalog} [aria-label="Go to next page"]`)
    await waitFor(`!!document.querySelector('${modCatalog} [data-row-id="1020"]')`)
    await click(`${modCatalog} [aria-label="Select all files on this page"]`)
    assert(
      (await evaluate(`document.querySelector('${modCatalog}').textContent`)).includes(
        '40 selected'
      )
    )
    await fill(`${modCatalog} input[placeholder="Search catalog..."]`, 'mapset')
    await waitFor(`document.querySelectorAll('${modCatalog} tbody [data-row-id]').length === 20`)
    assert(
      (await evaluate(`document.querySelector('${modCatalog}').textContent`)).includes(
        '40 selected'
      )
    )
    await click(`${modCatalog} button`, 'Clear selection')
    await fill(`${modCatalog} input[placeholder="Search catalog..."]`, 'mapset 013')
    await waitFor(`!!document.querySelector('${modCatalog} [data-row-id="1012"]')`)
    await click(`${modCatalog} [data-row-id="1012"] [role="checkbox"]`)
    await fill(`${modCatalog} input[placeholder="Search catalog..."]`, '')
    await click(`${modCatalog} th button`, 'Name')
    await waitFor(`!!document.querySelector('${modCatalog} [data-row-id="1004"]')`)
    assert.equal(
      await evaluate(
        `document.querySelector('${modCatalog} [data-row-id="1004"] [role="checkbox"]').getAttribute('data-state')`
      ),
      'unchecked',
      'Sorting selected the wrong file'
    )
    await fill(`${modCatalog} input[placeholder="Search catalog..."]`, 'mapset 013')
    await waitFor(`!!document.querySelector('${modCatalog} [data-row-id="1012"]')`)
    assert.equal(
      await evaluate(
        `document.querySelector('${modCatalog} [data-row-id="1012"] [role="checkbox"]').getAttribute('data-state')`
      ),
      'checked'
    )
    await fill(`${modCatalog} input[placeholder="Search catalog..."]`, '')
    await selectCatalogFilter('Category', 'Gameplay')
    assert(
      (await evaluate(`document.querySelector('${modCatalog}').textContent`)).includes('1 selected')
    )
    await selectCatalogFilter('Type', 'WAD')
    await waitFor(`document.querySelector('${modCatalog}').textContent.includes('No results.')`)
    assert(
      (await evaluate(`document.querySelector('${modCatalog}').textContent`)).includes('1 selected')
    )
    await selectCatalogFilter('Type', 'All types')
    await selectCatalogFilter('Category', 'All categories')
    await click(`${modCatalog} button`, 'Clear selection')
    await click('[role="tab"]', 'Configuration')

    // Create Protocol hands the current selection to the existing Configuration tab.
    catalog = [base, addon, sidecar, hud, stale, missing]
    await window.loadFile(renderer)
    await evaluate("location.hash = '/install'")
    await waitFor(
      "[...document.querySelectorAll('[role=tab]')].some(tab => tab.textContent.trim() === 'Mod Files')"
    )
    await click('[role="tab"]', 'Mod Files')
    await waitFor(`!!document.querySelector('${modCatalog} [data-row-id="2"]')`)
    const createFromCatalog = `${modCatalog} [data-testid="create-protocol-from-catalog"]`
    assert.equal(await evaluate(`document.querySelector('${createFromCatalog}').disabled`), true)
    // Leaving the catalogue while a request is pending must not overwrite the form later.
    await click(`${modCatalog} [data-row-id="4"] [role="checkbox"]`)
    delayNextSelection = 350
    await click(createFromCatalog)
    await waitFor(`document.querySelector('${createFromCatalog}').disabled`)
    await click('[role="tab"]', 'Configuration')
    await pause(450)
    assert.equal(
      await evaluate(`document.querySelectorAll('${rows}').length`),
      0,
      'An abandoned catalogue request changed the form'
    )
    await click('[role="tab"]', 'Mod Files')
    await waitFor(`!!document.querySelector('${modCatalog} [data-row-id="2"]')`)
    await click(`${modCatalog} [data-row-id="2"] [role="checkbox"]`)
    failNextSelection = true
    delayNextSelection = 250
    await click(createFromCatalog)
    await waitFor(`document.querySelector('${createFromCatalog}').disabled`)
    assert.equal(
      await evaluate(
        `document.querySelector('${modCatalog} [data-row-id="2"] [role="checkbox"]').disabled`
      ),
      true
    )
    await waitFor(
      `document.body.textContent.includes('Could not prepare protocol') && !document.querySelector('${createFromCatalog}').disabled`
    )
    assert(
      (await evaluate(`document.querySelector('${modCatalog}').textContent`)).includes(
        '1 selected'
      ),
      'An API failure lost the selection'
    )
    assert.equal(
      await evaluate(
        `document.querySelector('${modCatalog} [data-row-id="2"] [role="checkbox"]').getAttribute('data-state')`
      ),
      'checked'
    )
    await dismissToasts()
    await click(`${modCatalog} [data-row-id="4"] [role="checkbox"]`)
    await capture('mod-files-create-protocol')
    const writesBeforePrefill = writes.length
    await click(createFromCatalog)
    await waitFor(
      `document.querySelector('[role="tab"][data-state="active"]').textContent.trim() === 'Configuration'`
    )
    await waitFor(`document.querySelectorAll('${rows}').length === 3`)
    assert.deepEqual(selections.at(-1), [2, 4], 'Selection order changed during handoff')
    assert.deepEqual(
      await evaluate(
        `[...document.querySelectorAll('${rows} [data-mod-name]')].map(element => element.textContent.trim())`
      ),
      [base.name, addon.name, hud.name]
    )
    assert.equal(
      writes.length,
      writesBeforePrefill,
      'Create Protocol saved or copied files before review'
    )
    await capture('mod-files-prefilled-configuration')
    await fill('input[name="title"]', 'Created from Mod Files')
    await click('button', 'Create Protocol')
    await waitFor("location.hash === '#/'")
    const fromCatalog = writes.filter((write) => write.path === '/api/protocols').at(-1).data
    assert.deepEqual(
      fromCatalog.files.map((file) => file.hashValue),
      ['base', 'addon', 'hud']
    )
    assert.equal(fromCatalog.files[0].configTemplate.md5Hash, 'cfg')
    assert.equal(fromCatalog.files[0].url, base.url)
    assert.equal(fromCatalog.files[0].version, '3.0')
    assert.equal(fromCatalog.protocol.sourcePortId, 'gzdoom')
    assert.equal(fromCatalog.protocol.doomVersionId, 'doom2')

    // Selecting a sidecar, then hiding it, keeps it in the selection and resolves shared dependencies once.
    await window.loadFile(renderer)
    await evaluate("location.hash = '/install'")
    await waitFor(
      "[...document.querySelectorAll('[role=tab]')].some(tab => tab.textContent.trim() === 'Mod Files')"
    )
    await click('[role="tab"]', 'Mod Files')
    await waitFor(`!!document.querySelector('${modCatalog} [data-row-id="2"]')`)
    await click(`${modCatalog} [role="checkbox"][aria-label="Sidecars"]`)
    await waitFor(`!!document.querySelector('${modCatalog} [data-row-id="3"]')`)
    await click(`${modCatalog} [data-row-id="3"] [role="checkbox"]`)
    await click(`${modCatalog} [role="checkbox"][aria-label="Sidecars"]`)
    await waitFor(`!document.querySelector('${modCatalog} [data-row-id="3"]')`)
    await click(`${modCatalog} [data-row-id="2"] [role="checkbox"]`)
    await click(createFromCatalog)
    await waitFor(`document.querySelectorAll('${rows}').length === 3`)
    assert.deepEqual(selections.at(-1), [3, 2])
    assert.deepEqual(
      await evaluate(
        `[...document.querySelectorAll('${rows} [data-mod-name]')].map(element => element.textContent.trim())`
      ),
      [base.name, sidecar.name, addon.name]
    )
    await click('[role="tab"]', 'Mod Files')
    await waitFor(`!!document.querySelector('${modCatalog}')`)
    assert(
      (await evaluate(`document.querySelector('${modCatalog}').textContent`)).includes(
        '0 selected'
      ),
      'A consumed handoff left stale selections'
    )

    // Deletion between selection and confirmation removes only the stale ID; valid selections can be retried.
    await click(`${modCatalog} [data-row-id="5"] [role="checkbox"]`)
    await click(`${modCatalog} [data-row-id="4"] [role="checkbox"]`)
    await click(createFromCatalog)
    await waitFor(
      `!document.querySelector('${modCatalog} [data-row-id="5"]') && !document.querySelector('${createFromCatalog}').disabled`
    )
    assert(
      (await evaluate(`document.querySelector('${modCatalog}').textContent`)).includes('1 selected')
    )
    assert.equal(
      await evaluate(
        `document.querySelector('${modCatalog} [data-row-id="4"] [role="checkbox"]').getAttribute('data-state')`
      ),
      'checked'
    )
    await dismissToasts()
    await click(createFromCatalog)
    await waitFor(`document.querySelectorAll('${rows}').length === 1`)
    assert.equal(
      await evaluate(`document.querySelector('${rows} [data-mod-name]').textContent.trim()`),
      hud.name
    )

    // Catalogue imports offer a separate, explicit handoff using only that import.
    catalog = [base, addon, hud]
    await window.loadFile(renderer)
    await evaluate("location.hash = '/install'")
    await waitFor(
      `!!document.querySelector('[role="tab"][value="files"]') || [...document.querySelectorAll('[role="tab"]')].some(tab => tab.textContent.trim() === 'Mod Files')`
    )
    await click('[role="tab"]', 'Mod Files')
    await waitFor(`!!document.querySelector('${modCatalog} [data-row-id="4"]')`)
    const offer =
      'li[data-state="open"][data-swipe-direction]:has([data-testid="create-protocol-notification"])'
    const browseCatalog = async (filePath) => {
      nextPickerResult = { canceled: false, filePaths: [filePath] }
      await click(`${modCatalog} .border-dashed`)
    }
    const protocolWrites = () => writes.filter((write) => write.path === '/api/protocols').length
    const savedBeforeOffer = protocolWrites()
    assert.equal(await evaluate(`!!document.querySelector('${offer}')`), false)
    await browseCatalog('/fixture/plain.pk3')
    await waitFor(`!!document.querySelector('${fileDialog}')`)
    await click(`${fileDialog} button`, 'Cancel')
    await waitFor(`!document.querySelector('${fileDialog}')`)
    assert.equal(await evaluate(`!!document.querySelector('${offer}')`), false)

    await click(`${modCatalog} [data-row-id="4"] [role="checkbox"]`)
    await browseCatalog('/fixture/plain.pk3')
    await waitFor(`!!document.querySelector('${fileDialog}')`)
    await fill(`${fileDialog} #add-name`, 'Post-import mod')
    await fill(`${fileDialog} #add-version`, '4.2')
    failNextCatalogImport = true
    await click(`${fileDialog} button`, 'Add to Catalog')
    await waitFor(`document.body.textContent.includes('Fixture import failure')`)
    assert.equal(await evaluate(`!!document.querySelector('${offer}')`), false)
    await click(`${fileDialog} button`, 'Add to Catalog')
    await waitFor(
      `!document.querySelector('${fileDialog}') && !!document.querySelector('${offer}')`
    )
    const imported = catalog.find((file) => file.hashValue === 'disk-plain')
    assert.equal(
      await evaluate(`!!document.querySelector('[data-testid="post-import-protocol-offer"]')`),
      false,
      'The separate post-import card is still rendered'
    )
    assert.equal(
      await evaluate(`document.querySelector('${offer}').textContent.includes('Post-import mod')`),
      true
    )
    assert.equal(
      await evaluate(`document.querySelector('${offer}').textContent.includes('Minimal HUD')`),
      false
    )
    assert.equal(protocolWrites(), savedBeforeOffer, 'Import saved a protocol without confirmation')
    assert.equal(
      await evaluate(`(() => {
      const notice = document.querySelector('${offer}')
      return notice.querySelector('[data-testid="create-protocol-notification"]').getBoundingClientRect().top >= notice.firstElementChild.getBoundingClientRect().bottom + 8
    })()`),
      true,
      'Import action squeezes the success message instead of sitting below it'
    )
    await capture('post-import-single-notification')
    // Dismissal leaves the catalogue intact; reusing the file can offer it again.
    await click(`${offer} [toast-close]`)
    await waitFor(`!document.querySelector('${offer}')`)
    const countBeforeDuplicate = catalog.length
    await browseCatalog('/fixture/plain.pk3')
    await waitFor(`!!document.querySelector('${fileDialog}')`)
    await click(`${fileDialog} button`, 'Add to Catalog')
    await waitFor(
      `!document.querySelector('${fileDialog}') && !!document.querySelector('${offer}')`
    )
    assert.equal(catalog.length, countBeforeDuplicate)
    failNextSelection = true
    await click(`${offer} button`, 'Create Protocol')
    await waitFor(`document.body.textContent.includes('Could not prepare protocol')`)
    await waitFor(`!document.querySelector('${offer}')`)
    // The failed action can be retried from notification history after the toast closes.
    const requestsBeforeOffer = selections.length
    await click('button[aria-label="Notifications"]')
    await waitFor(`!!document.querySelector('[data-testid="notification-history"]')`)
    await click('[data-testid="notification-history"] button', 'Create Protocol')
    await waitFor(`document.querySelectorAll('${rows}').length === 1`)
    assert.equal(selections.length, requestsBeforeOffer + 1, 'Offer submitted duplicate handoffs')
    assert.deepEqual(selections.at(-1), [imported.id])
    assert.equal(
      await evaluate(`document.querySelector('${rows} [data-mod-name]').textContent.trim()`),
      'Post-import mod'
    )
    assert.equal(
      await evaluate(`document.querySelector('${rows}').textContent.includes('(4.2)')`),
      true
    )
    assert.equal(protocolWrites(), savedBeforeOffer, 'Accepting the offer saved a protocol')
    await click('[role="tab"]', 'Mod Files')
    await waitFor(`!!document.querySelector('${modCatalog}')`)
    assert.equal(await evaluate(`!!document.querySelector('${offer}')`), false)

    // A typed archive path replaces the ordinary dialog and offers all imported files.
    await browseCatalog('/fixture/plain.pk3')
    await waitFor(`!!document.querySelector('${fileDialog}')`)
    await fill(`${fileDialog} #add-file-select`, '/fixture/post-pack.zip')
    await click(`${fileDialog} button`, 'Add to Catalog')
    await waitFor(
      `!!document.querySelector('${archiveDialog}') && !document.querySelector('${fileDialog}')`
    )
    await click(`${archiveDialog} button`, 'Import 2 files')
    await waitFor(
      `!document.querySelector('${archiveDialog}') && !!document.querySelector('${offer}')`
    )
    assert.equal(
      await evaluate(
        `JSON.parse(localStorage.getItem('uac:notifications')).find(n => n.action?.kind === 'create-protocol').action.payload.fileIds.length`
      ),
      2
    )
    window.setSize(1000, 720)
    await waitFor('innerHeight === 720')
    await capture('post-import-archive-notification')
    assert.equal(
      await evaluate(`(() => {
      const card = document.querySelector('${offer}')
      return card.scrollWidth <= card.clientWidth && [...card.querySelectorAll('button')].every(button => {
        const rect = button.getBoundingClientRect()
        const bounds = card.getBoundingClientRect()
        return rect.left >= bounds.left && rect.right <= bounds.right
      })
    })()`),
      true,
      'Post-import controls overflow their card'
    )
    await click(`${offer} button`, 'Create Protocol')
    await waitFor(`document.querySelectorAll('${rows}').length === 2`)
    assert.deepEqual(
      selections.at(-1),
      catalog
        .filter((file) => ['disk-map', 'disk-music'].includes(file.hashValue))
        .map((file) => file.id)
    )
    assert.deepEqual(
      await evaluate(
        `[...document.querySelectorAll('${rows} [data-mod-name]')].map(element => element.textContent.trim())`
      ),
      ['Disk map', 'Disk music']
    )

    // Import-as-is offers the archive itself, rather than its extracted contents.
    await click('[role="tab"]', 'Mod Files')
    await waitFor(`!!document.querySelector('${modCatalog}')`)
    await browseCatalog('/fixture/as-is.zip')
    await waitFor(`!!document.querySelector('${archiveDialog}')`)
    await click(`${archiveDialog} input[type="checkbox"]`)
    await click(`${archiveDialog} button`, 'Import as-is.zip')
    await waitFor(
      `!document.querySelector('${archiveDialog}') && !!document.querySelector('${offer}')`
    )
    assert.equal(
      await evaluate(
        `JSON.parse(localStorage.getItem('uac:notifications')).find(n => n.action?.kind === 'create-protocol').action.payload.fileIds.length`
      ),
      1
    )
    await click(`${offer} button`, 'Create Protocol')
    await waitFor(`document.querySelectorAll('${rows}').length === 1`)
    const asIs = catalog.find((file) => file.hashValue === 'disk-archive')
    assert.deepEqual(selections.at(-1), [asIs.id])
    assert.equal(protocolWrites(), savedBeforeOffer)
    window.setSize(1280, 900)
    await waitFor('innerHeight === 900')

    await checkImportCleanup()
    await checkRegistryNotifications()

    catalog = []
    await window.loadFile(renderer)
    await evaluate("location.hash = '/install'")
    await waitFor(
      "[...document.querySelectorAll('button')].some(button => button.textContent.trim() === 'Add files')"
    )
    await click('button', 'Add files')
    await waitFor(
      `document.querySelector('${picker}')?.textContent.includes('Your catalogue is empty.')`
    )
    assert.equal(
      await evaluate(`document.querySelectorAll('${picker} [role="checkbox"]').length`),
      0
    )
    assert.equal(errors.length, 0)
    console.log(
      'Protocol file flow smoke passed: bulk selection across categories/pages/search, a 294-file collection, catalogue-to-protocol handoff, dependency and metadata preservation, stale-selection recovery and retry, shared imports, hash-checked location, post-import offers for single files and archives, cancellation and dismissal, duplicate-import reuse, failed-handoff retry, and saving without catalogue edits.'
    )
    if (screenshotDirectory) console.log(`Screenshots: ${screenshotDirectory}`)
    clearTimeout(deadline)
    app.exit(0)
  } catch (error) {
    console.error(error)
    try {
      await capture('failure')
    } catch {}
    clearTimeout(deadline)
    app.exit(1)
  }
})
