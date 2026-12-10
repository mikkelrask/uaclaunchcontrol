import fs from 'fs-extra'
import type { IModFile } from '@shared/schema'
import { MOD_FILE_CATALOG } from './paths'
import { withConfigReferences } from './config-drafts'

let pending: Promise<unknown> = Promise.resolve()
/** Serialize read/modify/write operations, including archive and library imports. */
export function mutateCatalog<T>(operation: () => Promise<T>): Promise<T> {
  const result = pending.then(operation)
  pending = result.catch(() => {})
  return result
}

/** Legacy IDs are opaque and can exceed MAX_SAFE_INTEGER. Never increment
 * their maximum: rounding could reuse the same ID for every new import. */
export function allocateModFileId(files: IModFile[]): number {
  const used = new Set(files.map((file) => file.id))
  let candidate = Date.now()
  if (!Number.isSafeInteger(candidate) || candidate <= 0) candidate = 1
  while (used.has(candidate)) {
    candidate = candidate === Number.MAX_SAFE_INTEGER ? 1 : candidate + 1
  }
  return candidate
}

export function storedModFile(file: IModFile): IModFile {
  const { availability: _availability, libraryName: _libraryName, ...stored } = file
  return stored.storage ? { ...stored, filePath: '' } : stored
}

export async function writeCatalog(files: IModFile[]): Promise<void> {
  await withConfigReferences(async () => {
    const temporary = `${MOD_FILE_CATALOG}.tmp`
    await fs.writeJSON(temporary, files.map(storedModFile), { spaces: 2 })
    await fs.rename(temporary, MOD_FILE_CATALOG)
  })
}
