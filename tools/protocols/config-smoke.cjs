// Exercise config selection, Test/Save, replacement and cancellation in the real renderer.
// This never starts the real backend or reads/writes the user's collection.
const { app, BrowserWindow, ipcMain, session } = require('electron')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const assert = require('node:assert/strict')
const root = path.resolve(__dirname, '../..')
const renderer = process.env.UAC_PROTOCOLS_RENDERER || path.join(root, 'out/renderer/index.html')
if (process.env.UAC_CONFIGS_REQUIRE_REACT_DEV) {
  const assets = path.join(path.dirname(renderer), 'assets')
  assert(
    fs
      .readdirSync(assets)
      .some(
        (name) =>
          name.endsWith('.js') &&
          fs
            .readFileSync(path.join(assets, name), 'utf8')
            .includes('A component is changing an uncontrolled input')
      ),
    'This check requires the React development runtime'
  )
}
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'uac-configs-electron-'))
const screenshotDirectory = process.env.UAC_PROTOCOLS_SCREENSHOT_DIR
app.setPath('userData', profile)
app.disableHardwareAcceleration()
const deadline = setTimeout(() => app.exit(1), 120000)
let window
const inputWarnings = []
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
  await evaluate(`document.querySelectorAll('[toast-close]').forEach(element => element.click())`)
  await waitFor(`!document.querySelector('li[data-swipe-direction]')`)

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
  await evaluate(`document.querySelectorAll('[toast-close]').forEach(element => element.click())`)
  await waitFor(`!document.querySelector('li[data-swipe-direction]')`)

  window.webContents.sendInputEvent({ type: 'keyDown', keyCode })
  window.webContents.sendInputEvent({ type: 'keyUp', keyCode })
  await pause(60)
}

const configPanel = '[data-testid="protocol-config-control"]'
const settings = {
  language: 'en',
  theme: 'dark',
  uiScale: 100,
  defaultView: 'grid',
  modsDirectory: '/fixture/mods',
  wadFilesDirectory: '/fixture/wads',
  savegamesPath: '/fixture/saves',
  configPath: '/fixture/uac',
  defaultSourcePortId: 'uz-new',
  defaultDoomVersionId: 'doom2',
  sourcePorts: [
    {
      id: 'uz-old',
      name: 'UZDoom (4.14.3)',
      family: 'uzdoom',
      version: '4.14.3',
      executablePath: '/fixture/old-uzdoom'
    },
    {
      id: 'uz-new',
      name: 'UZDoom (5.0.3)',
      family: 'uzdoom',
      version: '5.0.3',
      executablePath: '/fixture/new-uzdoom'
    }
  ],
  registryLookupEnabled: false,
  autoUpdateEnabled: false,
  showLaunchPreview: true,
  databaseLinkPresets: []
}
const versions = [
  { id: 'doom2', name: 'Doom II', slug: 'doom2', defaultIwad: '/fixture/doom2.wad' }
]
const catalog = [
  {
    id: 1,
    name: 'Combat mod',
    fileName: 'combat.pk3',
    filePath: 'files/combat.pk3',
    hashValue: 'combat',
    fileType: 'PK3',
    configTemplate: {
      md5Hash: 'combat-config',
      configFile: 'combat-config.ini',
      name: 'Combat controls',
      sourcePortFamily: 'uzdoom'
    }
  },
  {
    id: 2,
    name: 'Teleport mod',
    fileName: 'teleport.pk3',
    filePath: 'files/teleport.pk3',
    hashValue: 'teleport',
    fileType: 'PK3',
    configTemplate: {
      md5Hash: 'teleport-config',
      configFile: 'teleport-config.ini',
      name: 'Teleport controls',
      sourcePortFamily: 'uzdoom'
    }
  }
]
let pickerResult = { canceled: true, filePaths: [] }
let failSnapshot = false
let failPrepare = true

let saved
let extraProtocols = []
const catalogSaves = [],
  preparations = [],
  launches = [],
  saves = [],
  contents = new Map(),
  errors = []
