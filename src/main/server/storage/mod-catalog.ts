// Mod file catalog management
import fs from 'fs-extra'
import path from 'path'
import { randomUUID } from 'crypto'
import { storedConfigPath } from './config-file-path'
import { writeDraftConfig } from './config-drafts'
import type {
  IModFile,
  ModProtocolConfig,
  AddModFileResult,
  DeleteModFileResult,
  BulkDeleteModFilesResult
} from '@shared/schema'
import { debug } from '@shared/debug'
import { MOD_FILE_CATALOG, IMAGES_DIR, CFGS_DIR, CONFIG_DIR } from './paths'
import {
  initStorage,
  getSettings,
  resolvePath,
  resolveModFilePath,
  computeFileHash,
  computeFileHashOrThrow,
  wadNamePriority
} from './core'
import { recordRegistryEdits } from '@shared/mod-registry-metadata'
import { stripMd5Suffix } from '@shared/wad-names'
import { syncDoomVersions } from './doom-versions'
import { copyToModFolder } from './mod-file-copy'
import { resizeImageIfNeeded } from './image-resize'

import { createLogger } from '@shared/logger'
import { allocateModFileId, mutateCatalog, writeCatalog } from './catalog-persistence'
import { trashImportSource } from './import-cleanup'
import {
  getLocalLibraries,
  libraryFilePath,
  hashLibraryFile,
  resolveLinkedFile
} from './library-paths'

const log = createLogger('storage/mod-catalog')
const IMAGE_MIME_TYPES: Record<string, string> = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.gif': 'image/gif'
}

// Get the mod file catalog
export async function getModFileCatalog(options?: { resolveLinked: boolean }): Promise<IModFile[]> {
  try {
    const filePath = path.join(CONFIG_DIR, 'modFileCatalogue.json')
    debug('Reading modFileCatalogue.json from:', filePath)
    if (!fs.existsSync(filePath)) {
      return []
    }
    const raw = await fs.promises.readFile(filePath, 'utf-8')
    debug('Raw modFileCatalogue.json contents:', raw)
    let data = []
    try {
      data = JSON.parse(raw)
    } catch (err: unknown) {
      log.error('mod-catalog.ts: Failed to parse modFileCatalogue.json:', err, 'Raw:', raw)
      data = []
    }
    if (!Array.isArray(data)) {
      log.warn('mod-catalog.ts: modFileCatalogue.json is not an array, got:', data)
      return []
    }

    // Migration: requires -> loadOrder
    const migratedData = data.map((file: IModFile & { requires?: Record<string, number> }) => {
      if (file.requires !== undefined || typeof file.loadOrder === 'number') {
        const oldRequires = file.requires || {}
        const newLoadOrder: Record<string, number> = {}

        // Main file gets offset 1 if hash exists
        if (file.hashValue) {
          newLoadOrder[file.hashValue] = 1
        }

        // Shift others by 1
        for (const [hash, offset] of Object.entries(oldRequires)) {
          newLoadOrder[hash] = (offset as number) + 1
        }

        const newFile = { ...file, loadOrder: newLoadOrder }
        delete newFile.requires
        return newFile as IModFile
      }
      // Ensure loadOrder is a Record<string, number> if missing
      if (!file.loadOrder && file.hashValue) {
        return {
          ...file,
          loadOrder: { [file.hashValue]: 1 }
        } as IModFile
      }
      return file as IModFile
    })

    // Persist migrations on the next catalogue mutation, never from a reader.
    if (options?.resolveLinked === false) return migratedData
    const libraries = await getLocalLibraries().catch((error: unknown) => {
      log.warn('Could not read linked libraries; keeping catalogue entries unavailable', error)
      return []
    })
    return await Promise.all(migratedData.map((file) => resolveLinkedFile(file, libraries)))
  } catch (error: unknown) {
    log.error('mod-catalog.ts: Error reading modFileCatalogue.json:', error)
    return []
  }
}

