import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import fs from 'fs-extra'
import os from 'node:os'
import path from 'node:path'
import AdmZip from 'adm-zip'

const trashItem = vi.hoisted(() => vi.fn())
vi.mock('electron', () => ({ BrowserWindow: { getAllWindows: () => [] }, shell: { trashItem } }))
const fixture = fs.mkdtempSync(path.join(os.tmpdir(), 'uac-import-cleanup-'))
let storage: typeof import('../storage')
let directory: string
let mods: string
const config = path.join(fixture, '.config/uac')

beforeAll(async () => {
  vi.stubEnv('HOME', fixture)
  vi.stubEnv('USERPROFILE', fixture)
  storage = await import('../storage')
  storage.initStorage()
})
beforeEach(async () => {
  directory = await fs.mkdtemp(path.join(fixture, 'case-'))
  mods = path.join(directory, 'mods')
  await fs.ensureDir(path.join(mods, 'files'))
  await storage.saveSettings({ modsDirectory: mods })
  await fs.writeJSON(path.join(config, 'modFileCatalogue.json'), [])
  await fs.writeJSON(path.join(config, 'localLibraries.json'), [])
  trashItem.mockReset().mockImplementation(async (source: string) => {
    await fs.move(source, path.join(directory, 'system-bin', path.basename(source)))
  })
})
afterAll(async () => {
  storage.stopWadWatcher()
  vi.unstubAllEnvs()
  await fs.remove(fixture)
})
async function source(name = 'source.pk3', content = 'mod bytes'): Promise<string> {
  const file = path.join(directory, name)
  await fs.writeFile(file, content)
  return file
}
async function scanArchive(entries: Record<string, string>) {
  const filePath = path.join(directory, 'source.zip')
  const zip = new AdmZip()
  for (const [name, content] of Object.entries(entries)) zip.addFile(name, Buffer.from(content))
  zip.writeZip(filePath)
  const scan = await storage.scanArchiveFile(filePath)
  const files = scan.supported.map((file) => ({
    tempPath: file.tempPath,
    name: file.name,
    sidecarOnly: false,
    loadOrder: {}
  }))
  return { filePath, scan, files }
}

describe('source cleanup after managed import', () => {
  it('keeps the original by default, even with the default preference enabled', async () => {
    await storage.saveSettings({ trashOriginalsByDefault: true })
    const original = await source()
    await storage.addModFileToCatalog({ filePath: original })
    expect(await fs.pathExists(original)).toBe(true)
    expect(trashItem).not.toHaveBeenCalled()
  })
  it('uses the system bin only after the managed copy and catalogue are saved', async () => {
    const original = await source()
    trashItem.mockImplementationOnce(async (file: string) => {
      expect((await storage.getModFileCatalog()).length).toBe(1)
      expect(await fs.readFile(path.join(mods, 'files/source.pk3'), 'utf8')).toBe('mod bytes')
      await fs.move(file, path.join(directory, 'system-bin/source.pk3'))
    })
    const result = await storage.addModFileToCatalog({ filePath: original }, true)
    expect(result.sourceCleanup).toEqual({ outcome: 'trashed' })
    expect(trashItem).toHaveBeenCalledWith(original)
    expect(await fs.readFile(path.join(directory, 'system-bin/source.pk3'), 'utf8')).toBe(
      'mod bytes'
    )
    expect((await storage.getModFileCatalog())[0]).not.toHaveProperty('sourceCleanup')
  })
  it('keeps duplicate sources when no new copy was made', async () => {
    const original = await source()
    await storage.addModFileToCatalog({ filePath: original })
    const duplicate = await source('duplicate.pk3')
    const result = await storage.addModFileToCatalog({ filePath: duplicate }, true)
    expect(result.sourceCleanup?.reason).toBe('not-copied')
    expect(await fs.pathExists(duplicate)).toBe(true)
    expect(trashItem).not.toHaveBeenCalled()
  })
  it('never bins linked-library sources, even through the ordinary copy importer', async () => {
    const root = path.join(directory, 'library')
    await fs.ensureDir(root)
    const original = path.join(root, 'linked.pk3')
    await fs.writeFile(original, 'linked bytes')
    await fs.writeJSON(path.join(config, 'localLibraries.json'), [
      { id: 'library', name: 'Library', rootPath: root, includeSubfolders: true }
    ])
    const result = await storage.addModFileToCatalog({ filePath: original }, true)
    expect(result.sourceCleanup?.reason).toBe('protected')
    expect(await fs.readFile(original, 'utf8')).toBe('linked bytes')
    expect(trashItem).not.toHaveBeenCalled()
  })
  it('keeps files already inside the managed directory', async () => {
    const original = path.join(mods, 'files/managed.pk3')
    await fs.writeFile(original, 'managed bytes')
    const result = await storage.addModFileToCatalog({ filePath: original }, true)
    expect(result.sourceCleanup?.reason).toBe('protected')
    expect(await fs.pathExists(original)).toBe(true)
    expect(trashItem).not.toHaveBeenCalled()
  })
  it('keeps symlink sources and their targets', async () => {
    const target = await source('target.pk3')
    const link = path.join(directory, 'link.pk3')
    await fs.symlink(target, link)
    await storage.addModFileToCatalog({ filePath: link }, true)
    expect(await fs.pathExists(target)).toBe(true)
    expect((await fs.lstat(link)).isSymbolicLink()).toBe(true)
    expect(trashItem).not.toHaveBeenCalled()
  })
  it('keeps the original when catalogue persistence fails', async () => {
    const original = await source()
    const failure = vi.spyOn(fs, 'rename').mockRejectedValueOnce(new Error('Read-only catalogue'))
    try {
      await expect(storage.addModFileToCatalog({ filePath: original }, true)).rejects.toThrow()
    } finally {
      failure.mockRestore()
    }
    expect(await fs.pathExists(original)).toBe(true)
    expect(trashItem).not.toHaveBeenCalled()
  })
  it('reports bin failure without losing the successful import or original', async () => {
    const original = await source()
    trashItem.mockRejectedValueOnce(new Error('Bin unavailable'))
    const result = await storage.addModFileToCatalog({ filePath: original }, true)
    expect(result.sourceCleanup?.outcome).toBe('failed')
    expect(await fs.pathExists(original)).toBe(true)
    expect((await storage.getModFileCatalog()).map((file) => file.id)).toContain(result.file.id)
  })
  it('keeps sources if the copy does not match the recorded hash', async () => {
    const original = await source()
    const result = await storage.addModFileToCatalog(
      { filePath: original, hashValue: '0'.repeat(32) },
      true
    )
    expect(result.sourceCleanup?.reason).toBe('unverified')
    expect(await fs.pathExists(original)).toBe(true)
    expect(trashItem).not.toHaveBeenCalled()
  })
})

