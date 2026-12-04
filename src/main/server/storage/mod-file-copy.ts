import fs from 'fs-extra'
import path from 'path'
import type { IModFile } from '@shared/schema'
import { stripMd5Suffix } from '@shared/wad-names'
import { CONFIG_DIR } from './paths'
import { computeFileHashOrThrow, getSettings, resolveModFilePath, resolvePath } from './core'

export interface ManagedModCopy {
  fullPath: string
  relativePath: string
  hashValue: string
}

const pathKey = (filePath: string): string =>
  process.platform === 'win32' || process.platform === 'darwin' ? filePath.toLowerCase() : filePath

/** Keep the source name unless another version owns it. Exclusive creation also
 * protects existing files if something writes a destination during the copy. */
export async function copyToModFolder(
  sourcePath: string,
  knownHash: string | undefined,
  catalog: IModFile[]
): Promise<ManagedModCopy> {
  const settings = await getSettings()
  const modsDir = path.resolve(resolvePath(settings.modsDirectory || path.join(CONFIG_DIR, 'mods')))
  const directory = path.join(modsDir, 'files')
  const source = await resolveModFilePath(sourcePath, modsDir)
  const hashValue = knownHash || (await computeFileHashOrThrow(source))
  const originalName = path.basename(source)
  const ext = path.extname(originalName)
  const base = stripMd5Suffix(path.basename(originalName, ext))
  const reservations = new Map<string, Set<string | undefined>>()
  for (const file of catalog) {
    if (file.storage || !file.filePath) continue
    const key = pathKey(await resolveModFilePath(file.filePath, modsDir))
    const hashes = reservations.get(key) || new Set<string | undefined>()
    hashes.add(file.hashValue || undefined)
    reservations.set(key, hashes)
  }
  await fs.ensureDir(directory)
  let collision = 0
  while (true) {
    const fileName =
      collision === 0
        ? originalName
        : `${base}-${hashValue}${collision > 1 ? `-${collision}` : ''}${ext}`
    const fullPath = path.join(directory, fileName)
    const result = { fullPath, relativePath: path.join('files', fileName), hashValue }
    const reserved = reservations.get(pathKey(fullPath))
    if (reserved && [...reserved].some((hash) => hash && hash !== hashValue)) {
      collision++
      continue
    }
    const existing = await fs.lstat(fullPath).catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return null
      throw error
    })
    if (existing) {
      // Directories and symlinks are occupied names too, and remain untouched.
      if (existing.isFile() && (await computeFileHashOrThrow(fullPath)) === hashValue) return result
      collision++
      continue
    }
    // An unverified missing catalogue entry still owns its old path.
    if (reserved?.has(undefined)) {
      collision++
      continue
    }
    try {
      await fs.copyFile(source, fullPath, fs.constants.COPYFILE_EXCL)
      return result
    } catch (error) {
      if (error instanceof Error && 'code' in error && error.code === 'EEXIST') continue
      throw error
    }
  }
}
