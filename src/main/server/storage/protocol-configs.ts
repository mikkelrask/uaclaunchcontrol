import fs from 'fs-extra'
import path from 'path'
import os from 'os'
import { randomUUID, createHash } from 'crypto'
import type { ConfigChoice } from '@shared/protocol-config'
import type { ISourcePort, ModProtocolConfig } from '@shared/schema'
import { CFGS_DIR } from './paths'
import { getSettings, resolvePath } from './core'
import { storedConfigPath } from './config-file-path'
export { storedConfigPath } from './config-file-path'
import { writeDraftConfig } from './config-drafts'
import { isConfigInUse } from '../services/configSessions'

/** Conservative discovery: ambiguity is an error, never a guess at the user's settings. */
export async function currentConfigPaths(port: ISourcePort): Promise<string[]> {
  if (!['uzdoom', 'gzdoom', 'zdoom', 'lzdoom', 'zandronum'].includes(port.family)) return []
  const family = port.family
  const home = os.homedir()
  const flatpakIds: Partial<Record<ISourcePort['family'], string>> = {
    gzdoom: 'org.zdoom.GZDoom',
    uzdoom: 'org.zdoom.UZDoom',
    zandronum: 'com.zandronum.Zandronum'
  }
  const flatpakId = flatpakIds[family]
  const executableDir = path.dirname(resolvePath(port.executablePath))
  const roots =
    process.platform === 'win32'
      ? [
          executableDir,
          path.join(process.env.APPDATA || path.join(home, 'AppData/Roaming'), family),
          path.join(home, 'Documents/My Games', family)
        ]
      : process.platform === 'darwin'
        ? [
            path.join(home, 'Library/Preferences'),
            path.join(home, 'Library/Application Support', family)
          ]
        : [
            path.join(
              family === 'uzdoom'
                ? process.env.XDG_CONFIG_HOME || path.join(home, '.config')
                : path.join(home, '.config'),
              family
            ),
            path.join(home, `.${family}`),
            ...(flatpakId ? [path.join(home, '.var/app', flatpakId, '.config', family)] : [])
          ]
  const names = [`${family}.ini`, `${family}_portable.ini`]
  if (process.platform === 'win32') names.push(`${family}-${os.userInfo().username}.ini`)
  const candidates = roots.flatMap((root) => names.map((name) => path.join(root, name)))
  const found: string[] = []
  for (const candidate of candidates) {
    if ((await fs.stat(candidate).catch(() => null))?.isFile()) {
      const real = await fs.realpath(candidate)
      if (!found.includes(real)) found.push(real)
    }
  }
  return found
}

export async function prepareProtocolConfig(
  protocolId: string,
  sourcePortId: string,
  choice: ConfigChoice,
  draftId?: string
): Promise<ModProtocolConfig> {
  if (!/^[\w-]+$/.test(protocolId)) throw new Error('Invalid protocol ID')
  const settings = await getSettings()
  const port = settings.sourcePorts.find((p) => p.id === sourcePortId)
  if (!port) throw new Error('Select a source port before preparing its configuration.')
  let source: string | undefined
  if (choice.kind === 'current') {
    const paths = await currentConfigPaths(port)
    if (paths.length !== 1)
      throw new Error(
        paths.length
          ? 'Several source port configs were found. Use Import config to choose the one you use.'
          : 'No current source port config was found. Use Import config to choose your settings file, or start fresh.'
      )
    source = paths[0]
  } else if (choice.kind === 'template') {
    if (!choice.templateHash || !/^[\w-]+$/.test(choice.templateHash))
      throw new Error('Invalid template hash')
    if (choice.sourcePortFamily && choice.sourcePortFamily !== port.family)
      throw new Error('The template is intended for a different source port.')
    const names = await fs.readdir(CFGS_DIR)
    const name = names.find(
      (name) => name.startsWith(`${choice.templateHash}.`) && /\.(ini|cfg|conf|json)$/i.test(name)
    )
    if (!name)
      throw new Error(
        'Configuration template is missing. Import it again or choose another configuration.'
      )
    source = storedConfigPath(name)
  } else if (choice.kind !== 'fresh')
    throw new Error('Choose a private configuration starting point.')
  // Every preparation is a new revision. Neither templates nor saved working copies are overwritten.
  const ext = source ? path.extname(source) : '.ini'
  const configFile = `${protocolId}-${randomUUID()}${ext}`
  await fs.ensureDir(CFGS_DIR)
  await writeDraftConfig(configFile, draftId, async () => {
    if (source)
      await fs.copy(source, storedConfigPath(configFile), { overwrite: false, errorOnExist: true })
    else await fs.writeFile(storedConfigPath(configFile), '', { flag: 'wx' })
  })
  return {
    configFile,
    source: choice.kind,
    sourceName: choice.sourceName || (source ? path.basename(source) : undefined),
    sourcePortFamily: port.family,
    ...(choice.kind === 'template' ? { templateHash: choice.templateHash } : {})
  }
}

export async function snapshotProtocolConfig(configFile: string) {
  const file = storedConfigPath(configFile)
  const checkStopped = (): void => {
    if (isConfigInUse(file))
      throw new Error(
        'Close the game before exporting this protocol so its latest settings can be saved.'
      )
  }
  checkStopped()
  const content = await fs.readFile(file, 'utf8')
  checkStopped()
  const hash = createHash('md5').update(content).digest('hex')
  return { hash, content, fileName: configFile }
}
