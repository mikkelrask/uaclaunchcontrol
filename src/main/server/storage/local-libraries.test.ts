import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import fs from 'fs-extra'
import os from 'os'
import path from 'path'
import type { IModFile, IProtocol, LibraryScan } from '@shared/schema'

vi.mock('electron', () => ({ BrowserWindow: { getAllWindows: () => [] } }))
// macOS exposes its temporary directory through /var -> /private/var.
// Keep fixture paths canonical, like the linked-library paths under test.
const fixtureHome = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'uac-libraries-')))
const root = path.join(fixtureHome, 'Existing mods')
let storage: typeof import('../storage')
let linked: IModFile
let libraryId: string

async function ready(id: string): Promise<LibraryScan> {
  for (let attempt = 0; attempt < 400; attempt++) {
    const scan = storage.getLibraryScan(id)
    if (scan.status !== 'scanning') return scan
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
  throw new Error('Scan did not complete')
}
async function scan(folder = root, recursive = true, id?: string): Promise<LibraryScan> {
  const started = await storage.startLibraryScan(folder, recursive, id)
  const result = await ready(started.id)
  expect(result.status).toBe('ready')
  return result
}

beforeAll(async () => {
  vi.stubEnv('HOME', fixtureHome)
  vi.stubEnv('USERPROFILE', fixtureHome)
  storage = await import('../storage')
  storage.initStorage()
  await fs.outputFile(path.join(root, 'Maps', 'Ancient.wad'), 'a map collection')
  await fs.outputFile(path.join(root, 'Gameplay.pk3'), 'gameplay')
  await fs.outputFile(path.join(root, 'Unpack me.zip'), 'archive handled by regular importer')
  await fs.outputFile(path.join(root, 'readme.txt'), 'not a mod')
  await fs.outputFile(path.join(root, 'Unpack me.rar'), 'archive handled by regular importer')
})
afterAll(async () => {
  storage.stopWadWatcher()
  vi.unstubAllEnvs()
  await fs.remove(fixtureHome)
})

describe('linked libraries on real files', () => {
  it('discovers ZIPs while skipping other archives and symlink escapes', async () => {
    await fs.outputFile(path.join(fixtureHome, 'outside.pk3'), 'external')
    // Windows runners may not have symlink permission.
    if (process.platform !== 'win32') {
      await fs.symlink(path.join(fixtureHome, 'outside.pk3'), path.join(root, 'escape.pk3'))
      await fs.symlink(root, path.join(root, 'cycle'), 'dir')
    }
    const result = await scan()
    expect(result.files.map((file) => file.fileName).sort()).toEqual([
      'Ancient.wad',
      'Gameplay.pk3',
      'Unpack me.zip'
    ])
    expect(result.skippedArchives).toBe(1)
    expect(result.processed).toBe(3)
    expect((await scan(root, false)).files.map((f) => f.fileName)).toEqual([
      'Gameplay.pk3',
      'Unpack me.zip'
    ])
  })

  it('adds selected files without a copy and persists a root-relative reference', async () => {
    const result = await scan()
    const candidate = result.files.find((f) => f.fileName === 'Ancient.wad')!
    ;[linked] = await storage.importLibrarySelection(result.id, [candidate.relativePath])
    libraryId = linked.storage!.libraryId
    expect(linked.filePath).toBe(path.join(root, 'Maps', 'Ancient.wad'))
    expect(linked.availability).toBe('available')
    expect(
      await fs.readdir(path.join(fixtureHome, '.config/uac/mods/files')).catch(() => [])
    ).toEqual([])
    const raw = await fs.readJSON(path.join(fixtureHome, '.config/uac/modFileCatalogue.json'))
    expect(raw[0].filePath).toBe('')
    expect(raw[0].storage.relativePath).toBe(path.join('Maps', 'Ancient.wad'))
    expect(raw[0].availability).toBeUndefined()
  })

  it('reuses known hashes and serializes concurrent catalogue writes', async () => {
    const result = await scan(root, true, libraryId)
    expect(result.files.find((f) => f.fileName === 'Ancient.wad')?.existingId).toBe(linked.id)
    await storage.importLibrarySelection(
      result.id,
      result.files
        .filter((f) => !f.fileName.toLowerCase().endsWith('.zip'))
        .map((f) => f.relativePath)
    )
    await fs.outputFile(path.join(fixtureHome, 'one.pk3'), 'one')
    await fs.outputFile(path.join(fixtureHome, 'two.pk3'), 'two')
    const additions = await Promise.all(
      ['one', 'two'].map((name) =>
        storage.addModFileToCatalog({ filePath: path.join(fixtureHome, `${name}.pk3`) })
      )
    )
    expect(additions[0].file.id).not.toBe(additions[1].file.id)
    expect(await storage.getModFileCatalog()).toHaveLength(4)
  })

  it('saves and reloads protocols with current library paths and no stored absolute path', async () => {
    await storage.saveProtocol({
      id: 'linked-test',
      title: 'Linked',
      files: [linked]
    } as IProtocol & { files: IModFile[] })
    const raw = await fs.readJSON(path.join(fixtureHome, '.config/uac/mods/linked-test.json'))
    expect(raw.files[0].filePath).toBe('')
    expect((await storage.getProtocol('linked-test')).files[0].filePath).toBe(linked.filePath)
    const resolved = await storage.resolveProtocolFiles([
      { ...linked, storage: undefined, filePath: 'stale.wad' }
    ])
    expect(resolved[0].filePath).toBe(linked.filePath)
  })

  it('preserves metadata but ignores attempts to change linked ownership through edits', async () => {
    await storage.updateModFileInCatalog(linked.id, {
      name: 'Renamed',
      filePath: '/bogus',
      hashValue: 'bogus',
      storage: undefined
    })
    const current = (await storage.getModFileCatalog()).find((f) => f.id === linked.id)!
    expect(current.name).toBe('Renamed')
    expect(current.hashValue).toBe(linked.hashValue)
    expect(current.filePath).toBe(linked.filePath)
  })

  it('keeps offline entries, relinks an entire moved root and repairs moved files by hash', async () => {
    const movedRoot = `${root}-moved`
    await fs.move(root, movedRoot)
    expect((await storage.getProtocol('linked-test')).files[0].availability).toBe('offline')
    await storage.relinkLocalLibrary(libraryId, movedRoot)
    expect((await storage.getProtocol('linked-test')).files[0].filePath).toBe(
      path.join(movedRoot, 'Maps', 'Ancient.wad')
    )
    await fs.move(path.join(movedRoot, 'Maps/Ancient.wad'), path.join(movedRoot, 'New place.wad'))
    expect((await storage.getProtocol('linked-test')).files[0].availability).toBe('missing')
    const result = await scan(movedRoot, true, libraryId)
    const candidate = result.files.find((f) => f.fileName === 'New place.wad')!
    const [repaired] = await storage.importLibrarySelection(result.id, [candidate.relativePath])
    expect(repaired.id).toBe(linked.id)
    expect(repaired.name).toBe('Renamed')
    expect((await storage.getProtocol('linked-test')).files[0].filePath).toBe(
      path.join(movedRoot, 'New place.wad')
    )
    await fs.move(movedRoot, root)
    await storage.relinkLocalLibrary(libraryId, root)
  })

  it('uses the same resolved paths for saved and test launches', async () => {
    const { gameService } = await import('../services/gameService')
    const { fileService } = await import('../services/fileService')
    const launch = vi.spyOn(fileService, 'launchGame').mockResolvedValue(true)
    await storage.saveSettings({
      sourcePorts: [
        { id: 'test-port', name: 'Test', executablePath: '/fixture/engine', family: 'gzdoom' }
      ]
    })
    expect((await gameService.testLaunch({ sourcePortId: 'test-port' }, [linked])).success).toBe(
      true
    )
    expect(launch.mock.calls[0][1]).toContain(path.join(root, 'New place.wad'))
    expect((await gameService.launchProtocol('linked-test')).success).toBe(true)
    expect(launch.mock.calls[1][1]).toContain(path.join(root, 'New place.wad'))
    await fs.move(root, `${root}-offline`)
    expect(await gameService.testLaunch({}, [linked])).toMatchObject({
      success: false,
      message: expect.stringContaining('Linked file unavailable')
    })
    expect(await gameService.launchProtocol('linked-test')).toMatchObject({
      success: false,
      message: expect.stringContaining('Linked file unavailable')
    })
    expect(launch).toHaveBeenCalledTimes(2)
    await fs.move(`${root}-offline`, root)
    launch.mockRestore()
  })

  it('does not silently replace pinned content and rejects stale scan selections', async () => {
    const result = await scan(root, true, libraryId)
    await fs.writeFile(path.join(root, 'New place.wad'), 'a different map collection')
    const protocol = await storage.getProtocol('linked-test')
    expect(protocol.files[0].availability).toBe('changed')
    expect(protocol.files[0].filePath).toBe('')
    expect(protocol.files[0].hashValue).toBe(linked.hashValue)
    await expect(storage.importLibrarySelection(result.id, ['New place.wad'])).rejects.toThrow(
      'changed since scanning'
    )
    const newer = await scan(root, true, libraryId)
    const [newVersion] = await storage.importLibrarySelection(newer.id, ['New place.wad'])
    expect(newVersion.id).not.toBe(linked.id)
    expect(newVersion.hashValue).not.toBe(linked.hashValue)
    expect((await storage.getProtocol('linked-test')).files[0].availability).toBe('changed')
  })

  it('cancels scans without registering files or libraries', async () => {
    const before = await storage.getLocalLibraries()
    const started = await storage.startLibraryScan(root, true, libraryId)
    storage.cancelLibraryScan(started.id)
    expect((await ready(started.id)).status).toBe('cancelled')
    await new Promise((resolve) => setTimeout(resolve, 10))
    await expect(storage.importLibrarySelection(started.id, ['Gameplay.pk3'])).rejects.toThrow(
      'not ready'
    )
    expect(await storage.getLocalLibraries()).toEqual(before)
  })

  it('reuses linked content during archive imports without creating a managed duplicate', async () => {
    const tempDir = path.join(fixtureHome, 'archive')
    await fs.outputFile(path.join(tempDir, 'Gameplay.pk3'), 'gameplay')
    const [file] = await storage.importArchiveFiles(tempDir, [
      {
        tempPath: path.join(tempDir, 'Gameplay.pk3'),
        name: 'Archive metadata',
        sidecarOnly: false,
        loadOrder: {}
      }
    ])
    expect(file.storage?.libraryId).toBe(libraryId)
    expect(file.name).toBe('Gameplay')
    expect(
      (await fs.readdir(path.join(fixtureHome, '.config/uac/mods/files'))).some((f) =>
        f.startsWith('Gameplay')
      )
    ).toBe(false)
  })

  it('restores a missing linked version through the regular managed importer', async () => {
    await fs.outputFile(path.join(fixtureHome, 'restored.wad'), 'a map collection')
    const result = await storage.addModFileToCatalog({
      filePath: path.join(fixtureHome, 'restored.wad')
    })
    expect(result.existing).toBe(true)
    expect(result.restored).toBe(true)
    expect(result.file.id).toBe(linked.id)
    expect(result.file.name).toBe('Renamed')
    expect(result.file.storage).toBeUndefined()
    const protocol = await storage.getProtocol('linked-test')
    expect(protocol.files[0].storage).toBeUndefined()
    expect(
      await fs.readFile(await storage.resolveModFilePath(protocol.files[0].filePath!), 'utf8')
    ).toBe('a map collection')
    expect(await fs.readFile(path.join(root, 'New place.wad'), 'utf8')).toBe(
      'a different map collection'
    )
  })

  it('restores a missing linked file from an extracted archive without losing its metadata', async () => {
    await fs.outputFile(path.join(root, 'Temporary.pk3'), 'archive restore content')
    const initial = await scan(root, true, libraryId)
    const [file] = await storage.importLibrarySelection(initial.id, ['Temporary.pk3'])
    await storage.updateModFileInCatalog(file.id, { version: '1.2', category: 'gameplay' })
    await fs.remove(path.join(root, 'Temporary.pk3'))
    const tempDir = path.join(fixtureHome, 'restore-archive')
    await fs.outputFile(path.join(tempDir, 'Temporary.pk3'), 'archive restore content')
    const result = await storage.importArchiveFilesWithCleanup(tempDir, [
      {
        tempPath: path.join(tempDir, 'Temporary.pk3'),
        name: 'Ignore new metadata',
        sidecarOnly: false,
        loadOrder: {}
      }
    ])
    const [restored] = result.files
    expect(result).toMatchObject({ addedCount: 0, existingCount: 0, restoredCount: 1 })
    expect(restored.id).toBe(file.id)
    expect(restored.version).toBe('1.2')
    expect(restored.category).toBe('gameplay')
    expect(restored.storage).toBeUndefined()
    expect(await fs.readFile(await storage.resolveModFilePath(restored.filePath!), 'utf8')).toBe(
      'archive restore content'
    )
  })

  it('keeps catalogue contents if library-root metadata cannot be read', async () => {
    const librariesPath = path.join(fixtureHome, '.config/uac/localLibraries.json')
    const original = await fs.readFile(librariesPath)
    const before = await storage.getModFileCatalog()
    await fs.writeFile(librariesPath, '{invalid json')
    const unavailable = await storage.getModFileCatalog()
    expect(unavailable).toHaveLength(before.length)
    expect(
      unavailable.filter((file) => file.storage).every((file) => file.availability === 'offline')
    ).toBe(true)
    await fs.writeFile(librariesPath, original)
  })

  it('never deletes linked originals, even if a caller requests disk deletion or unlinks the root', async () => {
    const protectedFile = (await storage.getModFileCatalog()).find(
      (file) => file.storage?.relativePath === 'New place.wad'
    )!
    await storage.saveProtocol({
      id: 'unlinked-test',
      title: 'Unlinked',
      files: [protectedFile]
    } as IProtocol & { files: IModFile[] })
    const result = await storage.deleteModFileFromCatalog(protectedFile.id, true)
    expect(result.fileOutcome).toBe('not-requested')
    expect(await fs.readFile(path.join(root, 'New place.wad'), 'utf8')).toBe(
      'a different map collection'
    )
    await storage.removeLocalLibrary(libraryId)
    expect(await storage.getLocalLibraries()).toEqual([])
    expect((await storage.getModFileCatalog()).every((f) => !f.storage)).toBe(true)
    expect(await fs.readFile(path.join(root, 'Gameplay.pk3'), 'utf8')).toBe('gameplay')
    expect((await storage.getProtocol('unlinked-test')).files[0].availability).toBe('offline')
  })
  it('requires an explicit as-is choice before registering ZIPs, including mixed selections', async () => {
    const folder = path.join(fixtureHome, 'ZIP library')
    const zipPath = path.join(folder, 'Package.ZIP')
    await fs.ensureDir(folder)
    await fs.copy(path.join(__dirname, '__fixtures__/library-package.zip'), zipPath)
    await fs.writeFile(path.join(folder, 'plain.wad'), 'plain fixture content')
    const result = await scan(folder)
    expect(result.files.map((file) => file.fileName)).toEqual(['Package.ZIP', 'plain.wad'])
    const before = await fs.readFile(
      path.join(fixtureHome, '.config/uac/modFileCatalogue.json'),
      'utf8'
    )
    const librariesBefore = await storage.getLocalLibraries()
    await expect(
      storage.importLibrarySelection(
        result.id,
        result.files.map((file) => file.relativePath)
      )
    ).rejects.toThrow('linked as-is')
    expect(
      await fs.readFile(path.join(fixtureHome, '.config/uac/modFileCatalogue.json'), 'utf8')
    ).toBe(before)
    expect(await storage.getLocalLibraries()).toEqual(librariesBefore)
  })

  it('links ZIPs as-is, keeps their bytes and names, and launches the original archive path', async () => {
    const folder = path.join(fixtureHome, 'ZIP library')
    const zipPath = path.join(folder, 'Package.ZIP')
    const original = await fs.readFile(zipPath)
    const filesDir = path.join(fixtureHome, '.config/uac/mods/files')
    const managedBefore = await fs.readdir(filesDir)
    const result = await scan(folder)
    const [file] = await storage.importLibrarySelection(result.id, ['Package.ZIP'], true)
    expect(file).toMatchObject({
      fileType: 'ZIP',
      fileName: 'Package.ZIP',
      filePath: zipPath,
      availability: 'available',
      storage: { kind: 'linked', relativePath: 'Package.ZIP' }
    })
    expect(await fs.readFile(zipPath)).toEqual(original)
    expect(await fs.readdir(folder)).toEqual(['Package.ZIP', 'plain.wad'])
    expect(await fs.readdir(filesDir)).toEqual(managedBefore)
    expect(await fs.pathExists(path.join(folder, 'mods'))).toBe(false)
    await storage.saveProtocol({ id: 'zip-test', title: 'ZIP', files: [file] } as IProtocol & {
      files: IModFile[]
    })
    expect((await storage.getProtocol('zip-test')).files[0].filePath).toBe(zipPath)
    const { gameService } = await import('../services/gameService')
    const { fileService } = await import('../services/fileService')
    const launch = vi.spyOn(fileService, 'launchGame').mockResolvedValue(true)
    expect((await gameService.testLaunch({}, [file])).success).toBe(true)
    expect(launch.mock.calls[0][1]).toContain(zipPath)
    launch.mockRestore()
    expect((await storage.deleteModFileFromCatalog(file.id, true)).fileOutcome).toBe(
      'not-requested'
    )
    expect(await fs.readFile(zipPath)).toEqual(original)
  })

  it('reuses persisted hashes after reopening and rehashes changed content', async () => {
    const first = await import('./library-paths')
    const source = path.join(fixtureHome, 'cache-check.pk3')
    await fs.writeFile(source, 'original cached bytes')
    const original = await first.hashLibraryFile(source)
    await first.flushLibraryHashes()
    vi.resetModules()
    const reopened = await import('./library-paths')
    const reads = vi.spyOn(fs, 'createReadStream')
    expect(await reopened.hashLibraryFile(source)).toBe(original)
    expect(reads).not.toHaveBeenCalled()
    await fs.writeFile(source, 'different cached bytes')
    expect(await reopened.hashLibraryFile(source)).not.toBe(original)
    expect(reads).toHaveBeenCalledTimes(1)
    reads.mockRestore()
  })
})
