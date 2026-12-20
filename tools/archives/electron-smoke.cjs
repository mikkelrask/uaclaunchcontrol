// Run after npm run build. Fixture APIs and a temporary profile keep the user's
// collection and the live registry out of this renderer interaction test.
const { app, BrowserWindow, ipcMain, session } = require('electron')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const assert = require('node:assert/strict')
const root = path.resolve(__dirname, '../..')
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'uac-archives-electron-'))
app.setPath('userData', profile)
app.disableHardwareAcceleration()
const deadline = setTimeout(() => app.exit(1), 60000)
const dialog = '[data-testid="archive-import-dialog"]'
const confirm = '[data-testid="archive-import-confirm"]'
const radio = (mode) => `${dialog} input[type="radio"][value="${mode}"]`
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
let window, fixture
let downloadId = 0
const writes = []
const externalRequests = []
const errors = []
const importedByArchive = new Map()
const settings = {
  language: 'en',
  theme: 'dark',
  uiScale: 100,
  defaultView: 'grid',
  modsDirectory: '/fixture/mods',
  wadFilesDirectory: '/fixture/wads',
  savegamesPath: '/fixture/saves',
  configPath: '/fixture/uac',
  sourcePorts: [],
  databaseLinkPresets: [],
  registryLookupEnabled: false,
  trashOriginalsByDefault: false,
  autoUpdateEnabled: false
}
const player = {
  rank: 'slayer',
  achievements: {},
  stats: { totalPlaytimeSeconds: 0, distinctProtocolsLaunched: [], distinctSourcePortFamilies: [] }
}
const evaluate = (expression) => window.webContents.executeJavaScript(expression)
async function waitFor(expression) {
  const end = Date.now() + 10000
  while (Date.now() < end) {
    if (await evaluate(expression)) return
    await pause(40)
  }
  throw new Error(`Timed out: ${expression}`)
}
async function click(selector, text) {
  const point = await evaluate(`(async () => {
    const element = [...document.querySelectorAll(${JSON.stringify(selector)})].find(el => el.getClientRects().length && (${JSON.stringify(text)} === undefined || el.textContent.trim() === ${JSON.stringify(text)}))
    if (!element) throw new Error('Missing control: ' + ${JSON.stringify(selector)})
    const animations = []
    for (let parent = element; parent; parent = parent.parentElement) animations.push(...parent.getAnimations().filter(animation => animation.effect?.getTiming().iterations !== Infinity))
    await Promise.allSettled(animations.map(animation => animation.finished))
    element.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    const rect = element.getBoundingClientRect()
    if (!element.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2))) throw new Error('Control is covered: ' + ${JSON.stringify(selector)})
    return { x: Math.round(rect.x + rect.width / 2), y: Math.round(rect.y + rect.height / 2) }
  })()`)
  window.webContents.sendInputEvent({ type: 'mouseMove', ...point })
  window.webContents.sendInputEvent({ type: 'mouseDown', button: 'left', clickCount: 1, ...point })
  window.webContents.sendInputEvent({ type: 'mouseUp', button: 'left', clickCount: 1, ...point })
  await pause(50)
}
async function key(keyCode) {
  window.webContents.sendInputEvent({ type: 'keyDown', keyCode })
  window.webContents.sendInputEvent({ type: 'keyUp', keyCode })
  await pause(50)
}
async function capture(name) {
  const directory = process.env.UAC_ARCHIVES_SCREENSHOT_DIR
  if (!directory) return
  await evaluate(`(async () => {
    await Promise.allSettled(document.getAnimations().filter(animation => animation.effect?.getTiming().iterations !== Infinity).map(animation => animation.finished))
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
  })()`)
  fs.mkdirSync(directory, { recursive: true })
  const screenshot = await window.webContents.capturePage()
  fs.writeFileSync(path.join(directory, `${name}.png`), screenshot.toPNG())
}
async function open(name, supported, skipped, download = false) {
  fixture = {
    path: `/fixture/${name}`,
    scan: {
      tempDir: `/fixture/temp/${name}`,
      supported: supported.map((relativePath, index) => ({
        relativePath,
        fileName: path.basename(relativePath),
        tempPath: `/fixture/temp/${name}/${relativePath}`,
        fileType: relativePath.endsWith('.wad') ? 'WAD' : 'PK3',
        hashValue: String(index + 1).repeat(32),
        name: path.basename(relativePath, path.extname(relativePath)),
        isReferencedByBat: false
      })),
      skipped: skipped.map((relativePath) => ({
        relativePath,
        fileName: path.basename(relativePath),
        reason: 'Unsupported file extension'
      }))
    }
  }
  if (download) {
    window.webContents.send('mod-download-status', {
      state: 'completed',
      id: `archive-${++downloadId}`,
      filePath: fixture.path
    })
  } else {
    await click('[data-testid="mod-file-catalog"] > div[class*="border-dashed"]')
  }
  await waitFor(`!!document.querySelector('${dialog}')`)
  await waitFor(
    `document.querySelector('${dialog} h2').textContent.includes('${path.extname(name).slice(1)}')`
  )
}
async function expectMode(mode) {
  await waitFor(
    `document.querySelector('${dialog} input[type="radio"]:checked')?.value === ${JSON.stringify(mode)}`
  )
  await waitFor(`!document.querySelector('${confirm}').disabled`)
}
async function cancel() {
  await click(`${dialog} button`, 'Cancel')
  await waitFor(`!document.querySelector('${dialog}')`)
}
async function importFile(endpoint) {
  const before = writes.length
  await click(confirm)
  await waitFor(`!document.querySelector('${dialog}')`)
  assert.equal(writes.length, before + 1)
  assert.equal(writes.at(-1).path, endpoint)
  assert.equal(writes.at(-1).body.trashOriginal, false)
  return writes.at(-1).body
}

