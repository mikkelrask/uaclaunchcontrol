import type { ArchiveImportResult } from '@shared/schema'
import { getTranslate } from '@/lib/i18n'

/** Describe catalogue changes, rather than how many archive paths were selected. */
export function archiveImportNotification(result: ArchiveImportResult): {
  title: string
  description: string
} {
  const { t } = getTranslate('desktop')
  const { addedCount, existingCount = 0, restoredCount = 0 } = result
  if (addedCount === undefined) {
    return {
      title: 'SYSTEM: archive_extracted',
      description: t(
        'install.archive.filesReady',
        '{count, plural, one {# file ready in catalog.} other {# files ready in catalog.}}',
        { count: new Set(result.files.map((file) => file.id)).size }
      )
    }
  }

  if (addedCount === 0 && restoredCount === 0 && existingCount > 0) {
    return {
      title: 'SYSTEM: already_in_catalog',
      description: t(
        'install.archive.alreadyInCatalog',
        '{count, plural, one {# file already in catalog. Nothing added.} other {# files already in catalog. Nothing added.}}',
        { count: existingCount }
      )
    }
  }

  const parts: string[] = []
  if (addedCount > 0)
    parts.push(
      t(
        'install.archive.importComplete',
        '{count, plural, one {# file added to catalog.} other {# files added to catalog.}}',
        { count: addedCount }
      )
    )
  if (existingCount > 0)
    parts.push(
      t(
        'install.archive.existingFiles',
        '{count, plural, one {# file already in catalog.} other {# files already in catalog.}}',
        { count: existingCount }
      )
    )
  if (restoredCount > 0)
    parts.push(
      t(
        'install.archive.restoredFiles',
        '{count, plural, one {# file restored.} other {# files restored.}}',
        { count: restoredCount }
      )
    )
  return {
    title:
      addedCount === 0 && restoredCount > 0 ? 'SYSTEM: file_restored' : 'SYSTEM: archive_extracted',
    description: parts.join(' ') || t('install.archive.nothingAdded', 'No files added.')
  }
}
