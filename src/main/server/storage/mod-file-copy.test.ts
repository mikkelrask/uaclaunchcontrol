import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import crypto from 'crypto'
import fs from 'fs-extra'
import os from 'os'
import path from 'path'
import type { IModFile, IProtocol } from '@shared/schema'

vi.mock('electron', () => ({ BrowserWindow: { getAllWindows: () => [] } }))
const fixtureHome = fs.mkdtempSync(path.join(os.tmpdir(), 'uac-copy-names-'))
const catalogPath = path.join(fixtureHome, '.config/uac/modFileCatalogue.json')
let storage: typeof import('../storage')
let directory: string
let filesDirectory: string
const md5 = (content: string): string => crypto.createHash('md5').update(content).digest('hex')
type ImportKind = 'direct' | 'archive'
async function source(
  fileName: string,
  content: string
): Promise<{ root: string; filePath: string }> {
  const root = await fs.mkdtemp(path.join(directory, 'source-'))
  const filePath = path.join(root, fileName)
  await fs.writeFile(filePath, content)
  return { root, filePath }
}
async function add(kind: ImportKind, fileName: string, content: string): Promise<IModFile> {
  const input = await source(fileName, content)
  if (kind === 'direct')
    return (await storage.addModFileToCatalog({ filePath: input.filePath })).file
  return (
    await storage.importArchiveFiles(input.root, [
      { tempPath: input.filePath, name: fileName, sidecarOnly: false, loadOrder: {} }
    ])
  )[0]
}
async function bytes(file: IModFile): Promise<string> {
  return fs.readFile(await storage.resolveModFilePath(file.filePath!), 'utf8')
}

beforeAll(async () => {
  vi.stubEnv('HOME', fixtureHome)
  vi.stubEnv('USERPROFILE', fixtureHome)
  storage = await import('../storage')
  storage.initStorage()
})
beforeEach(async () => {
  directory = await fs.mkdtemp(path.join(fixtureHome, 'case-'))
  filesDirectory = path.join(directory, 'mods/files')
  await fs.ensureDir(filesDirectory)
  await storage.saveSettings({ modsDirectory: path.join(directory, 'mods') })
  await fs.writeJSON(catalogPath, [])
})
afterAll(async () => {
  storage.stopWadWatcher()
  vi.unstubAllEnvs()
  await fs.remove(fixtureHome)
})

