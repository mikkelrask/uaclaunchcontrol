import { getCatalogColumnLabel } from '@/lib/i18n/catalog-labels'
import { getCategoryLabel } from '@/lib/i18n/catalog-labels'
import { useTranslate } from '@tolgee/react'
import { getTranslate } from '@/lib/i18n'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Checkbox } from '@/components/ui/checkbox'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { DataTable } from '@/components/ui/data-table'
import { Button } from '@/components/ui/button'
import { LocalLibraries } from '@/components/catalog/LocalLibraries'
import { getCatalogColumns } from '@/components/catalog-columns'
import type { IModFile, CatalogFileDeleteOutcome } from '@shared/schema'
import { Loader2, Plus, Trash2, Upload } from 'lucide-react'
import { useToast } from '@/hooks/use-toast'
import { api } from '@/api'
import { CATEGORIES } from '@shared/categories'
import { ARCHIVE_EXTENSIONS, getArchiveExtension } from '@shared/archive'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ArchiveImportModal } from '@/components/ArchiveImportModal'
import { useFileImport } from '@/hooks/useFileImport'
import { useCatalogAdd } from '@/hooks/useCatalogAdd'
import { useCatalogEdit } from '@/hooks/useCatalogEdit'
import { parseBatContent, resolveRelativePaths } from '@/lib/install/parsers'
import { useFileDrop } from '@/lib/catalog/useFileDrop'
import { AddFileDialog } from '@/components/catalog/AddFileDialog'
import { EditFileDialog } from '@/components/catalog/EditFileDialog'
import { DeleteConfirmDialog } from '@/components/catalog/DeleteConfirmDialog'
import { InfoTooltip } from '@/components/ui/info-tooltip'
import { setPendingProtocolFiles } from '@/lib/install/pendingProtocolFiles'
import { PostImportProtocolOffer } from '@/components/catalog/PostImportProtocolOffer'

import { createLogger } from '@shared/logger'

const log = createLogger('CatalogManagerx')

/**
 * Toast for a catalog deletion, worded from what actually happened to the file
 * on disk — a failed disk deletion still removed the catalog entry.
 */
function deleteOutcomeToast(
  fileOutcome: CatalogFileDeleteOutcome,
  label: string
): { title: string; description: string; variant: 'default' | 'destructive' } {
  const { t } = getTranslate('desktop')

  if (fileOutcome === 'deleted') {
    return {
      title: 'SYSTEM: remove_success',
      description: t(
        'catalog.deletion.deleted',
        'Removed "{name}" from your mod file catalog and deleted its file from disk.',
        { name: label }
      ),
      variant: 'default'
    }
  }
  if (fileOutcome === 'already-absent') {
    return {
      title: 'SYSTEM: remove_success',
      description: t(
        'catalog.deletion.alreadyAbsent',
        'Removed "{name}" from your mod file catalog. Its file was already gone from disk.',
        { name: label }
      ),
      variant: 'default'
    }
  }
  if (fileOutcome === 'failed') {
    return {
      title: 'SYSTEM: file_delete_failed',
      description: t(
        'catalog.deletion.failed',
        'Removed "{name}" from your mod file catalog, but its file could not be deleted from disk — remove it manually.',
        { name: label }
      ),
      variant: 'destructive'
    }
  }
  return {
    title: 'SYSTEM: remove_success',
    description: t('catalog.deletion.removed', 'Removed "{name}" from your mod file catalog.', {
      name: label
    }),
    variant: 'default'
  }
}

interface CatalogManagerProps {
  files: IModFile[]
  onChange: (files: IModFile[]) => void
}

