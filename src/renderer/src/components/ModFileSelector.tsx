import { useTranslate } from '@tolgee/react'
import { Fragment, useEffect, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Button } from '@/components/ui/button'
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
import { appendProtocolFiles, hydrateMissingProtocolFiles } from '@shared/mod-file-selection'
import { useProtocolFileImport } from '@/hooks/useProtocolFileImport'
import { ModFilePicker } from '@/components/ModFilePicker'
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

  const [pickerOpen, setPickerOpen] = useState(false)
  const { data: catalogFiles = [] } = useQuery({
    queryKey: ['/api/mod-files/catalog'],
    queryFn: () => api.getModFileCatalog()
  })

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
            const label = file.name || file.fileName || t('install.files.unnamed', 'Unnamed')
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

                  <div className="text-app-muted text-xs font-semibold font-mono w-6 text-center shrink-0">
                    {index + 1}
                  </div>

                  <div className="flex-1 min-w-0 flex items-center gap-2">
                    <span
                      data-mod-name
                      className="truncate font-medium text-app-primary"
                      title={file.fileName || label}
                    >
                      {label}
                    </span>
                    {file.version && (
                      <span className="text-xs text-app-muted whitespace-nowrap shrink-0">
                        ({file.version})
                      </span>
                    )}
                    {!file.filePath && (
                      <span className="text-xs bg-red-900/50 text-red-300 px-1.5 py-0.5 rounded shrink-0">
                        {t('install.selector.missing', 'missing')}
                      </span>
                    )}
                  </div>

                  {!file.filePath && (
                    <Button
                      variant="outline"
                      size="sm"
                      type="button"
                      aria-label={t('install.files.locate', 'Locate {name}', { name: label })}
                      onClick={() => void diskImport.browse(file)}
                      className="border-app shrink-0"
                    >
                      <FolderOpenIcon className="h-4 w-4 mr-2" />
                      {t('install.files.locateFile', 'Locate file')}
                    </Button>
                  )}
                  <span className="shrink-0 rounded bg-app-secondary px-2 py-1 text-xs font-mono text-app-muted">
                    {file.fileType || 'WAD'}
                  </span>
                  {file.url && (
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => window.open(file.url, '_blank')}
                      aria-label={t('install.files.openSource', 'Open source for {name}', {
                        name: label
                      })}
                      className="p-1 h-8 w-8 shrink-0 text-app-muted opacity-40 group-hover:opacity-100 transition-opacity"
                      title={file.url}
                      type="button"
                    >
                      {isInAppDownloadUrl(file.url) ? (
                        <Download className="h-4 w-4" />
                      ) : (
                        <ExternalLink className="h-4 w-4" />
                      )}
                    </Button>
                  )}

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
        onBrowse={() => void diskImport.browse()}
      />
    </div>
  )
}