describe.each<ImportKind>(['direct', 'archive'])('%s managed imports', (kind) => {
  it('keeps an unused original filename, including a suffix already present in the source', async () => {
    const plain = await add(kind, 'Original.pk3', 'plain content')
    const suffixedName = `User-supplied-${md5('already named')}.pk3`
    const suffixed = await add(kind, suffixedName, 'already named')
    expect(plain.fileName).toBe('Original.pk3')
    expect(suffixed.fileName).toBe(suffixedName)
    expect(await fs.readdir(filesDirectory)).toEqual(['Original.pk3', suffixedName])
    expect(await bytes(plain)).toBe('plain content')
  })
  it('adds a hash only when the original name belongs to different content', async () => {
    const first = await add(kind, 'Version.pk3', 'version one')
    const second = await add(kind, 'Version.pk3', 'version two')
    expect(first.fileName).toBe('Version.pk3')
    expect(second.fileName).toBe(`Version-${md5('version two')}.pk3`)
    expect(await bytes(first)).toBe('version one')
    expect(await bytes(second)).toBe('version two')
    expect((await storage.getModFileCatalog()).map((file) => file.filePath)).toEqual([
      first.filePath,
      second.filePath
    ])
  })
  it('reuses catalogued content even when the new source has a different filename', async () => {
    const first = await add(kind, 'Original.pk3', 'duplicate bytes')
    const second = await add(kind, 'Different.pk3', 'duplicate bytes')
    expect(second.id).toBe(first.id)
    expect(second.filePath).toBe(first.filePath)
    expect(await fs.readdir(filesDirectory)).toEqual(['Original.pk3'])
  })
  it('reuses an identical destination with legacy unhashed metadata without rewriting it', async () => {
    const existing = path.join(filesDirectory, 'Existing.pk3')
    await fs.writeFile(existing, 'identical bytes')
    await fs.utimes(existing, new Date('2020-01-01'), new Date('2020-01-01'))
    const before = await fs.stat(existing)
    await fs.writeJSON(catalogPath, [
      { id: 1, filePath: path.join('files', 'Existing.pk3'), name: 'Existing metadata' }
    ])
    const imported = await add(kind, 'Existing.pk3', 'identical bytes')
    expect(imported.fileName).toBe('Existing.pk3')
    expect((await fs.stat(existing)).mtimeMs).toBe(before.mtimeMs)
    expect(await fs.readdir(filesDirectory)).toEqual(['Existing.pk3'])
  })
  it('never overwrites a conflicting hash-suffixed file', async () => {
    await fs.writeFile(path.join(filesDirectory, 'Blocked.pk3'), 'older bytes')
    const hashedName = `Blocked-${md5('incoming bytes')}.pk3`
    await fs.writeFile(
      path.join(filesDirectory, hashedName),
      'different bytes despite the filename'
    )
    const imported = await add(kind, 'Blocked.pk3', 'incoming bytes')
    expect(imported.fileName).toBe(`Blocked-${md5('incoming bytes')}-2.pk3`)
    expect(await fs.readFile(path.join(filesDirectory, hashedName), 'utf8')).toBe(
      'different bytes despite the filename'
    )
    expect(await fs.readFile(path.join(filesDirectory, 'Blocked.pk3'), 'utf8')).toBe('older bytes')
    expect(await bytes(imported)).toBe('incoming bytes')
  })
  it('reuses a matching hash-suffixed destination when the plain name is occupied', async () => {
    await fs.writeFile(path.join(filesDirectory, 'Blocked.pk3'), 'older bytes')
    const hashedName = `Blocked-${md5('incoming bytes')}.pk3`
    await fs.writeFile(path.join(filesDirectory, hashedName), 'incoming bytes')
    const before = await fs.stat(path.join(filesDirectory, hashedName))
    const imported = await add(kind, 'Blocked.pk3', 'incoming bytes')
    expect(imported.fileName).toBe(hashedName)
    expect((await fs.stat(path.join(filesDirectory, hashedName))).mtimeMs).toBe(before.mtimeMs)
    expect(await fs.readdir(filesDirectory)).toHaveLength(2)
  })
  it('reserves missing catalogue paths so another version cannot take over an old protocol', async () => {
    const old = await add(kind, 'Pinned.pk3', 'pinned version')
    await storage.saveProtocol({ id: 'pinned', title: 'Pinned', files: [old] } as IProtocol & {
      files: IModFile[]
    })
    const protocolPath = path.join(directory, 'mods/pinned.json')
    const saved = await fs.readFile(protocolPath, 'utf8')
    await fs.remove(path.join(filesDirectory, 'Pinned.pk3'))
    const added = await add(kind, 'Pinned.pk3', 'new version')
    expect(added.fileName).toBe(`Pinned-${md5('new version')}.pk3`)
    expect(await fs.pathExists(path.join(filesDirectory, 'Pinned.pk3'))).toBe(false)
    expect(await fs.readFile(protocolPath, 'utf8')).toBe(saved)
    expect((await storage.getProtocol('pinned')).files[0].filePath).toBe(old.filePath)
    expect(await bytes(added)).toBe('new version')
  })
  it('leaves legacy filenames and catalogue references unchanged when their content is reused', async () => {
    const name = `Legacy-${md5('legacy bytes')}.pk3`
    await fs.writeFile(path.join(filesDirectory, name), 'legacy bytes')
    const legacy = (await storage.addModFileToCatalog({ filePath: path.join('files', name) })).file
    const before = await fs.stat(path.join(filesDirectory, name))
    const imported = await add(kind, 'Legacy.pk3', 'legacy bytes')
    await add(kind, 'Unrelated.pk3', 'unrelated bytes')
    expect(imported.id).toBe(legacy.id)
    expect(imported.filePath).toBe(path.join('files', name))
    expect((await fs.stat(path.join(filesDirectory, name))).mtimeMs).toBe(before.mtimeMs)
    expect(await fs.pathExists(path.join(filesDirectory, 'Legacy.pk3'))).toBe(false)
    expect(await fs.readdir(filesDirectory)).toEqual([name, 'Unrelated.pk3'])
  })
})

it.each<ImportKind>(['direct', 'archive'])(
  'handles filename collisions across %s and the other import path',
  async (firstKind) => {
    const first = await add(firstKind, 'Shared.pk3', 'first path bytes')
    const second = await add(
      firstKind === 'direct' ? 'archive' : 'direct',
      'Shared.pk3',
      'second path bytes'
    )
    expect(first.fileName).toBe('Shared.pk3')
    expect(second.fileName).toBe(`Shared-${md5('second path bytes')}.pk3`)
    expect(await bytes(first)).toBe('first path bytes')
    expect(await bytes(second)).toBe('second path bytes')
  }
)