ipcMain.on('get-first-run', (event) => {
  event.returnValue = false
})
ipcMain.handle('get-app-version', () => '1.3.0')
ipcMain.handle('get-install-type', () => ({ isAppImage: false, isSystemInstalled: true }))
ipcMain.handle('set-zoom-factor', (_event, factor) => window?.webContents.setZoomFactor(factor))
app.on('quit', () => fs.rmSync(profile, { recursive: true, force: true }))
app.whenReady().then(async () => {
  try {
    const isolated = session.fromPartition('archives-smoke')
    isolated.webRequest.onBeforeRequest(
      { urls: ['http://*/*', 'https://*/*'] },
      (details, callback) => {
        const external = !details.url.startsWith('http://localhost:7666/')
        if (external) externalRequests.push(details.url)
        callback({ cancel: external })
      }
    )
    await isolated.protocol.handle('http', async (request) => {
      const url = new URL(request.url)
      let result = []
      if (url.pathname === '/api/settings') result = settings
      else if (url.pathname === '/api/first-run') result = { isFirstRun: false }
      else if (url.pathname === '/api/version') result = '1.3.0'
      else if (url.pathname.startsWith('/api/player-data')) result = player
      else if (url.pathname === '/api/dialog/open')
        result = { canceled: false, filePaths: [fixture.path] }
      else if (url.pathname === '/api/mod-files/archive-scan') result = fixture.scan
      else if (url.pathname === '/api/mod-files/hash') result = 'a'.repeat(32)
      else if (
        request.method === 'POST' &&
        ['/api/mod-files/catalog', '/api/mod-files/archive-import'].includes(url.pathname)
      ) {
        const body = await request.json()
        writes.push({ path: url.pathname, body })
        const existing = importedByArchive.has(fixture.path)
        const file = importedByArchive.get(fixture.path) || {
          id: writes.length,
          name: body.name || 'Fixture mod',
          fileName: path.basename(fixture.path),
          filePath: fixture.path,
          fileType: 'ZIP',
          hashValue: 'a'.repeat(32)
        }
        importedByArchive.set(fixture.path, file)
        result = url.pathname.endsWith('archive-import')
          ? {
              files: [file],
              addedCount: existing ? 0 : 1,
              existingCount: existing ? 1 : 0,
              restoredCount: 0
            }
          : { file, existing }
      }
      return new Response(JSON.stringify(result), {
        headers: {
          'Content-Type': 'application/json',
          'Access-Control-Allow-Origin': '*',
          'Access-Control-Allow-Methods': 'GET, POST, PUT, OPTIONS',
          'Access-Control-Allow-Headers': 'Content-Type'
        }
      })
    })
    window = new BrowserWindow({
      show: false,
      width: 1200,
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
    await window.loadFile(path.join(root, 'out/renderer/index.html'))
    await evaluate("location.hash = '/install'")
    await waitFor(
      "[...document.querySelectorAll('[role=tab]')].some(tab => tab.textContent.trim() === 'Mod Files')"
    )
    await click('[role="tab"]', 'Mod Files')
    await waitFor(`!!document.querySelector('[data-testid="mod-file-catalog"]')`)

    await open('standalone.zip', ['mod.pk3'], ['readme.txt'], true)
    await expectMode('extract')
    assert(
      !(await evaluate(`document.querySelector('${dialog}').textContent`)).includes('Recommended')
    )
    await capture('unpack-recommended')
    const extracted = await importFile('/api/mod-files/archive-import')
    assert.equal(extracted.tempDir, fixture.scan.tempDir)
    assert.equal(extracted.filesToImport[0].tempPath, fixture.scan.supported[0].tempPath)

    await open('standalone.zip', ['mod.pk3'], ['readme.txt'], true)
    await expectMode('extract')
    await importFile('/api/mod-files/archive-import')
    const duplicateNotice = await evaluate(
      `JSON.parse(localStorage.getItem('uac:notifications'))[0]`
    )
    assert.equal(duplicateNotice.title, 'SYSTEM: already_in_catalog')
    assert.equal(duplicateNotice.description, '1 file already in catalog. Nothing added.')

    await open('resources.zip', ['maps/MAP01.wad'], ['ZSCRIPT', 'textures/wall.png'])
    await expectMode('archive')
    assert(
      !(await evaluate(`document.querySelector('${dialog}').textContent`)).includes('Recommended')
    )
    await click(`${dialog} summary`)
    assert(
      (await evaluate(`document.querySelector('${dialog} details').textContent`)).includes(
        'textures/wall.png'
      )
    )
    await capture('keep-recommended')
    await click(radio('extract'))
    await expectMode('extract')
    assert(
      (await evaluate(`document.querySelector('${dialog}').textContent`)).includes(
        'Unpacking may leave required files behind.'
      )
    )
    await click(radio('archive'))
    const kept = await importFile('/api/mod-files/catalog')
    assert.equal(kept.filePath, fixture.path)
    assert.equal(kept.name, 'resources')

    await open('resources.zip', ['maps/MAP01.wad'], ['ZSCRIPT', 'textures/wall.png'], true)
    await expectMode('archive')
    await importFile('/api/mod-files/catalog')
    assert.equal(
      (await evaluate(`JSON.parse(localStorage.getItem('uac:notifications'))[0]`)).title,
      'SYSTEM: already_in_catalog'
    )

    await open('script-only.zip', [], ['ZSCRIPT'])
    await expectMode('archive')
    assert(await evaluate(`document.querySelector('${radio('extract')}').disabled`))
    assert.equal(await evaluate(`document.querySelector('#archive-as-name').value`), 'script-only')
    await importFile('/api/mod-files/catalog')

    for (const extension of ['zip', '7z']) {
      await open(
        `source-package.${extension}`,
        [],
        [
          'Project-Malice-main/ACS/GetActorZDist.lmp',
          'Project-Malice-main/Actors/Monsters/Demon.txt',
          'Project-Malice-main/ZSCRIPT.txt'
        ]
      )
      await expectMode('archive')
      assert(await evaluate(`document.querySelector('${radio('extract')}').disabled`))
      assert(
        (await evaluate(`document.querySelector('${dialog}').textContent`)).includes(
          'Mod resources found. Keep them together.'
        )
      )
      await capture(`keep-only-${extension}`)
      const imported = await importFile('/api/mod-files/catalog')
      assert.equal(imported.filePath, fixture.path)
    }

    await open('unknown-package.zip', [], ['Unknown/files.bin'])
    await expectMode('archive')
    assert(
      (await evaluate(`document.querySelector('${dialog}').textContent`)).includes(
        'No standalone mod files to unpack.'
      )
    )
    await cancel()

    await open('mixed.zip', ['mod.wad'], ['unknown.bin'])
    assert.equal(
      await evaluate(`document.querySelector('${dialog} input[type="radio"]:checked')?.value`),
      undefined
    )
    assert(await evaluate(`document.querySelector('${confirm}').disabled`))
    await capture('choose-method')
    await click(radio('extract'))
    await key('Right')
    await expectMode('archive')
    await key('Left')
    await expectMode('extract')
    // Deselecting files is a user choice, not an archive with nothing to unpack.
    await click(`${dialog} [data-drag-index] input[type="checkbox"]`)
    assert(await evaluate(`document.querySelector('${radio('extract')}').checked`))
    assert(await evaluate(`document.querySelector('${confirm}').disabled`))
    await click(`${dialog} [data-drag-index] input[type="checkbox"]`)
    await expectMode('extract')
    await importFile('/api/mod-files/archive-import')

    await open('wrapped.zip', ['Download/maps/MAP01.wad'], ['Download/ZSCRIPT'])
    await expectMode('archive')
    assert(
      (await evaluate(`document.querySelector('${dialog}').textContent`)).includes(
        'Mod resources found. Keep them together.'
      )
    )
    assert(
      !(await evaluate(`document.querySelector('${dialog}').textContent`)).includes('Recommended')
    )
    await cancel()

    await open('download.rar', ['mod.wad'], ['readme.txt'])
    await waitFor(`!document.querySelector('${confirm}').disabled`)
    assert.equal(
      await evaluate(`document.querySelectorAll('${dialog} input[type="radio"]').length`),
      0
    )
    assert.equal(await evaluate(`document.querySelector('${dialog} fieldset')`), null)
    await capture('rar-files')
    await importFile('/api/mod-files/archive-import')

    await open('mixed.rar', ['mod.pk3'], ['unknown.bin'])
    await waitFor(`!document.querySelector('${confirm}').disabled`)
    assert.equal(
      await evaluate(`document.querySelectorAll('${dialog} input[type="radio"]').length`),
      0
    )
    await importFile('/api/mod-files/archive-import')

    await open('resources.rar', ['maps/MAP01.wad'], ['ZSCRIPT'])
    assert(await evaluate(`document.querySelector('${confirm}').disabled`))
    assert(
      (await evaluate(`document.querySelector('${dialog}').textContent`)).includes(
        'This RAR needs manual setup.'
      )
    )
    assert.equal(
      await evaluate(`document.querySelectorAll('${dialog} input[type="radio"]').length`),
      0
    )
    await cancel()

    await open('resource-pack.7z', ['maps/MAP01.wad'], ['SNDINFO.txt'])
    await expectMode('archive')
    assert.equal(
      await evaluate(`document.querySelectorAll('${dialog} input[type="radio"]').length`),
      2
    )
    for (const width of [1200, 900, 640]) {
      window.setContentSize(width, 900)
      await waitFor(`innerWidth === ${width}`)
      assert(
        await evaluate(`(() => {
        const controls = [...document.querySelectorAll('${dialog} fieldset label, ${confirm}')]
        return controls.every(control => { const r = control.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight })
      })()`),
        `Import choices leave the viewport at ${width}px`
      )
    }
    await capture('keep-compact')
    await click(radio('extract'))
    await cancel()
    await open('resource-pack.7z', ['maps/MAP01.wad'], ['SNDINFO.txt'])
    await expectMode('archive')
    await cancel()
    assert.deepEqual(externalRequests, [])
    assert.deepEqual(errors, [])
    console.log(
      'PASS archive choices: unpack/keep detection, duplicate downloads and notifications, both import APIs, resource-only packages, manual override and warning, uncertain layouts, keyboard selection, RAR, 7z, reopening and compact layout. No live APIs used.'
    )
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
