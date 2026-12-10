import { getTranslate } from '@/lib/i18n'
import { api } from '@/api'
import { useToast } from '@/hooks/use-toast'
import { buildProtocolExport } from '@/lib/protocolExport'
import type { IProtocol, InsertModFile, IDoomVersion, ISourcePort } from '@shared/schema'

/** Download readable JSON with a .uac-protocol extension and the active private config. */
export function useExportModpack(
  initialProtocol: IProtocol,
  files: InsertModFile[],
  doomVersions: IDoomVersion[] | undefined,
  sourcePorts: ISourcePort[],
  prepareProtocol?: () => Promise<IProtocol>,
  defaultSourcePortId?: string
): { handleExport: () => Promise<void> } {
  const { toast } = useToast()
  const handleExport = async (): Promise<void> => {
    const { t } = getTranslate('desktop')
    try {
      const protocol = prepareProtocol ? await prepareProtocol() : initialProtocol
      const { document, fileName } = await buildProtocolExport(
        { protocol, files, doomVersions, sourcePorts, defaultSourcePortId },
        api
      )
      const blob = new Blob([JSON.stringify(document, null, 2)], { type: 'application/json' })
      const url = URL.createObjectURL(blob)
      try {
        const link = window.document.createElement('a')
        link.href = url
        link.download = fileName
        link.click()
      } finally {
        URL.revokeObjectURL(url)
      }
      toast({
        title: 'SYSTEM: export_done',
        description: document.game.protocolConfig
          ? t('protocol.share.exportedWithSettings', 'Protocol exported with its current settings.')
          : t('protocol.share.exported', 'Protocol exported.')
      })
    } catch (error) {
      toast({
        title: t('protocol.share.exportFailed', 'Could not export protocol'),
        description: error instanceof Error ? error.message : String(error),
        variant: 'destructive'
      })
    }
  }
  return { handleExport }
}
