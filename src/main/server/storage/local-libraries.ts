import fs from 'fs-extra'
import path from 'path'
import { randomUUID } from 'crypto'
import { getArchiveExtension } from '@shared/archive'
import type { LibraryScan, LocalLibrary, IModFile } from '@shared/schema'
import {
  getLocalLibraries,
  updateLibraries,
  normalizeLibraryRoot,
  libraryFilePath,
  hashLibraryFile,
  flushLibraryHashes
} from './library-paths'
import { getModFileCatalog, addModFileToCatalog } from './mod-catalog'
import { mutateCatalog, writeCatalog } from './catalog-persistence'
import { getFileType } from './archive-io'
import { enrichLinkedLibrary } from './library-enrichment'
import { getSettings } from './core'

export { getLocalLibraries } from './library-paths'
const SUPPORTED = new Set(['.wad', '.pk3', '.pk7', '.ipk3', '.deh', '.bex', '.zip'])
const ARCHIVES = new Set(['.rar', '.7z'])
interface ScanJob {
  scan: LibraryScan
  controller: AbortController
  createdAt: number
  committing: boolean
  done: Promise<void>
}
const jobs = new Map<string, ScanJob>()
let scanRunning = false

export async function startLibraryScan(
  rootPath: string,
  includeSubfolders: boolean,
  libraryId?: string
): Promise<LibraryScan> {
  for (const [id, job] of jobs) {
    if (
      Date.now() - job.createdAt > 30 * 60_000 &&
      job.scan.status !== 'scanning' &&
      !job.committing
    )
      jobs.delete(id)
  }
  if (scanRunning || [...jobs.values()].some((job) => job.committing)) {
    throw new Error('A library scan or import is already running')
  }
  scanRunning = true
  try {
    const root = await normalizeLibraryRoot(rootPath)
    const libraries = await getLocalLibraries()
    const library = libraryId
      ? libraries.find((l) => l.id === libraryId)
      : libraries.find((l) => l.rootPath === root)
    if (libraryId && (!library || library.rootPath !== root))
      throw new Error('Library changed. Refresh and scan again.')
    const scan: LibraryScan = {
      id: randomUUID(),
      rootPath: root,
      includeSubfolders,
      libraryId: library?.id,
      status: 'scanning',
      processed: 0,
      total: 0,
      files: [],
      skippedArchives: 0,
      warnings: []
    }
    const job: ScanJob = {
      scan,
      controller: new AbortController(),
      createdAt: Date.now(),
      committing: false,
      done: Promise.resolve()
    }
    jobs.set(scan.id, job)
    job.done = runScan(job)
    return scanSnapshot(scan)
  } catch (error) {
    scanRunning = false
    throw error
  }
}

function scanSnapshot(scan: LibraryScan): LibraryScan {
  return {
    ...scan,
    files: scan.status === 'ready' ? [...scan.files] : [],
    warnings: [...scan.warnings]
  }
}
export function getLibraryScan(id: string): LibraryScan {
  const job = jobs.get(id)
  if (!job) throw new Error('Scan expired. Scan the folder again.')
  return scanSnapshot(job.scan)
}
export async function cancelLibraryScan(id: string): Promise<void> {
  const job = jobs.get(id)
  if (!job || job.committing) return
  job.controller.abort()
  if (job.scan.status !== 'scanning') job.scan.status = 'cancelled'
  await job.done
  job.scan.status = 'cancelled'
  job.scan.files = []
}

async function runScan({ scan, controller }: ScanJob): Promise<void> {
  const signal = controller.signal
  const warn = (file: string): void => {
    if (scan.warnings.length < 20) scan.warnings.push(file)
  }
  try {
    const paths: string[] = []
    const walk = async (directory: string): Promise<void> => {
      signal.throwIfAborted()
      let entries: string[]
      try {
        entries = await fs.promises.readdir(directory)
      } catch {
        warn(path.relative(scan.rootPath, directory) || '.')
        return
      }
      for (const name of entries.sort()) {
        signal.throwIfAborted()
        const full = path.join(directory, name)
        try {
          const stat = await fs.lstat(full)
          // Avoid cycles and references outside this root. User files are never modified.
          if (stat.isSymbolicLink()) continue
          if (stat.isDirectory() && scan.includeSubfolders) await walk(full)
          else if (stat.isFile()) {
            const ext = path.extname(name).toLowerCase()
            if (SUPPORTED.has(ext)) {
              paths.push(full)
              scan.total++
            } else if (ARCHIVES.has(ext)) scan.skippedArchives++
          }
        } catch {
          warn(path.relative(scan.rootPath, full))
        }
      }
    }
    await walk(scan.rootPath)
    const catalog = await getModFileCatalog({ resolveLinked: false })
    const byHash = new Map(catalog.map((f) => [f.hashValue, f.id]))
    for (const full of paths) {
      signal.throwIfAborted()
      try {
        const relativePath = path.relative(scan.rootPath, full)
        await libraryFilePath(scan.rootPath, relativePath)
        const stat = await fs.stat(full)
        const hash = await hashLibraryFile(full, signal)
        const after = await fs.stat(full)
        if (
          after.size !== stat.size ||
          after.mtimeMs !== stat.mtimeMs ||
          after.ctimeMs !== stat.ctimeMs
        ) {
          warn(relativePath)
          continue
        }
        scan.files.push({
          relativePath,
          fileName: path.basename(full),
          hashValue: hash,
          size: stat.size,
          mtimeMs: stat.mtimeMs,
          existingId: byHash.get(hash)
        })
      } catch {
        signal.throwIfAborted()
        warn(path.relative(scan.rootPath, full))
      } finally {
        scan.processed++
      }
    }
    signal.throwIfAborted()
    // A rescan refreshes already-linked entries without re-adding them.
    if (scan.libraryId && (await getSettings()).registryLookupEnabled) {
      const linkedHashes = scan.files
        .filter((file) =>
          catalog.some(
            (entry) =>
              entry.hashValue === file.hashValue && entry.storage?.libraryId === scan.libraryId
          )
        )
        .map((file) => file.hashValue)
      scan.registry = { total: 0, processed: 0, matched: 0, updated: 0, unavailable: false }
      await enrichLinkedLibrary(scan.libraryId, linkedHashes, signal, scan.registry)
    }
    // Publish the completed result after flushing the scan cache.
  } catch (error) {
    scan.status = signal.aborted ? 'cancelled' : 'error'
    if (!signal.aborted) scan.error = error instanceof Error ? error.message : String(error)
  } finally {
    // Cache persistence is best effort, including when a scan is cancelled.
    await flushLibraryHashes().catch(() => {})
    scanRunning = false
    if (scan.status === 'scanning') scan.status = 'ready'
  }
}

