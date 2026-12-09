import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest'
import crypto from 'node:crypto'
import fs from 'fs-extra'
import os from 'os'
import path from 'path'

// The storage barrel also imports WAD notifications. Keep that Electron
// boundary out of these Node filesystem tests (and its binary installer).
vi.mock('electron', () => ({ BrowserWindow: { getAllWindows: () => [] } }))

// The catalogue resolves its directories once, at import time, from the home
// directory — so this file builds a throwaway home, points HOME at it, and only
// then pulls the storage modules in (see beforeAll). Everything runs on real
// files, so hashing, copying and deletion are exercised end to end.
const HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'uac-catalog-'))
const MODS_DIR = path.join(HOME, '.config', 'uac', 'mods')
const FILES_DIR = path.join(MODS_DIR, 'files')

// Dynamic import is required: paths.ts resolves CONFIG_DIR from os.homedir()
// at module-load time, so HOME must be redirected before the modules load.
type Storage = typeof import('../storage')
let storage: Storage

const md5 = (content: string): string => crypto.createHash('md5').update(content).digest('hex')

/** Write a file outside the mods dir, like a drop from ~/Downloads. */
async function writeSource(name: string, content: string): Promise<string> {
  const sourcePath = path.join(HOME, name)
  await fs.writeFile(sourcePath, content)
  return sourcePath
}

const storedFiles = (): Promise<string[]> => fs.readdir(FILES_DIR)

beforeAll(async () => {
  vi.stubEnv('HOME', HOME)
  vi.stubEnv('USERPROFILE', HOME)
  storage = await import('../storage')
  storage.initStorage()
})

afterAll(() => vi.unstubAllEnvs())

describe('addModFileToCatalog', () => {
  it('copies a new file into the mods dir with its original filename', async () => {
    const content = 'fresh content'
    const { file, existing } = await storage.addModFileToCatalog({
      name: 'Fresh',
      filePath: await writeSource('Fresh.pk3', content),
      fileType: 'PK3',
      fileName: 'Fresh.pk3'
    })

    expect(existing).toBe(false)
    expect(file.hashValue).toBe(md5(content))
    expect(file.filePath).toBe(path.join('files', 'Fresh.pk3'))
    expect(await fs.pathExists(path.join(MODS_DIR, file.filePath!))).toBe(true)
  })

  it('reuses the existing entry — and copies nothing — for content already catalogued', async () => {
    const content = 'duplicate content'
    const first = await storage.addModFileToCatalog({
      name: 'Dup one',
      filePath: await writeSource('DupOne.pk3', content),
      fileType: 'PK3'
    })
    const second = await storage.addModFileToCatalog({
      name: 'Dup two',
      filePath: await writeSource('DupTwo.pk3', content),
      fileType: 'PK3'
    })

    expect(second.existing).toBe(true)
    expect(second.file.id).toBe(first.file.id)
    expect(
      (await storage.getModFileCatalog()).filter((f) => f.hashValue === md5(content))
    ).toHaveLength(1)
    expect(await storedFiles()).toContain('DupOne.pk3')
    expect(await storedFiles()).not.toContain('DupTwo.pk3')
  })

  it('does not stack a second hash suffix onto an already suffixed file', async () => {
    const content = 'pre-suffixed content'
    const hash = md5(content)
    await fs.ensureDir(FILES_DIR)
    const source = path.join(FILES_DIR, `Pre-Suffixed-${hash}.pk3`)
    await fs.writeFile(source, content)

    const { file, existing } = await storage.addModFileToCatalog({
      name: 'Pre-suffixed',
      filePath: source,
      fileType: 'PK3'
    })

    expect(existing).toBe(false)
    expect(file.filePath).toBe(path.join('files', `Pre-Suffixed-${hash}.pk3`))
    expect(await storedFiles()).not.toContain(`Pre-Suffixed-${hash}-${hash}.pk3`)
    expect(await fs.readFile(path.join(MODS_DIR, file.filePath!), 'utf-8')).toBe(content)
  })
})

describe('deleteModFileFromCatalog', () => {
  it('deletes the catalogued file from disk when asked to', async () => {
    const { file } = await storage.addModFileToCatalog({
      name: 'Doomed',
      filePath: await writeSource('Doomed.pk3', 'doomed content'),
      fileType: 'PK3'
    })
    const onDisk = path.join(MODS_DIR, file.filePath!)
    expect(await fs.pathExists(onDisk)).toBe(true)

    const result = await storage.deleteModFileFromCatalog(file.id, true)

    expect(result.fileOutcome).toBe('deleted')
    expect(result.filePath).toBe(onDisk)
    expect(await fs.pathExists(onDisk)).toBe(false)
    expect((await storage.getModFileCatalog()).some((f) => f.id === file.id)).toBe(false)
  })

  it('leaves the file on disk unless a disk deletion was asked for', async () => {
    const { file } = await storage.addModFileToCatalog({
      name: 'Kept',
      filePath: await writeSource('Kept.pk3', 'kept content'),
      fileType: 'PK3'
    })
    const onDisk = path.join(MODS_DIR, file.filePath!)

    const result = await storage.deleteModFileFromCatalog(file.id, false)

    expect(result.fileOutcome).toBe('not-requested')
    expect(await fs.pathExists(onDisk)).toBe(true)
    expect((await storage.getModFileCatalog()).some((f) => f.id === file.id)).toBe(false)
  })

  it('reports a file that is already gone instead of failing', async () => {
    const { file } = await storage.addModFileToCatalog({
      name: 'Vanished',
      filePath: await writeSource('Vanished.pk3', 'vanished content'),
      fileType: 'PK3'
    })
    await fs.remove(path.join(MODS_DIR, file.filePath!))

    const result = await storage.deleteModFileFromCatalog(file.id, true)

    expect(result.fileOutcome).toBe('already-absent')
    expect((await storage.getModFileCatalog()).some((f) => f.id === file.id)).toBe(false)
  })
})

