import { LinkedFileBadge } from '@/components/catalog/LinkedFileBadge'
import { getCategoryLabel } from '@/lib/i18n/catalog-labels'
import { getTranslate } from '@/lib/i18n'
import type { DataTableColumn } from '@/components/ui/data-table'
import { IModFile } from '@shared/schema'
import { Button } from '@/components/ui/button'
import {
  ArrowUpDown,
  ArrowUp,
  ArrowDown,
  ExternalLink,
  Pencil,
  Trash2,
  FileCog
} from 'lucide-react'

export interface CatalogColumnCallbacks {
  catalogFiles: IModFile[]
  onEdit: (file: IModFile) => void
  onDelete: (file: IModFile) => void
  onOpenUrl: (url: string) => void
}

export function getCatalogColumns(callbacks: CatalogColumnCallbacks): DataTableColumn<IModFile>[] {
  const { t } = getTranslate('desktop')

  const { catalogFiles, onEdit, onDelete, onOpenUrl } = callbacks

  function SortableHeader({
    column,
    title
  }: {
    column: {
      getIsSorted: () => false | 'asc' | 'desc'
      toggleSorting: (desc?: boolean) => void
    }
    title: string
  }): React.ReactElement {
    const sorted = column.getIsSorted()
    return (
      <button
        type="button"
        className="flex items-center gap-1 hover:text-app-primary transition-colors -ml-1 px-1"
        onClick={() => column.toggleSorting(sorted === 'asc')}
      >
        {title}
        {sorted === 'asc' ? (
          <ArrowUp className="h-3.5 w-3.5" />
        ) : sorted === 'desc' ? (
          <ArrowDown className="h-3.5 w-3.5" />
        ) : (
          <ArrowUpDown className="h-3.5 w-3.5 opacity-40" />
        )}
      </button>
    )
  }

  return [
    {
      accessorKey: 'name',
      header: ({ column }) => (
        <SortableHeader column={column} title={t('catalog.columns.name', 'Name')} />
      ),
      cell: ({ row }) => {
        const file = row.original
        return (
          <div className="flex min-w-0 items-center gap-2">
            <span className="min-w-0 truncate" title={file.name || file.fileName}>
              {file.name || file.fileName}
            </span>
            <LinkedFileBadge file={file} compact />
            {file.sidecarOnly && (
              <span className="shrink-0 px-1.5 py-0.5 bg-yellow-900/50 text-yellow-500 text-xs rounded">
                {t('catalog.columns.sidecar', 'sidecar')}
              </span>
            )}
          </div>
        )
      },
      filterFn: (row, _columnId, filterValue: string) => {
        const name = (row.original.name || row.original.fileName || '').toLowerCase()
        return name.includes(filterValue.toLowerCase())
      }
    },
    {
      accessorKey: 'version',
      header: ({ column }) => (
        <SortableHeader column={column} title={t('catalog.columns.version', 'Version')} />
      ),
      cell: ({ row }) => <span className="text-app-muted">{row.original.version || '–'}</span>,
      size: 100
    },
    {
      accessorKey: 'fileType',
      header: ({ column }) => (
        <SortableHeader column={column} title={t('catalog.columns.type', 'Type')} />
      ),
      cell: ({ row }) => (
        <span className="px-2 py-1 bg-app-primary rounded text-xs">{row.original.fileType}</span>
      ),
      filterFn: (row, _columnId, filterValue: string) => {
        if (!filterValue || filterValue === 'all') return true
        return row.original.fileType === filterValue
      },
      size: 20
    },
    {
      accessorKey: 'category',
      header: ({ column }) => (
        <SortableHeader column={column} title={t('catalog.columns.category', 'Category')} />
      ),
      cell: ({ row }) => {
        const cat = row.original.category
        if (!cat) return <span className="text-app-muted">–</span>
        return <span className="text-xs">{getCategoryLabel(cat)}</span>
      },
      filterFn: (row, _columnId, filterValue: string) => {
        if (!filterValue || filterValue === 'all') return true
        return row.original.category === filterValue
      },
      size: 120
    },
    {
      id: 'config',
      header: t('catalog.columns.config', 'Config'),
      cell: ({ row }) => {
        const file = row.original
        if (!file.configTemplate) {
          return <span className="text-app-muted">–</span>
        }
        const shortHash = file.configTemplate.md5Hash.slice(0, 8)
        return (
          <span
            className="inline-flex items-center gap-1 text-xs text-green-500 cursor-help"
            title={t('catalog.columns.config2', 'Config: {configFile} ({md5Hash})', {
              configFile: String(file.configTemplate.configFile),
              md5Hash: String(file.configTemplate.md5Hash)
            })}
          >
            <FileCog className="h-3.5 w-3.5" />
            {shortHash}…
          </span>
        )
      },
      enableSorting: false,
      size: 100
    },
    {
      id: 'dependencies',
      header: t('catalog.columns.loadOrder', 'Load Order'),
      cell: ({ row }) => {
        const file = row.original
        if (!file.loadOrder || Object.keys(file.loadOrder).length === 0) {
          return <span className="text-app-muted">–</span>
        }
        const names = Object.keys(file.loadOrder)
          .map((hash) => catalogFiles.find((f) => f.hashValue === hash)?.name)
          .filter(Boolean)
        const fullString = names.length > 0 ? names.join(', ') : '–'
        const displayString = fullString.length > 70 ? fullString.slice(0, 60) + '…' : fullString
        return (
          <span
            className="text-app-muted text-xs cursor-help"
            title={fullString !== '–' ? fullString : undefined}
          >
            {displayString}
          </span>
        )
      },
      enableSorting: false,
      size: 480
    },
    {
      accessorKey: 'hashValue',
      header: t('catalog.columns.md5Checksum', 'MD5 Checksum'),
      cell: ({ row }) => {
        const hash = row.original.hashValue
        if (!hash) return <span className="text-app-muted">–</span>
        return (
          <span className="text-app-muted font-mono" title={hash}>
            {hash.slice(0, 36)}
          </span>
        )
      },
      enableSorting: true,
      size: 140
    },
    {
      id: 'actions',
      header: () => <span className="sr-only">{t('catalog.columns.actions', 'Actions')}</span>,
      cell: ({ row }) => {
        const file = row.original
        return (
          <div className="flex items-center gap-1 justify-end">
            {file.url && (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => onOpenUrl(file.url!)}
                className="text-app-muted hover:text-app-primary p-1 h-8 w-8"
                title={t('catalog.columns.openUrl', 'Open URL')}
              >
                <ExternalLink className="h-4 w-4" />
              </Button>
            )}
            <Button
              variant="ghost"
              size="sm"
              onClick={() => onEdit(file)}
              className="text-app-muted hover:text-app-primary p-1 h-8 w-8"
              title={t('catalog.columns.edit', 'Edit')}
            >
              <Pencil className="h-4 w-4" />
            </Button>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => onDelete(file)}
              className="text-red-500 hover:text-red-700 hover:bg-transparent p-1 h-8 w-8"
              title={t('catalog.columns.delete', 'Delete')}
            >
              <Trash2 className="h-4 w-4" />
            </Button>
          </div>
        )
      },
      enableSorting: false,
      enableHiding: false,
      size: 120
    }
  ]
}
