import { withConfigReferences } from '../storage/config-drafts'
import path from 'path'

import * as storage from '../storage'
import { fileService } from './fileService'
import { IProtocol, IModFile, IDoomVersion, IAppSettings } from '@shared/schema'
import { MODS_DIR } from '../storage'
import { storedConfigPath } from '../storage/protocol-configs'
import fs from 'fs-extra'
import { debug } from '@shared/debug'

import { createLogger } from '@shared/logger'
const log = createLogger('gameService')

// Service to handle game-related operations
export class GameService {
  async getAllProtocols(): Promise<IProtocol[]> {
    return storage.getProtocols()
  }

  async getProtocol(id: string): Promise<{ protocol: IProtocol; files: IModFile[] }> {
    const protocolWithFiles = await storage.getProtocol(id)
    const { files, ...protocol } = protocolWithFiles
    return { protocol: { ...protocol, files: files || [] }, files: files || [] }
  }

  async saveProtocol(
    protocol: IProtocol,
    files: IModFile[],
    draftId?: string
  ): Promise<IProtocol | undefined> {
    try {
      if (!protocol.id) {
        protocol.id = Date.now().toString()
        protocol.createdAt = new Date().toISOString()
      }

      const dataToSave = {
        ...protocol,
        files: files || []
      }

      const saved = await storage.saveProtocol(dataToSave, draftId)
      return saved
    } catch (error: unknown) {
      log.error(`Error saving protocol ${protocol.id}:`, error)
      return undefined
    }
  }

  async deleteProtocol(id: string): Promise<boolean> {
    try {
      const filePath = path.join(MODS_DIR, `${id}.json`)
      return await fileService.deleteFile(filePath)
    } catch (error: unknown) {
      log.error(`Error deleting protocol ${id}:`, error)
      return false
    }
  }

  async loadProtocolsFromConfig(): Promise<void> {
    try {
      await storage.getProtocols()
      debug('Checked protocols directory.')
    } catch (error: unknown) {
      log.error('Error during initial protocol loading:', error)
    }
  }

  /**
   * Resolve executable and args for a protocol without launching.
   */
  private async resolveLaunchArgs(
    protocol: Partial<IProtocol>,
    files: IModFile[],
    settings: IAppSettings
  ): Promise<{ executable: string; args: string[] }> {
    // Resolve source port executable
    let executable: string | undefined
    if (protocol.sourcePortId) {
      const port = settings.sourcePorts.find((p) => p.id === protocol.sourcePortId)
      if (port) executable = port.executablePath
    }
    if (!executable && settings.defaultSourcePortId) {
      const port = settings.sourcePorts.find((p) => p.id === settings.defaultSourcePortId)
      if (port) executable = port.executablePath
    }
    if (!executable) {
      const firstPort = settings.sourcePorts.find((p) => !p.ignored)
      if (firstPort) executable = firstPort.executablePath
    }
    if (!executable) {
      throw new Error(
        'No source ports configured. Add at least one source port in Settings > Paths.'
      )
    }
    executable = storage.resolvePath(executable)

    // Load Doom version for args
    const doomVersionId = String(protocol.doomVersionId)
    const doomVersion: Partial<IDoomVersion> | null = doomVersionId
      ? (await storage.getDoomVersion(doomVersionId)) || null
      : null
    let baseArgs: string[] = []
    if (doomVersion && typeof doomVersion.args === 'string') {
      baseArgs = doomVersion.args.split(' ')
    }

    // Refresh linked paths and verify the protocol's pinned content before launch.
    const resolvedFiles = await storage.resolveProtocolFiles(files)
    const fileArgs: string[] = []
    for (const file of resolvedFiles) {
      if (file.storage && (!file.filePath || file.availability !== 'available')) {
        throw new Error(
          `Linked file unavailable (${file.availability || 'missing'}): ${file.name || file.fileName}. Reconnect or rescan its library in Mod Files.`
        )
      }
      if (file.filePath) fileArgs.push(await storage.resolveModFilePath(file.filePath))
      else log.warn(`File ${file.id} for protocol ${protocol.id} is missing filePath.`)
    }
    if (fileArgs.length > 0) fileArgs.unshift('-file')

    // Add save directory
    const saveDir = protocol.saveDirectory || settings.savegamesPath
    let resolvedSaveDir = ''
    if (saveDir) {
      const isAbsolute =
        path.isAbsolute(saveDir) ||
        saveDir.startsWith('~') ||
        saveDir.startsWith('/') ||
        saveDir.includes(':')

      if (isAbsolute) {
        resolvedSaveDir = storage.resolvePath(saveDir)
      } else {
        resolvedSaveDir = path.join(storage.resolvePath(settings.savegamesPath || ''), saveDir)
      }
    }
    const saveArgs: string[] = resolvedSaveDir ? ['-savedir', resolvedSaveDir] : []

    // Add per-protocol config file (-config)
    let configArgs: string[] = []
    if (protocol.protocolConfig?.configFile) {
      const cfgPath = storedConfigPath(protocol.protocolConfig.configFile)
      if (!(await fs.pathExists(cfgPath)))
        throw new Error(
          'The protocol configuration is missing. Replace it in Protocol Settings before launching.'
        )
      if (
        /(?:^|\s)-config(?:\s|=)/i.test(
          [doomVersion?.args, protocol.launchParameters].filter(Boolean).join(' ')
        )
      )
        throw new Error(
          'Remove -config from launch parameters before using a private protocol configuration.'
        )
      configArgs = ['-config', cfgPath]
    }

    // Add custom launch parameters
    let customArgs: string[] = []
    if (protocol.launchParameters) {
      customArgs = protocol.launchParameters.split(' ')
    }

    // Combine all args: baseArgs, fileArgs, configArgs, saveArgs, customArgs
    const args = [...baseArgs, ...fileArgs, ...configArgs, ...saveArgs, ...customArgs]

    // Add IWAD argument if available from doomVersion
    let iwad: string | undefined = undefined
    if (
      doomVersion &&
      typeof doomVersion.defaultIwad === 'string' &&
      doomVersion.defaultIwad.trim()
    ) {
      iwad = doomVersion.defaultIwad
    } else if (doomVersion && typeof doomVersion.args === 'string') {
      const match = doomVersion.args.match(/-iwad\s+(\S+)/i)
      if (match) {
        iwad = match[1]
      }
    }
    // Only add -iwad if not already present in baseArgs
    if (iwad && !baseArgs.some((arg) => arg === '-iwad')) {
      args.unshift('-iwad', storage.resolvePath(iwad))
    }

    return { executable, args }
  }

