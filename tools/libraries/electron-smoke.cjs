// Exercise linked-library interactions with disposable fixture APIs and profile.
// This never starts the real backend or reads/writes the user's collection.
const { app, BrowserWindow, ipcMain, session } = require('electron')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const assert = require('node:assert/strict')
const root = path.resolve(__dirname, '../..')
const renderer = path.join(root, 'out/renderer/index.html')
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'uac-libraries-electron-'))
const screenshotDirectory = process.env.UAC_LIBRARIES_SCREENSHOT_DIR
app.setPath('userData', profile)
app.disableHardwareAcceleration()
const deadline = setTimeout(() => app.exit(1), 90000)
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
async function capture(name) {
  if (!screenshotDirectory) return
  await evaluate(`(async () => {
    const animations = document.getAnimations().filter(animation => animation.effect?.getTiming().iterations !== Infinity)
    await Promise.allSettled(animations.map(animation => animation.finished))
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
  })()`)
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

const dialog = '[data-testid="library-dialog"]'
const catalogSelector = '[data-testid="mod-file-catalog"]'
const preview = '[data-testid="library-preview"]'
const settings = {
  language: 'en',
  theme: 'dark',
  uiScale: 100,
  defaultView: 'grid',
  modsDirectory: '/fixture/managed',
  wadFilesDirectory: '/fixture/wads',
  savegamesPath: '/fixture/saves',
  configPath: '/fixture/uac',
  defaultDoomVersionId: 'doom2',
  defaultSourcePortId: 'gzdoom',
  sourcePorts: [
    { id: 'gzdoom', name: 'GZDoom', family: 'gzdoom', executablePath: '/fixture/gzdoom' }
  ],
  databaseLinkPresets: [],
  registryLookupEnabled: false,
  autoUpdateEnabled: false,
  showLaunchPreview: true
}
const stats = {
  totalProtocolsCreated: 0,
  totalProtocolsLaunched: 0,
  totalModFilesAdded: 0,
  totalWadsImported: 0,
  totalPlaytimeSeconds: 0,
  totalCatalogFilesManaged: 0,
  protocolsLaunchedThisSession: 0,
  distinctProtocolsLaunched: [],
  maxModFilesInSingleProtocol: 0,
  totalSourcePortsAdded: 0,
  distinctSourcePortFamilies: [],
  reachedIconOfSin: 0
}
const player = { rank: 'slayer', achievements: {}, stats }
let catalog = [
  {
    id: 1,
    name: 'Known gameplay',
    fileName: 'known.pk3',
    filePath: 'files/known.pk3',
    hashValue: 'known',
    fileType: 'PK3',
    loadOrder: { known: 1 }
  }
]
let libraries = []
let scan
let polls = 0
let nextFolder = '/fixture/Existing mods'
let failImport = false
let holdScan = false
let enrichOnScan = false
let registryApplied = false
let failBulkDelete = false
let holdBulkDelete = false
let releaseBulkDelete
const bulkDeletes = []
const writes = []
const errors = []
const scanRequests = []
const sourceFiles = [
  {
    fileName: 'Ancient Aliens.wad',
    relativePath: 'Map sets/Ancient Aliens.wad',
    hashValue: 'ancient',
    size: 215000000
  },
  {
    fileName: 'New gameplay.pk3',
    relativePath: 'Gameplay/New gameplay.pk3',
    hashValue: 'gameplay',
    size: 180000000
  },
  { fileName: 'known.pk3', relativePath: 'Gameplay/known.pk3', hashValue: 'known', size: 4000000 },
  ...Array.from({ length: 291 }, (_, i) => ({
    fileName: `Collection ${String(i + 1).padStart(3, '0')}.wad`,
    relativePath: `Map sets/Collection ${String(i + 1).padStart(3, '0')}.wad`,
    hashValue: `collection-${i}`,
    size: 40000000
  }))
]
function currentFiles() {
  return sourceFiles.map((file) => ({
    ...file,
    mtimeMs: 1,
    existingId: catalog.find((entry) => entry.hashValue === file.hashValue)?.id
  }))
}
async function goCatalog() {
  await evaluate("location.hash = '/install'")
  await waitFor(
    "[...document.querySelectorAll('[role=tab]')].some(tab => tab.textContent.trim() === 'Mod Files')"
  )
  await click('[role="tab"]', 'Mod Files')
  await waitFor(`!!document.querySelector('${catalogSelector}')`)
}
async function openScan() {
  await click('[data-testid="add-library"]')
  await click(`${dialog} button`, 'Browse…')
  await waitFor(
    `document.querySelector('[data-testid="library-root"]').value === ${JSON.stringify(nextFolder)}`
  )
  await click('[data-testid="scan-library"]')
  await waitFor(`!!document.querySelector('${preview}')`)
}
async function checkDialogBounds() {
  const problems = await evaluate(`(() => {
    const dialog = document.querySelector('${dialog}')
    const bounds = dialog.getBoundingClientRect()
    const issues = []
    if(bounds.left < 0 || bounds.right > innerWidth + 1 || bounds.top < 0 || bounds.bottom > innerHeight + 1) issues.push('Dialog leaves viewport: '+JSON.stringify({rect:bounds.toJSON(), width:innerWidth, height:innerHeight}))
    for (const control of dialog.querySelectorAll('button, input')) {
      if(!control.getClientRects().length || control.closest('[data-testid="library-preview"]')) continue
      const rect = control.getBoundingClientRect()
      if(rect.left < bounds.left || rect.right > bounds.right || rect.top < bounds.top || rect.bottom > bounds.bottom) issues.push('Control leaves dialog: '+control.textContent)
    }
    if(dialog.scrollWidth > dialog.clientWidth + 1) issues.push('Horizontal overflow')
    return issues
  })()`)
  assert.deepEqual(problems, [])
}

ipcMain.on('get-first-run', (event) => {
  event.returnValue = false
})
ipcMain.handle('get-app-version', () => '1.1.0')
ipcMain.handle('get-install-type', () => ({ isAppImage: false, isSystemInstalled: true }))
ipcMain.handle('set-zoom-factor', (_event, factor) => window?.webContents.setZoomFactor(factor))
app.whenReady().then(async () => {
  try {
    const isolated = session.fromPartition('libraries-smoke')
    isolated.webRequest.onBeforeRequest(
      { urls: ['http://*/*', 'https://*/*'] },
      (details, callback) => callback({ cancel: !details.url.startsWith('http://localhost:7666/') })
    )
    await isolated.protocol.handle('http', async (request) => {
      const url = new URL(request.url)
      let result = [],
        status = 200
      if (request.method === 'OPTIONS') result = {}
      else if (url.pathname === '/api/settings') result = settings
      else if (url.pathname === '/api/versions')
        result = [
          {
            id: 'doom2',
            name: 'Doom II',
            slug: 'doom2',
            defaultIwad: 'doom2.wad',
            args: '-iwad /fixture/wads/doom2.wad'
          }
        ]
      else if (url.pathname === '/api/first-run') result = { isFirstRun: false }
      else if (url.pathname.startsWith('/api/player-data')) result = player
      else if (url.pathname === '/api/mod-files/catalog' && request.method === 'GET')
        result = catalog
      else if (url.pathname === '/api/local-libraries') result = libraries
      else if (url.pathname === '/api/dialog/open') {
        const options = await request.json()
        assert.deepEqual(options.properties, ['openDirectory'])
        result = { canceled: false, filePaths: [nextFolder] }
      } else if (url.pathname === '/api/local-libraries/scans' && request.method === 'POST') {
        const data = await request.json()
        scanRequests.push(data)
        polls = 0
        registryApplied = false
        scan = {
          id: 'scan',
          ...data,
          status: 'scanning',
          processed: 0,
          total: sourceFiles.length,
          files: [],
          skippedArchives: 2,
          warnings: []
        }
        result = scan
      } else if (url.pathname === '/api/local-libraries/scans/scan' && request.method === 'GET') {
        polls++
        if (polls > 1 && !holdScan) {
          scan.status = 'ready'
          scan.files = currentFiles()
          scan.processed = sourceFiles.length
          if (enrichOnScan && !registryApplied) {
            const known = catalog.find((file) => file.hashValue === 'ancient')
            known.name = 'Registry map set'
            known.version = '2'
            known.category = 'mapset'
            scan.registry = { total: 2, processed: 2, matched: 2, updated: 1, unavailable: false }
            registryApplied = true
          }
        }
        result = scan
      } else if (
        url.pathname === '/api/local-libraries/scans/scan' &&
        request.method === 'DELETE'
      ) {
        writes.push({ path: url.pathname, method: 'DELETE' })
        result = { success: true }
      } else if (url.pathname === '/api/local-libraries/scans/scan/import') {
        const data = await request.json()
        writes.push({ path: url.pathname, data })
        if (data.relativePaths.some((file) => /\.zip$/i.test(file)))
          assert.equal(data.linkZipsAsIs, true, 'ZIPs require an explicit as-is choice')
        if (failImport) {
          failImport = false
          status = 409
          result = { message: 'File changed since scanning. Rescan the folder.' }
        } else {
          if (!libraries.length)
            libraries = [
              {
                id: 'library',
                name: 'Existing mods',
                rootPath: scan.rootPath,
                includeSubfolders: scan.includeSubfolders
              }
            ]
          result = data.relativePaths.map((relative) => {
            const source = sourceFiles.find((file) => file.relativePath === relative)
            let file = catalog.find((entry) => entry.hashValue === source.hashValue)
            if (!file) {
              file = {
                // Reproduce a file linked before the legacy-ID allocator fix.
                id: source.hashValue === 'ancient' ? 17803422670702504 : 10 + catalog.length,
                name: source.fileName.replace(/\.[^.]+$/, ''),
                fileName: source.fileName,
                hashValue: source.hashValue,
                filePath: `${libraries[0].rootPath}/${relative}`,
                fileType: path.extname(source.fileName).slice(1).toUpperCase(),
                storage: { kind: 'linked', libraryId: 'library', relativePath: relative },
                availability: 'available',
                libraryName: 'Existing mods',
                loadOrder: { [source.hashValue]: 1 }
              }
              catalog.push(file)
            }
            return file
          })
        }
      } else if (url.pathname === '/api/local-libraries/library' && request.method === 'PUT') {
        const data = await request.json()
        writes.push({ path: url.pathname, data })
        libraries[0].rootPath = data.rootPath
        catalog = catalog.map((file) =>
          file.storage
            ? { ...file, filePath: `${data.rootPath}/${file.storage.relativePath}` }
            : file
        )
        result = libraries[0]
      } else if (url.pathname === '/api/local-libraries/library' && request.method === 'DELETE') {
        writes.push({ path: url.pathname, method: 'DELETE' })
        libraries = []
        catalog = catalog.filter((file) => !file.storage)
        result = { success: true }
      } else if (url.pathname === '/api/mod-files/catalog/bulk-delete') {
        const data = await request.json()
        bulkDeletes.push(data)
        if (holdBulkDelete)
          await new Promise((resolve) => {
            releaseBulkDelete = resolve
          })
        if (failBulkDelete) {
          failBulkDelete = false
          status = 500
          result = { message: 'Fixture catalog write failed' }
        } else {
          const ids = [...new Set(data.fileIds)]
          result = {
            results: ids
              .filter((id) => catalog.some((file) => file.id === id))
              .map((fileId) => {
                const file = catalog.find((entry) => entry.id === fileId)
                return {
                  fileId,
                  fileOutcome:
                    !data.deleteFile || file.storage
                      ? 'not-requested'
                      : fileId === 9002
                        ? 'failed'
                        : 'deleted'
                }
              }),
            missingFileIds: ids.filter((id) => !catalog.some((file) => file.id === id))
          }
          catalog = catalog.filter((file) => !ids.includes(file.id))
        }
      } else if (url.pathname === '/api/mod-files/selection') {
        const data = await request.json()
        result = {
          files: data.fileIds.map((id) => catalog.find((file) => file.id === id)),
          missingFileIds: [],
          missingDependencyHashes: []
        }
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
          'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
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
    await goCatalog()
    await capture('libraries-empty')
    await openScan()
    assert.equal(scanRequests[0].includeSubfolders, true)
    await waitFor(`document.querySelector('${dialog}').textContent.includes('293 of 294 selected')`)
    assert.equal(
      await evaluate(
        `document.querySelector('[data-library-file="Gameplay/known.pk3"] [role="checkbox"]').getAttribute('data-state')`
      ),
      'unchecked'
    )
    await checkDialogBounds()
    await capture('library-preview-294')
    // Select/deselect visible only and preserve the rest while searching.
    await fill(`${dialog} input[placeholder="Search file paths…"]`, 'Collection')
    await click(`${dialog} label [role="checkbox"]`)
    await waitFor(`document.querySelector('${dialog}').textContent.includes('2 of 294 selected')`)
    await fill(`${dialog} input[placeholder="Search file paths…"]`, '')
    assert.equal(
      await evaluate(
        `document.querySelector('[data-library-file="Map sets/Ancient Aliens.wad"] [role="checkbox"]').getAttribute('data-state')`
      ),
      'checked'
    )
    failImport = true
    await click('[data-testid="import-library"]')
    await waitFor(
      `document.querySelector('${dialog}').textContent.includes('File changed since scanning')`
    )
    assert.equal(libraries.length, 0)
    assert.equal(
      await evaluate(
        `!!document.querySelector('li[data-state="open"][data-swipe-direction]:has([data-testid="create-protocol-notification"])')`
      ),
      false
    )
    await click('[data-testid="import-library"]')
    await waitFor(
      `!document.querySelector('${dialog}') && document.querySelector('[data-library-id="library"]')?.textContent.includes('2 files')`
    )
    assert.equal(catalog.length, 3)
    assert.equal(catalog.filter((file) => file.storage).length, 2)
    const protocolOffer =
      'li[data-state="open"][data-swipe-direction]:has([data-testid="create-protocol-notification"])'
    await waitFor(`!!document.querySelector('${protocolOffer}')`)
    assert.equal(
      await evaluate(
        `JSON.parse(localStorage.getItem('uac:notifications')).find(n => n.action?.kind === 'create-protocol').action.payload.fileIds.length`
      ),
      2
    )
    assert.equal(
      writes.some((write) => write.path === '/api/protocols'),
      false
    )
    await capture('post-import-linked-files')
    await click(`${protocolOffer} button`, 'Create Protocol')
    await waitFor(
      `document.querySelectorAll('[data-testid="protocol-file-list"] [data-drag-index]').length === 2`
    )
    assert.equal(
      await evaluate(
        `document.querySelector('[data-testid="protocol-file-list"]').textContent.includes('Known gameplay')`
      ),
      false
    )
    assert.equal(
      writes.some((write) => write.path === '/api/protocols'),
      false
    )
    // Reset only the draft; keep the linked catalogue for the existing flow checks.
    await window.loadFile(renderer)
    await goCatalog()
    await capture('libraries-linked')
    assert(
      !writes.some((write) => write.path === '/api/mod-files/catalog'),
      'Linking invoked the managed copy endpoint'
    )
    const selected = catalog.find((file) => file.hashValue === 'ancient')
    // The reported picker failure involved an existing ID above MAX_SAFE_INTEGER.
    await click('[role="tab"]', 'Configuration')
    await click('button', 'Add files')
    await waitFor(`!!document.querySelector('[data-testid="mod-file-picker"]')`)
    await click(
      `[data-testid="mod-file-picker"] [data-mod-file-id="${selected.id}"] [role="checkbox"]`
    )
    await click('[data-testid="mod-file-picker"] button', 'Add selected (1)')
    await waitFor(
      `!document.querySelector('[data-testid="mod-file-picker"]') && !!document.querySelector('[data-testid="protocol-file-list"] [data-drag-index]')`
    )
    assert(
      await evaluate(
        `document.querySelector('[data-testid="protocol-file-list"]').textContent.includes('Ancient Aliens')`
      )
    )
    await click('[role="tab"]', 'Mod Files')
    await waitFor(`!!document.querySelector('${catalogSelector} [data-row-id="${selected.id}"]')`)

    await click(`${catalogSelector} [data-row-id="${selected.id}"] [role="checkbox"]`)
    await click('[data-testid="create-protocol-from-catalog"]')
    await waitFor(
      `!!document.querySelector('[data-testid="protocol-file-list"] [data-drag-index]')`
    )
    await fill('input[name="title"]', 'Linked collection protocol')
    await click('button', 'Create Protocol')
    await waitFor("location.hash === '#/'")
    const saved = writes.find((write) => write.path === '/api/protocols').data
    assert.equal(saved.files[0].storage.libraryId, 'library')
    assert.equal(saved.files[0].filePath, '/fixture/Existing mods/Map sets/Ancient Aliens.wad')
    if (await evaluate(`!!document.querySelector('[toast-close]')`)) await click('[toast-close]')
    // Rescan defaults known files off; cancellation doesn't touch the root.
    await goCatalog()
    holdScan = true
    await click('[data-action="rescan-library"]')
    await waitFor(`document.querySelector('${dialog}')?.textContent.includes('Scanning files')`)
    await click(`${dialog} button`, 'Cancel scan')
    await waitFor(`!document.querySelector('${dialog}')`)
    assert(
      writes.some(
        (write) => write.path === '/api/local-libraries/scans/scan' && write.method === 'DELETE'
      )
    )
    holdScan = false
    await click('[data-action="rescan-library"]')
    await waitFor(
      `document.querySelector('${dialog}')?.textContent.includes('291 of 294 selected')`
    )
    window.setContentSize(900, 760)
    window.webContents.setZoomFactor(1.25)
    await waitFor('innerWidth === 720 && innerHeight === 608')
    await waitFor(
      `document.querySelector('${dialog}').getBoundingClientRect().height <= innerHeight * 0.9 + 1`,
      'Dialog settles after native resize and zoom'
    )
    await checkDialogBounds()
    await capture('library-preview-compact-125')
    await checkDialogBounds()
    await key('Escape')
    await waitFor(`!document.querySelector('${dialog}')`)
    window.setContentSize(1280, 900)
    window.webContents.setZoomFactor(1)
    await waitFor('innerWidth === 1280 && innerHeight === 900')
    await evaluate(
      'new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))'
    )
    // Metadata changes from a completed rescan must refresh both catalogue data
    // sources, even when every existing file is unchecked and no import is made.
    sourceFiles.splice(3)
    catalog.find((file) => file.hashValue === 'gameplay').name = 'My custom gameplay'
    enrichOnScan = true
    await click('[data-action="rescan-library"]')
    await waitFor(`document.querySelector('${dialog}')?.textContent.includes('0 of 3 selected')`)
    await waitFor(
      `document.querySelector('${dialog}')?.textContent.includes('Registry matched 2 files; updated 1 catalogue entry.')`
    )
    assert.equal(
      await evaluate(`document.querySelector('[data-testid="import-library"]').disabled`),
      true
    )
    await capture('registry-enriched-rescan')
    await click(`${dialog} button`, 'Close')
    await waitFor(`!document.querySelector('${dialog}')`)
    await waitFor(
      `document.querySelector('${catalogSelector} [data-row-id="${selected.id}"]')?.textContent.includes('Registry map set')`
    )
    assert.equal(
      await evaluate(`!!document.querySelector('${protocolOffer}')`),
      false,
      'A metadata-only rescan offered a new protocol'
    )
    assert(
      await evaluate(
        `document.querySelector('${catalogSelector}').textContent.includes('My custom gameplay')`
      )
    )
    // ZIPs are discoverable but remain opt-in for both individual and bulk linking.
    enrichOnScan = false
    sourceFiles.push(
      {
        fileName: 'Loadable.ZIP',
        relativePath: 'ZIP mods/Loadable.ZIP',
        hashValue: 'zip-one',
        size: 45000000
      },
      {
        fileName: 'Packaged.zip',
        relativePath: 'Packages/Packaged.zip',
        hashValue: 'zip-two',
        size: 160000000
      }
    )
    await click('[data-action="rescan-library"]')
    await waitFor(`document.querySelector('${dialog}')?.textContent.includes('0 of 5 selected')`)
    const firstZip = '[data-library-file="ZIP mods/Loadable.ZIP"] [role="checkbox"]'
    const secondZip = '[data-library-file="Packages/Packaged.zip"] [role="checkbox"]'
    assert.equal(
      await evaluate(`document.querySelector('${firstZip}').getAttribute('data-state')`),
      'unchecked'
    )
    assert.equal(
      await evaluate(`document.querySelector('${secondZip}').getAttribute('data-state')`),
      'unchecked'
    )
    // The ordinary bulk selector never silently selects ZIPs.
    await click(`${dialog} label [role="checkbox"]`)
    await waitFor(`document.querySelector('${dialog}').textContent.includes('3 of 5 selected')`)
    assert.equal(
      await evaluate(`document.querySelector('${firstZip}').getAttribute('data-state')`),
      'unchecked'
    )
    await click(`${dialog} label [role="checkbox"]`)
    await waitFor(`document.querySelector('${dialog}').textContent.includes('0 of 5 selected')`)
    await fill(`${dialog} input[placeholder="Search file paths…"]`, 'Loadable.ZIP')
    await click('[data-testid="link-library-zips"]')
    await fill(`${dialog} input[placeholder="Search file paths…"]`, '')
    assert.equal(
      await evaluate(`document.querySelector('${firstZip}').getAttribute('data-state')`),
      'checked'
    )
    assert.equal(
      await evaluate(`document.querySelector('${secondZip}').getAttribute('data-state')`),
      'unchecked'
    )
    await click('[data-testid="link-library-zips"]')
    await waitFor(`document.querySelector('${dialog}').textContent.includes('2 of 5 selected')`)
    await click('[data-testid="link-library-zips"]')
    await waitFor(`document.querySelector('${dialog}').textContent.includes('0 of 5 selected')`)
    await click(firstZip)
    await checkDialogBounds()
    await capture('library-zip-selection')
    window.setContentSize(900, 760)
    window.webContents.setZoomFactor(1.25)
    await waitFor('innerWidth === 720 && innerHeight === 608')
    await waitFor(
      `document.querySelector('${dialog}').getBoundingClientRect().height <= innerHeight * 0.9 + 1`
    )
    await checkDialogBounds()
    await capture('library-zip-selection-compact')

    await checkDialogBounds()
    window.setContentSize(1280, 900)
    window.webContents.setZoomFactor(1)
    await waitFor('innerWidth === 1280 && innerHeight === 900')
    await evaluate(
      'new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))'
    )
    await click('[data-testid="import-library"]')
    await waitFor(
      `!document.querySelector('${dialog}') && document.querySelector('[data-library-id="library"]')?.textContent.includes('3 files')`
    )
    const zipWrite = writes
      .filter((write) => write.path === '/api/local-libraries/scans/scan/import')
      .at(-1)
    assert.deepEqual(zipWrite.data.relativePaths, ['ZIP mods/Loadable.ZIP'])
    assert.equal(zipWrite.data.linkZipsAsIs, true)
    await click('[data-action="rescan-library"]')
    await waitFor(`document.querySelector('${dialog}')?.textContent.includes('0 of 5 selected')`)
    await click('[data-testid="link-library-zips"]')
    await click('[data-testid="import-library"]')
    await waitFor(
      `!document.querySelector('${dialog}') && document.querySelector('[data-library-id="library"]')?.textContent.includes('4 files')`
    )
    assert.equal(catalog.filter((file) => file.fileType === 'ZIP').length, 2)
    assert(
      catalog
        .filter((file) => file.fileType === 'ZIP')
        .every((file) => file.storage && file.filePath.endsWith(file.storage.relativePath))
    )
    const linkedZip = catalog.find((file) => file.hashValue === 'zip-one')
    await click('[role="tab"]', 'Configuration')
    await click('button', 'Add files')
    await waitFor(`!!document.querySelector('[data-testid="mod-file-picker"]')`)
    await click(
      `[data-testid="mod-file-picker"] [data-mod-file-id="${linkedZip.id}"] [role="checkbox"]`
    )
    await click('[data-testid="mod-file-picker"] button', 'Add selected (1)')
    await waitFor(
      `!document.querySelector('[data-testid="mod-file-picker"]') && document.querySelector('[data-testid="protocol-file-list"]')?.textContent.includes('Loadable')`
    )
    assert(
      await evaluate(
        `document.querySelector('[data-testid="protocol-file-list"]').textContent.includes('ZIP')`
      )
    )
    await click('[role="tab"]', 'Mod Files')
    await waitFor(`!!document.querySelector('${catalogSelector}')`)
    nextFolder = '/fixture/Moved collection'
    await click('[data-action="relink-library"]')
    await waitFor(
      `document.querySelector('[data-library-id="library"]')?.textContent.includes('Moved collection')`
    )
    assert(
      catalog.filter((file) => file.storage).every((file) => file.filePath.startsWith(nextFolder))
    )
    // A linked status must fit inside the name cell, including the offline state.
    const offline = catalog.find((file) => file.id === selected.id)
    Object.assign(offline, {
      name: 'RNGDOOM',
      version: '0.98',
      availability: 'offline',
      filePath: ''
    })
    await window.loadFile(renderer)
    await goCatalog()
    window.setContentSize(1024, 800)
    await waitFor('innerWidth === 1024 && innerHeight === 800')
    await fill(`${catalogSelector} input[placeholder="Search catalog..."]`, 'rng')
    const statusBounds = await evaluate(`(() => {
      const row = document.querySelector('${catalogSelector} [data-row-id="${selected.id}"]')
      const cell = row.children[1]
      const status = cell.querySelector('[data-linked-status]')
      const cellRect = cell.getBoundingClientRect()
      const statusRect = status.getBoundingClientRect()
      return { cellRight: cellRect.right, statusRight: statusRect.right, cellLeft: cellRect.left, statusLeft: statusRect.left }
    })()`)
    assert(
      statusBounds.statusRight <= statusBounds.cellRight - 4,
      'Linked status overlaps the next column: ' + JSON.stringify(statusBounds)
    )
    await capture('catalogue-offline-status')
    const indicator = `${catalogSelector} [data-row-id="${selected.id}"] [data-linked-status="offline"]`
    // Hidden offscreen windows cannot take OS focus. Emulate an active page so
    // Chromium dispatches the same focus events as the user's visible window.
    window.webContents.debugger.attach('1.3')
    await window.webContents.debugger.sendCommand('Emulation.setFocusEmulationEnabled', {
      enabled: true
    })
    await waitFor('document.hasFocus()')
    for (
      let attempt = 0;
      attempt < 24 && !(await evaluate(`document.activeElement?.matches('${indicator}')`));
      attempt++
    )
      await key('Tab')
    assert(
      await evaluate(`document.activeElement?.matches('${indicator}')`),
      'Status indicator is not reachable by keyboard'
    )

    await waitFor(
      `[...document.querySelectorAll('[role="tooltip"]')].some(element => element.textContent.includes('Library offline') && element.textContent.includes('Existing mods') && element.textContent.includes('Ancient Aliens.wad'))`
    )
    await capture('catalogue-status-tooltip')
    await key('Escape')
    await waitFor(`!document.querySelector('[role="tooltip"]')`)
    // External files have no destructive disk checkbox in their removal dialog.
    await click(`${catalogSelector} [data-row-id="${selected.id}"] button[title="Delete"]`)
    await waitFor(
      `document.querySelector('[role="dialog"]')?.textContent.includes('leaves the original file untouched')`
    )
    assert.equal(
      await evaluate(`document.querySelectorAll('[role="dialog"] [role="checkbox"]').length`),
      0
    )
    await key('Escape')
    await waitFor(`!document.querySelector('[role="dialog"]')`)
    await click('[data-action="remove-library"]')
    await waitFor(`!!document.querySelector('[data-testid="unlink-library-dialog"]')`)
    await click('[data-testid="unlink-library-dialog"] button', 'Unlink library')
    await waitFor(`!document.querySelector('[data-library-id="library"]')`)
    assert.equal(libraries.length, 0)
    assert.equal(catalog.length, 1)

    // Bulk deletion uses the same rendered catalogue with disposable API fixtures.
    const linked = (id, name) => ({
      id,
      name,
      fileName: `${name}.wad`,
      fileType: 'WAD',
      filePath: '',
      hashValue: `linked-${id}`,
      availability: 'offline',
      storage: { kind: 'linked', libraryId: 'removed-library', relativePath: `${name}.wad` }
    })
    const managed = (id, name) => ({
      id,
      name,
      fileName: `${name}.pk3`,
      fileType: 'PK3',
      filePath: `files/${name}.pk3`,
      hashValue: `managed-${id}`
    })
    catalog.push(
      managed(9001, 'Bulk managed'),
      ...Array.from({ length: 20 }, (_, i) => managed(9100 + i, `Unselected ${i}`)),
      linked(9999, 'Bulk linked'),
      linked(9996, 'Linked only first'),
      linked(9997, 'Linked only second'),
      managed(9002, 'Disk test locked'),
      managed(9003, 'Disk test deleted'),
      managed(9004, 'Disk test stale')
    )
    await window.loadFile(renderer)
    await goCatalog()
    const bulkButton = '[data-testid="delete-catalog-selection"]'
    const deleteDialog = '[data-testid="catalog-delete-dialog"]'
    const search = `${catalogSelector} input[placeholder="Search catalog..."]`
    assert.equal(await evaluate(`document.querySelector('${bulkButton}').disabled`), true)
    await click(`${catalogSelector} [data-row-id="9001"] [role="checkbox"]`)
    await click(`${catalogSelector} [aria-label="Go to next page"]`)
    await waitFor(`!!document.querySelector('${catalogSelector} [data-row-id="9999"]')`)
    await click(`${catalogSelector} [data-row-id="9999"] [role="checkbox"]`)
    // Search hides the managed selection; confirmation must still include it.
    await fill(search, 'Bulk linked')
    await click(bulkButton)
    await waitFor(
      `document.querySelector('${deleteDialog}')?.textContent.includes('2 selected files')`
    )
    assert.equal(
      await evaluate(
        `document.querySelector('${deleteDialog} [role="checkbox"]').getAttribute('data-state')`
      ),
      'unchecked'
    )
    assert.equal(
      await evaluate(
        `document.querySelector('${deleteDialog}').textContent.includes('Bulk managed')`
      ),
      true
    )
    assert.equal(
      await evaluate(
        `document.querySelector('${deleteDialog}').textContent.includes('1 linked library original will be left untouched')`
      ),
      true
    )
    await capture('bulk-delete-mixed-default')
    await click(`${deleteDialog} [role="checkbox"]`)
    await click(`${deleteDialog} button`, 'Cancel')
    await waitFor(`!document.querySelector('${deleteDialog}')`)
    assert.equal(bulkDeletes.length, 0)
    await click(bulkButton)
    await waitFor(`!!document.querySelector('${deleteDialog}')`)
    assert.equal(
      await evaluate(
        `document.querySelector('${deleteDialog} [role="checkbox"]').getAttribute('data-state')`
      ),
      'unchecked'
    )
    holdBulkDelete = true
    await click(`${deleteDialog} button`, 'Delete')
    await waitFor(`document.querySelector('${deleteDialog}').getAttribute('aria-busy') === 'true'`)
    await waitFor(`document.querySelector('${deleteDialog} button').disabled`)
    assert.equal(bulkDeletes.length, 1)
    await evaluate(`document.querySelector('${deleteDialog} button:last-of-type').click()`)
    await key('Escape')
    assert.equal(await evaluate(`!!document.querySelector('${deleteDialog}')`), true)
    assert.equal(bulkDeletes.length, 1)
    assert.equal(await evaluate(`document.querySelector('${bulkButton}').disabled`), true)
    holdBulkDelete = false
    releaseBulkDelete()
    await waitFor(`!document.querySelector('${deleteDialog}')`)
    assert.deepEqual([...bulkDeletes[0].fileIds].sort(), [9001, 9999])
    assert.equal(bulkDeletes[0].deleteFile, false)
    assert.equal(
      catalog.some((file) => file.id === 1),
      true
    )
    assert.equal(
      catalog.some((file) => file.id === 9100),
      true
    )

    // An entirely linked selection never offers filesystem deletion.
    await fill(search, 'Linked only')
    await click(`${catalogSelector} [aria-label="Select all files on this page"]`)
    await click(bulkButton)
    await waitFor(`!!document.querySelector('${deleteDialog}')`)
    assert.equal(
      await evaluate(`document.querySelectorAll('${deleteDialog} [role="checkbox"]').length`),
      0
    )
    await capture('bulk-delete-linked-only')
    await click(`${deleteDialog} button`, 'Delete')
    await waitFor(`!document.querySelector('${deleteDialog}')`)
    assert.equal(bulkDeletes[1].deleteFile, false)

    // A failed request retains the rows and selection so the user can retry.
    await fill(search, 'Disk test')
    await click(`${catalogSelector} [aria-label="Select all files on this page"]`)
    await click(bulkButton)
    await waitFor(`!!document.querySelector('${deleteDialog}')`)
    failBulkDelete = true
    await click(`${deleteDialog} button`, 'Delete')
    await waitFor(`!document.querySelector('${deleteDialog}')`)
    await waitFor(`document.body.textContent.includes('Could not remove selected files')`)
    assert.equal(
      await evaluate(`document.querySelectorAll('${catalogSelector} [data-row-id]').length`),
      3
    )
    assert.equal(
      await evaluate(
        `document.querySelector('${catalogSelector}').textContent.includes('3 selected')`
      ),
      true
    )
    await click(bulkButton)
    await waitFor(`!!document.querySelector('${deleteDialog}')`)
    assert.equal(
      await evaluate(
        `document.querySelector('${deleteDialog} [role="checkbox"]').getAttribute('data-state')`
      ),
      'unchecked'
    )
    await click(`${deleteDialog} [role="checkbox"]`)
    await waitFor(
      `document.querySelector('${deleteDialog}').textContent.includes('Disk deletion is permanent')`
    )
    await capture('bulk-delete-disk-warning')
    catalog = catalog.filter((file) => file.id !== 9004)
    await click(`${deleteDialog} button`, 'Delete')
    await waitFor(`!document.querySelector('${deleteDialog}')`)
    await waitFor(`document.body.textContent.includes('Remove it manually: Disk test locked')`)
    assert.equal(bulkDeletes[3].deleteFile, true)
    assert.deepEqual([...bulkDeletes[3].fileIds].sort(), [9002, 9003, 9004])
    await waitFor(`document.querySelector('${catalogSelector}').textContent.includes('0 selected')`)
    assert.equal(
      await evaluate(
        `document.body.textContent.includes('1 selected file was already absent from the catalog.')`
      ),
      true
    )
    assert.equal(
      catalog.some((file) => [9002, 9003, 9004].includes(file.id)),
      false
    )
    assert.deepEqual(errors, [])
    console.log(
      JSON.stringify(
        {
          passed: true,
          scenarios: [
            'legacy numeric ID through picker',
            'offline status fits name column',
            'keyboard-accessible library status tooltip',
            'ZIPs unchecked by default',
            'individual and bulk ZIP linking',
            'ZIP selections survive search',
            'compact ZIP controls at 125% zoom',
            'linked ZIP through protocol picker',
            'explicit ZIP as-is payload',
            'registry rescan without re-adding files',
            'catalogue refresh after enrichment',
            '294-file preview',
            'search selection persistence',
            'known hash reuse',
            'failed import retry',
            'no managed import',
            'protocol prefill and save',
            'scan cancellation',
            'rescan',
            'compact 125% layout',
            'root relink',
            'original-safe removal',
            'post-import offer for linked library files',
            'bulk delete across pages and filters',
            'catalogue-only default and cancellation reset',
            'linked-only bulk delete protection',
            'busy deletion blocks duplicate requests and dismissal',
            'failed bulk request preserves rows and selection',
            'partial disk failures and stale IDs reported'
          ],
          screenshots: screenshotDirectory
        },
        null,
        2
      )
    )
    clearTimeout(deadline)
    window.destroy()
    await fs.promises.rm(profile, { recursive: true, force: true })
    app.exit(0)
  } catch (error) {
    console.error(error)
    await capture('failure').catch(() => {})
    clearTimeout(deadline)
    app.exit(1)
  }
})
