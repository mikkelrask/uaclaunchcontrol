import { describe, expect, it } from 'vitest'
import type { IModFile } from './schema'
import {
  appendProtocolFiles,
  hydrateMissingProtocolFiles,
  modFileSelectionSchema,
  resolveModFileSelection
} from './mod-file-selection'

const base: IModFile = {
  id: 1,
  name: 'Base',
  fileName: 'base.pk3',
  filePath: 'files/base.pk3',
  hashValue: 'base',
  version: '2.0',
  category: 'gameplay',
  url: 'https://example.com/base',
  configTemplate: { configFile: 'base.cfg', md5Hash: 'config' }
}
const addon: IModFile = {
  id: 2,
  fileName: 'addon.ipk3',
  hashValue: 'addon',
  loadOrder: { addon: 2, base: 1 }
}
const patch: IModFile = {
  id: 3,
  fileName: 'patch.bex',
  hashValue: 'patch',
  sidecarOnly: true,
  loadOrder: { base: 1, patch: 2 }
}
const catalog = [base, addon, patch]

it('replaces stale linked storage when a missing protocol file is restored as managed', () => {
  const missing: IModFile = {
    id: 1,
    hashValue: 'same',
    filePath: '',
    storage: { kind: 'linked', libraryId: 'offline', relativePath: 'old.wad' },
    availability: 'offline',
    libraryName: 'Old root'
  }
  const [restored] = hydrateMissingProtocolFiles(
    [missing],
    [{ id: 1, hashValue: 'same', filePath: 'files/restored.wad' }]
  )
  expect(restored.filePath).toBe('files/restored.wad')
  expect(restored.storage).toBeUndefined()
  expect(restored.availability).toBeUndefined()
  expect(restored.libraryName).toBeUndefined()
})

describe('mod file selection', () => {
  it('hydrates a missing import in place without dropping config or download metadata', () => {
    const missing = { id: 99, hashValue: base.hashValue, name: 'Protocol label', filePath: '' }
    const current = [patch, missing]
    const hydrated = hydrateMissingProtocolFiles(current, [base])
    expect(hydrated[0]).toBe(patch)
    expect(hydrated[1]).toEqual({ ...base, name: 'Protocol label' })
    expect(appendProtocolFiles(hydrated, [base, addon])).toHaveLength(3)
    expect(missing.filePath).toBe('')
  })

  it('does not hydrate a different hash just because the filenames match', () => {
    const current = [
      { id: 99, hashValue: 'required-version', fileName: base.fileName, filePath: '' }
    ]
    expect(hydrateMissingProtocolFiles(current, [base])).toBe(current)
  })

  it('can locate legacy unhashed entries by filename', () => {
    const current = [{ id: 99, fileName: base.fileName, filePath: '' }]
    expect(hydrateMissingProtocolFiles(current, [base])[0].filePath).toBe(base.filePath)
  })
  it('expands configured order and shared dependencies once, preserving full metadata', () => {
    const result = resolveModFileSelection(catalog, [2, 3, 1, 2])
    expect(result.files.map((file) => file.id)).toEqual([1, 2, 3])
    expect(result.files[0]).toEqual({ ...base, fileType: 'PK3', isRequired: true })
    expect(result.files.map((file) => file.fileType)).toEqual(['PK3', 'PK3', 'DEH'])
    expect(result.missingFileIds).toEqual([])
    expect(result.missingDependencyHashes).toEqual([])
    expect(base).not.toHaveProperty('isRequired')
  })

  it('keeps selection order for independent files, including sidecars', () => {
    const result = resolveModFileSelection([base, { ...patch, loadOrder: {} }], [3, 1])
    expect(result.files.map((file) => file.id)).toEqual([3, 1])
  })

  it('keeps a selected file when its dependency metadata omits itself', () => {
    const result = resolveModFileSelection([base, { ...addon, loadOrder: { base: 1 } }], [2])
    expect(result.files.map((file) => file.id)).toEqual([1, 2])
  })

  it('reports stale selections and missing dependencies instead of silently losing them', () => {
    const result = resolveModFileSelection(
      [{ ...addon, loadOrder: { unknown: 1, addon: 2 } }],
      [999, 2, 999]
    )
    expect(result.missingFileIds).toEqual([999])
    expect(result.missingDependencyHashes).toEqual(['unknown'])
    expect(result.files.map((file) => file.id)).toEqual([2])
  })

  it('deduplicates content under different catalogue IDs', () => {
    const result = resolveModFileSelection([base, { ...base, id: 4 }], [1, 4])
    expect(result.files).toHaveLength(1)
  })

  it('appends without overwriting existing names, metadata, or load order', () => {
    const edited = { ...base, name: 'My title', isRequired: false }
    const current = [patch, edited]
    const result = appendProtocolFiles(current, [base, addon, patch])
    expect(result).toEqual([patch, edited, addon])
    expect(current).toEqual([patch, edited])
    expect(result[1]).toBe(edited)
  })

  it('uses paths for unhashed entries without merging different files', () => {
    const unhashed = { id: 4, filePath: 'files/local.wad' }
    expect(appendProtocolFiles([unhashed], [{ ...unhashed, id: 5 }])).toHaveLength(1)
    expect(appendProtocolFiles([unhashed], [{ id: 6, filePath: 'files/other.wad' }])).toHaveLength(
      2
    )
    expect(appendProtocolFiles([{ id: 7 }], [{ id: 8 }])).toHaveLength(2)
  })

  it.each([null, {}, { fileIds: [] }, { fileIds: ['1'] }, { fileIds: [1.5] }, { fileIds: [-1] }])(
    'rejects malformed selection requests: %j',
    (request) => expect(modFileSelectionSchema.safeParse(request).success).toBe(false)
  )
})