export async function importLibrarySelection(
  scanId: string,
  relativePaths: string[],
  linkZipsAsIs = false
): Promise<IModFile[]> {
  const job = jobs.get(scanId)
  if (!job || job.scan.status !== 'ready' || job.committing) throw new Error('Scan is not ready')
  const selected = new Set(relativePaths)
  const candidates = job.scan.files.filter((file) => selected.has(file.relativePath))
  if (candidates.length === 0 || candidates.length !== selected.size)
    throw new Error('Select files from this scan')
  if (!linkZipsAsIs && candidates.some((file) => getArchiveExtension(file.fileName) === 'zip')) {
    throw new Error('Confirm that selected ZIP files should be linked as-is')
  }
  job.committing = true
  try {
    // Validate the complete selection before registering anything.
    for (const file of candidates) {
      const full = await libraryFilePath(job.scan.rootPath, file.relativePath)
      if ((await hashLibraryFile(full)) !== file.hashValue)
        throw new Error(`File changed since scanning: ${file.relativePath}. Rescan the folder.`)
    }
    const library = await updateLibraries(async (libraries) => {
      let library = job.scan.libraryId
        ? libraries.find((l) => l.id === job.scan.libraryId)
        : libraries.find((l) => l.rootPath === job.scan.rootPath)
      if (job.scan.libraryId && (!library || library.rootPath !== job.scan.rootPath))
        throw new Error('Library changed. Scan again.')
      if (!library) {
        library = {
          id: randomUUID(),
          name: path.basename(job.scan.rootPath) || job.scan.rootPath,
          rootPath: job.scan.rootPath,
          includeSubfolders: job.scan.includeSubfolders
        }
        libraries.push(library)
      } else library.includeSubfolders = job.scan.includeSubfolders
      return library
    })
    const imported: IModFile[] = []
    for (const file of candidates)
      imported.push(
        (
          await addModFileToCatalog({
            name: path.basename(file.fileName, path.extname(file.fileName)),
            fileName: file.fileName,
            fileType: getFileType(file.fileName),
            filePath: path.join(job.scan.rootPath, file.relativePath),
            hashValue: file.hashValue,
            storage: { kind: 'linked', libraryId: library.id, relativePath: file.relativePath }
          })
        ).file
      )
    const linkedGroups = new Map<string, Set<string>>()
    for (const file of imported) {
      if (!file.storage || !file.hashValue) continue
      const hashes = linkedGroups.get(file.storage.libraryId) || new Set<string>()
      hashes.add(file.hashValue)
      linkedGroups.set(file.storage.libraryId, hashes)
    }
    for (const [ownerId, hashes] of linkedGroups) await enrichLinkedLibrary(ownerId, [...hashes])
    const enriched = new Map((await getModFileCatalog()).map((file) => [file.id, file]))
    jobs.delete(scanId)
    return imported.map((file) => enriched.get(file.id) || file)
  } finally {
    job.committing = false
  }
}

export async function relinkLocalLibrary(id: string, rootPath: string): Promise<LocalLibrary> {
  const root = await normalizeLibraryRoot(rootPath)
  return updateLibraries(async (libraries) => {
    const library = libraries.find((l) => l.id === id)
    if (!library) throw new Error('Library no longer exists')
    if (libraries.some((l) => l.id !== id && l.rootPath === root))
      throw new Error('This folder is already linked')
    library.rootPath = root
    return library
  })
}

export async function removeLocalLibrary(id: string): Promise<void> {
  await updateLibraries(async (libraries) => {
    const index = libraries.findIndex((l) => l.id === id)
    if (index < 0) throw new Error('Library no longer exists')
    await mutateCatalog(async () => {
      const catalog = await getModFileCatalog({ resolveLinked: false })
      await writeCatalog(catalog.filter((file) => file.storage?.libraryId !== id))
    })
    libraries.splice(index, 1)
  })
}