// Move a file to a new path
export async function moveFile(filePath: string, newPath: string): Promise<string> {
  try {
    const resolvedSource = resolvePath(filePath)
    const resolvedDest = resolvePath(newPath)

    debug('Moving file from', resolvedSource, 'to', resolvedDest)

    // Ensure destination directory exists
    await fs.ensureDir(path.dirname(resolvedDest))

    // Use copy then potentially delete (or just copy for now as per original code)
    await fs.copy(resolvedSource, resolvedDest)

    debug('Moved file to', resolvedDest)
    return resolvedDest
  } catch (error: unknown) {
    log.error('Error moving file:', error)
    throw new Error(
      `Failed to move file: ${error instanceof Error ? error.message : String(error)}`
    )
  }
}

// Legacy export retained for callers; copying and naming live in one module.
export async function moveToModFolder(
  sourcePath: string,
  knownHash?: string
): Promise<{ fullPath: string; relativePath: string; hashValue: string }> {
  return copyToModFolder(sourcePath, knownHash, await getModFileCatalog({ resolveLinked: false }))
}

export async function importWadFile(
  sourcePath: string
): Promise<{ fileName: string; fullPath: string; hashValue: string; alreadyExists: boolean }> {
  try {
    const settings = await getSettings()
    const wadDir = resolvePath(settings.wadFilesDirectory || path.join(CONFIG_DIR, 'wads'))
    const resolvedSource = resolvePath(sourcePath)
    const originalFileName = path.basename(resolvedSource)
    const ext = path.extname(originalFileName)

    if (ext.toLowerCase() !== '.wad') {
      throw new Error('Only .wad files can be imported')
    }

    const hashValue = await computeFileHashOrThrow(resolvedSource)

    await fs.ensureDir(wadDir)

    const baseName = stripMd5Suffix(path.basename(originalFileName, ext))
    const fileName = `${baseName}-${hashValue}${ext}`
    const fullPath = path.join(wadDir, fileName)

    const existingWads = await fs.readdir(wadDir)
    const sortedExistingWads = existingWads
      .filter((existingFileName) => existingFileName.toLowerCase().endsWith('.wad'))
      .sort((a, b) => wadNamePriority(a) - wadNamePriority(b) || a.localeCompare(b))

    for (const existingFileName of sortedExistingWads) {
      if (!existingFileName.toLowerCase().endsWith('.wad')) continue

      const existingPath = path.join(wadDir, existingFileName)
      const existingHash = await computeFileHash(existingPath)
      if (existingHash === hashValue) {
        await syncDoomVersions({ notifyDelta: true })
        debug(`WAD already imported by hash: ${existingPath} (hash: ${hashValue})`)
        return {
          fileName: existingFileName,
          fullPath: existingPath,
          hashValue,
          alreadyExists: true
        }
      }
    }

    await fs.copy(resolvedSource, fullPath, { overwrite: false })

    await syncDoomVersions({ notifyDelta: true })

    debug(`Imported WAD file: ${fullPath} (hash: ${hashValue})`)
    return { fileName, fullPath, hashValue, alreadyExists: false }
  } catch (error: unknown) {
    log.error('Error importing WAD file:', error)
    throw new Error(
      `Failed to import WAD file: ${error instanceof Error ? error.message : String(error)}`
    )
  }
}

