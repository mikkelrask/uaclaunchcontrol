// Responsive-header checks against the built app, using only disposable fixture data.
const { app, BrowserWindow, ipcMain, session } = require('electron')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const assert = require('node:assert/strict')
const root = path.resolve(__dirname, '../..')
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'uac-header-electron-'))
const screenshotDirectory = process.env.UAC_HEADER_SCREENSHOT_DIR
const renderer = path.join(root, 'out/renderer/index.html')
app.setPath('userData', profile)
app.disableHardwareAcceleration()
const deadline = setTimeout(() => {
  console.error('Header checks exceeded 120 seconds')
  app.exit(1)
}, 120000)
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
      const bounds = await evaluate(`(() => {
        const rect = document.querySelector('[data-testid="app-header"]').getBoundingClientRect()
        return { x: rect.x, y: rect.y, width: rect.width, height: rect.height }
      })()`)
      const zoom = window.webContents.getZoomFactor()
      const bar = await window.webContents.capturePage({
        x: Math.floor(bounds.x * zoom),
        y: Math.floor(bounds.y * zoom),
        width: Math.round(bounds.width * zoom),
        height: Math.ceil(bounds.height * zoom)
      })
      fs.writeFileSync(path.join(screenshotDirectory, `${name}-bar.png`), bar.toPNG())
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

