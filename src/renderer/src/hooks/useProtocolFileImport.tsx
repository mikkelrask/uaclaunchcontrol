import { useEffect, useRef } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useTranslate } from '@tolgee/react'
import type { IModFile } from '@shared/schema'
import { api } from '@/api'
import { useToast } from '@/hooks/use-toast'
import { useFileImport } from '@/hooks/useFileImport'
import { useCatalogAdd } from '@/hooks/useCatalogAdd'
import { AddFileDialog } from '@/components/catalog/AddFileDialog'
import { ArchiveImportModal } from '@/components/ArchiveImportModal'
import { notifyMissingSelectionDependencies } from '@/lib/install/catalogSelection'

/** Use the regular import dialogs, then add exactly that import to a protocol. */
export function useProtocolFileImport(onAdd: (files: IModFile[]) => void): {
  browse: (missingFile?: IModFile) => Promise<void>
  dialogs: React.ReactElement
} {
  const { t } = useTranslate('desktop')
  const { toast } = useToast()
  const latestOnAdd = useRef(onAdd)
  const locating = useRef<IModFile | undefined>(undefined)
  useEffect(() => {
    latestOnAdd.current = onAdd
  }, [onAdd])
  const { data: catalogFiles = [] } = useQuery({
    queryKey: ['/api/mod-files/catalog'],
    queryFn: api.getModFileCatalog
  })

  const onImported = async (files: IModFile[]): Promise<void> => {
    const selection = await api.resolveModFileSelection(files.map((file) => file.id))
    const missing = locating.current
    if (
      missing?.hashValue &&
      !selection.files.some((file) => file.hashValue === missing.hashValue)
    ) {
      throw new Error(
        t(
          'install.import.wrongVersion',
          'These files do not match "{name}". Choose the required version.',
          { name: missing.name || missing.fileName || missing.hashValue }
        )
      )
    }
    latestOnAdd.current(selection.files)
    notifyMissingSelectionDependencies(selection, toast)
    locating.current = undefined
  }

  const archive = useFileImport({ onImported })
  const add = useCatalogAdd({
    onImported,
    offerProtocol: false,
    catalogFiles,
    availableRequiredFiles: catalogFiles.filter((file) => !file.sidecarOnly && file.hashValue),
    tryArchiveImport: archive.tryArchiveImport
  })
  const { setIsAddModalOpen } = add
  const { isArchiveModalOpen } = archive
  useEffect(() => {
    if (isArchiveModalOpen) setIsAddModalOpen(false)
  }, [isArchiveModalOpen, setIsAddModalOpen])

  const cancel = (): void => {
    if (add.isAddingFile) return
    add.setIsAddModalOpen(false)
    add.resetAddForm()
    locating.current = undefined
  }
  const confirmLabel = t('install.import.importAndAdd', 'Import and add')

  return {
    browse: async (missingFile) => {
      locating.current = missingFile
      add.resetAddForm()
      await add.handleBrowseFile()
    },
    dialogs: (
      <>
        <AddFileDialog
          open={add.isAddModalOpen}
          onOpenChange={(open) => {
            if (!open) cancel()
          }}
          form={add.addForm}
          setForm={add.setAddForm}
          selectableFiles={add.selectableFilesForAdd}
          requiredModsActions={add.addRequiredMods}
          onAddFile={add.handleAddFile}
          isSubmitting={add.isAddingFile}
          confirmLabel={confirmLabel}
          onBrowseFile={add.handleBrowseFile}
          onBrowseConfigFile={add.handleBrowseConfigFile}
          onClearConfigFile={add.handleClearConfigFile}
          onCancel={cancel}
        />
        <ArchiveImportModal
          offerProtocol={false}
          open={archive.isArchiveModalOpen}
          onOpenChange={(open) => {
            archive.setIsArchiveModalOpen(open)
            if (!open) locating.current = undefined
          }}
          scanResult={archive.archiveScanResult}
          archiveFilePath={archive.archiveFilePath || undefined}
          onImportComplete={archive.handleArchiveImportComplete}
          confirmLabel={confirmLabel}
        />
      </>
    )
  }
}