  async launchProtocol(id: string): Promise<{ success: boolean; message?: string }> {
    try {
      const protocolWithFiles = await storage.getProtocol(id)
      const { files, ...protocol } = protocolWithFiles
      if (!protocol) throw new Error('Protocol not found')

      const settings = await storage.getSettings()
      const { executable, args } = await this.resolveLaunchArgs(protocol, files, settings)

      // Log command for debugging
      const quotedArgs = args.map((arg) =>
        arg.includes(' ') && !arg.startsWith('"') ? `"${arg}"` : arg
      )
      const quotedExecutable =
        executable.includes(' ') && !executable.startsWith('"') ? `"${executable}"` : executable
      debug('Launching command:', quotedExecutable, quotedArgs.join(' '))

      // Launch the game
      const success = await fileService.launchGame(executable, args, protocol.id)

      // Record last launched timestamp
      if (success) {
        protocol.lastLaunchedAt = new Date().toISOString()
        await storage.saveProtocol({ ...protocol, files })
      }

      return { success }
    } catch (error: unknown) {
      log.error(`Error launching protocol ${id}:`, error)
      return { success: false, message: error instanceof Error ? error.message : String(error) }
    }
  }

  /**
   * Launch a protocol directly from form data without saving.
   */
  async testLaunch(
    protocol: Partial<IProtocol>,
    files: IModFile[]
  ): Promise<{ success: boolean; message?: string }> {
    try {
      const settings = await storage.getSettings()
      return await withConfigReferences(async () => {
        const { executable, args } = await this.resolveLaunchArgs(protocol, files, settings)

        // Log command for debugging
        const quotedArgs = args.map((arg) =>
          arg.includes(' ') && !arg.startsWith('"') ? `"${arg}"` : arg
        )
        const quotedExecutable =
          executable.includes(' ') && !executable.startsWith('"') ? `"${executable}"` : executable
        debug('Test launch command:', quotedExecutable, quotedArgs.join(' '))

        const success = await fileService.launchGame(executable, args, 'test')
        return { success }
      })
    } catch (error: unknown) {
      log.error('Error in test launch:', error)
      return { success: false, message: error instanceof Error ? error.message : String(error) }
    }
  }
}

export const gameService = new GameService()
