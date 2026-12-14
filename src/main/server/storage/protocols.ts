// Protocol management
import fs from 'fs-extra'
import path from 'path'
import type { IProtocol, IModFile, IDoomVersion } from '@shared/schema'
import { debug } from '@shared/debug'
import { MODS_DIR } from './paths'
import { initStorage, getSettings, resolvePath, computeFileHash } from './core'
import { getDoomVersions, saveDoomVersions } from './doom-versions'
import { getModFileCatalog } from './mod-catalog'

import { createLogger } from '@shared/logger'
import { resolveLinkedFile } from './library-paths'
import { storedModFile } from './catalog-persistence'
import { withConfigReferences } from './config-drafts'
import { storedConfigPath } from './config-file-path'
import { isGeneratedSaveDirectory, suggestSaveDirectory } from './protocol-names'

const log = createLogger('storage/protocols')
/** Enrich each file in a protocol with catalogue metadata (url, name, version). */
export async function resolveProtocolFiles(files: IModFile[]): Promise<IModFile[]> {
  return createProtocolFileResolver()(files)
}

function indexCatalog(catalog: IModFile[]): Map<string, IModFile> {
  const byHash = new Map<string, IModFile>()
  for (const entry of catalog) {
    if (entry.hashValue) byHash.set(entry.hashValue, entry)
  }
  return byHash
}

/** Reuse one catalogue snapshot per list read, without caching across requests. */
function createProtocolFileResolver(): (files: IModFile[]) => Promise<IModFile[]> {
  let catalogByHash: Promise<Map<string, IModFile>> | undefined
  return async (files) => {
    if (files.length === 0) return files
    try {
      const byHash = await (catalogByHash ??= getModFileCatalog().then(indexCatalog))
      return await Promise.all(
        files.map(async (f) => {
          const catalogEntry = f.hashValue ? byHash.get(f.hashValue) : undefined
          if (!catalogEntry) return resolveLinkedFile(f)
          return {
            ...f,
            filePath: catalogEntry.filePath,
            storage: catalogEntry.storage,
            availability: catalogEntry.availability,
            libraryName: catalogEntry.libraryName,
            url: f.url || catalogEntry.url || '',
            name: f.name || catalogEntry.name || '',
            version: f.version || catalogEntry.version || ''
          }
        })
      )
    } catch {
      return files.map((f) => (f.storage ? { ...f, filePath: '', availability: 'offline' } : f))
    }
  }
}

export function saveProtocol(
  protocolData: IProtocol & { files: IModFile[] },
  draftId?: string
): Promise<IProtocol> {
  return withConfigReferences(() => saveProtocolWithReferences(protocolData, draftId))
}

async function saveProtocolWithReferences(
  protocolData: IProtocol & { files: IModFile[] },
  draftId?: string
): Promise<IProtocol> {
  // Ensure doomVersionId is always a string
  if (protocolData.doomVersionId !== undefined) {
    protocolData.doomVersionId = String(protocolData.doomVersionId)
  }
  try {
    initStorage()
    const settings = await getSettings()
    const targetDir = settings.modsDirectory ? resolvePath(settings.modsDirectory) : MODS_DIR
    const filePath = path.join(targetDir, `${protocolData.id}.json`)

    if (
      !(await fs.pathExists(filePath)) &&
      isGeneratedSaveDirectory(
        protocolData.title || protocolData.name,
        protocolData.saveDirectory || '',
        settings.savegamesPath
      )
    ) {
      const directory = await suggestSaveDirectory(
        protocolData.title || protocolData.name,
        draftId,
        settings
      )
      protocolData.saveDirectory = path.relative(
        resolvePath(settings.savegamesPath || ''),
        directory
      )
    }

    for (const file of protocolData.files) {
      if (!file.hashValue && file.filePath) {
        file.hashValue = await computeFileHash(file.filePath)
      }
    }

    if (
      protocolData.protocolConfig &&
      !(await fs.pathExists(storedConfigPath(protocolData.protocolConfig.configFile)))
    )
      throw new Error(
        'The draft config is no longer available. Import or prepare it again before saving.'
      )
    const temporary = `${filePath}.tmp`
    await fs.writeJSON(
      temporary,
      { ...protocolData, files: protocolData.files.map(storedModFile) },
      { spaces: 2 }
    )
    await fs.rename(temporary, filePath)
    const protocol = { ...protocolData }
    delete (protocol as Record<string, unknown>).files
    return protocol as IProtocol
  } catch (error: unknown) {
    log.error('Error saving mod:', error)
    throw new Error(`Failed to save mod: ${error instanceof Error ? error.message : String(error)}`)
  }
}

