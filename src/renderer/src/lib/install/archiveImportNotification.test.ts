import { beforeAll, afterAll, describe, expect, it } from 'vitest'
import { i18n } from '@/lib/i18n'
import { archiveImportNotification } from './archiveImportNotification'

beforeAll(async () => {
  await i18n.run()
})
afterAll(() => {
  i18n.stop()
})

describe('archive import notifications', () => {
  it('only claims additions that the backend actually made', () => {
    expect(
      archiveImportNotification({ files: [], addedCount: 1, existingCount: 0, restoredCount: 0 })
    ).toEqual({ title: 'SYSTEM: archive_extracted', description: '1 file added to catalog.' })
  })

  it('reports an entirely duplicate import without another success claim', () => {
    expect(
      archiveImportNotification({ files: [], addedCount: 0, existingCount: 2, restoredCount: 0 })
    ).toEqual({
      title: 'SYSTEM: already_in_catalog',
      description: '2 files already in catalog. Nothing added.'
    })
  })

  it('distinguishes existing content from new content in a mixed import', () => {
    expect(
      archiveImportNotification({ files: [], addedCount: 1, existingCount: 2, restoredCount: 0 })
        .description
    ).toBe('1 file added to catalog. 2 files already in catalog.')
  })

  it('reports restored files separately from new catalogue entries', () => {
    expect(
      archiveImportNotification({ files: [], addedCount: 0, existingCount: 0, restoredCount: 1 })
    ).toEqual({ title: 'SYSTEM: file_restored', description: '1 file restored.' })
  })

  it('does not claim additions when an older response omits counts', () => {
    expect(
      archiveImportNotification({ files: [{ id: 1 }, { id: 1 }, { id: 2 }] }).description
    ).toBe('2 files ready in catalog.')
  })

  it('does not claim additions for an empty selection', () => {
    expect(
      archiveImportNotification({ files: [], addedCount: 0, existingCount: 0, restoredCount: 0 })
        .description
    ).toBe('No files added.')
  })
})
