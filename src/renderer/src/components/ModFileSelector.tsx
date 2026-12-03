import { useTranslate } from '@tolgee/react'
import { getTranslate } from '@/lib/i18n'
import { Fragment, useEffect, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Combobox } from '@/components/ui/combobox'
import {
  FolderOpenIcon,
  PlusIcon,
  TrashIcon,
  ExternalLink,
  Download,
  GripVertical
} from 'lucide-react'
import { isInAppDownloadUrl } from '@shared/mod-download-url'
import type { IModFile } from '@shared/schema'
import {
  appendProtocolFiles,
  resolveModFileSelection,
  hydrateMissingProtocolFiles
} from '@shared/mod-file-selection'
import { useProtocolFileImport } from '@/hooks/useProtocolFileImport'
import { ModFilePicker } from '@/components/ModFilePicker'
import { notifyMissingSelectionDependencies } from '@/lib/install/catalogSelection'
import { useToast } from '@/hooks/use-toast'
import { api } from '@/api'
import type { FileReorderHandlers } from '@/hooks/useFileReorder'

interface ModFileSelectorProps {
  value: IModFile[]
  onChange: (files: IModFile[]) => void
  fileReorder: FileReorderHandlers
}

export function ModFileSelector({
  value = [],
  onChange,
  fileReorder: {
    draggedIndex,
    insertionIndex,
    handleDragStart,
    handleDragOver,
    handleDrop,
    handleDragEnd
  }
}: ModFileSelectorProps): React.ReactElement {
  const { t } = useTranslate('desktop')

  const { toast } = useToast()
  const [pickerOpen, setPickerOpen] = useState(false)
  const { data: catalogFiles = [] } = useQuery({
    queryKey: ['/api/mod-files/catalog'],
    queryFn: () => api.getModFileCatalog()
  })

  const selectableFiles = catalogFiles.filter((f) => !f.sidecarOnly)

  const diskImport = useProtocolFileImport((selected) =>
    onChange(appendProtocolFiles(hydrateMissingProtocolFiles(value, selected), selected))
  )

  useEffect(() => {
    const hydrated = hydrateMissingProtocolFiles(value, catalogFiles)
    if (hydrated !== value) onChange(hydrated)
  }, [catalogFiles, value, onChange])

  const handleRemoveFile = (index: number): void => {
    const newFiles = [...value]
    newFiles.splice(index, 1)

    const updatedFiles = newFiles.map((file) => ({
      ...file
    }))

    onChange(updatedFiles)
  }

  const handleUpdateFile = (index: number, field: keyof IModFile, newValue: string): void => {
    const newFiles = [...value]
    const updatedFile = {
      ...newFiles[index],
      [field]: newValue
    }

    updatedFile.fileName =
      field === 'name'
        ? newValue
        : updatedFile.name ||
          (updatedFile.filePath ? updatedFile.filePath.split(/[\\/]/).pop() : '')

    if (field === 'filePath') {
      const fileName = newValue.split(/[\\/]/).pop() || ''
      const extension = fileName.split('.').pop()?.toUpperCase() || ''
      if (extension === 'ZIP') {
        updatedFile.fileType = 'ZIP'
      } else if (extension === 'PK3' || extension === 'IPK3') {
        updatedFile.fileType = 'PK3'
      } else if (extension === 'DEH' || extension === 'BEX') {
        updatedFile.fileType = 'DEH'
      } else if (extension === 'WAD') {
        updatedFile.fileType = 'WAD'
      }
    }

    updatedFile.isRequired = updatedFile.isRequired !== undefined ? updatedFile.isRequired : true

    newFiles[index] = updatedFile
    onChange(newFiles)
  }

  const handleSelectCatalogFile = (index: number, catalogFileId: number): void => {
    const { t } = getTranslate('desktop')

    const catalogFile = catalogFiles.find((f) => f.id === parseInt(catalogFileId + '', 10))
    if (!catalogFile) return

    const newFiles = [...value]
    const selection = resolveModFileSelection(catalogFiles, [catalogFileId])
    const filesToInsert = selection.files
    const otherFiles = newFiles.filter((_, i) => i !== index)
    const deduped = appendProtocolFiles(otherFiles, filesToInsert).slice(otherFiles.length)
    notifyMissingSelectionDependencies(selection, toast)

    if (deduped.length < filesToInsert.length) {
      toast({
        title: 'SYSTEM: dupe_skipped',
        description:
          filesToInsert.length === 1
            ? t(
                'install.selector.thatFileIsAlreadyInThisProtocol',
                'That file is already in this protocol.'
              )
            : t(
                'install.selector.skippedOneOrMoreFilesAlreadyInThisProtocol',
                'Skipped one or more files already in this protocol.'
              ),
        variant: 'default'
      })
    }

    if (deduped.length === 0) return

    newFiles.splice(index, 1, ...deduped)
    onChange(newFiles)
  }

  const handleBrowseFile = async (index?: number): Promise<void> => {
    await diskImport.browse(index === undefined ? undefined : value[index])
  }

  return (
    <div>
      <div className="flex items-center mb-4 mt-4">
        <div className="flex flex-col w-full">
          <h3 className="text-lg mb-2">{t('install.selector.addModFiles', 'Add Mod Files')}</h3>
          <p className="text-sm text-app-secondary mb-4">
            {t(
              'install.selector.addTheModFilesInTheOrderTheyShould',
              'Add the mod files in the order they should be loaded. Drag the handle to reorder.'
            )}
          </p>
        </div>
        <div className="flex justify-end w-full">
          <Button
            size="sm"
            variant="outline"
            onClick={() => setPickerOpen(true)}
            className="bg-app-primary hover:bg-app-hover text-app-primary border-app"
            type="button"
          >
            <PlusIcon className="h-4 w-4 mr-1" />
            {t('install.selector.addFiles', 'Add files')}
          </Button>
        </div>
      </div>

      {value.length === 0 ? (
        <div className="text-center text-app-muted py-8 border border-dashed border-app rounded">
          {t(
            'install.selector.noModFilesAddedClickAddFilesToBegin',
            'No mod files added. Click "Add files" to begin.'
          )}
        </div>
      ) : (
        <div
          data-testid="protocol-file-list"
          className="space-y-3"
          onDragOver={handleDragOver}
          onDrop={handleDrop}
        >
          {value.map((file, index) => {
            const isDragged = draggedIndex === index
            const showPlaceholderBefore = insertionIndex === index && draggedIndex !== index

            return (
              <Fragment key={file.id}>
                {showPlaceholderBefore && (
                  <div className="h-12 border-2 border-dashed border-accent-highlight/30 rounded-md flex items-center justify-center bg-accent-highlight/5 animate-in fade-in zoom-in-95 duration-200">
                    <span className="text-accent-highlight text-sm tracking-widest uppercase opacity-60">
                      {t('install.selector.dropHere', 'drop here')}
                    </span>
                  </div>
                )}

                <div
                  data-drag-index={index}
                  className={`flex items-center gap-2 bg-app-primary p-2 rounded transition-all duration-150 border select-none ${
                    isDragged
                      ? 'hidden'
                      : 'border-transparent hover:border-accent-highlight/30 group'
                  }`}
                >
                  <button
                    type="button"
                    draggable
                    onDragStart={(e) => handleDragStart(e, index)}
                    onDragEnd={handleDragEnd}
                    className="shrink-0 cursor-grab active:cursor-grabbing text-app-muted opacity-40 group-hover:opacity-100 transition-opacity"
                    tabIndex={-1}
                    aria-label={t('install.selector.reorder', 'Reorder')}
                  >
                    <GripVertical className="h-4 w-4" />
                  </button>

                  <div className="text-app-muted text-xs font-semibold font-mono w-4 text-center shrink-0">
                    {index + 1}
                  </div>

                  <div className="flex-1 flex items-center gap-1">
                    <Input
                      placeholder={t('install.selector.prettyName', 'Pretty name')}
                      value={file.name || ''}
                      onChange={(e) => handleUpdateFile(index, 'name', e.target.value)}
                      className="bg-app-primary border-app"
                    />
                    {file.version && (
                      <span className="text-xs text-app-muted whitespace-nowrap shrink-0">
                        ({file.version})
                      </span>
                    )}
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => file.url && window.open(file.url, '_blank')}
                      className={`p-1 h-8 w-8 shrink-0 opacity-40 group-hover:opacity-100 transition-opacity ${file.url ? 'text-app-muted hover:text-app-primary' : 'text-app-muted/30 cursor-not-allowed'}`}
                      title={file.url || t('install.selector.noUrl', 'No URL')}
                      type="button"
                    >
                      {file.url && isInAppDownloadUrl(file.url) ? (
                        <Download className="h-4 w-4" />
                      ) : (
                        <ExternalLink className="h-4 w-4" />
                      )}
                    </Button>
                    {!file.filePath && (
                      <span className="text-xs bg-red-900/50 text-red-300 px-1.5 py-0.5 rounded shrink-0">
                        {t('install.selector.missing', 'missing')}
                      </span>
                    )}
                  </div>

                  <div className="w-24">
                    <Select
                      value={file.fileType}
                      onValueChange={(value) => handleUpdateFile(index, 'fileType', value)}
                    >
                      <SelectTrigger className="bg-app-primary border-app">
                        <SelectValue placeholder={t('install.selector.type', 'Type')} />
                      </SelectTrigger>
                      <SelectContent className="bg-app-secondary border-app">
                        <SelectItem value="WAD">WAD</SelectItem>
                        <SelectItem value="PK3">PK3</SelectItem>
                        <SelectItem value="ZIP">ZIP</SelectItem>
                        <SelectItem value="DEH">DEH</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>

                  <Button
                    variant="outline"
                    onClick={() => handleBrowseFile(index)}
                    className="border-app shrink-0 opacity-40 group-hover:opacity-100 transition-opacity"
                    type="button"
                  >
                    <FolderOpenIcon className="h-4 w-4" />
                  </Button>

                  <div className="w-32">
                    <Combobox
                      value=""
                      onValueChange={(value) => {
                        if (value) handleSelectCatalogFile(index, parseInt(value, 10))
                      }}
                      options={selectableFiles.map((f) => ({
                        value: f.id.toString(),
                        label: f.name + (f.version ? ` (${f.version})` : '')
                      }))}
                      placeholder={t('install.selector.catalog', 'Catalog...')}
                      className="bg-app-primary border-app"
                      disabled={selectableFiles.length === 0}
                    />
                  </div>

                  <Button
                    variant="ghost"
                    aria-label={t('install.files.remove', 'Remove {name} from this protocol', {
                      name: file.name || file.fileName || ''
                    })}
                    onClick={() => handleRemoveFile(index)}
                    className="text-red-500 hover:text-red-700 hover:bg-transparent opacity-40 group-hover:opacity-100 transition-opacity"
                    type="button"
                  >
                    <TrashIcon className="h-4 w-4" />
                  </Button>
                </div>
              </Fragment>
            )
          })}

          {insertionIndex === value.length && draggedIndex !== value.length - 1 && (
            <div className="h-12 border-2 border-dashed border-accent-highlight/30 rounded-md flex items-center justify-center bg-accent-highlight/5 animate-in fade-in zoom-in-95 duration-200">
              <span className="text-sm text-accent-highlight tracking-widest uppercase opacity-60">
                {t('install.selector.newPlacement', 'new placement')}
              </span>
            </div>
          )}
        </div>
      )}
      {diskImport.dialogs}
      <ModFilePicker
        open={pickerOpen}
        onOpenChange={setPickerOpen}
        existingFiles={value}
        onAdd={(selected) => onChange(appendProtocolFiles(value, selected))}
        onBrowse={() => void handleBrowseFile()}
      />
    </div>
  )
}
