import type { IProtocol, InsertModFile, IDoomVersion, ISourcePort } from '@shared/schema'
import type { UacModpackImport } from './install/types'
import { PROTOCOL_EXTENSION, PROTOCOL_VERSION } from './install/protocolDocument'
import { slugify } from './utils'

export interface ProtocolExportSource {
  protocol: IProtocol
  files: InsertModFile[]
  doomVersions?: IDoomVersion[]
  sourcePorts: ISourcePort[]
  defaultSourcePortId?: string
}
export interface ProtocolExportAssets {
  snapshotProtocolConfig: (
    fileName: string
  ) => Promise<{ hash: string; content: string; fileName: string }>
  readScreenshotContent: (
    fileName: string
  ) => Promise<{ fileName: string; mimeType: string; data: string }>
}

/** A share is a recipe plus the active settings snapshot, never a set of starter templates. */
export async function buildProtocolExport(
  { protocol, files, doomVersions, sourcePorts, defaultSourcePortId }: ProtocolExportSource,
  assets: ProtocolExportAssets
) {
  const title = protocol.title || protocol.name || 'protocol'
  const slug = slugify(title) || 'protocol'
  const port =
    sourcePorts.find((p) => p.id === protocol.sourcePortId) ||
    sourcePorts.find((p) => p.id === defaultSourcePortId) ||
    sourcePorts.find((p) => !p.ignored)
  const configs: NonNullable<UacModpackImport['configs']> = {}
  let protocolConfig: UacModpackImport['game']['protocolConfig']
  if (protocol.protocolConfig) {
    // Failure is fatal: a share missing its tuned settings is a different experience.
    const snapshot = await assets.snapshotProtocolConfig(protocol.protocolConfig.configFile)
    const extension = /\.(ini|cfg|conf|json)$/i.exec(snapshot.fileName)?.[0] || '.ini'
    const fileName = `${slug}${extension}`
    const sourcePortFamily = protocol.protocolConfig.sourcePortFamily || port?.family
    configs[snapshot.hash] = { content: snapshot.content, fileName, name: title, sourcePortFamily }
    protocolConfig = { configFile: fileName, templateHash: snapshot.hash, sourcePortFamily }
  }
  const localScreenshot =
    !!protocol.screenshotPath &&
    !/^(?:https?:|\/|\\)/i.test(protocol.screenshotPath) &&
    !/[\\/]/.test(protocol.screenshotPath)
  const screenshot = localScreenshot
    ? await assets.readScreenshotContent(protocol.screenshotPath!)
    : undefined
  const document: UacModpackImport = {
    format: 'uac-modpack',
    version: PROTOCOL_VERSION,
    game: {
      title,
      description: protocol.description || '',
      doomVersionSlug: doomVersions?.find((v) => v.id === protocol.doomVersionId)?.slug || '',
      sourcePort: port?.name,
      sourcePortFamily: port?.family,
      sourcePortVersion: port?.version,
      launchParameters: protocol.launchParameters || '',
      ...(protocolConfig ? { protocolConfig } : {}),
      ...(screenshot ? { screenshot } : {}),
      ...(protocol.screenshotPath && !localScreenshot
        ? { screenshotPath: protocol.screenshotPath }
        : {})
    },
    files: files.map((f) => ({
      name: f.name || f.fileName || '',
      hashValue: f.hashValue || '',
      url: f.url || ''
    })),
    ...(protocolConfig ? { configs } : {})
  }
  return { document, fileName: `${slug}${PROTOCOL_EXTENSION}` }
}
