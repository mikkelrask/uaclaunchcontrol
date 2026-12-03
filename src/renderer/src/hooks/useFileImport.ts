import { getTranslate } from '@/lib/i18n'
import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useToast } from '@/hooks/use-toast'
import { api } from '@/api'
import type { IModFile } from '@shared/schema'
import { getArchiveExtension } from '@shared/archive'
import type { ArchiveScanResult } from '@/types/archiveImport'

import { createLogger } from '@shared/logger'

const log = createLogger('useFileImport')
interface UseFileImportOptions {
  onChange?: (files: IModFile[]) => void
  onImported?: (files: IModFile[]) => void | Promise<void>
}

interface UseFileImportReturn {
  isArchiveModalOpen: boolean
  setIsArchiveModalOpen: (open: boolean) => void
  archiveScanResult: ArchiveScanResult | null
  archiveFilePath: string

  /** Try to handle a file as a zip/rar/7z archive. Returns true if handled. */
  tryArchiveImport: (filePath: string) => Promise<boolean>

  /** Called when ArchiveImportModal completes an import. */
  handleArchiveImportComplete: (files: IModFile[]) => Promise<void>
}

export function useFileImport({ onChange, onImported }: UseFileImportOptions): UseFileImportReturn {
  const { toast } = useToast()
  const queryClient = useQueryClient()

  const [isArchiveModalOpen, setIsArchiveModalOpen] = useState(false)
  const [archiveScanResult, setArchiveScanResult] = useState<ArchiveScanResult | null>(null)
  const [archiveFilePath, setArchiveFilePath] = useState<string>('')

  const tryArchiveImport = async (filePath: string): Promise<boolean> => {
    const { t } = getTranslate('desktop')

    const ext = getArchiveExtension(filePath)
    if (!ext) return false

    try {
      toast({
        title: 'SYSTEM: decompressing',
        description: t('catalog.importFlow.analyzingContents', 'Analyzing {ext} contents.', {
          ext: String(ext)
        })
      })
      const scan = (await api.archiveScan(filePath)) as ArchiveScanResult
      setArchiveScanResult(scan)
      setArchiveFilePath(filePath)
      setIsArchiveModalOpen(true)
    } catch (error: unknown) {
      log.error(error)
      toast({
        title: 'FATAL: archive_scan_failed',
        description:
          error instanceof Error
            ? error.message
            : t('catalog.importFlow.failedToScanFile', 'Failed to scan {ext} file', {
                ext: String(ext)
              }),
        variant: 'destructive'
      })
    }
    return true
  }

  const handleArchiveImportComplete = async (files: IModFile[]): Promise<void> => {
    const freshCatalog = await api.getModFileCatalog()
    queryClient.setQueryData(['/api/mod-files/catalog'], freshCatalog)
    queryClient.invalidateQueries({ queryKey: ['/api/mod-files/catalog/search'] })
    onChange?.(freshCatalog)
    await onImported?.(files)
    setArchiveScanResult(null)
    setArchiveFilePath('')
  }

  return {
    isArchiveModalOpen,
    setIsArchiveModalOpen,
    archiveScanResult,
    archiveFilePath,
    tryArchiveImport,
    handleArchiveImportComplete
  }
}