contents.set('combat-config.ini', 'mouse3=grenade')
contents.set('teleport-config.ini', 'mouse3=teleport')
ipcMain.on('get-first-run', (event) => {
  event.returnValue = false
})
ipcMain.handle('get-app-version', () => '1.2.1')
ipcMain.handle('get-install-type', () => ({ isAppImage: false, isSystemInstalled: true }))
ipcMain.handle('set-zoom-factor', () => {})
ipcMain.handle('open-config-file', () => {})
async function chooseConfig(choice) {
  await click(`${configPanel} [role="combobox"]`)
  await waitFor(`!!document.querySelector('[role="listbox"]')`)
  await click(`[role="option"][data-config-choice="${choice}"]`)
  await waitFor(`!document.querySelector('[role="listbox"]')`)
}
const directoryClaims = new Map()
const releases = []
let capturedEditor = false
async function installPage() {
  await window.loadFile(renderer)
  await evaluate("location.hash = '/install'")
  await waitFor(
    `!!document.querySelector('[data-testid="protocol-advanced-toggle"]') && !!document.querySelector('input[name="title"]')`
  )
  assert.equal(
    await evaluate(`!!document.querySelector('${configPanel}')`),
    false,
    'Install config should start inside collapsed Advanced'
  )
  await click('[data-testid="protocol-advanced-toggle"]')
  await waitFor(`!!document.querySelector('${configPanel}')`)
  assert.equal(
    await evaluate(
      `!!document.querySelector('[data-testid="protocol-advanced-settings"] ${configPanel}')`
    ),
    true
  )
  await waitFor(
    `[...document.querySelectorAll('button')].some(button => button.textContent.trim() === 'Test' && !button.disabled)`
  )
}
async function editProtocol() {
  await waitFor(
    `[...document.querySelectorAll('button')].some(el => el.textContent.trim() === 'ADJUST')`
  )
  await evaluate(
    `[...document.querySelectorAll('button')].find(el => el.textContent.trim() === 'ADJUST').click()`
  )
  await waitFor(
    `!!document.querySelector('[role="dialog"] [data-testid="protocol-advanced-toggle"]')`
  )
  assert.equal(
    await evaluate(`!!document.querySelector('[role="dialog"] ${configPanel}')`),
    false,
    'Editor config should start collapsed'
  )
  assert.equal(
    await evaluate(`!!document.querySelector('[role="dialog"] code')`),
    settings.showLaunchPreview !== false,
    'Editor preview must respect the setting even with Advanced collapsed'
  )
  if (!capturedEditor) {
    await evaluate(`document.querySelectorAll('[toast-close]').forEach(element => element.click())`)
    await waitFor(`!document.querySelector('li[data-swipe-direction]')`)
    await capture('protocol-editor-default')
    window.setSize(820, 680)
    await waitFor('innerHeight === 680')
    await waitFor(
      `(() => {
      const save = [...document.querySelectorAll('[role="dialog"] button')].find(button => button.textContent.trim() === 'Save Changes').getBoundingClientRect()
      return save.bottom <= innerHeight && save.top >= 0
    })()`,
      'Editor footer settles within the resized viewport'
    )
    const bounds = await evaluate(`(() => {
      const dialog = document.querySelector('[role="dialog"]')
      const save = [...dialog.querySelectorAll('button')].find(button => button.textContent.trim() === 'Save Changes').getBoundingClientRect()
      return { scrollWidth: dialog.scrollWidth, clientWidth: dialog.clientWidth, bottom: save.bottom, top: save.top, height: innerHeight }
    })()`)
    assert(
      bounds.scrollWidth <= bounds.clientWidth && bounds.bottom <= bounds.height && bounds.top >= 0,
      'Editor controls overflow the narrow layout: ' + JSON.stringify(bounds)
    )
    await capture('protocol-editor-narrow')
    window.setSize(1280, 900)
    await waitFor('innerHeight === 900')
    capturedEditor = true
  }
  await click('[role="dialog"] [data-testid="protocol-advanced-toggle"]')
  await waitFor(`!!document.querySelector('[role="dialog"] ${configPanel}')`)
}
app.whenReady().then(async () => {
  try {
    const isolated = session.fromPartition('configs-smoke')
    isolated.webRequest.onBeforeRequest(
      { urls: ['http://*/*', 'https://*/*'] },
      (details, callback) => callback({ cancel: !details.url.startsWith('http://localhost:7666/') })
    )
    await isolated.protocol.handle('http', async (request) => {
      const url = new URL(request.url)
      let result = [],
        status = 200
      const body =
        request.method === 'GET' || request.method === 'OPTIONS' ? undefined : await request.json()
      if (request.method === 'OPTIONS') result = {}
      else if (url.pathname === '/api/settings') result = settings
      else if (url.pathname === '/api/versions') result = versions
      else if (url.pathname.startsWith('/api/player-data'))
        result = { rank: 'cadet', achievements: {}, stats: {} }
      else if (/^\/api\/mod-files\/catalog\/\d+$/.test(url.pathname) && request.method === 'PUT') {
        const file = catalog.find((file) => file.id === Number(url.pathname.split('/').pop()))
        Object.assign(file, body)
        catalogSaves.push(body)
        result = file
      } else if (url.pathname === '/api/mod-files/catalog') result = catalog
      else if (url.pathname === '/api/mod-files/selection')
        result = {
          files: catalog.filter((f) => body.fileIds.includes(f.id)),
          missingFileIds: [],
          missingDependencyHashes: []
        }
      else if (url.pathname === '/api/dialog/open') {
        result = pickerResult
        pickerResult = { canceled: true, filePaths: [] }
      } else if (url.pathname === '/api/protocols/save-directory') {
        const slug =
          body.title
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, '-')
            .replace(/(^-|-$)/g, '') || 'protocol'
        const key = body.draftId + ':' + slug
        let directory = directoryClaims.get(key)
        if (!directory) {
          const used = new Set([
            '/fixture/saves/dark-hawk-down',
            ...directoryClaims.values(),
            saved?.saveDirectory ? '/fixture/saves/' + saved.saveDirectory : ''
          ])
          directory = '/fixture/saves/' + slug
          let suffix = 0
          while (used.has(directory)) directory = '/fixture/saves/' + slug + '-' + ++suffix
          directoryClaims.set(key, directory)
        }
        result = { saveDirectory: directory }
      } else if (url.pathname === '/api/configs/drafts/release') {
        releases.push(body.draftId)
        for (const key of directoryClaims.keys())
          if (key.startsWith(body.draftId + ':')) directoryClaims.delete(key)
        result = { removed: 0, deferred: 0 }
      } else if (url.pathname === '/api/configs/upload') {
        result = { hash: 'imported', configFile: 'imported.ini' }
        contents.set('imported.ini', 'mouse3=bundled')
      } else if (url.pathname === '/api/configs/prepare') {
        preparations.push(body)
        if (failPrepare) {
          status = 500
          result = {
            message:
              'No current source port config was found. Use Import config to choose your settings file, or start fresh.'
          }
        } else {
          const slug = (body.title || 'protocol')
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, '-')
            .replace(/(^-|-$)/g, '')
          let configFile = slug + '.ini',
            suffix = 0
          while (contents.has(configFile)) configFile = slug + '-' + ++suffix + '.ini'
          contents.set(
            configFile,
            body.choice.kind === 'template' ? contents.get(`${body.choice.templateHash}.ini`) : ''
          )
          result = {
            configFile,
            source: body.choice.kind,
            sourceName: body.choice.sourceName,
            sourcePortFamily: 'uzdoom',
            ...(body.choice.templateHash ? { templateHash: body.choice.templateHash } : {})
          }
        }
      } else if (url.pathname === '/api/configs/snapshot') {
        if (failSnapshot) {
          status = 500
          result = {
            message:
              'Close the game before exporting this protocol so its latest settings can be saved.'
          }
        } else
          result = {
            hash: 'working-snapshot',
            content: contents.get(body.configFile),
            fileName: body.configFile
          }
      } else if (url.pathname.startsWith('/api/configs/') && request.method === 'POST') {
        contents.set(`${url.pathname.split('/').pop()}.ini`, body.content)
        result = { success: true }
      } else if (url.pathname.startsWith('/api/configs/') && request.method === 'GET')
        result = { content: contents.get(`${url.pathname.split('/').pop()}.ini`) }
      else if (url.pathname === '/api/protocols/test-launch') {
        launches.push(body)
        result = { success: true }
      } else if (
        (url.pathname === '/api/protocols' && request.method === 'POST') ||
        (url.pathname.startsWith('/api/protocols/') && request.method === 'PUT')
      ) {
        saved = { ...body.protocol, files: body.files }
        saves.push(body)
        result = saved
      } else if (url.pathname === '/api/protocols') result = saved ? [saved, ...extraProtocols] : []
      else if (url.pathname.startsWith('/api/protocols/') && request.method === 'GET')
        result = { protocol: saved, files: saved.files }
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
    window.webContents.on('console-message', (details) => {
      if (/changing an (uncontrolled|controlled) input/.test(details.message))
        inputWarnings.push(details.message)
    })
    window.webContents.on('render-process-gone', (_event, details) => errors.push(details))
    await installPage()
    assert(
      (await evaluate(`document.querySelector('${configPanel}').textContent`)).includes(
        'Use shared source port settings'
      )
    )
    assert(
      !(
        await evaluate(
          `document.querySelector('[data-testid="launch-command-preview"] code').textContent`
        )
      ).includes('-config')
    )
    await chooseConfig('current')
    assert(await evaluate(`!!document.querySelector('[data-testid="launch-command-preview"]')`))
    assert(
      !(
        await evaluate(
          `document.querySelector('[data-testid="launch-command-preview"] code').textContent`
        )
      ).includes('-config')
    )
    await click('[data-testid="protocol-advanced-toggle"]')
    await click('button', 'Test')
    await waitFor(`document.body.textContent.includes('No current source port config was found')`)
    assert.equal(
      await evaluate(
        `document.querySelector('[data-testid="protocol-advanced-toggle"]').getAttribute('aria-expanded')`
      ),
      'true',
      'A failed Test should reveal the settings that need attention'
    )
    assert.equal(launches.length, 0)
    assert.equal(saves.length, 0)

    failPrepare = false
    await installPage()
    await fill('input[name="title"]', 'Config smoke protocol')
    await click('button', 'Add files')
    const picker = '[data-testid="mod-file-picker"]'
    await waitFor(`!!document.querySelector('${picker}')`)
    for (const id of [1, 2]) await click(`${picker} [data-mod-file-id="${id}"] [role="checkbox"]`)
    await click(`${picker} button`, 'Add selected (2)')
    await waitFor(`!document.querySelector('${picker}')`)
    await waitFor(
      `document.querySelector('${configPanel} [role="alert"]')?.textContent.includes('Several')`
    )
    await evaluate(`document.querySelector('${configPanel}').scrollIntoView({ block: 'center' })`)
    await capture('config-multiple-templates')
    await click('button', 'Create Protocol')
    await pause(150)
    assert.equal(saves.length, 0, 'Ambiguous templates silently created a protocol')
    assert(
      await evaluate(`!!document.querySelector('[data-testid="launch-command-preview"] code')`),
      'Missing preview while config selection has an error'
    )
    await chooseConfig('template:teleport-config')
    await click('button', 'Test')
    await waitFor(`document.body.textContent.includes('Game launched')`)
    assert.equal(launches.length, 1)
    const tested = launches.at(-1).protocol.protocolConfig.configFile
    assert.equal(tested, 'config-smoke-protocol.ini')
    contents.set(tested, 'mouse3=teleport-custom')
    await click('button', 'Create Protocol')
    await waitFor("location.hash === '#/'")
    assert.equal(
      saved.protocolConfig.configFile,
      tested,
      'Save discarded settings changed during Test'
    )
    assert.equal(contents.get('teleport-config.ini'), 'mouse3=teleport')
    assert(releases.length > 0, 'Abandoned forms did not release their draft configs')

    await editProtocol()
    await chooseConfig('fresh')
    await click('[role="dialog"] button', 'LAUNCH')
    await waitFor(`document.body.textContent.includes('Process')`)
    assert.notEqual(launches.at(-1).protocol.protocolConfig.configFile, tested)
    await key('Escape')
    await waitFor(`document.body.textContent.includes('Discard changes?')`)
    await click('[role="dialog"] button', 'Discard')
    await waitFor(`!document.querySelector('[role="dialog"]')`)
    assert.equal(saved.protocolConfig.configFile, tested, 'Cancel replaced the saved config')
    assert.equal(contents.get(tested), 'mouse3=teleport-custom')

    await editProtocol()
    await chooseConfig('fresh')
    await click('[role="dialog"] button', 'Save Changes')
    await waitFor(`!document.querySelector('[role="dialog"]')`)
    const replacement = saved.protocolConfig.configFile
    assert.notEqual(replacement, tested)
    assert.equal(saved.configHistory.at(-1).configFile, tested)
    await editProtocol()
    await click(`${configPanel} button`, 'Restore previous config')
    await click('[role="dialog"] button', 'Save Changes')
    await waitFor(`!document.querySelector('[role="dialog"]')`)
    assert.equal(saved.protocolConfig.configFile, tested)
    assert.equal(saved.configHistory.at(-1).configFile, replacement)

    await editProtocol()
    pickerResult = { canceled: false, filePaths: ['/fixture/modpack-recommended.ini'] }
    await click(`${configPanel} button`, 'Import config…')
    await waitFor(
      `document.querySelector('${configPanel} [role="combobox"]').textContent.includes('modpack-recommended.ini')`
    )
    await click('[role="dialog"] button', 'Save Changes')
    await waitFor(`!document.querySelector('[role="dialog"]')`)
    assert.equal(saved.protocolConfig.templateHash, 'imported')
    contents.set(saved.protocolConfig.configFile, 'mouse3=bundled-custom')
    await editProtocol()
    await evaluate(`(() => {
      const original = URL.createObjectURL
      URL.createObjectURL = (blob) => { window.exportedBlob = blob; return original(blob) }
      HTMLAnchorElement.prototype.click = function () { window.exportedFileName = this.download }
    })()`)
    failSnapshot = true
    await click('[data-testid="protocol-more-actions"]')
    await click('[role="menuitem"]', 'Export protocol…')
    await waitFor(`document.body.textContent.includes('Close the game before exporting')`)
    assert.equal(
      await evaluate('!!window.exportedBlob'),
      false,
      'Failed settings export still downloaded a protocol'
    )
    failSnapshot = false
    await click('[data-testid="protocol-more-actions"]')
    await click('[role="menuitem"]', 'Export protocol…')
    await waitFor('!!window.exportedBlob')
    const exported = await evaluate('window.exportedBlob.text().then(JSON.parse)')
    assert.equal(exported.configs['working-snapshot'].content, 'mouse3=bundled-custom')
    assert.equal(exported.game.protocolConfig.templateHash, 'working-snapshot')
    assert.equal(await evaluate('window.exportedFileName'), 'config-smoke-protocol.uac-protocol')
    assert.equal(exported.game.sourcePortVersion, '5.0.3')
    assert.equal(
      Object.keys(exported.configs).length,
      1,
      'Export included starter templates instead of only active settings'
    )
    await evaluate(`document.querySelector('${configPanel}').scrollIntoView({ block: 'center' })`)
    await capture('config-protocol-editor')
    await key('Escape')
    await waitFor(`!document.querySelector('[role="dialog"]')`)
    const workingFile = saved.protocolConfig.configFile
    await installPage()
    await click('[role="tab"]', 'Mod Files')
    await waitFor(
      `!!document.querySelector('[data-testid="mod-file-catalog"] button[title="Edit"]')`
    )
    await click('[data-testid="mod-file-catalog"] button[title="Edit"]')
    await waitFor(`!!document.querySelector('#edit-template-name')`)
    await fill('#edit-template-name', 'Combat config for Zandronum')
    await click('#edit-template-port')
    await click('[role="option"]', 'zandronum')
    await waitFor(`!document.querySelector('[role="listbox"]')`)
    await capture('config-catalogue-template')
    await click('[role="dialog"] button', 'Save Changes')
    await waitFor(`!document.querySelector('[role="dialog"]')`)
    assert.equal(catalogSaves.at(-1).configTemplate.name, 'Combat config for Zandronum')
    assert.equal(catalogSaves.at(-1).configTemplate.sourcePortFamily, 'zandronum')
    assert.equal(
      saved.protocolConfig.configFile,
      workingFile,
      'Template changes replaced an existing protocol config'
    )
    assert.equal(contents.get(workingFile), 'mouse3=bundled-custom')
    // Include a cover path so dropping the document also prefills the optional cover input.
    exported.game.screenshotPath = '/fixture/cover.png'
    // Drop the downloaded JSON document back into the real install form.
    for (const extension of ['uac-protocol', 'json']) {
      settings.defaultSourcePortId = extension === 'json' ? 'uz-old' : 'uz-new'
      await installPage()
      await click('[data-testid="protocol-advanced-toggle"]')
      const serialized = JSON.stringify(exported)
      await evaluate(`(() => {
        const transfer = new DataTransfer()
        transfer.items.add(new File([${JSON.stringify(serialized)}], ${JSON.stringify('tuned.' + extension)}, { type: 'application/json' }))
        const target = document.querySelector('[data-testid="protocol-drop-target"]')
        target.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: transfer }))
        target.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: transfer }))
      })()`)
      await waitFor(
        `document.querySelector('[data-testid="included-config-status"]')?.textContent.includes('Included settings selected')`
      )
      assert.equal(
        await evaluate(`!!document.querySelector('[role="dialog"]')`),
        false,
        'Protocol drop introduced a modal'
      )
      assert.equal(
        await evaluate(
          `document.querySelector('[data-testid="protocol-advanced-toggle"]').getAttribute('aria-expanded')`
        ),
        'false',
        'Drop forced Advanced open'
      )
      assert.equal(
        await evaluate(`document.querySelector('input[name="title"]').value`),
        exported.game.title
      )
      if (extension === 'uac-protocol') {
        window.setSize(820, 680)
        await waitFor('innerHeight === 680')
        await waitFor(
          `(() => { const card = document.querySelector('[data-testid="protocol-drop-target"]'); return card.scrollWidth <= card.clientWidth })()`,
          'Imported protocol fits narrow window'
        )
        await capture('protocol-import-narrow')
        window.setSize(1280, 900)
        await waitFor('innerHeight === 900')
      }
      await capture('protocol-import-collapsed')
      await click('[data-testid="protocol-advanced-toggle"]')
      await waitFor(
        `document.querySelector('${configPanel} [role="combobox"]').textContent.includes('Included settings:')`
      )
      await waitFor(
        `document.querySelector('[data-testid="protocol-advanced-settings"]').textContent.includes('UZDoom (5.0.3)')`,
        'Import selects the exported UZDoom version rather than the first installed/default version'
      )
      await waitFor(
        `document.querySelector('input[name="saveDirectory"]').value === '/fixture/saves/config-smoke-protocol-1'`,
        'Imported protocol gets a separate save folder'
      )
      await chooseConfig('current')
      await waitFor(
        `document.querySelector('[data-testid="included-config-status"]').textContent.includes('Using your own settings')`
      )
      await chooseConfig('template:working-snapshot')
      await waitFor(
        `document.querySelector('[data-testid="included-config-status"]').textContent.includes('Included settings selected')`
      )
      await evaluate(
        `document.querySelector('[data-testid="included-config-info"]').scrollIntoView({ block: 'center' })`
      )
      await capture('protocol-import-advanced')
      const advancedWasOpen = extension === 'json'
      if (!advancedWasOpen) await click('[data-testid="protocol-advanced-toggle"]')
      await click('button', 'Test')
      await waitFor(`document.body.textContent.includes('Game launched')`)
      assert.equal(
        await evaluate(
          `document.querySelector('[data-testid="protocol-advanced-toggle"]').getAttribute('aria-expanded')`
        ),
        String(advancedWasOpen),
        'A successful Test changed the Advanced section state'
      )
      assert.equal(
        contents.get(launches.at(-1).protocol.protocolConfig.configFile),
        'mouse3=bundled-custom',
        'Tuned settings did not survive file export/drop/Test round trip'
      )
      await waitFor(
        `document.querySelector('input[name="screenshotPath"]').value === '/fixture/cover.png'`
      )
      assert.deepEqual(
        inputWarnings,
        [],
        'Import changed an input between controlled and uncontrolled'
      )
      assert.equal(
        launches.at(-1).protocol.sourcePortId,
        'uz-new',
        'Import ignored the exported source port version'
      )
    }
    await installPage()
    await fill('input[name="title"]', 'Dark Hawk Down')
    await waitFor(
      `document.querySelector('input[name="saveDirectory"]').value === '/fixture/saves/dark-hawk-down-1'`
    )
    await fill('input[name="saveDirectory"]', '/fixture/custom-saves')
    await fill('input[name="title"]', 'New title')
    await pause(250)
    assert.equal(
      await evaluate(`document.querySelector('input[name="saveDirectory"]').value`),
      '/fixture/custom-saves',
      'Title changes overwrite an explicitly selected save folder'
    )
    await click('button', 'Test')
    await waitFor(`document.body.textContent.includes('Game launched')`)
    assert.equal(launches.at(-1).protocol.saveDirectory, '/fixture/custom-saves')
    assert.equal(
      launches.at(-1).protocol.protocolConfig,
      undefined,
      'Shared settings created a private config'
    )
    assert(
      preparations.every((request) => typeof request.title === 'string' && request.draftId),
      'Private config preparations must receive the title and draft owner'
    )
    settings.showLaunchPreview = false
    await installPage()
    assert.equal(
      await evaluate(`!!document.querySelector('[data-testid="launch-command-preview"]')`),
      false,
      'Disabled Install preview is visible'
    )
    // Visit Mod Files through the real shortcut, then return to Launch.
    // Hash navigation retains this query parameter until a caller replaces it.
    await key('M')
    await waitFor(
      `[...document.querySelectorAll('[role="tab"]')].some(tab => tab.textContent.trim() === 'Mod Files' && tab.getAttribute('aria-selected') === 'true')`
    )
    assert.equal(await evaluate(`new URLSearchParams(location.search).get('tab')`), 'files')
    await key('L')
    await waitFor(
      `[...document.querySelectorAll('button')].some(button => button.textContent.trim() === 'ADJUST')`
    )
    await editProtocol()
    assert.equal(
      await evaluate(
        `!!document.querySelector('[role="dialog"] [data-testid="launch-command-preview"]')`
      ),
      false,
      'Disabled editor preview is visible'
    )

    // Clone uses the current editor state but never saves changes to the source.
    const original = structuredClone(saved)
    const savesBeforeClone = saves.length
    failSnapshot = true
    await click('[data-testid="protocol-more-actions"]')
    await capture('protocol-clone-menu')
    await click('[role="menuitem"]', 'Clone protocol…')
    await waitFor(`document.body.textContent.includes('Could not clone protocol')`)
    assert.equal(await evaluate('location.hash'), '#/')
    assert(await evaluate(`!!document.querySelector('[role="dialog"]')`))
    assert.equal(saves.length, savesBeforeClone)
    assert.deepEqual(saved, original)
    failSnapshot = false

    // Include a collision outside the currently rendered list to verify a fresh,
    // unfiltered lookup; unsaved editor fields should arrive in the new setup.
    extraProtocols = [{ ...original, id: 'existing-clone', title: original.title + ' (1)' }]
    await fill('[role="dialog"] textarea[name="description"]', 'Unsaved clone description')
    await fill('[role="dialog"] input[name="launchParameters"]', '-skill 5')
    await click('[data-testid="protocol-more-actions"]')
    await click('[role="menuitem"]', 'Clone protocol…')
    await waitFor(`location.hash === '#/install' && !document.querySelector('[role="dialog"]')`)
    await waitFor(
      `[...document.querySelectorAll('[role="tab"]')].some(tab => tab.textContent.trim() === 'Configuration' && tab.getAttribute('aria-selected') === 'true')`,
      'Cloning must open Configuration after visiting Mod Files'
    )
    await waitFor(
      `document.querySelector('input[name="title"]')?.value === ${JSON.stringify(original.title + ' (2)')}`
    )
    await waitFor(
      `document.querySelectorAll('[data-testid="protocol-file-list"] [data-drag-index]').length === 2`
    )
    assert.equal(saves.length, savesBeforeClone, 'Cloning saved before review')
    assert.deepEqual(saved, original, 'Cloning changed the original protocol')
    assert.equal(
      await evaluate(`document.querySelector('textarea[name="description"]').value`),
      'Unsaved clone description'
    )
    assert.equal(
      await evaluate(
        `document.querySelector('[data-testid="protocol-advanced-toggle"]').getAttribute('aria-expanded')`
      ),
      'false'
    )
    await capture('protocol-clone-ready')

    // Abandoning the draft leaves no additional saved protocol.
    await evaluate("location.hash = '/'")
    await editProtocol()
    assert.equal(saves.length, savesBeforeClone)
    assert.deepEqual(saved, original)

    // Retrying creates a separate protocol, with its own working config and saves.
    await click('[data-testid="protocol-more-actions"]')
    await click('[role="menuitem"]', 'Clone protocol…')
    await waitFor(`location.hash === '#/install'`)
    await waitFor(
      `document.querySelector('input[name="title"]')?.value === ${JSON.stringify(original.title + ' (2)')}`
    )
    await waitFor(
      `document.querySelectorAll('[data-testid="protocol-file-list"] [data-drag-index]').length === 2`
    )
    await click('[data-testid="protocol-advanced-toggle"]')
    await waitFor(
      `document.querySelector('input[name="saveDirectory"]').value === '/fixture/saves/config-smoke-protocol-2'`
    )
    await waitFor(
      `[...document.querySelectorAll('button')].some(button => button.textContent.trim() === 'Create Protocol' && !button.disabled)`
    )
    await click('button', 'Create Protocol')
    await waitFor(`location.hash === '#/'`)
    assert.equal(saves.length, savesBeforeClone + 1)
    assert.notEqual(saved.id, original.id)
    assert.equal(saved.title, original.title + ' (2)')
    assert.equal(
      saved.description,
      original.description,
      'Abandoned edits leaked into the next clone'
    )
    assert.equal(saved.doomVersionId, original.doomVersionId)
    assert.equal(saved.sourcePortId, original.sourcePortId)
    assert.equal(saved.launchParameters, original.launchParameters)
    assert.notEqual(saved.saveDirectory, original.saveDirectory)
    assert.deepEqual(
      saved.files.map((file) => file.hashValue),
      original.files.map((file) => file.hashValue)
    )
    assert.notEqual(saved.protocolConfig.configFile, original.protocolConfig.configFile)
    assert.equal(contents.get(saved.protocolConfig.configFile), 'mouse3=bundled-custom')
    contents.set(saved.protocolConfig.configFile, 'mouse3=clone-only')
    assert.equal(contents.get(original.protocolConfig.configFile), 'mouse3=bundled-custom')
    assert.equal(errors.length, 0)
    console.log(
      'Config smoke passed: collapsed Advanced defaults, responsive editor layout, failed-copy protection, multiple-template selection, Test/Save reuse, cancellation, replacement/history restore, standalone import, working-copy export and cloning with unsaved edits, name collisions, cancellation and separate configs/saves.'
    )
    clearTimeout(deadline)
    app.exit(0)
  } catch (error) {
    console.error(error)
    try {
      await capture('config-failure')
    } catch {}
    clearTimeout(deadline)
    app.exit(1)
  }
})