// Copy a local image file to the images directory, downscaling it if large so
// protocol exports (which embed screenshots as base64) stay under 2MB.
export async function copyImageToImages(sourcePath: string): Promise<string> {
  try {
    const fileName = sourcePath.split(/[\\/]/).pop() || `image_${Date.now()}`
    const timestamp = Date.now()
    const sourceExt = path.extname(fileName)
    const { buffer, ext } = await resizeImageIfNeeded(await fs.readFile(sourcePath), sourceExt)
    const baseName = sourceExt ? fileName.slice(0, -sourceExt.length) : fileName
    const uniqueFileName = `${timestamp}_${baseName}${ext}`
    const destPath = path.join(IMAGES_DIR, uniqueFileName)

    await fs.ensureDir(IMAGES_DIR)
    await fs.writeFile(destPath, buffer)

    debug(`Image copied to: ${destPath}`)
    return uniqueFileName
  } catch (error: unknown) {
    log.error('Error copying image:', error)
    throw new Error(
      `Failed to copy image: ${error instanceof Error ? error.message : String(error)}`
    )
  }
}

// Download an image from a URL and save it to the images directory
export async function downloadImage(url: string, protocolId: string): Promise<string> {
  try {
    await fs.ensureDir(IMAGES_DIR)

    const res = await fetch(url)
    if (!res.ok) throw new Error(`HTTP ${res.status} fetching image`)

    // Better extension detection from Content-Type or URL
    const contentType = res.headers.get('content-type')
    let extension = ''
    if (contentType === 'image/jpeg') extension = '.jpg'
    else if (contentType === 'image/png') extension = '.png'
    else if (contentType === 'image/webp') extension = '.webp'
    else if (contentType === 'image/gif') extension = '.gif'
    else {
      extension = path.extname(new URL(url).pathname) || '.jpg'
    }

    if (extension.length > 5) extension = '.jpg'

    const { buffer, ext } = await resizeImageIfNeeded(
      Buffer.from(await res.arrayBuffer()),
      extension
    )
    const fileName = `${protocolId}-poster${ext}`
    const filePath = path.join(IMAGES_DIR, fileName)

    await fs.writeFile(filePath, buffer)

    debug(`Image downloaded via fetch and saved to: ${filePath}`)
    return fileName // Return just the filename
  } catch (error: unknown) {
    log.error('Error downloading image:', error)
    throw new Error(
      `Failed to download image: ${error instanceof Error ? error.message : String(error)}`
    )
  }
}

// Read an image from the images directory as base64, for embedding in a
// modpack export. path.basename strips any directory components so a
// crafted fileName can't escape IMAGES_DIR.
export async function readScreenshotAsBase64(
  fileName: string
): Promise<{ fileName: string; mimeType: string; data: string }> {
  const safeName = path.basename(fileName)
  const filePath = path.join(IMAGES_DIR, safeName)
  const buffer = await fs.readFile(filePath)
  const ext = path.extname(safeName).toLowerCase()
  return {
    fileName: safeName,
    mimeType: IMAGE_MIME_TYPES[ext] || 'application/octet-stream',
    data: buffer.toString('base64')
  }
}

// Windows rejects these characters in filenames (all legal on POSIX), so a
// name that imports fine on Linux would make fs.writeFile throw on Windows —
// leaving the import with a silently empty screenshot field. Trailing
// dots/spaces are likewise invalid there.
const WINDOWS_ILLEGAL_FILENAME_CHARS = '<>:"/\\|?*'

/**
 * Strip everything a platform's filesystem can't store from an imported
 * screenshot's base name, so one name works on every OS. Falls back to a
 * generic slug rather than returning an empty string.
 */
export function sanitizeBaseName(name: string): string {
  const cleaned = [...name]
    .filter((ch) => ch.charCodeAt(0) >= 32 && !WINDOWS_ILLEGAL_FILENAME_CHARS.includes(ch))
    .join('')
    .replace(/[. ]+$/, '')
    .trim()
  return cleaned || 'screenshot'
}

