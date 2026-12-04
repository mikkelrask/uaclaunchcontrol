import type { LibraryRegistryProgress } from '@shared/schema'
import { applyRegistryMetadata } from '@shared/mod-registry-metadata'
import { lookupLibraryRegistry } from '../services/libraryRegistryService'
import { getSettings } from './core'
import { getModFileCatalog } from './mod-catalog'
import { getLocalLibraries } from './library-paths'
import { mutateCatalog, writeCatalog } from './catalog-persistence'

/** Network work stays outside the catalogue mutation queue. Merge against the
 * latest entries afterwards so edits made during a lookup always win. */
export async function enrichLinkedLibrary(
  libraryId: string,
  hashes: string[],
  signal?: AbortSignal,
  progress?: LibraryRegistryProgress
): Promise<void> {
  const settings = await getSettings()
  if (!settings.registryLookupEnabled || hashes.length === 0) return
  const found = await lookupLibraryRegistry(hashes, settings, signal, progress)
  if (found.size === 0) return
  await mutateCatalog(async () => {
    signal?.throwIfAborted()
    if (!(await getLocalLibraries()).some((library) => library.id === libraryId)) return
    const catalog = await getModFileCatalog({ resolveLinked: false })
    let changed = 0
    for (let index = 0; index < catalog.length; index++) {
      const file = catalog[index]
      const incoming = file.hashValue ? found.get(file.hashValue) : undefined
      if (!incoming || file.storage?.libraryId !== libraryId) continue
      const enriched = applyRegistryMetadata(file, incoming)
      if (JSON.stringify(file) !== JSON.stringify(enriched)) {
        catalog[index] = enriched
        changed++
      }
    }
    signal?.throwIfAborted()
    if (changed > 0) await writeCatalog(catalog)
    if (progress) progress.updated = changed
  })
}
