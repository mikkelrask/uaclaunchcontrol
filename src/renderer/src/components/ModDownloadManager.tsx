import { useEffect, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { X } from 'lucide-react'
import type { UseModDownloadsReturn } from '@/hooks/useModDownloads'
import { useToast } from '@/hooks/use-toast'
import { api } from '@/api'
import type { ModDownloadEvent, ModDownloadRegistryMeta } from '@shared/modDownload'
import type { ArchiveScanResult } from '@/types/archiveImport'
import { ArchiveImportModal } from '@/components/ArchiveImportModal'
import { Card, CardContent } from '@/components/ui/card'
import { Progress } from '@/components/ui/progress'
import { Button } from '@/components/ui/button'

import { createLogger } from '@shared/logger'
import { getArchiveExtension } from '@shared/archive'
import { withProtocolOffer } from '@/components/catalog/importNotification'
import { recordNotification } from '@/lib/notifications'
import { createProtocolFromFiles } from '@/lib/install/createProtocolFromFiles'
import { useTranslate } from '@tolgee/react'

const log = createLogger('ModDownloadManager')

interface ArchiveImportState {
  scanResult: ArchiveScanResult
  filePath: string
  registryMeta?: ModDownloadRegistryMeta
}

interface ModDownloadManagerProps {
  /** Shared download state — the card stack renders inside the toast
   *  viewport (Toaster), this component owns the handoff/invalidation. */
  modDownloads: UseModDownloadsReturn
}

/**
 * Owns the in-app mod download lifecycle: zip/rar/7z completions hand off to
 * the ArchiveImportModal, catalog additions invalidate catalog/protocol queries.
 * The download cards themselves render in the Toaster, stacked with the
 * regular toast notifications in one bottom-right column.
 */
export function ModDownloadManager({ modDownloads }: ModDownloadManagerProps): React.ReactElement {
  const { downloads, dismiss } = modDownloads
  const queryClient = useQueryClient()
  const { toast } = useToast()
  const [archiveImport, setArchiveImport] = useState<ArchiveImportState | null>(null)
  const scannedArchiveIds = useRef<Set<string>>(new Set())
  const invalidatedIds = useRef<Set<string>>(new Set())

  // Hand off completed archive downloads to the ArchiveImportModal. The card is
  // dismissed since the modal takes over; a cancelled modal leaves the file in
  // the downloads dir (same as an OS downloads folder).
  useEffect(() => {
    for (const event of Object.values(downloads)) {
      if (event.state !== 'completed' || !event.filePath) continue
      if (!getArchiveExtension(event.filePath)) continue
      if (scannedArchiveIds.current.has(event.id)) continue
      scannedArchiveIds.current.add(event.id)
      dismiss(event.id)
      void openArchiveImport(event.filePath, event.registry)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [downloads, dismiss])

  // Refresh catalog-backed UI whenever a download lands in the catalog.
  useEffect(() => {
    let changed = false
    for (const event of Object.values(downloads)) {
      if (event.state !== 'completed') continue
      if (!event.catalogEntry) continue
      if (invalidatedIds.current.has(event.id)) continue
      invalidatedIds.current.add(event.id)
      const notification = withProtocolOffer(
        {
          title: event.filePath
            ? 'Download complete'
            : event.alreadyInCatalog
              ? 'Already in catalog'
              : 'Added to catalog',
          description: event.catalogEntry.name || event.catalogEntry.fileName || ''
        },
        [event.catalogEntry]
      )
      recordNotification({
        id: `mod-download-${event.id}`,
        title: notification.title,
        description: notification.description,
        action: notification.historyAction
      })
      changed = true
    }
    if (changed) {
      void queryClient.invalidateQueries({ queryKey: ['/api/mod-files/catalog'] })
      void queryClient.invalidateQueries({ queryKey: ['/api/mod-files/catalog/search'] })
      // Protocol detail/list queries — a downloaded file may restore a
      // previously-missing entry in an open protocol's file list.
      void queryClient.invalidateQueries({ queryKey: ['/api/protocols'] })
    }
  }, [downloads, queryClient])

  const openArchiveImport = async (
    filePath: string,
    registryMeta?: ModDownloadRegistryMeta
  ): Promise<void> => {
    try {
      toast({ title: 'SYSTEM: decompressing', description: 'Analyzing archive contents.' })
      const scan = (await api.archiveScan(filePath)) as ArchiveScanResult
      setArchiveImport({ scanResult: scan, filePath, registryMeta })
    } catch (error: unknown) {
      log.error(error)
      toast({
        title: 'FATAL: archive_scan_failed',
        description: error instanceof Error ? error.message : 'Failed to scan archive',
        variant: 'destructive'
      })
    }
  }

  const handleArchiveImportComplete = async (): Promise<void> => {
    await queryClient.invalidateQueries({ queryKey: ['/api/mod-files/catalog'] })
    await queryClient.invalidateQueries({ queryKey: ['/api/mod-files/catalog/search'] })
    setArchiveImport(null)
  }

  return (
    <>
      {archiveImport && (
        <ArchiveImportModal
          open
          scanResult={archiveImport.scanResult}
          archiveFilePath={archiveImport.filePath}
          registryMeta={archiveImport.registryMeta}
          onOpenChange={(open) => {
            if (!open) setArchiveImport(null)
          }}
          onImportComplete={handleArchiveImportComplete}
        />
      )}
    </>
  )
}

/** One download card — rendered by the Toaster inside the toast viewport. */
export function DownloadCard({
  event,
  fileName,
  onCancel,
  onDismiss
}: {
  event: ModDownloadEvent
  fileName?: string
  onCancel: () => void
  onDismiss: () => void
}): React.ReactElement {
  const { t } = useTranslate('desktop')
  const [creating, setCreating] = useState(false)
  const active =
    event.state === 'preparing' || event.state === 'started' || event.state === 'progress'
  const transferring = event.state === 'started' || event.state === 'progress'

  let title: string
  if (event.state === 'preparing') {
    title = event.message
  } else if (event.state === 'completed') {
    if (event.filePath) title = 'Download complete'
    else title = event.alreadyInCatalog ? 'Already in catalog' : 'Added to catalog'
  } else if (event.state === 'cancelled') {
    title = 'Download cancelled'
  } else if (event.state === 'error') {
    title = 'Download failed'
  } else {
    title = fileName || 'Downloading…'
  }

  return (
    <Card className="shadow-lg" data-testid="mod-download-card">
      <CardContent className="p-3">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-medium">{title}</p>
            {event.state === 'error' && (
              <p className="mt-0.5 text-xs text-destructive">{event.message}</p>
            )}
            {event.state === 'completed' && event.catalogEntry?.name && (
              <p className="mt-0.5 truncate text-xs text-muted-foreground">
                {event.catalogEntry.name}
              </p>
            )}
            {event.state === 'completed' && event.catalogEntry && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="mt-2"
                disabled={creating}
                onClick={async () => {
                  setCreating(true)
                  const opened = await createProtocolFromFiles([event.catalogEntry!.id])
                  setCreating(false)
                  if (opened) onDismiss()
                }}
              >
                {t('catalog.selection.createProtocol', 'Create Protocol')}
              </Button>
            )}
            {transferring && (
              <div className="mt-2 flex items-center gap-2">
                <Progress
                  value={event.state === 'progress' ? event.percent : 0}
                  className="h-2 flex-1"
                />
                {event.state === 'progress' && (
                  <span className="shrink-0 text-xs text-muted-foreground">
                    {Math.round(event.percent)}%
                  </span>
                )}
              </div>
            )}
          </div>
          <div className="flex shrink-0 items-center gap-1">
            {active && (
              <Button variant="outline" size="sm" onClick={onCancel}>
                Cancel
              </Button>
            )}
            {!active && (
              <Button variant="ghost" size="icon" onClick={onDismiss} aria-label="Dismiss">
                <X />
              </Button>
            )}
          </div>
        </div>
      </CardContent>
    </Card>
  )
}
