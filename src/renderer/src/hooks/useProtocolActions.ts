import { useTranslate } from '@tolgee/react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { api } from '@/api'
import { useToast } from '@/hooks/use-toast'
import { dispatchAchievementEvent, buildUnlockToasts } from '@/lib/achievements'
import type { IProtocol, IModFile, InsertModFile } from '@shared/schema'

import { createLogger } from '@shared/logger'

const log = createLogger('useProtocolActions')
interface UseProtocolActionsArgs {
  protocolId: string
  protocol: IProtocol
  files: InsertModFile[]
  onClose: () => void
  prepareProtocol: () => Promise<IProtocol>
}

interface UseProtocolActionsResult {
  handleSave: () => void
  handleDelete: () => void
  handleLaunch: () => void
  isSaving: boolean
  isDeleting: boolean
  isLaunching: boolean
}

/** Save/delete/test-launch actions for the protocol settings modal. */
export function useProtocolActions({
  protocolId,
  protocol,
  files,
  onClose,
  prepareProtocol
}: UseProtocolActionsArgs): UseProtocolActionsResult {
  const { t } = useTranslate('desktop')

  const { toast } = useToast()
  const queryClient = useQueryClient()

  const updateMutation = useMutation({
    mutationFn: ({
      id,
      protocol,
      files
    }: {
      id: string
      protocol: Partial<IProtocol>
      files: Omit<IModFile, 'id' | 'modId'>[]
    }) => api.updateProtocol(id, protocol, files),
    onSuccess: async (updatedProtocol, variables) => {
      toast({
        title: 'SYSTEM: protocol_saved',
        description: t(
          'library.actions.protocolSettingsSuccessfullySaved',
          'Protocol settings successfully saved.'
        )
      })
      queryClient.invalidateQueries({ queryKey: ['/api/protocols'] })
      queryClient.setQueryData([`/api/protocols/${variables.id}`], {
        protocol: updatedProtocol,
        files: variables.files
      })

      // Dispatch achievement event for PROTOCOL_UPDATED — edits can push a
      // protocol's file count past thresholds that creation didn't reach.
      try {
        const result = await dispatchAchievementEvent({
          type: 'PROTOCOL_UPDATED',
          fileCount: variables.files.length
        })

        const unlockToasts = buildUnlockToasts(result)
        for (const t of unlockToasts) {
          toast({
            title: t.title,
            description: t.description,
            duration: t.duration as 6000 | 8000
          })
        }
      } catch (err: unknown) {
        // Fire-and-forget: don't block the save flow on achievement failures
        log.error('Achievement dispatch failed:', err)
      }

      onClose()
    },
    onError: (error) => {
      toast({
        title: 'FATAL: settings.save()',
        description: t('library.actions.failedToSaveChanges', 'Failed to save changes: {error}', {
          error: String(error)
        }),
        variant: 'destructive'
      })
    }
  })

  const deleteMutation = useMutation({
    mutationFn: (id: string) => api.deleteProtocol(id),
    onSuccess: () => {
      toast({
        title: 'SYSTEM: delete_protocol',
        description: t(
          'library.actions.protocolDeletedSuccessfully',
          'Protocol deleted successfully'
        )
      })
      queryClient.invalidateQueries({ queryKey: ['/api/protocols'] })
      onClose()
    },
    onError: (error) => {
      toast({
        title: 'FATAL: delete_failed',
        description: t(
          'library.actions.failedToDeleteProtocol',
          'Failed to delete protocol: {error}',
          { error: String(error) }
        ),
        variant: 'destructive'
      })
    }
  })

  // Launch mutation — test-launches the current in-memory state (including
  // any unsaved edits), same as InstallPage's Test button. Lets you try
  // changes before committing to Save Changes.
  const launchMutation = useMutation({
    mutationFn: async () => api.testLaunch(await prepareProtocol(), files),
    onSuccess: () => {
      toast({
        title: 'SYSTEM: launch_protocol',
        description: t('library.actions.processIsNowRunning', 'Process "{title}" is now running', {
          title: String(protocol.title)
        })
      })
    },
    onError: (error) => {
      toast({
        title: 'FATAL: launch_protocol',
        description: t(
          'library.actions.failedToLaunchProtocol',
          'Failed to launch protocol: "{error}"',
          { error: String(error) }
        ),
        variant: 'destructive'
      })
    }
  })

  const handleSave = async (): Promise<void> => {
    const filesWithoutIds = files.map((f) => ({
      name: f.name,
      fileName: f.fileName,
      filePath: f.filePath,
      fileType: f.fileType,
      loadOrder: f.loadOrder,
      isRequired: f.isRequired,
      hashValue: f.hashValue,
      url: f.url || '',
      configTemplate: f.configTemplate
    }))

    try {
      const protocol = await prepareProtocol()
      updateMutation.mutate({ id: protocolId, protocol, files: filesWithoutIds })
    } catch (error) {
      toast({
        title: t('config.choice.failed', 'Could not prepare configuration'),
        description: error instanceof Error ? error.message : String(error),
        variant: 'destructive'
      })
    }
  }

  const handleDelete = (): void => {
    deleteMutation.mutate(protocolId)
  }

  const handleLaunch = (): void => {
    launchMutation.mutate()
  }

  return {
    handleSave,
    handleDelete,
    handleLaunch,
    isSaving: updateMutation.isPending,
    isDeleting: deleteMutation.isPending,
    isLaunching: launchMutation.isPending
  }
}
