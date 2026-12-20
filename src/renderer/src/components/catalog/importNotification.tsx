import type { IModFile, SourceCleanupResult } from '@shared/schema'
import { ToastAction } from '@/components/ui/toast'
import { toast } from '@/hooks/use-toast'
import { getTranslate } from '@/lib/i18n'
import { createProtocolFromFiles } from '@/lib/install/createProtocolFromFiles'

/** Enrich the existing success message rather than emitting another notification. */
export function withProtocolOffer(
  notification: Parameters<typeof toast>[0],
  files: IModFile[],
  enabled = true,
  cleanup?: SourceCleanupResult
): Parameters<typeof toast>[0] {
  const { t } = getTranslate('desktop')
  if (cleanup && typeof notification.description === 'string') {
    let detail: string
    if (cleanup.outcome === 'trashed')
      detail = t('catalog.cleanup.trashed', 'Original moved to the system bin.')
    else if (cleanup.outcome === 'failed')
      detail = t(
        'catalog.cleanup.failed',
        'The import succeeded, but the original could not be moved to the system bin.'
      )
    else if (cleanup.reason === 'protected')
      detail = t(
        'catalog.cleanup.protected',
        'Original kept because it belongs to a linked library or UAC-managed files.'
      )
    else if (cleanup.reason === 'not-copied')
      detail = t(
        'catalog.cleanup.notCopied',
        'Original kept because no new managed copy was needed.'
      )
    else if (cleanup.reason === 'partial-import')
      detail = t(
        'catalog.cleanup.partialKept',
        'Original archive kept because some supported mod files were not imported.'
      )
    else
      detail = t(
        'catalog.cleanup.unverified',
        'Original kept because a safe copy could not be verified.'
      )
    notification = { ...notification, description: `${notification.description} ${detail}` }
  }
  const fileIds = [...new Set(files.map((file) => file.id))]
  if (!enabled || !fileIds.length) return notification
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
