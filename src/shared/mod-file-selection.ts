import { z } from 'zod'
import type { IModFile } from './schema'

export const modFileSelectionSchema = z.object({
  // Zod's .int() also rejects numbers above MAX_SAFE_INTEGER. Older catalogue
  // IDs exist in that range and must round-trip unchanged as opaque identities.
  fileIds: z.array(z.number().positive().refine(Number.isInteger)).min(1)
})

export interface ModFileSelectionResult {
  files: IModFile[]
  missingFileIds: number[]
  missingDependencyHashes: string[]
}

/** Hash identifies content; paths and IDs cover entries that have no hash yet. */
export function isSameModFile(a: IModFile, b: IModFile): boolean {
  if (a.hashValue && b.hashValue) return a.hashValue === b.hashValue
  if (a.filePath && b.filePath) return a.filePath === b.filePath
  return a.id === b.id
}

/** Append new files without changing the order or edits of existing protocol rows. */
export function appendProtocolFiles(current: IModFile[], additions: IModFile[]): IModFile[] {
  const files = [...current]
  for (const file of additions) {
    if (!files.some((existing) => isSameModFile(existing, file))) files.push(file)
  }
  return files
}

/** Fill missing paths by content identity; a same-named different version cannot satisfy a hash. */
export function hydrateMissingProtocolFiles(files: IModFile[], catalog: IModFile[]): IModFile[] {
  let changed = false
  const hydrated = files.map((file) => {
    if (file.filePath) return file
    const match = catalog.find((candidate) =>
      file.hashValue
        ? candidate.hashValue === file.hashValue
        : !!file.fileName && candidate.fileName === file.fileName
    )
    if (!match?.filePath) return file
    changed = true
    return {
      ...match,
      ...file,
      id: match.id,
      filePath: match.filePath,
      storage: match.storage,
      availability: match.availability,
      libraryName: match.libraryName,
      name: file.name || match.name,
      url: file.url || match.url,
      version: file.version || match.version,
      category: file.category || match.category,
      configTemplate: file.configTemplate || match.configTemplate
    }
  })
  return changed ? hydrated : files
}

function protocolFile(file: IModFile): IModFile {
  const extension = (file.fileName || file.filePath || '').split('.').pop()?.toUpperCase()
  const fileType =
    extension === 'PK3' || extension === 'IPK3'
      ? 'PK3'
      : extension === 'DEH' || extension === 'BEX'
        ? 'DEH'
        : extension === 'ZIP'
          ? 'ZIP'
          : 'WAD'
  return { ...file, fileType: file.fileType || fileType, isRequired: true }
}

/**
 * Resolve a bulk selection against one catalogue snapshot. Each configured
 * load-order list is already a flat sequence (not a recursive dependency tree).
 * Expand it in order, keep the first occurrence of shared files, and always
 * retain the selected file even if its load-order metadata omits itself.
 * Selection only reads metadata: no files are copied or catalogue entries edited.
 */
export function resolveModFileSelection(
  catalog: IModFile[],
  fileIds: number[]
): ModFileSelectionResult {
  const byId = new Map(catalog.map((file) => [file.id, file]))
  const byHash = new Map(
    catalog.filter((file) => file.hashValue).map((file) => [file.hashValue!, file])
  )
  let files: IModFile[] = []
  const missingFileIds = new Set<number>()
  const missingDependencyHashes = new Set<string>()

  for (const id of new Set(fileIds)) {
    const selected = byId.get(id)
    if (!selected) {
      missingFileIds.add(id)
      continue
    }
    const group: IModFile[] = []
    const loadOrder = Object.entries(selected.loadOrder || {}).sort((a, b) => a[1] - b[1])
    for (const [hash] of loadOrder) {
      const dependency = byHash.get(hash)
      if (dependency) group.push(protocolFile(dependency))
      else missingDependencyHashes.add(hash)
    }
    group.push(protocolFile(selected))
    files = appendProtocolFiles(files, group)
  }

  return {
    files,
    missingFileIds: [...missingFileIds],
    missingDependencyHashes: [...missingDependencyHashes]
  }
}
