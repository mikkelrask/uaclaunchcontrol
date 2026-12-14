import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import fs from 'fs-extra'
import os from 'os'
import path from 'path'
import type { IModFile } from '@shared/schema'

vi.mock('electron', () => ({ BrowserWindow: { getAllWindows: () => [] } }))
vi.mock('./mod-catalog', () => ({ getModFileCatalog: vi.fn() }))

const fixtureHome = fs.mkdtempSync(path.join(os.tmpdir(), 'uac-protocol-loading-'))
let storage: typeof import('../storage')
let catalog: typeof import('./mod-catalog')
let protocolsDirectory: string
const managedFile: IModFile = {
  id: 1,
  fileName: 'gameplay.pk3',
  filePath: 'files/gameplay.pk3',
  hashValue: 'gameplay-hash',
  name: 'Catalogue name',
  url: 'https://example.com/mod',
  version: '2'
}

beforeAll(async () => {
  vi.stubEnv('HOME', fixtureHome)
  vi.stubEnv('USERPROFILE', fixtureHome)
  storage = await import('../storage')
  catalog = await import('./mod-catalog')
  storage.initStorage()
  protocolsDirectory = (await storage.getSettings()).modsDirectory!
})

beforeEach(async () => {
  await fs.emptyDir(protocolsDirectory)
  vi.mocked(catalog.getModFileCatalog).mockReset().mockResolvedValue([managedFile])
})

afterAll(async () => {
  storage.stopWadWatcher()
  vi.unstubAllEnvs()
  await fs.remove(fixtureHome)
})

describe('protocol catalogue snapshots', () => {
  it('reads and resolves the catalogue once for a list while preserving protocol metadata', async () => {
    for (const id of ['one', 'two', 'three']) {
      await fs.outputJSON(path.join(protocolsDirectory, `${id}.json`), {
        id,
        files: [{ ...managedFile, name: 'Protocol name', version: '', filePath: 'old-path' }]
      })
    }
    const protocols = await storage.getProtocols()
    expect(protocols).toHaveLength(3)
    expect(catalog.getModFileCatalog).toHaveBeenCalledTimes(1)
    for (const protocol of protocols) {
      expect(protocol.files).toEqual([
        { ...managedFile, name: 'Protocol name', storage: undefined, availability: undefined }
      ])
    }

    vi.mocked(catalog.getModFileCatalog).mockResolvedValue([{ ...managedFile, version: '3' }])
    expect((await storage.getProtocols())[0].files?.[0].version).toBe('3')
    expect(catalog.getModFileCatalog).toHaveBeenCalledTimes(2)
  })

  it('does not read the catalogue for empty or legacy protocols without files', async () => {
    await fs.outputJSON(path.join(protocolsDirectory, 'empty.json'), { id: 'empty', files: [] })
    await fs.outputJSON(path.join(protocolsDirectory, 'legacy.json'), { id: 'legacy' })
    const protocols = await storage.getProtocols()
    expect(protocols.map((protocol) => protocol.files)).toEqual([[], []])
    expect(catalog.getModFileCatalog).not.toHaveBeenCalled()
  })

  it('keeps protocols readable and linked files unavailable when the catalogue cannot load', async () => {
    const linked = {
      ...managedFile,
      storage: { libraryId: 'missing-library', relativePath: 'gameplay.pk3' }
    }
    await fs.outputJSON(path.join(protocolsDirectory, 'linked.json'), {
      id: 'linked',
      files: [linked]
    })
    vi.mocked(catalog.getModFileCatalog).mockRejectedValue(new Error('Cannot read catalogue'))
    const protocols = await storage.getProtocols()
    expect(protocols[0].files).toEqual([{ ...linked, filePath: '', availability: 'offline' }])
  })
})
