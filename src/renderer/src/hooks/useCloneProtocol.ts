import { useMutation } from '@tanstack/react-query'
import { useTranslate } from '@tolgee/react'
import { useLocation } from 'wouter'
import { api } from '@/api'
import { useToast } from '@/hooks/use-toast'
import { buildProtocolClone } from '@/lib/protocolClone'
import type { ProtocolExportSource } from '@/lib/protocolExport'
import { setPendingProtocolImport } from '@/lib/install/pendingProtocolImport'
import type { IProtocol } from '@shared/schema'

interface Options extends ProtocolExportSource {
  prepareProtocol: () => Promise<IProtocol>
  onClose: () => void
}

export function useCloneProtocol({ prepareProtocol, onClose, ...source }: Options) {
  const { t } = useTranslate('desktop')
  const { toast } = useToast()
  const [, navigate] = useLocation()
  const clone = useMutation({
    mutationFn: async () => {
      // Fetch the complete current list: the Launch view may be filtered or stale.
      const protocols = await api.getProtocols()
      const protocol = await prepareProtocol()
      return buildProtocolClone({ ...source, protocol }, api, protocols)
    },
    onSuccess: (document) => {
      setPendingProtocolImport(document, 'clone')
      onClose()
      // Hash navigation preserves an earlier tab query unless explicitly replaced.
      navigate('/install?tab=install')
    },
    onError: (error) => {
      toast({
        title: t('protocol.clone.failed', 'Could not clone protocol'),
        description: error instanceof Error ? error.message : String(error),
        variant: 'destructive'
      })
    }
  })
  return { handleClone: () => clone.mutate(), isCloning: clone.isPending }
}