// Write a base64-encoded image (from a modpack import) into the images
// directory, mirroring copyImageToImages' unique-filename scheme and applying
// the same downscaling so the file stays export-safe.
export async function writeScreenshotFromBase64(
  fileName: string | undefined,
  data: string
): Promise<string> {
  // Missing/empty names (older or hand-crafted exports) get a generated one
  // instead of path.basename(undefined) throwing and killing the import.
  const safeName =
    typeof fileName === 'string' && fileName.trim().length > 0
      ? path.basename(fileName)
      : `screenshot-${Date.now()}`
  const ext = path.extname(safeName)
  const { buffer, ext: outExt } = await resizeImageIfNeeded(Buffer.from(data, 'base64'), ext)
  const baseName = ext
    ? sanitizeBaseName(safeName.slice(0, -ext.length))
    : sanitizeBaseName(safeName)
  const uniqueFileName = `${Date.now()}_${baseName}${outExt}`
  const destPath = path.join(IMAGES_DIR, uniqueFileName)

  await fs.ensureDir(IMAGES_DIR)
  await fs.writeFile(destPath, buffer)

  debug(`Screenshot imported to: ${destPath}`)
  return uniqueFileName
}

/**
 * Locate a stored config file by its key (hash or protocolId), regardless of
 * extension — uploads preserve their original extension (.cfg, .ini, .conf,
 * etc.) rather than being forced to .cfg, so lookups need to discover it.
 */
function findConfigFile(key: string): string | null {
  if (!/^[\w.-]+$/.test(key) || key.includes('..')) throw new Error('Invalid config key')
  if (!fs.existsSync(CFGS_DIR)) return null
  if (/\.(cfg|ini|conf|json)$/i.test(key) && fs.existsSync(storedConfigPath(key)))
    return storedConfigPath(key)
  const match = fs.readdirSync(CFGS_DIR).find((f) => f.startsWith(`${key}.`))
  return match ? path.join(CFGS_DIR, match) : null
}

/**
 * Create a blank, isolated config for a protocol with no originating
 * template — lets a protocol get its own settings even when none of its
 * mod files provided a config template (or the user wants to override one).
 */
export async function createBlankProtocolConfig(
  protocolId: string,
  ext: string = '.cfg'
): Promise<ModProtocolConfig> {
  try {
    initStorage()
    await fs.ensureDir(CFGS_DIR)
    const normalizedExt = ext.startsWith('.') ? ext : `.${ext}`
    const configFile = `${protocolId}-${randomUUID()}${normalizedExt}`
    const dest = storedConfigPath(configFile)
    await fs.writeFile(dest, '', 'utf-8')
    debug(`Created blank protocol config: ${dest}`)
    return { configFile }
  } catch (error: unknown) {
    log.error('Error creating blank protocol config:', error)
    throw new Error(
      `Failed to create blank protocol config: ${error instanceof Error ? error.message : String(error)}`
    )
  }
}

/**
 * Copy a config template file to a protocol-specific isolated copy.
 *
 * When a protocol is created with mod files that have a configTemplate,
 * this function copies the template into a per-protocol file so each
 * protocol has its own config that users can modify in-game without
 * affecting other protocols.
 */
export async function copyConfigForProtocol(
  templateHash: string,
  protocolId: string
): Promise<ModProtocolConfig> {
  try {
    initStorage()
    const src = findConfigFile(templateHash)
    if (!src) {
      throw new Error(`Config template not found for hash: ${templateHash}`)
    }
    const ext = path.extname(src)
    const configFile = `${protocolId}-${randomUUID()}${ext}`
    const dest = storedConfigPath(configFile)

    await fs.copy(src, dest, { overwrite: true })
    debug(`Copied config template ${templateHash} to protocol ${protocolId}`)

    return {
      configFile,
      templateHash
    }
  } catch (error: unknown) {
    log.error('Error copying config for protocol:', error)
    throw new Error(
      `Failed to copy config for protocol: ${error instanceof Error ? error.message : String(error)}`
    )
  }
}

/**
 * Read a config file content by hash or protocolId.
 * Returns the raw text content of the config file.
 */