it('keeps distinct same-named archive entries and resolves their dependency order by hash', async () => {
  const extracted = await fs.mkdtemp(path.join(directory, 'archive-'))
  const first = path.join(extracted, 'one/Mod.pk3')
  const second = path.join(extracted, 'two/Mod.pk3')
  await fs.outputFile(first, 'first archive bytes')
  await fs.outputFile(second, 'second archive bytes')
  const order = { [first]: 1, [second]: 2 }
  const files = await storage.importArchiveFiles(
    extracted,
    [first, second].map((tempPath) => ({
      tempPath,
      name: path.basename(path.dirname(tempPath)),
      sidecarOnly: false,
      loadOrder: order
    }))
  )
  expect(files.map((file) => file.fileName)).toEqual([
    'Mod.pk3',
    `Mod-${md5('second archive bytes')}.pk3`
  ])
  expect(files[0].loadOrder).toEqual({
    [md5('first archive bytes')]: 1,
    [md5('second archive bytes')]: 2
  })
  expect(await bytes(files[0])).toBe('first archive bytes')
  expect(await bytes(files[1])).toBe('second archive bytes')
})

it('copies identical content once within one archive batch, even under different names', async () => {
  const extracted = await fs.mkdtemp(path.join(directory, 'archive-'))
  const first = path.join(extracted, 'One.pk3')
  const second = path.join(extracted, 'Two.pk3')
  await fs.writeFile(first, 'duplicate archive bytes')
  await fs.writeFile(second, 'duplicate archive bytes')
  const result = await storage.importArchiveFilesWithCleanup(
    extracted,
    [first, second].map((tempPath) => ({
      tempPath,
      name: path.basename(tempPath),
      sidecarOnly: false,
      loadOrder: {}
    }))
  )
  const files = result.files
  expect(files[0].id).toBe(files[1].id)
  expect(result).toMatchObject({ addedCount: 1, existingCount: 0, restoredCount: 0 })
  expect(await fs.readdir(filesDirectory)).toEqual(['One.pk3'])
  expect(await storage.getModFileCatalog()).toHaveLength(1)
})

it('reports duplicate archive imports without claiming another catalogue addition', async () => {
  const importCopy = async () => {
    const input = await source('mod.pk3', 'same downloaded mod bytes')
    return storage.importArchiveFilesWithCleanup(input.root, [
      { tempPath: input.filePath, name: 'Mod', sidecarOnly: false, loadOrder: {} }
    ])
  }
  const first = await importCopy()
  const second = await importCopy()
  expect(await storage.getModFileCatalog()).toHaveLength(1)
  expect(second.files[0].id).toBe(first.files[0].id)
  expect(first).toMatchObject({ addedCount: 1, existingCount: 0, restoredCount: 0 })
  expect(second).toMatchObject({ addedCount: 0, existingCount: 1, restoredCount: 0 })
})

it('counts new and existing content once in a mixed archive', async () => {
  const existing = await add('direct', 'Known.pk3', 'known bytes')
  const extracted = await fs.mkdtemp(path.join(directory, 'mixed-'))
  const names = ['Known.pk3', 'Known again.pk3', 'New.pk3', 'New again.pk3']
  for (const [index, name] of names.entries())
    await fs.writeFile(path.join(extracted, name), index < 2 ? 'known bytes' : 'new bytes')
  const result = await storage.importArchiveFilesWithCleanup(
    extracted,
    names.map((name) => ({
      tempPath: path.join(extracted, name),
      name,
      sidecarOnly: false,
      loadOrder: {}
    }))
  )
  expect(result).toMatchObject({ addedCount: 1, existingCount: 1, restoredCount: 0 })
  expect(result.files.map((file) => file.id)).toEqual([
    existing.id,
    existing.id,
    result.files[2].id,
    result.files[2].id
  ])
  expect(await storage.getModFileCatalog()).toHaveLength(2)
})

it('reports one addition when identical archive imports finish concurrently', async () => {
  const inputs = await Promise.all(
    ['One.pk3', 'Two.pk3'].map((name) => source(name, 'same mod bytes'))
  )
  const results = await Promise.all(
    inputs.map((input) =>
      storage.importArchiveFilesWithCleanup(input.root, [
        { tempPath: input.filePath, name: 'Mod', sidecarOnly: false, loadOrder: {} }
      ])
    )
  )
  expect(results.map((result) => result.addedCount).sort()).toEqual([0, 1])
  expect(results.map((result) => result.existingCount).sort()).toEqual([0, 1])
  expect(await storage.getModFileCatalog()).toHaveLength(1)
})

it('preserves every version during concurrent direct and archive imports with the same filename', async () => {
  const files = await Promise.all(
    Array.from({ length: 8 }, (_, index) =>
      add(index % 2 ? 'archive' : 'direct', 'Concurrent.pk3', `concurrent content ${index}`)
    )
  )
  expect(files.filter((file) => file.fileName === 'Concurrent.pk3')).toHaveLength(1)
  expect(new Set(files.map((file) => file.filePath)).size).toBe(8)
  for (const [index, file] of files.entries())
    expect(await bytes(file)).toBe(`concurrent content ${index}`)
  expect(await storage.getModFileCatalog()).toHaveLength(8)
})