export async function getProtocols(): Promise<IProtocol[]> {
  try {
    initStorage()
    const settings = await getSettings()
    const targetDir = settings.modsDirectory ? resolvePath(settings.modsDirectory) : MODS_DIR
    const protocols: IProtocol[] = []
    if (!fs.existsSync(targetDir)) {
      return protocols
    }
    const filenames = await fs.readdir(targetDir)
    const resolveFiles = createProtocolFileResolver()

    for (const filename of filenames) {
      if (filename.endsWith('.json')) {
        const filePath = path.join(targetDir, filename)
        try {
          const data = await fs.readJSON(filePath)
          const protocol = { ...data }
          if (!Array.isArray(protocol.files)) {
            protocol.files = []
          }
          protocol.files = await resolveFiles(protocol.files)
          protocols.push(protocol as IProtocol)
        } catch (err: unknown) {
          log.error(`Error reading protocol file ${filename}:`, err)
        }
      }
    }
    return protocols
  } catch (error: unknown) {
    log.error('Error getting protocols:', error)
    return []
  }
}

export async function getProtocol(protocolId: string): Promise<IProtocol & { files: IModFile[] }> {
  try {
    initStorage()
    const settings = await getSettings()
    const targetDir = settings.modsDirectory ? resolvePath(settings.modsDirectory) : MODS_DIR
    const filePath = path.join(targetDir, `${protocolId}.json`)
    if (!fs.existsSync(filePath)) {
      throw new Error(`Protocol ${protocolId} not found`)
    }
    const data = await fs.readJSON(filePath)
    if (!Array.isArray(data.files)) {
      data.files = []
    }
    data.files = await resolveProtocolFiles(data.files)
    return data as IProtocol & { files: IModFile[] }
  } catch (error: unknown) {
    log.error(`Error getting protocol ${protocolId}:`, error)
    throw new Error(
      `Failed to get protocol: ${error instanceof Error ? error.message : String(error)}`
    )
  }
}

export async function getDoomVersion(id: string): Promise<IDoomVersion | undefined> {
  try {
    const versions = await getDoomVersions()
    return versions.find((v) => v.id === id)
  } catch (error: unknown) {
    log.error(`Error getting Doom version by id ${id}:`, error)
    return undefined
  }
}

export async function updateDoomVersion(
  id: string,
  updates: Partial<IDoomVersion>
): Promise<IDoomVersion> {
  const versions = await getDoomVersions()
  const index = versions.findIndex((v) => v.id === id)
  if (index === -1) {
    throw new Error(`Doom version with ID ${id} not found`)
  }
  const updated = { ...versions[index], ...updates }
  versions[index] = updated
  await saveDoomVersions(versions)
  return updated
}

// Add playtime to a protocol's accumulated playtime
export async function addPlaytime(id: string, sessionSeconds: number): Promise<void> {
  try {
    const settings = await getSettings()
    const targetDir = settings.modsDirectory ? resolvePath(settings.modsDirectory) : MODS_DIR
    const filePath = path.join(targetDir, `${id}.json`)

    if (!fs.existsSync(filePath)) {
      log.warn(`addPlaytime: Protocol ${id} not found`)
      return
    }

    const data = await fs.readJSON(filePath)
    const current = data.playtimeSeconds || 0
    data.playtimeSeconds = current + sessionSeconds
    await fs.writeJSON(filePath, data, { spaces: 2 })

    debug(`Added ${sessionSeconds}s playtime to protocol ${id} (total: ${data.playtimeSeconds}s)`)
  } catch (error: unknown) {
    log.error(`Error adding playtime to protocol ${id}:`, error)
  }
}

export async function deleteProtocol(id: string | number): Promise<boolean | undefined> {
  try {
    const settings = await getSettings()
    const targetDir = settings.modsDirectory ? resolvePath(settings.modsDirectory) : MODS_DIR
    const filePath = path.join(targetDir, `${id}.json`)
    debug('Attempting to delete protocol file:', filePath)
    if (await fs.pathExists(filePath)) {
      await fs.remove(filePath)
      debug('Deleted protocol file:', filePath)
      return true
    } else {
      log.warn('[DEBUG] Protocol file does not exist:', filePath)
      return false
    }
  } catch (error: unknown) {
    log.error('Error deleting protocol:', error)
    return false
  }
}
