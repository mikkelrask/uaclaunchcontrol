import { api } from '@/api'
import { deriveFileType } from '@/lib/install/parsers'
import type { RequiredModEntry } from './types'

/** Import new dependencies and retain the configured offsets for add and edit flows. */
export async function processRequiredMods(
  requiredMods: RequiredModEntry[],
  mainHash?: string
): Promise<Record<string, number>> {
  const result: Record<string, number> = {}

  for (const req of requiredMods) {
    if (req.isMain) {
      if (mainHash) {
        result[mainHash] = req.offset
      }
      continue
    }

    if (req.isNew && req.filePath) {
      // Hash the source; addToCatalog copies it into the mods dir only when
      // this content isn't catalogued yet.
      const hash = await api.computeHash(req.filePath)
      if (!hash) continue

      const fileName = req.filePath.split(/[\\/]/).pop() || req.filePath
      const reqFileType = deriveFileType(fileName.split('.').pop()?.toUpperCase() || '')

      await api.addToCatalog({
        name: req.name,
        filePath: req.filePath,
        fileType: reqFileType,
        fileName: fileName,
        hashValue: hash,
        sidecarOnly: req.sidecarOnly
      })

      result[hash] = req.offset
    } else if (req.hash) {
      result[req.hash] = req.offset
    }
  }

  return result
}
