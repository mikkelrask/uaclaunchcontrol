import fs from 'fs-extra'
import path from 'path'
import crypto from 'crypto'
import type { IModFile, LocalLibrary } from '@shared/schema'
import { CONFIG_DIR } from './paths'
import { resolvePath } from './core'

const LIBRARIES_FILE = path.join(CONFIG_DIR, 'localLibraries.json')
let pending: Promise<unknown> = Promise.resolve()
export async function getLocalLibraries(): Promise<LocalLibrary[]> {
  return (await fs.pathExists(LIBRARIES_FILE)) ? fs.readJSON(LIBRARIES_FILE) : []
}

export function updateLibraries<T>(
  operation: (libraries: LocalLibrary[]) => Promise<T>
): Promise<T> {
  const result = pending.then(async () => {
    const libraries = await getLocalLibraries()
    const value = await operation(libraries)
    await fs.ensureDir(CONFIG_DIR)
    await fs.writeJSON(`${LIBRARIES_FILE}.tmp`, libraries, { spaces: 2 })
    await fs.rename(`${LIBRARIES_FILE}.tmp`, LIBRARIES_FILE)
    return value
  })
  pending = result.catch(() => {})
  return result
}

export function containedPath(root: string, relative: string): string {
  if (!relative || path.isAbsolute(relative)) throw new Error('Invalid library-relative path')
  const full = path.resolve(root, relative)
  const remainder = path.relative(root, full)
  if (remainder === '..' || remainder.startsWith(`..${path.sep}`) || path.isAbsolute(remainder)) {
    throw new Error('File is outside the library')
  }
  return full
}

/** Resolve real paths too, so symlinks cannot escape a linked root. */
export async function libraryFilePath(root: string, relative: string): Promise<string> {
  const full = containedPath(root, relative)
  const [realRoot, realFile] = await Promise.all([fs.realpath(root), fs.realpath(full)])
  containedPath(realRoot, path.relative(realRoot, realFile))
  return realFile
}

export async function normalizeLibraryRoot(root: string): Promise<string> {
  const resolved = await fs.realpath(resolvePath(root))
  if (!(await fs.stat(resolved)).isDirectory()) throw new Error('Choose a library folder')
  return resolved
}

// Stat-keyed promises share hashing work across concurrent catalogue/protocol reads.
// A process restart rechecks content once; rescans also have a persisted stat cache.
const hashes = new Map<string, { stamp: string; hash: Promise<string> }>()
export async function hashLibraryFile(fullPath: string, signal?: AbortSignal): Promise<string> {
  signal?.throwIfAborted()
  const stat = await fs.stat(fullPath)
  if (!stat.isFile()) throw new Error('Not a regular file')
  const stamp = `${stat.dev}:${stat.ino}:${stat.size}:${stat.mtimeMs}:${stat.ctimeMs}`
  const cached = hashes.get(fullPath)
  if (!signal && cached?.stamp === stamp) return cached.hash
  const hash = new Promise<string>((resolve, reject) => {
    const md5 = crypto.createHash('md5')
    const stream = fs.createReadStream(fullPath, { signal })
    stream.on('data', (chunk) => md5.update(chunk))
    stream.on('error', reject)
    stream.on('end', () => resolve(md5.digest('hex')))
  })
  if (!signal) {
    hashes.set(fullPath, { stamp, hash })
    hash.catch(() => {
      if (hashes.get(fullPath)?.hash === hash) hashes.delete(fullPath)
    })
  }
  return hash
}

export async function resolveLinkedFile(
  file: IModFile,
  libraries?: LocalLibrary[]
): Promise<IModFile> {
  if (!file.storage) return file
  const library = (libraries || (await getLocalLibraries())).find(
    (l) => l.id === file.storage!.libraryId
  )
  const unavailable = (availability: IModFile['availability']): IModFile => ({
    ...file,
    filePath: '',
    availability,
    libraryName: library?.name
  })
  if (!library || !(await fs.pathExists(library.rootPath))) return unavailable('offline')
  try {
    const fullPath = await libraryFilePath(library.rootPath, file.storage.relativePath)
    if (!file.hashValue || (await hashLibraryFile(fullPath)) !== file.hashValue)
      return unavailable('changed')
    return { ...file, filePath: fullPath, availability: 'available', libraryName: library.name }
  } catch {
    return unavailable('missing')
  }
}
