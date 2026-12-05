import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import fs from 'fs-extra'
import os from 'os'
import path from 'path'
import crypto from 'crypto'
import type { IModFile, LibraryScan } from '@shared/schema'

vi.mock('electron', () => ({ BrowserWindow: { getAllWindows: () => [] } }))
// macOS exposes its temporary directory through /var -> /private/var.
// Keep fixture paths canonical, like the linked-library paths under test.
const fixtureHome = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'uac-library-registry-')))
const root = path.join(fixtureHome, 'library')
const catalogPath = path.join(fixtureHome, '.config/uac/modFileCatalogue.json')
let storage: typeof import('../storage')
const fetchMock = vi.fn<typeof fetch>()
const response = (version = '1', hash = 'self'): Response =>
  new Response(
    JSON.stringify({
      family_name: 'Known family',
      display_name: 'Weapons',
      version,
      category: version === '1' ? 'weapon' : 'gameplay',
      is_sidecar: 1,
      load_order: { [hash]: 2, dependency: 1 },
      urls: [
        { url: 'https://example.com/mod', domain: 'example.com' },
        { url: 'https://www.moddb.com/mods/known', domain: 'moddb.com' }
      ]
    }),
    { headers: { 'Content-Type': 'application/json' } }
  )
const pause = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 5))
async function scan(folder = root): Promise<LibraryScan> {
  const started = await storage.startLibraryScan(folder, true)
  for (let count = 0; count < 500; count++) {
    const current = storage.getLibraryScan(started.id)
    if (current.status !== 'scanning') {
      expect(current.status).toBe('ready')
      return current
    }
    await pause()
  }
  throw new Error('Scan timed out')
}
async function addOne(): Promise<IModFile> {
  const result = await scan()
  return (await storage.importLibrarySelection(result.id, ['local.pk3']))[0]
}
async function current(id: number): Promise<IModFile> {
  return (await storage.getModFileCatalog()).find((file) => file.id === id)!
}

beforeAll(async () => {
  vi.stubEnv('HOME', fixtureHome)
  vi.stubEnv('USERPROFILE', fixtureHome)
  storage = await import('../storage')
  storage.initStorage()
})
beforeEach(async () => {
  vi.stubGlobal('fetch', fetchMock)
  fetchMock.mockReset()
  fetchMock.mockResolvedValue(new Response('{}', { status: 404 }))
  await fs.writeJSON(catalogPath, [])
  await fs.writeJSON(path.join(fixtureHome, '.config/uac/localLibraries.json'), [])
  await fs.emptyDir(root)
  await fs.writeFile(path.join(root, 'local.pk3'), 'local fixture content')
  await storage.saveSettings({
    registryLookupEnabled: true,
    databaseLinkPresets: [{ name: 'ModDB', url: 'https://www.moddb.com' }],
    selectedPresetIndex: 0
  })
})
afterEach(() => vi.unstubAllGlobals())
afterAll(async () => {
  storage.stopWadWatcher()
  vi.unstubAllEnvs()
  await fs.remove(fixtureHome)
})

