import type { IModFile } from '@shared/schema'
import { ToastAction } from '@/components/ui/toast'
import { toast } from '@/hooks/use-toast'
import { getTranslate } from '@/lib/i18n'
import { createProtocolFromFiles } from '@/lib/install/createProtocolFromFiles'

/** Enrich the existing success message rather than emitting another notification. */
export function withProtocolOffer(
  notification: Parameters<typeof toast>[0],
  files: IModFile[],
  enabled = true
): Parameters<typeof toast>[0] {
  const fileIds = [...new Set(files.map((file) => file.id))]
  if (!enabled || !fileIds.length) return notification
  const { t } = getTranslate('desktop')
  const label = t('catalog.selection.createProtocol', 'Create Protocol')
  return {
    ...notification,
    duration: 10000,
    action: (
      <ToastAction
        data-testid="create-protocol-notification"
        altText={label}
        onClick={() => void createProtocolFromFiles(fileIds)}
      >
        {label}
      </ToastAction>
    ),
    historyAction: { kind: 'create-protocol', payload: { fileIds } }
  }
}