export async function readConfigFileContent(key: string): Promise<string> {
  try {
    initStorage()
    const filePath = findConfigFile(key)
    if (!filePath) {
      throw new Error(`Config file not found for key: ${key}`)
    }
    const content = await fs.readFile(filePath, 'utf-8')
    return content
  } catch (error: unknown) {
    log.error('Error reading config file:', error)
    throw new Error(
      `Failed to read config file: ${error instanceof Error ? error.message : String(error)}`
    )
  }
}

/**
 * Write a config file to the cfgs directory (by hash or protocolId).
 * Writes back to whatever extension the file already has; falls back to
 * .cfg only if no file exists yet for this key.
 */
export async function writeConfigFileContent(
  key: string,
  content: string,
  originalFileName?: string,
  draftId?: string
): Promise<string> {
  try {
    initStorage()
    if (!/^[\w-]+$/.test(key)) throw new Error('Invalid config key')
    const ext = path.extname(originalFileName || '').toLowerCase() || '.cfg'
    if (!['.cfg', '.ini', '.conf', '.json'].includes(ext))
      throw new Error('Unsupported configuration format')
    const filePath = findConfigFile(key) ?? storedConfigPath(`${key}${ext}`)
    await fs.ensureDir(CFGS_DIR)
    await writeDraftConfig(path.basename(filePath), draftId, async () => {
      if (await fs.pathExists(filePath)) {
        if ((await fs.readFile(filePath, 'utf-8')) !== content)
          throw new Error(
            'A stored config already uses this name with different contents. The existing config was kept.'
          )
        return
      }
      await fs.writeFile(filePath, content, { encoding: 'utf-8', flag: 'wx' })
    })
    debug(`Wrote config file: ${filePath}`)
    return key
  } catch (error: unknown) {
    log.error('Error writing config file:', error)
    throw new Error(
      `Failed to write config file: ${error instanceof Error ? error.message : String(error)}`
    )
  }
}

export function addModFileToCatalog(
  file: Omit<IModFile, 'id'>,
  trashOriginal = false
): Promise<AddModFileResult> {
  return mutateCatalog(async () => {
    const result = await addCatalogFile(file)
    if (trashOriginal) {
      result.sourceCleanup = file.storage
        ? { outcome: 'kept', reason: 'protected' }
        : result.existing && !result.restored
          ? { outcome: 'kept', reason: 'not-copied' }
          : await trashImportSource(
              file.filePath!,
              [result.file],
              await getModFileCatalog({ resolveLinked: false })
            )
    }
    return result
  })
}