describe('linked library registry enrichment', () => {
  it('makes no registry requests during add or rescan when lookup is disabled', async () => {
    await storage.saveSettings({ registryLookupEnabled: false })
    const file = await addOne()
    expect(file.name).toBe('local')
    expect(file.registryMetadata).toBeUndefined()
    const rescanned = await scan()
    expect(rescanned.registry).toBeUndefined()
    expect(fetchMock).not.toHaveBeenCalled()
  })
  it('enriches only selected additions by exact hash, with preferred URL and dependency order', async () => {
    await fs.writeFile(path.join(root, 'unselected.wad'), 'unselected content')
    fetchMock.mockImplementation(async (url) => response('1', String(url).split('/').pop()))
    const file = await addOne()
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(String(fetchMock.mock.calls[0][0]).endsWith(`/mod/${file.hashValue}`)).toBe(true)
    expect(file).toMatchObject({
      name: 'Known family (Weapons)',
      version: '1',
      category: 'weapon',
      url: 'https://www.moddb.com/mods/known',
      sidecarOnly: true,
      loadOrder: { [file.hashValue!]: 2, dependency: 1 }
    })
    expect(file.filePath).toBe(path.join(root, 'local.pk3'))
    expect((await storage.getModFileCatalog()).length).toBe(1)
    expect(
      await fs.readdir(path.join(fixtureHome, '.config/uac/mods/files')).catch(() => [])
    ).toEqual([])
  })
  it('enriches an explicitly linked ZIP by the original archive hash', async () => {
    const bytes = await fs.readFile(path.join(__dirname, '__fixtures__/library-package.zip'))
    const expectedHash = crypto.createHash('md5').update(bytes).digest('hex')
    await fs.writeFile(path.join(root, 'Package.zip'), bytes)
    fetchMock.mockImplementation(async (url) => response('1', String(url).split('/').pop()))
    const result = await scan()
    const [file] = await storage.importLibrarySelection(result.id, ['Package.zip'], true)
    expect(file).toMatchObject({
      fileType: 'ZIP',
      hashValue: expectedHash,
      version: '1',
      name: 'Known family (Weapons)'
    })
    expect(String(fetchMock.mock.calls[0][0]).endsWith(`/mod/${expectedHash}`)).toBe(true)
    expect(await fs.readFile(path.join(root, 'Package.zip'))).toEqual(bytes)
    expect(await fs.pathExists(path.join(root, 'mods'))).toBe(false)
    await storage.updateModFileInCatalog(file.id, { name: 'My ZIP mod' })
    fetchMock.mockImplementation(async (url) => response('2', String(url).split('/').pop()))
    await scan()
    expect(await current(file.id)).toMatchObject({
      name: 'My ZIP mod',
      version: '2',
      fileType: 'ZIP'
    })
  })
  it('enriches already linked files on rescan without requiring re-addition', async () => {
    await storage.saveSettings({ registryLookupEnabled: false })
    const file = await addOne()
    await storage.saveSettings({ registryLookupEnabled: true })
    fetchMock.mockImplementation(async (url) => response('1', String(url).split('/').pop()))
    const result = await scan()
    expect(result.registry).toMatchObject({ matched: 1, updated: 1, unavailable: false })
    expect(await current(file.id)).toMatchObject({
      id: file.id,
      name: 'Known family (Weapons)',
      version: '1',
      storage: file.storage
    })
  })
  it('refreshes untouched fields but preserves manual values, cleared fields, flags and order', async () => {
    fetchMock.mockImplementation(async (url) => response('1', String(url).split('/').pop()))
    const file = await addOne()
    const edits = {
      name: 'My chosen name',
      url: '',
      sidecarOnly: false,
      loadOrder: { [file.hashValue!]: 1 }
    }
    await storage.updateModFileInCatalog(file.id, edits)
    fetchMock.mockImplementation(async (url) => response('2', String(url).split('/').pop()))
    await scan()
    expect(await current(file.id)).toMatchObject({ ...edits, version: '2', category: 'gameplay' })
    const again = await scan()
    expect(again.registry?.updated).toBe(0)
  })
  it('preserves older custom metadata with no provenance and only fills missing fields', async () => {
    await storage.saveSettings({ registryLookupEnabled: false })
    const file = await addOne()
    await fs.writeJSON(catalogPath, [
      {
        ...file,
        registryMetadata: undefined,
        name: 'Existing name',
        version: 'local version',
        url: 'https://custom.test/mod',
        loadOrder: { [file.hashValue!]: 9, oldDependency: 2 },
        sidecarOnly: true
      }
    ])
    await storage.saveSettings({ registryLookupEnabled: true })
    fetchMock.mockImplementation(async (url) => response('2', String(url).split('/').pop()))
    await scan()
    expect(await current(file.id)).toMatchObject({
      name: 'Existing name',
      version: 'local version',
      url: 'https://custom.test/mod',
      category: 'gameplay',
      loadOrder: { [file.hashValue!]: 9, oldDependency: 2 },
      sidecarOnly: true
    })
  })
  it('retries previous registry misses on rescan', async () => {
    fetchMock.mockImplementation(async () => new Response('{}', { status: 404 }))
    const file = await addOne()
    expect(file.registryMetadata).toBeUndefined()
    fetchMock.mockImplementation(async (url) => response('2', String(url).split('/').pop()))
    await scan()
    expect(await current(file.id)).toMatchObject({ version: '2' })
  })
  it('keeps imports and metadata intact when the registry fails, then recovers on rescan', async () => {
    fetchMock.mockRejectedValue(new Error('Registry offline'))
    const file = await addOne()
    expect(file.name).toBe('local')
    const raw = await fs.readFile(catalogPath, 'utf8')
    expect((await scan()).registry?.unavailable).toBe(true)
    expect(await fs.readFile(catalogPath, 'utf8')).toBe(raw)
    fetchMock.mockImplementation(async (url) => response('2', String(url).split('/').pop()))
    await scan()
    expect((await current(file.id)).version).toBe('2')
  })
  it('rescans only the selected library when several directories are linked', async () => {
    fetchMock.mockImplementation(async (url) => response('1', String(url).split('/').pop()))
    const first = await addOne()
    const otherRoot = path.join(fixtureHome, 'other-library')
    await fs.outputFile(path.join(otherRoot, 'other.pk3'), 'other content')
    const otherScan = await scan(otherRoot)
    const [other] = await storage.importLibrarySelection(otherScan.id, ['other.pk3'])
    fetchMock.mockClear()
    fetchMock.mockImplementation(async (url) => response('2', String(url).split('/').pop()))
    await scan()
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect((await current(first.id)).version).toBe('2')
    expect((await current(other.id)).version).toBe('1')
  })
  it('enriches a reused linked entry when the same content is selected from another folder', async () => {
    await storage.saveSettings({ registryLookupEnabled: false })
    const first = await addOne()
    await storage.saveSettings({ registryLookupEnabled: true })
    fetchMock.mockImplementation(async (url) => response('2', String(url).split('/').pop()))
    const otherRoot = path.join(fixtureHome, 'duplicate-library')
    await fs.outputFile(path.join(otherRoot, 'same.pk3'), 'local fixture content')
    const otherScan = await scan(otherRoot)
    const [reused] = await storage.importLibrarySelection(otherScan.id, ['same.pk3'])
    expect(reused.id).toBe(first.id)
    expect(reused.storage).toEqual(first.storage)
    expect(reused.version).toBe('2')
    expect(await storage.getModFileCatalog()).toHaveLength(1)
  })
  it('limits concurrent lookups for bulk additions', async () => {
    for (let index = 0; index < 7; index++)
      await fs.writeFile(path.join(root, `bulk-${index}.wad`), `bulk content ${index}`)
    let active = 0
    let peak = 0
    fetchMock.mockImplementation(async (url) => {
      active++
      peak = Math.max(peak, active)
      await pause()
      active--
      return response('1', String(url).split('/').pop())
    })
    const result = await scan()
    const files = await storage.importLibrarySelection(
      result.id,
      result.files.map((file) => file.relativePath)
    )
    expect(files).toHaveLength(8)
    expect(files.every((file) => file.version === '1')).toBe(true)
    expect(fetchMock).toHaveBeenCalledTimes(8)
    expect(peak).toBe(4)
  })
  it('stops scheduling bulk requests during an outage without blocking imports', async () => {
    for (let index = 0; index < 7; index++)
      await fs.writeFile(path.join(root, `bulk-${index}.wad`), `bulk content ${index}`)
    fetchMock.mockRejectedValue(new Error('Registry offline'))
    const result = await scan()
    expect(
      await storage.importLibrarySelection(
        result.id,
        result.files.map((file) => file.relativePath)
      )
    ).toHaveLength(8)
    expect(fetchMock.mock.calls.length).toBeLessThanOrEqual(4)
    expect((await storage.getModFileCatalog()).every((file) => !file.registryMetadata)).toBe(true)
  })
  it('does not overwrite an edit made while a registry request is in flight', async () => {
    await storage.saveSettings({ registryLookupEnabled: false })
    const file = await addOne()
    await storage.saveSettings({ registryLookupEnabled: true })
    let release: (() => void) | undefined
    fetchMock.mockImplementation(async (url) => {
      await new Promise<void>((resolve) => {
        release = resolve
      })
      return response('2', String(url).split('/').pop())
    })
    const pending = scan()
    for (let count = 0; count < 100 && !release; count++) await pause()
    expect(release).toBeDefined()
    await storage.updateModFileInCatalog(file.id, { version: 'Edited while looking up' })
    release!()
    await pending
    expect((await current(file.id)).version).toBe('Edited while looking up')
    expect((await current(file.id)).name).toBe('Known family (Weapons)')
  })
  it('cancels in-flight enrichment without committing metadata', async () => {
    await storage.saveSettings({ registryLookupEnabled: false })
    const file = await addOne()
    await storage.saveSettings({ registryLookupEnabled: true })
    fetchMock.mockImplementation(
      async (_url, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(new Error('Cancelled')), {
            once: true
          })
        })
    )
    const started = await storage.startLibraryScan(root, true)
    for (let count = 0; count < 100 && fetchMock.mock.calls.length === 0; count++) await pause()
    expect(fetchMock).toHaveBeenCalledTimes(1)
    await storage.cancelLibraryScan(started.id)
    expect(storage.getLibraryScan(started.id).status).toBe('cancelled')
    expect((await current(file.id)).registryMetadata).toBeUndefined()
    expect((await current(file.id)).name).toBe('local')
  })
})