const header = '[data-testid="app-header"]'
const input = '[data-testid="header-search-input"]'
const toggle = `${header} .app-header-search-toggle`
const protocols = ['Project Brutality', 'Ancient Aliens', 'Vanilla Doom'].map((title, index) => ({
  id: `header-${index}`,
  name: title,
  title,
  description: '',
  doomVersionId: 'doom2',
  sourcePortId: 'gzdoom',
  files: []
}))
const settings = {
  language: 'en',
  theme: 'dark',
  uiScale: 100,
  defaultView: 'grid',
  modsDirectory: '/fixture/mods',
  wadFilesDirectory: '/fixture/wads',
  savegamesPath: '/fixture/saves',
  configPath: '/fixture/uac',
  defaultDoomVersionId: 'doom2',
  defaultSourcePortId: 'gzdoom',
  sourcePorts: [{ id: 'gzdoom', name: 'GZDoom', executablePath: '/fixture/gzdoom' }],
  databaseLinkPresets: [{ name: 'MODDB', url: 'https://www.moddb.com/games/doom-ii' }],
  selectedPresetIndex: 0,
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
const requests = []
const errors = []

async function resize(width, factor = 1) {
  window.setContentSize(width, 900)
  window.webContents.setZoomFactor(factor)
  await waitFor(`Math.abs(innerWidth - ${width / factor}) < 2`)
  await evaluate(
    `new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))`
  )
}

async function layout(name) {
  const result = await evaluate(`(() => {
    const root = document.querySelector('${header}')
    const bounds = root.getBoundingClientRect()
    const visible = element => !!element.getClientRects().length && getComputedStyle(element).display !== 'none'
    const groups = [...root.querySelectorAll('.app-header-search, .app-header-search-toggle, .app-header-nav, .app-header-current-page, .app-header-actions')].filter(visible)
    const problems = []
    for (const element of groups) {
      const rect = element.getBoundingClientRect()
      if (rect.left < bounds.left - 1 || rect.right > bounds.right + 1 || rect.top < bounds.top - 1 || rect.bottom > bounds.bottom + 1) problems.push(element.className + ' escapes the header')
    }
    for (let i = 0; i < groups.length; i++) for (let j = i + 1; j < groups.length; j++) {
      const a = groups[i].getBoundingClientRect(), b = groups[j].getBoundingClientRect()
      if (Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1) problems.push('Overlapping header groups: ' + groups[i].className + ' / ' + groups[j].className)
    }
    const actions = [...root.querySelector('.app-header-actions').children]
    for (const action of actions) {
      const rect = action.getBoundingClientRect()
      if (rect.width < 31 || rect.height < 31) problems.push('A profile/action control was squashed')
    }
    for (const text of root.querySelectorAll('.app-header-operator-text > span')) {
      if (visible(text) && text.getBoundingClientRect().height > parseFloat(getComputedStyle(text).lineHeight) + 1) problems.push('Operator text wrapped')
    }
    const active = root.querySelector('.app-header-nav [aria-current="page"]')
    if (active && visible(active)) {
      const after = getComputedStyle(active, '::after')
      if (parseFloat(after.bottom) !== 0 || parseFloat(after.height) !== 4 || Math.abs(parseFloat(after.width) - active.getBoundingClientRect().width) > 1) problems.push('Active underline lost its link geometry')
    }
    return { problems, height: bounds.height, width: bounds.width, inputVisible: visible(root.querySelector('${input}')), toggleVisible: visible(root.querySelector('.app-header-search-toggle')) }
  })()`)
  assert.deepEqual(result.problems, [], `${name}: ${JSON.stringify(result)}`)
  return result
}

ipcMain.on('get-first-run', (event) => {
  event.returnValue = false
})
ipcMain.handle('get-app-version', () => '1.1.0')
ipcMain.handle('get-install-type', () => ({ isAppImage: false, isSystemInstalled: true }))
ipcMain.handle('set-zoom-factor', (_event, factor) => window?.webContents.setZoomFactor(factor))

app.whenReady().then(async () => {
  try {
    const isolated = session.fromPartition('header-smoke')
    isolated.webRequest.onBeforeRequest(
      { urls: ['http://*/*', 'https://*/*'] },
      (details, callback) => callback({ cancel: !details.url.startsWith('http://localhost:7666/') })
    )
    await isolated.protocol.handle('http', async (request) => {
      const url = new URL(request.url)
      requests.push({
        path: url.pathname,
        search: url.searchParams.get('search') || '',
        method: request.method
      })
      let result = []
      if (url.pathname === '/api/settings') result = settings
      else if (url.pathname === '/api/versions')
        result = [
          { id: 'doom2', name: 'Doom II', slug: 'doom2', defaultIwad: '/fixture/doom2.wad' }
        ]
      else if (url.pathname === '/api/version') result = '1.1.0'
      else if (url.pathname === '/api/first-run') result = { isFirstRun: false }
      else if (url.pathname.startsWith('/api/player-data')) result = player
      else if (url.pathname === '/api/protocols') {
        const query = (url.searchParams.get('search') || '').toLowerCase()
        result = protocols.filter((protocol) => protocol.title.toLowerCase().includes(query))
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
      width: 1440,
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
    await waitFor(
      `!!document.querySelector('${input}') && document.querySelectorAll('h3').length === 3`
    )

    const heights = []
    for (const width of [1440, 1280, 1024, 900]) {
      await resize(width)
      const current = await layout(`${width}px`)
      heights.push(current.height)
      assert.equal(current.inputVisible, width >= 1024)
      assert.equal(current.toggleVisible, width < 1024)
      await capture(`header-${width}-100`)
    }
    assert(
      heights.every((height) => Math.abs(height - heights[0]) < 1),
      'Closed header height changes across layouts'
    )

    await click(toggle)
    await waitFor(`document.activeElement === document.querySelector('${input}')`)
    await fill(input, 'Brutality')
    await waitFor(
      `document.querySelectorAll('h3').length === 1 && document.querySelector('h3').textContent.includes('Brutality')`
    )
    assert(
      requests.some(
        (request) => request.path === '/api/protocols' && request.search === 'Brutality'
      ),
      'Typing did not trigger live search'
    )
    await layout('900px live search')
    await capture('header-900-live-search')
    await key('Escape')
    await waitFor(`document.activeElement === document.querySelector('${toggle}')`)
    assert.equal(await evaluate(`document.querySelector('${input}').value`), 'Brutality')
    assert.equal(
      await evaluate(`document.querySelector('${toggle}').getAttribute('data-active')`),
      'true'
    )
    assert.equal(
      await evaluate(`document.querySelector('${toggle}').getAttribute('aria-expanded')`),
      'false'
    )
    await layout('900px closed active search')
    await capture('header-900-active-search')

    await resize(1440)
    assert.equal(
      await evaluate(`document.querySelector('${input}').value`),
      'Brutality',
      'Resize lost the search query'
    )
    await click(`${header} [aria-label="Clear search"]`)
    await waitFor(`document.querySelectorAll('h3').length === 3`)
    await resize(900)
    await key('Escape')
    await key('/')
    await waitFor(`document.activeElement === document.querySelector('${input}')`)
    await fill(input, 'Ancient')
    await waitFor(
      `document.querySelectorAll('h3').length === 1 && document.querySelector('h3').textContent.includes('Ancient')`
    )
    await click(`${header} [aria-label="Clear search"]`)
    await waitFor(`document.querySelectorAll('h3').length === 3`)
    await click(`${header} [aria-label="Close search"]`)

    for (const factor of [1.25, 1.5])
      for (const width of [1440, 1280, 1024, 900]) {
        await resize(width, factor)
        await layout(`${width}px at ${factor * 100}%`)
        await capture(`header-${width}-${factor * 100}`)
      }

    // At very small effective widths the menu contains every navigation destination.
    await resize(640)
    await layout('640px compact menu')
    await click(`${header} [aria-label="Open menu"]`)
    await waitFor(`!!document.querySelector('[role="dialog"]')`)
    assert(
      (await evaluate(`document.querySelector('[role="dialog"]').textContent`)).includes('REGISTRY')
    )
    await click('[role="dialog"] button', 'INSTALL')
    await waitFor("location.hash === '#/install'")
    await waitFor(`!!document.querySelector('${header} .app-header-current-page')`)
    await layout('640px install')
    await capture('header-640-menu-navigation')
    await resize(1280)
    await waitFor(`!!document.querySelector('${header} .app-header-nav [aria-current="page"]')`)
    assert.equal(
      await evaluate(
        `document.querySelector('${header} .app-header-nav [aria-current="page"]').textContent.trim()`
      ),
      'INSTALL'
    )
    await layout('1280px install underline')

    // A longer configured database name must truncate, not force the header wider.
    settings.databaseLinkPresets[0].name = 'Doomworld / idgames archive and community'
    await window.loadFile(renderer)
    await waitFor(`!!document.querySelector('${input}')`)
    for (const width of [1440, 1280, 1024, 900]) {
      await resize(width)
      await layout(`${width}px long database label`)
    }
    assert.equal(errors.length, 0)
    console.log(
      'Responsive header checks passed: 1440/1280/1024/900px, 100/125/150% UI scale, live search, query retention, keyboard focus, active underlines, compact navigation and long labels.'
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
