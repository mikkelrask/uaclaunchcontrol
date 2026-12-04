import fs from 'fs-extra'
import type { IModFile } from '@shared/schema'
import { MOD_FILE_CATALOG } from './paths'

let pending: Promise<unknown> = Promise.resolve()
/** Serialize read/modify/write operations, including archive and library imports. */
export function mutateCatalog<T>(operation: () => Promise<T>): Promise<T> {
  const result = pending.then(operation)
  pending = result.catch(() => {})
  return result
}

export function storedModFile(file: IModFile): IModFile {
  const { availability: _availability, libraryName: _libraryName, ...stored } = file
  return stored.storage ? { ...stored, filePath: '' } : stored
}

export async function writeCatalog(files: IModFile[]): Promise<void> {
  const temporary = `${MOD_FILE_CATALOG}.tmp`
  await fs.writeJSON(temporary, files.map(storedModFile), { spaces: 2 })
  await fs.rename(temporary, MOD_FILE_CATALOG)
}