export function CatalogManager({ files, onChange }: CatalogManagerProps): React.ReactElement {
  const { t } = useTranslate('desktop')

  const { toast } = useToast()
  const queryClient = useQueryClient()
  const { data: catalogFiles = [] } = useQuery({
    queryKey: ['/api/mod-files/catalog'],
    queryFn: () => api.getModFileCatalog()
  })

  const availableRequiredFiles = catalogFiles.filter((f) => !f.sidecarOnly && f.hashValue)
  const [importedFiles, setImportedFiles] = useState<IModFile[]>([])
  const handleImported = (completed: IModFile[]): void => {
    setImportedFiles([...new Map(completed.map((file) => [file.id, file])).values()])
  }

  const {
    isArchiveModalOpen,
    setIsArchiveModalOpen,
    archiveScanResult,
    archiveFilePath,
    tryArchiveImport,
    handleArchiveImportComplete
  } = useFileImport({ onChange, onImported: handleImported })

  const {
    addForm,
    setAddForm,
    isAddModalOpen,
    setIsAddModalOpen,
    isAddingFile,
    selectableFilesForAdd,
    addRequiredMods,
    handleAddFile,
    initializeAddFormFromPath,
    handleBrowseFile,
    handleBrowseConfigFile,
    handleClearConfigFile,
    resetLookupState
  } = useCatalogAdd({
    onChange,
    onImported: handleImported,
    catalogFiles,
    availableRequiredFiles,
    tryArchiveImport
  })

  useEffect(() => {
    if (isArchiveModalOpen) setIsAddModalOpen(false)
  }, [isArchiveModalOpen, setIsAddModalOpen])

  const {
    editForm,
    setEditForm,
    isEditModalOpen,
    setIsEditModalOpen,
    selectedFile,
    selectableFilesForEdit,
    editRequiredMods,
    handleOpenEditModal,
    handleSaveEdit,
    handleEditBrowseConfigFile,
    handleEditClearConfigFile
  } = useCatalogEdit({ onChange, catalogFiles, availableRequiredFiles })

  const [deleteTargets, setDeleteTargets] = useState<IModFile[]>([])
  const [isDeleting, setIsDeleting] = useState(false)
  const deleting = useRef(false)
  const [deleteFromDisk, setDeleteFromDisk] = useState(false)

  const { isDraggingFile, handleFileDragOver, handleFileDragLeave, processDrop } = useFileDrop()
  const [showSidecarOnly, setShowSidecarOnly] = useState(false)
  const [fileTypeFilter, setFileTypeFilter] = useState<string>('all')
  const [categoryFilter, setCategoryFilter] = useState<string>('all')
  const [selectedIds, setSelectedIds] = useState<string[]>([])
  const [isPreparingProtocol, setIsPreparingProtocol] = useState(false)
  const preparingProtocol = useRef(false)
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])

  const handleCreateProtocol = async (fileIds = selectedIds.map(Number)): Promise<void> => {
    if (preparingProtocol.current || deleting.current || fileIds.length === 0) return
    preparingProtocol.current = true
    setIsPreparingProtocol(true)
    try {
      const selection = await api.resolveModFileSelection(fileIds)
      if (!mounted.current) return
      setSelectedIds([])
      setImportedFiles([])
      setPendingProtocolFiles(selection)
    } catch (error: unknown) {
      if (!mounted.current) return
      log.error('Failed to prepare protocol from catalogue selection:', error)
      toast({
        title: t('catalog.selection.prepareFailed', 'Could not prepare protocol'),
        description: t(
          'catalog.selection.tryAgain',
          'Check your selected files and try again. Your catalogue will be refreshed.'
        ),
        variant: 'destructive'
      })
      await queryClient.invalidateQueries({ queryKey: ['/api/mod-files/catalog'] })
    } finally {
      preparingProtocol.current = false
      if (mounted.current) setIsPreparingProtocol(false)
    }
  }

  useEffect(() => {
    setSelectedIds((current) => {
      const available = current.filter((id) => files.some((file) => String(file.id) === id))
      return available.length === current.length ? current : available
    })
    setImportedFiles((current) => {
      const available = current.filter((file) => files.some((entry) => entry.id === file.id))
      return available.length === current.length ? current : available
    })
  }, [files])

  const filteredFiles = useMemo(
    () =>
      files.filter(
        (file) =>
          (showSidecarOnly || !file.sidecarOnly) &&
          (fileTypeFilter === 'all' || file.fileType === fileTypeFilter) &&
          (categoryFilter === 'all' || file.category === categoryFilter)
      ),
    [files, showSidecarOnly, fileTypeFilter, categoryFilter]
  )

  const handleFileDrop = async (e: React.DragEvent): Promise<void> => {
    const { t } = getTranslate('desktop')

    const droppedPath = processDrop(e)
    if (!droppedPath) return

    if (getArchiveExtension(droppedPath)) {
      await tryArchiveImport(droppedPath)
      return
    }

    const ext = droppedPath.split('.').pop()?.toUpperCase()
    const validExtensions = ['WAD', 'PK3', 'PK7', 'IPK3', 'DEH', 'BEX', 'BAT']
    if (!ext || !validExtensions.includes(ext)) {
      toast({
        title: 'FATAL: type_unknow',
        description: t(
          'catalog.manager.pleaseOnlyUseSupportedFiles',
          'Please only use supported files: {extensions}',
          {
            extensions: String(
              [
                ...validExtensions.map((supported) => supported.toLowerCase()),
                ...ARCHIVE_EXTENSIONS
              ].join(', ')
            )
          }
        ),
        variant: 'destructive'
      })
      return
    }

    if (ext === 'BAT') {
      try {
        const content = await e.dataTransfer.files[0].text()
        const parsed = parseBatContent(content)
        const resolvedFiles = resolveRelativePaths(droppedPath, parsed.modFiles)

        if (resolvedFiles.length === 0) {
          toast({
            title: 'FATAL: bat_no_files',
            description: t(
              'catalog.manager.noFileEntriesFoundInBatFile',
              'No -file entries found in .bat file'
            ),
            variant: 'destructive'
          })
          return
        }

        const updatedForm = await initializeAddFormFromPath(resolvedFiles[0])
        if (!updatedForm) return

        const additionalReqs = resolvedFiles.slice(1).map((fp, idx) => ({
          hash: '',
          name:
            fp
              .split(/[\\/]/)
              .pop()
              ?.replace(/\.[^.]+$/, '') || fp,
          filePath: fp,
          isNew: true,
          offset: (updatedForm.loadOrder?.length || 0) + idx + 1,
          sidecarOnly: false
        }))

        updatedForm.loadOrder = [...(updatedForm.loadOrder || []), ...additionalReqs]
        setAddForm((prev) => ({ ...prev, ...updatedForm }) as typeof addForm)
        setIsAddModalOpen(true)
      } catch (error: unknown) {
        log.error('Failed to parse .bat:', error)
        toast({
          title: 'FATAL: bat_parse_failed',
          description: t('catalog.manager.failedToParseBatFile', 'Failed to parse .bat file'),
          variant: 'destructive'
        })
      }
      return
    }

    const updatedForm = await initializeAddFormFromPath(droppedPath)
    if (updatedForm) {
      setAddForm((prev) => ({ ...prev, ...updatedForm }) as typeof addForm)
      setIsAddModalOpen(true)
    }
  }

  const openDeleteDialog = (targets: IModFile[]): void => {
    if (isDeleting || isPreparingProtocol) return
    setDeleteTargets(targets)
    setDeleteFromDisk(false)
  }

  const handleDeleteFromCatalog = (file: IModFile): void => openDeleteDialog([file])

  const confirmDelete = async (): Promise<void> => {
    if (!deleteTargets.length || deleting.current) return
    deleting.current = true
    setIsDeleting(true)
    const targets = deleteTargets
    try {
      const result = await api.bulkDeleteFromCatalog(
        targets.map((file) => file.id),
        deleteFromDisk
      )
      if (!mounted.current) return
      const removedIds = new Set([
        ...result.results.map((entry) => entry.fileId),
        ...result.missingFileIds
      ])
      onChange(files.filter((file) => !removedIds.has(file.id)))
      setSelectedIds((ids) => ids.filter((id) => !removedIds.has(Number(id))))
      setDeleteTargets([])

      if (targets.length === 1 && result.results.length === 1) {
        toast(
          deleteOutcomeToast(
            result.results[0].fileOutcome,
            targets[0].name || targets[0].fileName || String(targets[0].id)
          )
        )
      } else {
        const failed = result.results.filter((entry) => entry.fileOutcome === 'failed')
        const descriptions = [
          t(
            'catalog.deletion.bulkRemoved',
            '{count, plural, one {Removed # file from your mod file catalog.} other {Removed # files from your mod file catalog.}}',
            {
              count: result.results.length
            }
          )
        ]
        if (deleteFromDisk) {
          descriptions.push(
            t(
              'catalog.deletion.bulkDiskResults',
              'Files deleted from disk: {deleted}. Already absent: {absent}.',
              {
                deleted: result.results.filter((entry) => entry.fileOutcome === 'deleted').length,
                absent: result.results.filter((entry) => entry.fileOutcome === 'already-absent')
                  .length
              }
            )
          )
        }
        if (failed.length) {
          descriptions.push(
            t(
              'catalog.deletion.bulkDiskFailed',
              '{count, plural, one {# file could not be deleted from disk. Remove it manually: {names}} other {# files could not be deleted from disk. Remove them manually: {names}}}',
              {
                count: failed.length,
                names: failed
                  .map((entry) => targets.find((file) => file.id === entry.fileId))
                  .map((file) => file?.name || file?.fileName || '')
                  .join(', ')
              }
            )
          )
        }
        if (result.missingFileIds.length) {
          descriptions.push(
            t(
              'catalog.deletion.bulkAlreadyRemoved',
              '{count, plural, one {# selected file was already absent from the catalog.} other {# selected files were already absent from the catalog.}}',
              { count: result.missingFileIds.length }
            )
          )
        }
        toast({
          title: failed.length ? 'SYSTEM: file_delete_failed' : 'SYSTEM: remove_success',
          description: descriptions.join(' '),
          variant: failed.length ? 'destructive' : 'default'
        })
      }
    } catch (error: unknown) {
      if (!mounted.current) return
      log.error('Failed to remove catalogue selection:', error)
      toast({
        title: t('catalog.deletion.requestFailed', 'Could not remove selected files'),
        description: t(
          'catalog.deletion.refreshAndRetry',
          'Your catalog will be refreshed. Check the remaining files and try again.'
        ),
        variant: 'destructive'
      })
      setDeleteTargets([])
    } finally {
      // Refresh even after an uncertain response: the backend may have completed.
      void queryClient.invalidateQueries({ queryKey: ['/api/mod-files/catalog'] })
      void queryClient.invalidateQueries({ queryKey: ['/api/mod-files/catalog/search'] })
      deleting.current = false
      if (mounted.current) setIsDeleting(false)
    }
  }

  const selectionBusy = isPreparingProtocol || isDeleting || deleteTargets.length > 0

  const handleOpenUrl = (url: string): void => {
    if (url) {
      window.open(url, '_blank')
    }
  }

  return (
    <div className="space-y-4" data-testid="mod-file-catalog">
      <LocalLibraries catalog={catalogFiles} onChange={onChange} onImported={handleImported} />
      <div
        onClick={handleBrowseFile}
        onDragOver={handleFileDragOver}
        onDragLeave={handleFileDragLeave}
        onDrop={handleFileDrop}
        className={`border-2 border-dashed rounded-lg p-8 cursor-pointer transition-all duration-200 ${
          isDraggingFile
            ? 'border-accent-highlight bg-accent-highlight/10'
            : 'border-app hover:border-accent-highlight/50 hover:bg-app-primary/50'
        }`}
      >
        <div className="flex items-center justify-center gap-2 text-app-muted">
          <Upload className="h-5 w-5" />
          <span className="text-sm">
            {t(
              'catalog.manager.dragDropFileHereOrClickToSelect',
              'Drag/drop file here, or click to select'
            )}
          </span>
        </div>
      </div>

      <PostImportProtocolOffer
        files={importedFiles}
        busy={isPreparingProtocol || isDeleting}
        onCreate={() => void handleCreateProtocol(importedFiles.map((file) => file.id))}
        onDismiss={() => setImportedFiles([])}
      />

      <div
        className="flex flex-wrap items-center justify-between gap-3"
        aria-busy={isPreparingProtocol || isDeleting}
      >
        <span className="text-sm text-app-secondary" aria-live="polite">
          {t('catalog.selection.selectedCount', '{count} selected', { count: selectedIds.length })}
        </span>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={selectedIds.length === 0 || selectionBusy}
            onClick={() => setSelectedIds([])}
          >
            {t('catalog.selection.clear', 'Clear selection')}
          </Button>
          <Button
            data-testid="delete-catalog-selection"
            type="button"
            size="sm"
            variant="destructive"
            disabled={selectedIds.length === 0 || selectionBusy}
            onClick={() => {
              const ids = new Set(selectedIds)
              openDeleteDialog(files.filter((file) => ids.has(String(file.id))))
            }}
          >
            <Trash2 className="h-4 w-4 mr-2" />
            {t('catalog.selection.deleteSelected', 'Delete selected')}
          </Button>
          <Button
            data-testid="create-protocol-from-catalog"
            type="button"
            size="sm"
            className="bg-accent-highlight"
            disabled={selectedIds.length === 0 || selectionBusy}
            onClick={() => void handleCreateProtocol()}
          >
            {isPreparingProtocol ? (
              <Loader2 className="h-4 w-4 mr-2 animate-spin" />
            ) : (
              <Plus className="h-4 w-4 mr-2" />
            )}
            {isPreparingProtocol
              ? t('catalog.selection.preparing', 'Preparing…')
              : t('catalog.selection.createProtocol', 'Create Protocol')}
          </Button>
        </div>
      </div>

      {(() => {
        const columns = getCatalogColumns({
          catalogFiles,
          onEdit: handleOpenEditModal,
          onDelete: handleDeleteFromCatalog,
          onOpenUrl: handleOpenUrl
        })

        if (files.length === 0) {
          return (
            <div className="text-center text-app-secondary py-8">
              {t(
                'catalog.manager.noFilesInCatalogYetAddFilesUsingThe',
                'No files in catalog yet. Add files using the dropzone above.'
              )}
            </div>
          )
        }

        return (
          <DataTable
            columnLabel={getCatalogColumnLabel}
            columns={columns}
            data={filteredFiles}
            selection={{
              ids: selectedIds,
              onChange: setSelectedIds,
              getId: (file) => String(file.id),
              getLabel: (file) => file.name || file.fileName || String(file.id),
              disabled: selectionBusy
            }}
            searchKey="name"
            searchPlaceholder={t('catalog.manager.searchCatalog', 'Search catalog...')}
            pageSize={20}
            toolbar={
              <>
                <Select value={fileTypeFilter} onValueChange={setFileTypeFilter}>
                  <SelectTrigger
                    aria-label={t('catalog.manager.type', 'Type')}
                    className="w-[100px] h-9 bg-app-primary border-app text-xs"
                  >
                    <SelectValue placeholder={t('catalog.manager.type', 'Type')} />
                  </SelectTrigger>
                  <SelectContent className="bg-app-secondary border-app text-app-primary">
                    <SelectItem value="all" className="text-xs">
                      {t('catalog.manager.allTypes', 'All types')}
                    </SelectItem>
                    <SelectItem value="WAD" className="text-xs">
                      WAD
                    </SelectItem>
                    <SelectItem value="PK3" className="text-xs">
                      PK3
                    </SelectItem>
                    <SelectItem value="DEH" className="text-xs">
                      DEH
                    </SelectItem>
                    <SelectItem value="ZIP" className="text-xs">
                      ZIP
                    </SelectItem>
                  </SelectContent>
                </Select>

                <Select value={categoryFilter} onValueChange={setCategoryFilter}>
                  <SelectTrigger
                    aria-label={t('catalog.manager.category', 'Category')}
                    className="w-[130px] h-9 bg-app-primary border-app text-xs"
                  >
                    <SelectValue placeholder={t('catalog.manager.category', 'Category')} />
                  </SelectTrigger>
                  <SelectContent className="bg-app-secondary border-app text-app-primary">
                    <SelectItem value="all" className="text-xs">
                      {t('catalog.manager.allCategories', 'All categories')}
                    </SelectItem>
                    {CATEGORIES.map((cat) => (
                      <SelectItem key={cat} value={cat} className="text-xs">
                        {getCategoryLabel(cat)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>

                {files.some((f) => f.sidecarOnly) && (
                  <label className="flex items-center gap-2 text-sm text-app-muted cursor-pointer whitespace-nowrap">
                    <Checkbox
                      aria-label={t('catalog.manager.sidecars', 'Sidecars')}
                      checked={showSidecarOnly}
                      onCheckedChange={(checked) => setShowSidecarOnly(checked === true)}
                    />
                    {t('catalog.manager.sidecars', 'Sidecars')}
                    <InfoTooltip
                      text={t(
                        'catalog.sidecar.explanation',
                        "A sidecar file only makes sense alongside another mod - it won't do anything if loaded by itself (e.g. a compatibility patch or add-on)."
                      )}
                    />
                  </label>
                )}
              </>
            }
          />
        )
      })()}

      <AddFileDialog
        open={isAddModalOpen}
        onOpenChange={(open) => !open && !isAddingFile && setIsAddModalOpen(false)}
        form={addForm}
        setForm={setAddForm}
        selectableFiles={selectableFilesForAdd}
        requiredModsActions={addRequiredMods}
        onAddFile={handleAddFile}
        isSubmitting={isAddingFile}
        onBrowseFile={handleBrowseFile}
        onBrowseConfigFile={handleBrowseConfigFile}
        onClearConfigFile={handleClearConfigFile}
        onCancel={() => {
          if (isAddingFile) return
          resetLookupState()
          setIsAddModalOpen(false)
        }}
      />

      <EditFileDialog
        open={isEditModalOpen}
        onOpenChange={(open) => !open && setIsEditModalOpen(false)}
        form={editForm}
        setForm={setEditForm}
        selectedFile={selectedFile}
        selectableFiles={selectableFilesForEdit}
        requiredModsActions={editRequiredMods}
        onSaveEdit={handleSaveEdit}
        onBrowseConfigFile={handleEditBrowseConfigFile}
        onClearConfigFile={handleEditClearConfigFile}
      />

      <DeleteConfirmDialog
        targets={deleteTargets}
        isDeleting={isDeleting}
        deleteFromDisk={deleteFromDisk}
        onDeleteFromDiskChange={(checked) => setDeleteFromDisk(checked)}
        onCancel={() => !deleting.current && setDeleteTargets([])}
        onConfirm={confirmDelete}
      />

      <ArchiveImportModal
        open={isArchiveModalOpen}
        onOpenChange={setIsArchiveModalOpen}
        scanResult={archiveScanResult}
        archiveFilePath={archiveFilePath || undefined}
        onImportComplete={handleArchiveImportComplete}
      />
    </div>
  )
}

export default CatalogManager
