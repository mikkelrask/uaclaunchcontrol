import { LinkedFileBadge } from '@/components/catalog/LinkedFileBadge'
import { useEffect, useId, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useTranslate } from '@tolgee/react'
import { FolderOpenIcon, Loader2, Search } from 'lucide-react'
import type { IModFile } from '@shared/schema'
import { CATEGORIES } from '@shared/categories'
import { isSameModFile } from '@shared/mod-file-selection'
import { api } from '@/api'
import { useToast } from '@/hooks/use-toast'
import { getCategoryLabel } from '@/lib/i18n/catalog-labels'
import { notifyMissingSelectionDependencies } from '@/lib/install/catalogSelection'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'

interface ModFilePickerProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  existingFiles: IModFile[]
  onAdd: (files: IModFile[]) => void
  onBrowse: () => void
}

export function ModFilePicker({
  open,
  onOpenChange,
  existingFiles,
  onAdd,
  onBrowse
}: ModFilePickerProps): React.ReactElement {
  const { t } = useTranslate('desktop')
  const { toast } = useToast()
  const id = useId()
  const [search, setSearch] = useState('')
  const [category, setCategory] = useState('all')
  const [selectedIds, setSelectedIds] = useState<number[]>([])
  const [isAdding, setIsAdding] = useState(false)
  const [addFailed, setAddFailed] = useState(false)
  const {
    data: catalog = [],
    isLoading,
    isError,
    refetch
  } = useQuery({
    queryKey: ['/api/mod-files/catalog'],
    queryFn: api.getModFileCatalog,
    enabled: open
  })

  useEffect(() => {
    if (!open) {
      setSearch('')
      setCategory('all')
      setSelectedIds([])
      setAddFailed(false)
    }
  }, [open])

  useEffect(() => {
    if (isLoading || isError) return
    setSelectedIds((current) => {
      const available = current.filter((fileId) =>
        catalog.some(
          (file) =>
            file.id === fileId && !existingFiles.some((existing) => isSameModFile(existing, file))
        )
      )
      return available.length === current.length ? current : available
    })
  }, [catalog, existingFiles, isLoading, isError])

  useEffect(() => {
    if (
      category !== 'all' &&
      !catalog.some((file) => (file.category || 'uncategorized') === category)
    ) {
      setCategory('all')
    }
  }, [catalog, category])

  // Counts describe the whole collection, independent of the current search.
  const categoryCounts = new Map<string, number>()
  for (const file of catalog) {
    const key = file.category || 'uncategorized'
    categoryCounts.set(key, (categoryCounts.get(key) || 0) + 1)
  }
  const categories = [...new Set([...CATEGORIES, ...categoryCounts.keys()])].filter((key) =>
    categoryCounts.has(key)
  )
  const categoryFilters = [
    {
      key: 'all',
      label: t('catalog.manager.allCategories', 'All categories'),
      count: catalog.length
    },
    ...categories.map((key) => ({
      key,
      label:
        key === 'uncategorized'
          ? t('install.picker.uncategorized', 'Uncategorized')
          : getCategoryLabel(key),
      count: categoryCounts.get(key)!
    }))
  ]

  const alreadyAdded = (file: IModFile): boolean =>
    existingFiles.some((existing) => isSameModFile(existing, file))
  const query = search.trim().toLocaleLowerCase()
  const visibleFiles = catalog
    .filter((file) => category === 'all' || (file.category || 'uncategorized') === category)
    .filter((file) =>
      [file.name, file.fileName, file.version, file.category && getCategoryLabel(file.category)]
        .filter(Boolean)
        .join(' ')
        .toLocaleLowerCase()
        .includes(query)
    )
    .sort((a, b) =>
      (a.name || a.fileName || '').localeCompare(b.name || b.fileName || '', undefined, {
        numeric: true,
        sensitivity: 'base'
      })
    )
  const selectableVisible = visibleFiles.filter((file) => !alreadyAdded(file))

  const addSelected = async (): Promise<void> => {
    setIsAdding(true)
    setAddFailed(false)
    try {
      const selection = await api.resolveModFileSelection(selectedIds)
      onAdd(selection.files)
      notifyMissingSelectionDependencies(selection, toast)
      onOpenChange(false)
    } catch {
      setAddFailed(true)
      void refetch()
    } finally {
      setIsAdding(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !isAdding && onOpenChange(next)}>
      <DialogContent
        className="bg-app-primary border-app sm:max-w-2xl max-h-[90vh] flex flex-col overflow-hidden"
        data-testid="mod-file-picker"
      >
        <DialogHeader>
          <DialogTitle>{t('install.picker.title', 'Add files from your catalogue')}</DialogTitle>
          <DialogDescription>
            {t(
              'install.picker.description',
              'Files are added in selection order, including configured dependencies. Drag to adjust the load order afterwards.'
            )}
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-col sm:flex-row gap-3 shrink-0">
          <div className="relative flex-1 min-w-0">
            <Search
              className="absolute left-2.5 top-2.5 h-4 w-4 text-app-muted"
              aria-hidden="true"
            />
            <Input
              aria-label={t('install.picker.search', 'Search mod files')}
              placeholder={t('catalog.manager.searchCatalog', 'Search catalog...')}
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              className="pl-8 bg-app-primary border-app h-9"
              disabled={isAdding}
            />
          </div>
          <Select
            value={category}
            onValueChange={setCategory}
            disabled={isAdding || isLoading || isError}
          >
            <SelectTrigger
              aria-label={t('install.picker.categoryFilters', 'Filter by category')}
              data-testid="mod-file-category-filter"
              className="w-full sm:w-[190px] h-9 bg-app-primary border-app text-xs"
            >
              <SelectValue placeholder={t('catalog.manager.category', 'Category')} />
            </SelectTrigger>
            <SelectContent className="bg-app-secondary border-app text-app-primary">
              {categoryFilters.map((filter) => (
                <SelectItem
                  key={filter.key}
                  value={filter.key}
                  data-category-filter={filter.key}
                  className="text-xs"
                >
                  {filter.label} ({filter.count})
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <div className="flex items-center justify-between gap-2 text-sm shrink-0">
          <span aria-live="polite" className="text-app-secondary">
            {t('install.picker.selectedCount', '{count} selected', { count: selectedIds.length })}
          </span>
          <div className="flex gap-2">
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={isAdding || isLoading || isError || selectableVisible.length === 0}
              onClick={() =>
                setSelectedIds((current) => [
                  ...current,
                  ...selectableVisible
                    .map((file) => file.id)
                    .filter((fileId) => !current.includes(fileId))
                ])
              }
            >
              {t('install.picker.selectVisible', 'Select visible')}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={isAdding || selectedIds.length === 0}
              onClick={() => setSelectedIds([])}
            >
              {t('install.picker.clearSelection', 'Clear selection')}
            </Button>
          </div>
        </div>

        <div
          className="min-h-0 overflow-y-auto border border-app rounded-md divide-y divide-app"
          aria-busy={isLoading}
        >
          {isLoading ? (
            <p className="p-8 text-center text-app-muted">
              {t('install.picker.loading', 'Loading mod files...')}
            </p>
          ) : isError ? (
            <div className="p-6 text-center space-y-3" role="alert">
              <p>{t('install.picker.loadFailed', 'Could not load your mod files.')}</p>
              <Button type="button" variant="outline" onClick={() => void refetch()}>
                {t('install.picker.retry', 'Retry')}
              </Button>
            </div>
          ) : visibleFiles.length === 0 ? (
            <p className="p-8 text-center text-app-muted">
              {catalog.length === 0
                ? t(
                    'install.picker.empty',
                    'Your catalogue is empty. Add a file from disk to get started.'
                  )
                : t('install.picker.noFilterResults', 'No mod files match these filters.')}
            </p>
          ) : (
            visibleFiles.map((file) => {
              const added = alreadyAdded(file)
              const label = file.name || file.fileName || String(file.id)
              return (
                <label
                  key={file.id}
                  data-mod-file-id={file.id}
                  htmlFor={`${id}-${file.id}`}
                  className={`flex items-center gap-3 p-3 min-w-0 ${added ? 'opacity-50' : 'cursor-pointer hover:bg-app-hover'}`}
                >
                  <Checkbox
                    id={`${id}-${file.id}`}
                    checked={added || selectedIds.includes(file.id)}
                    disabled={added || isAdding}
                    onCheckedChange={(checked) =>
                      setSelectedIds((current) =>
                        checked === true
                          ? [...current, file.id]
                          : current.filter((fileId) => fileId !== file.id)
                      )
                    }
                  />
                  <span className="min-w-0 flex-1">
                    <span className="flex items-baseline gap-2 min-w-0">
                      <span className="truncate font-medium">{label}</span>
                      {file.version && (
                        <span className="text-xs text-app-muted shrink-0">{file.version}</span>
                      )}
                    </span>
                    {file.fileName && (
                      <span className="block truncate text-xs text-app-muted" title={file.fileName}>
                        {file.fileName}
                      </span>
                    )}
                  </span>
                  <LinkedFileBadge file={file} />
                  {file.sidecarOnly && (
                    <span className="text-xs text-app-muted">
                      {t('catalog.fields.sidecarMod', 'Sidecar mod')}
                    </span>
                  )}
                  {added && (
                    <span className="text-xs text-app-muted">
                      {t('install.picker.alreadyAdded', 'Already added')}
                    </span>
                  )}
                </label>
              )
            })
          )}
        </div>

        {addFailed && (
          <p role="alert" className="text-sm text-red-400">
            {t(
              'install.picker.addFailed',
              'Could not add the selected files. Your catalogue has been refreshed; check your selection and try again.'
            )}
          </p>
        )}

        <DialogFooter className="shrink-0 gap-2 sm:justify-between">
          <Button
            type="button"
            variant="outline"
            disabled={isAdding}
            onClick={() => {
              onOpenChange(false)
              onBrowse()
            }}
          >
            <FolderOpenIcon className="h-4 w-4 mr-2" />
            {t('install.picker.browse', 'Add file from disk')}
          </Button>
          <div className="flex gap-2 justify-end">
            <Button
              type="button"
              variant="outline"
              disabled={isAdding}
              onClick={() => onOpenChange(false)}
            >
              {t('install.picker.cancel', 'Cancel')}
            </Button>
            <Button
              type="button"
              disabled={isAdding || isLoading || isError || selectedIds.length === 0}
              onClick={() => void addSelected()}
            >
              {isAdding && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
              {t('install.picker.addSelected', 'Add selected ({count})', {
                count: selectedIds.length
              })}
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