describe('archive source cleanup', () => {
  it('bins a fully imported archive using server-recorded scan provenance', async () => {
    const { filePath, scan, files } = await scanArchive({ 'one.wad': 'one', 'two.pk3': 'two' })
    const result = await storage.importArchiveFilesWithCleanup(scan.tempDir, files, true)
    expect(result.files).toHaveLength(2)
    expect(result.sourceCleanup?.outcome).toBe('trashed')
    expect(trashItem).toHaveBeenCalledWith(filePath)
    expect(await fs.pathExists(path.join(directory, 'system-bin/source.zip'))).toBe(true)
  })
  it.each(['readme.txt', 'artwork.png', 'launch.bat', 'launch.cmd'])(
    'bins an archive with %s once all supported files are imported',
    async (extra) => {
      const { filePath, scan, files } = await scanArchive({
        'one.wad': 'one',
        'two.pk3': 'two',
        [extra]: 'gzdoom.exe -file one.wad two.pk3'
      })
      const result = await storage.importArchiveFilesWithCleanup(scan.tempDir, files, true)
      expect(result.files).toHaveLength(2)
      expect(result.sourceCleanup?.outcome).toBe('trashed')
      expect(trashItem).toHaveBeenCalledWith(filePath)
      const binned = new AdmZip(path.join(directory, 'system-bin/source.zip'))
      expect(binned.getEntry(extra)).not.toBeNull()
    }
  )
  it.each([false, true])(
    'keeps archives when a supported file is left unselected (unsupported files: %s)',
    async (unsupported) => {
      const entries: Record<string, string> = { 'one.wad': 'one', 'two.pk3': 'two' }
      if (unsupported) entries['readme.txt'] = 'keep these instructions'
      const { filePath, scan, files } = await scanArchive(entries)
      const result = await storage.importArchiveFilesWithCleanup(
        scan.tempDir,
        files.slice(0, 1),
        true
      )
      expect(result.sourceCleanup?.reason).toBe('partial-import')
      expect(await fs.pathExists(filePath)).toBe(true)
      expect(trashItem).not.toHaveBeenCalled()
    }
  )
  it('keeps archives with no supported mod files', async () => {
    const { filePath, scan, files } = await scanArchive({ 'readme.txt': 'instructions' })
    const result = await storage.importArchiveFilesWithCleanup(scan.tempDir, files, true)
    expect(result.files).toEqual([])
    expect(result.sourceCleanup?.reason).toBe('partial-import')
    expect(await fs.pathExists(filePath)).toBe(true)
    expect(trashItem).not.toHaveBeenCalled()
  })
  it('keeps an archive changed after scanning', async () => {
    const { filePath, scan, files } = await scanArchive({ 'one.wad': 'one' })
    await fs.appendFile(filePath, 'new contents')
    const result = await storage.importArchiveFilesWithCleanup(scan.tempDir, files, true)
    expect(result.sourceCleanup?.reason).toBe('source-changed')
    expect(await fs.pathExists(filePath)).toBe(true)
    expect(trashItem).not.toHaveBeenCalled()
  })
  it('keeps the archive if importing an extracted file fails', async () => {
    const { filePath, scan, files } = await scanArchive({ 'one.wad': 'one' })
    await fs.remove(files[0].tempPath)
    await expect(storage.importArchiveFilesWithCleanup(scan.tempDir, files, true)).rejects.toThrow()
    expect(await fs.pathExists(filePath)).toBe(true)
    expect(trashItem).not.toHaveBeenCalled()
  })
})
