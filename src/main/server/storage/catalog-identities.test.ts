import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import fs from 'fs-extra'
import os from 'os'
import path from 'path'
import { modFileSelectionSchema, resolveModFileSelection } from '@shared/mod-file-selection'

vi.mock('electron', () => ({ BrowserWindow: { getAllWindows: () => [] } }))
const fixtureHome = fs.mkdtempSync(path.join(os.tmpdir(), 'uac-catalog-identities-'))
let storage: typeof import('../storage')
beforeAll(async () => {
  vi.spyOn(Date, 'now').mockReturnValue(1796380000000)
  vi.stubEnv('HOME', fixtureHome)
  vi.stubEnv('USERPROFILE', fixtureHome)
  storage = await import('../storage')
  storage.initStorage()
})
afterAll(async () => {
  storage.stopWadWatcher()
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
  await fs.remove(fixtureHome)
})

it('can select a newly linked file when the existing catalogue contains legacy large IDs', async () => {
  const cataloguePath = path.join(fixtureHome, '.config/uac/modFileCatalogue.json')
  await fs.writeJSON(cataloguePath, [
    { id: 17803422670702504, name: 'Legacy', hashValue: 'legacy', filePath: 'files/legacy.pk3' }
  ])
  const libraryRoot = path.join(fixtureHome, 'library')
  await fs.outputFile(path.join(libraryRoot, 'weapons.pk3'), 'weapons content')
  await fs.outputFile(path.join(libraryRoot, 'maps.wad'), 'maps content')
  const started = await storage.startLibraryScan(libraryRoot, true)
  for (
    let attempt = 0;
    attempt < 400 && storage.getLibraryScan(started.id).status === 'scanning';
    attempt++
  )
    await new Promise((resolve) => setTimeout(resolve, 5))
  const [linked, maps] = await storage.importLibrarySelection(started.id, [
    'weapons.pk3',
    'maps.wad'
  ])
  expect(Number.isSafeInteger(linked.id)).toBe(true)
  expect(Number.isSafeInteger(maps.id)).toBe(true)
  expect(maps.id).not.toBe(linked.id)
  const request = modFileSelectionSchema.safeParse({ fileIds: [linked.id] })
  expect(request.success, `Selection endpoint rejects catalogue ID ${linked.id}`).toBe(true)
  if (!request.success) return
  const result = resolveModFileSelection(await storage.getModFileCatalog(), request.data.fileIds)
  expect(result.files.map((file) => file.hashValue)).toEqual([linked.hashValue])
})

it('accepts existing legacy numeric IDs without changing their identity', () => {
  const id = 17803422670702504
  const request = modFileSelectionSchema.safeParse({ fileIds: [id] })
  expect(request.success).toBe(true)
  if (!request.success) return
  const result = resolveModFileSelection([{ id, hashValue: 'legacy' }], request.data.fileIds)
  expect(result.files.map((file) => file.id)).toEqual([id])
})

it('allocates distinct safe IDs for managed and archive imports alongside legacy IDs', async () => {
  const source = path.join(fixtureHome, 'managed.pk3')
  await fs.writeFile(source, 'managed content')
  const managed = await storage.addModFileToCatalog({ filePath: source })
  expect(Number.isSafeInteger(managed.file.id)).toBe(true)
  const tempDir = path.join(fixtureHome, 'archive')
  await fs.outputFile(path.join(tempDir, 'first.pk3'), 'first archive content')
  await fs.outputFile(path.join(tempDir, 'second.pk3'), 'second archive content')
  const imported = await storage.importArchiveFiles(
    tempDir,
    ['first.pk3', 'second.pk3'].map((name) => ({
      tempPath: path.join(tempDir, name),
      name,
      sidecarOnly: false,
      loadOrder: {}
    }))
  )
  expect(imported.every((file) => Number.isSafeInteger(file.id))).toBe(true)
  const catalog = await storage.getModFileCatalog({ resolveLinked: false })
  expect(new Set(catalog.map((file) => file.id)).size).toBe(catalog.length)
  expect(catalog[0].id).toBe(17803422670702504)
})