async function addCatalogFile(file: Omit<IModFile, 'id'>): Promise<AddModFileResult> {
  try {
    debug('addModFileToCatalog called with:', file)
    initStorage() // Ensure directories and files exist

    if (!file.filePath) {
      throw new Error('Invalid file: filePath is required')
    }

    if (file.storage) {
      const library = (await getLocalLibraries()).find((l) => l.id === file.storage!.libraryId)
      if (!library) throw new Error('Library no longer exists')
      const source = await libraryFilePath(library.rootPath, file.storage.relativePath)
      const hash = await hashLibraryFile(source)
      if (file.hashValue && file.hashValue !== hash)
        throw new Error('File changed since scanning. Rescan the library.')
      file = { ...file, filePath: source, hashValue: hash }
    }

    if (!file.filePath) throw new Error('Invalid source path')

    // Read existing catalog
    debug(`Reading catalog from ${MOD_FILE_CATALOG}`)
    let catalog: IModFile[] = []
    if (fs.existsSync(MOD_FILE_CATALOG)) {
      catalog = await fs.readJSON(MOD_FILE_CATALOG)
      debug(`Existing catalog has ${catalog.length} entries`)
    } else {
      debug(`Catalog file doesn't exist, creating new one`)
    }

    // A file already sitting in the mods folder is addressed by its relative
    // path; anything else is a source outside it that still has to be copied in.
    const alreadyStored = file.filePath.startsWith('files/') || file.filePath.startsWith('files\\')

    // Hash BEFORE copying. A file whose content is already catalogued must not
    // be copied in a second time under a second name.
    let hashValue: string
    if (alreadyStored) {
      // A `files/` path addresses a file inside the mods dir; computeFileHash
      // maps it there (it never resolves relative paths against the CWD).
      hashValue = file.hashValue || (await computeFileHash(file.filePath))
    } else {
      hashValue = file.hashValue || (await computeFileHashOrThrow(file.filePath))
    }

    // Duplicate content: hand back the entry that already owns this hash rather
    // than appending a second entry (and a second copy on disk).
    if (hashValue) {
      const existing = catalog.find((entry) => entry.hashValue === hashValue)
      if (existing) {
        debug(
          `Duplicate file detected by hash ${hashValue}, returning existing entry ${existing.id}`
        )
        const resolvedExisting = await resolveLinkedFile(existing)
        if (existing.storage && resolvedExisting.availability !== 'available') {
          if (file.storage) {
            // Identical content can repair a moved file, even in a different root.
            existing.storage = file.storage
            existing.fileName = file.fileName || path.basename(file.filePath)
          } else {
            // The shared importer promises a managed copy. Reuse the identity and
            // metadata while restoring the exact pinned version from this source.
            if ((await computeFileHashOrThrow(file.filePath)) !== existing.hashValue)
              throw new Error('The selected file does not match the required content')
            const moved = await copyToModFolder(file.filePath, hashValue, catalog)
            existing.filePath = moved.relativePath
            existing.fileName = path.basename(moved.relativePath)
            delete existing.storage
          }
          await writeCatalog(catalog)
          return {
            file: await resolveLinkedFile(existing),
            existing: true,
            restored: !file.storage
          }
        }
        return { file: resolvedExisting, existing: true }
      }
    }

    let relativePath: string
    let originalFileName: string

    if (file.storage) {
      relativePath = ''
      originalFileName = path.basename(file.filePath)
    } else if (alreadyStored) {
      // File already moved, use as-is
      relativePath = file.filePath
      originalFileName = file.fileName || path.basename(relativePath)
    } else {
      // Preserve the source filename, adding a suffix only for a content collision
      const moved = await copyToModFolder(file.filePath, hashValue || undefined, catalog)
      relativePath = moved.relativePath
      hashValue = moved.hashValue
      originalFileName = file.filePath.split(/[\\/]/).pop() || file.filePath
    }

    // Set fileName to the new filename in the mod folder
    const fileName = file.storage ? originalFileName : path.basename(relativePath)
    // Always set name (pretty name), default to original file name if missing
    const name = file.name && file.name.trim() ? file.name : originalFileName
    // Create new catalog entry with an ID
    const createdFile: IModFile = {
      ...file,
      name,
      fileName,
      id: allocateModFileId(catalog),
      hashValue,
      filePath: relativePath, // Use the relative path in mods folder
      loadOrder: file.loadOrder ?? {},
      requiredBy: file.requiredBy ?? [],
      sidecarOnly: file.sidecarOnly ?? false,
      url: file.url ?? '',
      version: file.version ?? ''
    }
    debug('Created new catalog entry:', createdFile)
    // Add to catalog
    catalog.push(createdFile)
    // Save updated catalog
    debug(`Writing updated catalog with ${catalog.length} entries to ${MOD_FILE_CATALOG}`)
    await writeCatalog(catalog)
    debug(`Catalog file saved successfully`)
    return { file: await resolveLinkedFile(createdFile), existing: false }
  } catch (error: unknown) {
    log.error('Error adding mod file to catalog:', error)
    throw new Error(
      `Failed to add mod file to catalog: ${error instanceof Error ? error.message : String(error)}`
    )
  }
}

// Update a mod file in the catalog
export function updateModFileInCatalog(
  id: number | string,
  updates: Partial<IModFile>
): Promise<IModFile> {
  return mutateCatalog(() => updateCatalogFile(id, updates))
}

