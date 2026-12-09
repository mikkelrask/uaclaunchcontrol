import fs from 'fs-extra'
import path from 'path'
import type { IModFile, SourceCleanupResult } from '@shared/schema'
import { createLogger } from '@shared/logger'
import { CONFIG_DIR } from './paths'
import { computeFileHashOrThrow, getSettings, resolveModFilePath, resolvePath } from './core'
import { getLocalLibraries } from './library-paths'

const log = createLogger('storage/import-cleanup')
export interface SourceStamp {
  dev: number
  ino: number
  size: number
  mtimeMs: number
  ctimeMs: number
}
export async function sourceStamp(source: string): Promise<SourceStamp> {
  const stat = await fs.lstat(source)
  if (!stat.isFile() || stat.isSymbolicLink()) throw new Error('Source is not a regular file')
  return {
    dev: stat.dev,
    ino: stat.ino,
    size: stat.size,
    mtimeMs: stat.mtimeMs,
    ctimeMs: stat.ctimeMs
  }
}
function unchanged(first: SourceStamp, second: SourceStamp): boolean {
  return (
    first.dev === second.dev &&
    first.ino === second.ino &&
    first.size === second.size &&
    first.mtimeMs === second.mtimeMs &&
    first.ctimeMs === second.ctimeMs
  )
}
function contained(root: string, file: string): boolean {
  const relative = path.relative(root, file)
  return relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative)
}

/** Only verified, persisted managed copies justify binning a separate original. */
export async function trashImportSource(
  sourcePath: string,
  files: IModFile[],
  catalog: IModFile[],
  archiveStamp?: SourceStamp
): Promise<SourceCleanupResult> {
  try {
    if (!files.length) return { outcome: 'kept', reason: 'unverified' }
    if (files.some((file) => file.storage)) return { outcome: 'kept', reason: 'protected' }
    const source = path.resolve(await resolveModFilePath(sourcePath))
    const before = await sourceStamp(source)
    if (archiveStamp && !unchanged(archiveStamp, before))
      return { outcome: 'kept', reason: 'source-changed' }
    const realSource = await fs.realpath(source)
    const settings = await getSettings()
    const modsRoot = resolvePath(settings.modsDirectory || path.join(CONFIG_DIR, 'mods'))
    const realModsRoot = await fs.realpath(modsRoot)
    if (contained(realModsRoot, realSource)) return { outcome: 'kept', reason: 'protected' }
    for (const library of await getLocalLibraries()) {
      const root = resolvePath(library.rootPath)
      const realRoot = await fs.realpath(root).catch(() => root)
      if (contained(root, source) || contained(realRoot, realSource))
        return { outcome: 'kept', reason: 'protected' }
    }
    for (const entry of catalog) {
      if (entry.storage || !entry.filePath) continue
      const stored = await fs.stat(await resolveModFilePath(entry.filePath)).catch(() => null)
      if (stored && stored.ino !== 0 && stored.dev === before.dev && stored.ino === before.ino)
        return { outcome: 'kept', reason: 'protected' }
    }
    for (const file of files) {
      if (!file.filePath || !file.hashValue) return { outcome: 'kept', reason: 'unverified' }
      const destination = await fs.realpath(await resolveModFilePath(file.filePath))
      if (!contained(realModsRoot, destination) || destination === realSource)
        return { outcome: 'kept', reason: 'protected' }
      if ((await computeFileHashOrThrow(destination)) !== file.hashValue)
        return { outcome: 'kept', reason: 'unverified' }
    }
    if (
      !archiveStamp &&
      (files.length !== 1 || (await computeFileHashOrThrow(source)) !== files[0].hashValue)
    )
      return { outcome: 'kept', reason: 'source-changed' }
    if (!unchanged(before, await sourceStamp(source)))
      return { outcome: 'kept', reason: 'source-changed' }
    const { shell } = await import('electron')
    await shell.trashItem(source)
    return { outcome: 'trashed' }
  } catch (error: unknown) {
    log.warn('Original kept: could not safely move it to the system bin', error)
    return { outcome: 'failed' }
  }
}
