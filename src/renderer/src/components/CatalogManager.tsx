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
import { Loader2, Plus, Upload } from 'lucide-react'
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

  const {
    isArchiveModalOpen,
    setIsArchiveModalOpen,
    archiveScanResult,
    archiveFilePath,
    tryArchiveImport,
    handleArchiveImportComplete
  } = useFileImport({ onChange })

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
  } = useCatalogAdd({ onChange, catalogFiles, availableRequiredFiles, tryArchiveImport })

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

  const [deleteTarget, setDeleteTarget] = useState<IModFile | null>(null)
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

  const handleCreateProtocol = async (): Promise<void> => {
    if (preparingProtocol.current || selectedIds.length === 0) return
    preparingProtocol.current = true
    setIsPreparingProtocol(true)
    try {
      const selection = await api.resolveModFileSelection(selectedIds.map(Number))
      if (!mounted.current) return
      setSelectedIds([])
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

  const handleRemoveFile = (id: number): void => {
    onChange(files.filter((f) => f.id !== id))
  }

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

  const handleDeleteFromCatalog = async (file: IModFile): Promise<void> => {
    setDeleteTarget(file)
    setDeleteFromDisk(false)
  }

  const confirmDelete = async (): Promise<void> => {
    const { t } = getTranslate('desktop')

    const file = deleteTarget
    if (!file) return
    setDeleteTarget(null)
    try {
      const { fileOutcome } = await api.deleteFromCatalog(file.id, deleteFromDisk)
      handleRemoveFile(file.id)
      // The catalog query caches with staleTime: Infinity — without
      // invalidating, other views (install page, file lists, re-hydration)
      // keep seeing the deleted entry until a full reload.
      void queryClient.invalidateQueries({ queryKey: ['/api/mod-files/catalog'] })
      void queryClient.invalidateQueries({ queryKey: ['/api/mod-files/catalog/search'] })
      const label = file.name || file.fileName || t('catalog.manager.thisFile', 'this file')
      toast(deleteOutcomeToast(fileOutcome, label))
    } catch {
      handleRemoveFile(file.id)
      toast({
        title: 'SYSTEM: Warning!',
        description: t(
          'catalog.manager.fileRemovedFromViewMayNeedManualDeletionFrom',
          'File "{fileName}" removed from view (may need manual deletion from catalog)',
          { fileName: String(file.name || file.fileName) }
        )
      })
    }
  }

  const handleOpenUrl = (url: string): void => {
    if (url) {
      window.open(url, '_blank')
    }
  }

  return (
    <div className="space-y-4" data-testid="mod-file-catalog">
      <LocalLibraries catalog={catalogFiles} onChange={onChange} />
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

      <div
        className="flex flex-wrap items-center justify-between gap-3"
        aria-busy={isPreparingProtocol}
      >
        <span className="text-sm text-app-secondary" aria-live="polite">
          {t('catalog.selection.selectedCount', '{count} selected', { count: selectedIds.length })}
        </span>
        <div className="flex items-center gap-2">
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={selectedIds.length === 0 || isPreparingProtocol}
            onClick={() => setSelectedIds([])}
          >
            {t('catalog.selection.clear', 'Clear selection')}
          </Button>
          <Button
            data-testid="create-protocol-from-catalog"
            type="button"
            size="sm"
            className="bg-accent-highlight"
            disabled={selectedIds.length === 0 || isPreparingProtocol}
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
              disabled: isPreparingProtocol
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
        target={deleteTarget}
        deleteFromDisk={deleteFromDisk}
        onDeleteFromDiskChange={(checked) => setDeleteFromDisk(checked)}
        onCancel={() => setDeleteTarget(null)}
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