describe('deleteModFilesFromCatalog', () => {
  async function addFile(name: string) {
    return (
      await storage.addModFileToCatalog({
        name,
        filePath: await writeSource(`${name}.pk3`, name),
        fileType: 'PK3'
      })
    ).file
  }

  it('defaults to catalogue removal, deduplicates IDs and leaves unselected dependencies intact', async () => {
    const first = await addFile('bulk-default-first')
    const second = await addFile('bulk-default-second')
    const dependency = await addFile('bulk-unselected-dependency')
    await storage.updateModFileInCatalog(first.id, {
      loadOrder: { [dependency.hashValue!]: 1, [first.hashValue!]: 2 }
    })

    const result = await storage.deleteModFilesFromCatalog([first.id, second.id, first.id, 123])

    expect(result).toEqual({
      results: [
        { fileId: first.id, fileOutcome: 'not-requested' },
        { fileId: second.id, fileOutcome: 'not-requested' }
      ],
      missingFileIds: [123]
    })
    const catalog = await storage.getModFileCatalog()
    expect(catalog.some((file) => file.id === first.id || file.id === second.id)).toBe(false)
    expect(catalog.some((file) => file.id === dependency.id)).toBe(true)
    for (const file of [first, second, dependency]) {
      expect(await fs.pathExists(path.join(MODS_DIR, file.filePath!))).toBe(true)
    }
  })

  it('deletes managed files but protects every linked original, including orphaned library entries', async () => {
    const managed = await addFile('bulk-managed')
    const linkedPath = await writeSource('bulk-linked.wad', 'linked original')
    const catalogPath = path.join(HOME, '.config/uac/modFileCatalogue.json')
    const catalog = await fs.readJSON(catalogPath)
    const linked = {
      id: 9876,
      name: 'Linked',
      filePath: linkedPath,
      storage: { libraryId: 'unlinked-library', relativePath: 'bulk-linked.wad' }
    }
    await fs.writeJSON(catalogPath, [...catalog, linked])

    const result = await storage.deleteModFilesFromCatalog([managed.id, linked.id], true)

    expect(result.results.map((entry) => entry.fileOutcome)).toEqual(['deleted', 'not-requested'])
    expect(await fs.pathExists(path.join(MODS_DIR, managed.filePath!))).toBe(false)
    expect(await fs.readFile(linkedPath, 'utf8')).toBe('linked original')
    expect((await storage.getModFileCatalog()).some((file) => file.id === linked.id)).toBe(false)
  })

  it('continues after a disk failure and reports already absent files', async () => {
    const locked = await addFile('bulk-locked')
    const missing = await addFile('bulk-missing')
    const removed = await addFile('bulk-removed')
    await fs.remove(path.join(MODS_DIR, missing.filePath!))
    const remove = fs.remove.bind(fs)
    const failure = vi.spyOn(fs, 'remove').mockImplementation(async (filePath) => {
      if (filePath === path.join(MODS_DIR, locked.filePath!)) throw new Error('File is locked')
      return remove(filePath)
    })
    try {
      const result = await storage.deleteModFilesFromCatalog(
        [locked.id, missing.id, removed.id],
        true
      )
      expect(result.results.map((entry) => entry.fileOutcome)).toEqual([
        'failed',
        'already-absent',
        'deleted'
      ])
      expect(await fs.pathExists(path.join(MODS_DIR, locked.filePath!))).toBe(true)
      expect(await fs.pathExists(path.join(MODS_DIR, removed.filePath!))).toBe(false)
      expect(
        (await storage.getModFileCatalog()).some((file) =>
          [locked.id, missing.id, removed.id].includes(file.id)
        )
      ).toBe(false)
    } finally {
      failure.mockRestore()
    }
  })

  it('serializes overlapping batches without losing unrelated imports', async () => {
    const first = await addFile('bulk-concurrent-first')
    const second = await addFile('bulk-concurrent-second')
    const [one, two, added] = await Promise.all([
      storage.deleteModFilesFromCatalog([first.id]),
      storage.deleteModFilesFromCatalog([first.id, second.id]),
      addFile('bulk-concurrent-survivor')
    ])
    expect(one.results).toHaveLength(1)
    expect(two.missingFileIds).toEqual([first.id])
    expect((await storage.getModFileCatalog()).some((file) => file.id === added.id)).toBe(true)
  })
})
