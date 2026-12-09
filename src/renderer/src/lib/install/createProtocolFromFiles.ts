import { api } from '@/api'
import { toast } from '@/hooks/use-toast'
import { getTranslate } from '@/lib/i18n'
import { queryClient } from '@/lib/queryClient'
import { setPendingProtocolFiles } from './pendingProtocolFiles'

let preparing = false

/** Resolve current catalogue records so notifications can be used from any page or after a restart. */
export async function createProtocolFromFiles(fileIds: number[]): Promise<boolean> {
  if (preparing || !fileIds.length) return false
  preparing = true
  try {
    const selection = await api.resolveModFileSelection(fileIds)
    setPendingProtocolFiles(selection)
    window.location.hash = '/install'
    return true
  } catch {
    const { t } = getTranslate('desktop')
    toast({
      title: t('catalog.selection.prepareFailed', 'Could not prepare protocol'),
      description: t(
        'catalog.notification.tryAgain',
        'Check that the imported files are still in your catalog, then try again from Notifications.'
      ),
      variant: 'destructive'
    })
    void queryClient.invalidateQueries({ queryKey: ['/api/mod-files/catalog'] })
    return false
  } finally {
    preparing = false
  }
}