async function updateCatalogFile(
  id: number | string,
  updates: Partial<IModFile>
): Promise<IModFile> {
  try {
    const catalog = await getModFileCatalog({ resolveLinked: false })
    // Compare as strings to be safe against numeric/string ID mismatches
    const index = catalog.findIndex((f) => String(f.id) === String(id))

    if (index === -1) {
      log.error(
        `[DEBUG] Catalog update failed: Mod file with ID ${id} not found in catalog. Content of catalog IDs:`,
        catalog.map((f) => f.id)
      )
      throw new Error(`Mod file with ID ${id} not found in catalog`)
    }

    // Metadata edits cannot change storage ownership or the pinned content.
    const updatedFile = {
      ...catalog[index],
      ...updates,
      storage: catalog[index].storage,
      registryMetadata: recordRegistryEdits(catalog[index], updates),
      ...(catalog[index].storage
        ? { filePath: catalog[index].filePath, hashValue: catalog[index].hashValue }
        : {})
    }
    catalog[index] = updatedFile

    await writeCatalog(catalog)
    debug(`Successfully updated mod file ${id} in catalog (new name: ${updates.name})`)
    return resolveLinkedFile(updatedFile)
  } catch (error: unknown) {
    log.error(`Error updating mod file ${id} in catalog:`, error)
    throw new Error(
      `Failed to update mod file: ${error instanceof Error ? error.message : String(error)}`
    )
  }
}

export async function deleteModFileFromCatalog(
  fileId: number,
  deleteFile = false
): Promise<DeleteModFileResult> {
  const { results } = await deleteModFilesFromCatalog([fileId], deleteFile)
  if (!results.length) throw new Error(`File with ID ${fileId} not found in catalog`)
  const { fileOutcome, filePath } = results[0]
  return { fileOutcome, filePath }
}

/** One queued mutation and one catalogue write, without expanding dependencies. */
export function deleteModFilesFromCatalog(
  fileIds: number[],
  deleteFile = false
): Promise<BulkDeleteModFilesResult> {
  return mutateCatalog(async () => {
    const catalog = await getModFileCatalog({ resolveLinked: false })
    const byId = new Map(catalog.map((file) => [file.id, file]))
    const results: BulkDeleteModFilesResult['results'] = []
    const missingFileIds: number[] = []
    for (const fileId of new Set(fileIds)) {
      const file = byId.get(fileId)
      if (!file) {
        missingFileIds.push(fileId)
        continue
      }
      results.push({ fileId, ...(await deleteCatalogFileOnDisk(file, deleteFile)) })
    }
    if (results.length) {
      const removedIds = new Set(results.map((result) => result.fileId))
      await writeCatalog(catalog.filter((file) => !removedIds.has(file.id)))
    }
    return { results, missingFileIds }
  })
}

async function deleteCatalogFileOnDisk(
  file: IModFile,
  deleteFile: boolean
): Promise<DeleteModFileResult> {
  // Use persisted storage identity, never a renderer-supplied path or availability.
  // Linked originals remain protected even when their library has been unlinked.
  if (!deleteFile || file.storage) return { fileOutcome: 'not-requested' }
  if (!file.filePath) return { fileOutcome: 'already-absent' }

  let filePath: string | undefined
  try {
    filePath = await resolveModFilePath(file.filePath)
    if (!(await fs.pathExists(filePath))) return { fileOutcome: 'already-absent', filePath }
    await fs.remove(filePath)
    if (await fs.pathExists(filePath)) return { fileOutcome: 'failed', filePath }
    return { fileOutcome: 'deleted', filePath }
  } catch (error: unknown) {
    log.warn(`Failed to delete catalogue file from disk: ${filePath || file.filePath}`, error)
    return { fileOutcome: 'failed', filePath }
  }
}
