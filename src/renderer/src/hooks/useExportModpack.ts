import { getTranslate } from '@/lib/i18n'
import { api } from '@/api'
import { useToast } from '@/hooks/use-toast'
import { slugify } from '@/lib/utils'
import type { IProtocol, InsertModFile, IDoomVersion, ISourcePort } from '@shared/schema'

import { createLogger } from '@shared/logger'

const log = createLogger('useExportModpack')
/** Builds and downloads a `.uac-modpack` JSON export, inlining referenced config file contents. */
export function useExportModpack(
  initialProtocol: IProtocol,
  files: InsertModFile[],
  doomVersions: IDoomVersion[] | undefined,
  sourcePorts: ISourcePort[],
  prepareProtocol?: () => Promise<IProtocol>
): { handleExport: () => Promise<void> } {
  const { toast } = useToast()

  const exportModpack = async (): Promise<void> => {
    const { t } = getTranslate('desktop')
    const protocol = prepareProtocol ? await prepareProtocol() : initialProtocol

    const doomVersion = doomVersions?.find((v) => v.id === protocol.doomVersionId)
    const portName = protocol.sourcePortId
      ? sourcePorts.find((p) => p.id === protocol.sourcePortId)?.name || 'gzdoom'
      : 'gzdoom'

    // Collect config file contents referenced by files and protocol
    const configs: NonNullable<import('@/lib/install/types').UacModpackImport['configs']> = {}

    // From file configTemplates
    for (const f of files) {
      if (f.configTemplate?.md5Hash && !configs[f.configTemplate.md5Hash]) {
        try {
          const content = await api.readConfigContent(f.configTemplate.md5Hash)
          configs[f.configTemplate.md5Hash] = {
            content,
            fileName: f.configTemplate.originalFileName || f.configTemplate.configFile,
            sourcePortFamily: f.configTemplate.sourcePortFamily,
            name: f.configTemplate.name
          }
        } catch {
          log.warn(`Failed to read config ${f.configTemplate.md5Hash} for export`)
        }
      }
    }

    // Export the working copy, including in-game changes, rather than its original template.
    let exportedConfig: IProtocol['protocolConfig']
    if (protocol.protocolConfig) {
      const snapshot = await api.snapshotProtocolConfig(protocol.protocolConfig.configFile)
      configs[snapshot.hash] = {
        content: snapshot.content,
        fileName: snapshot.fileName,
        name: protocol.title || protocol.name,
        sourcePortFamily: protocol.protocolConfig.sourcePortFamily
      }
      exportedConfig = { ...protocol.protocolConfig, templateHash: snapshot.hash }
    }

    // Screenshot: a bare filename lives in the local images directory and
    // won't exist on whatever machine imports this JSON, so embed its bytes
    // as base64. A URL is already portable — just carry it through as text,
    // same as everything else in this export.
    const isLocalScreenshot =
      !!protocol.screenshotPath &&
      !protocol.screenshotPath.startsWith('http') &&
      !protocol.screenshotPath.includes('/') &&
      !protocol.screenshotPath.includes('\\')

    let screenshot: { fileName: string; mimeType: string; data: string } | undefined
    if (isLocalScreenshot) {
      try {
        screenshot = await api.readScreenshotContent(protocol.screenshotPath!)
      } catch {
        log.warn('Failed to read screenshot for export')
      }
    }

    const exportData = {
      format: 'uac-modpack',
      version: '1.2',
      game: {
        title: protocol.title || protocol.name,
        description: protocol.description || '',
        doomVersionSlug: doomVersion?.slug || '',
        sourcePort: portName,
        launchParameters: protocol.launchParameters || '',
        ...(exportedConfig ? { protocolConfig: exportedConfig } : {}),
        ...(protocol.screenshotPath && !isLocalScreenshot
          ? { screenshotPath: protocol.screenshotPath }
          : {}),
        ...(screenshot ? { screenshot } : {})
      },
      // Load order isn't a per-file field — it's the position of each entry
      // in this array. IModFile.loadOrder is unrelated (catalog-only,
      // relative dependency ordering for the "add required files" combobox),
      // so exporting it here just implied false precision.
      files: files.map((f) => ({
        name: f.name || f.fileName,
        hashValue: f.hashValue || '',
        url: f.url || '',
        ...(f.configTemplate ? { configHash: f.configTemplate.md5Hash } : {})
      })),
      ...(Object.keys(configs).length > 0 ? { configs } : {})
    }

    const jsonStr = JSON.stringify(exportData, null, 2)
    const blob = new Blob([jsonStr], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `${slugify(protocol.title || protocol.name || 'modpack')}.json`
    a.click()
    URL.revokeObjectURL(url)

    const extras = [
      Object.keys(configs).length > 0 ? t('library.export.configs', 'configs') : null,
      screenshot ? t('library.export.screenshot', 'screenshot') : null
    ].filter(Boolean)
    toast({
      title: 'SYSTEM: export_done',
      description:
        extras.length > 0
          ? t('library.export.withExtras', 'Modpack downloaded with {extras}', {
              extras: extras.join(' + ')
            })
          : t('library.export.complete', 'Modpack downloaded')
    })
  }

  const handleExport = async (): Promise<void> => {
    try {
      await exportModpack()
    } catch (error) {
      const { t } = getTranslate('desktop')
      toast({
        title: t('config.choice.exportFailed', 'Could not export configuration'),
        description: error instanceof Error ? error.message : String(error),
        variant: 'destructive'
      })
    }
  }
  return { handleExport }
}
