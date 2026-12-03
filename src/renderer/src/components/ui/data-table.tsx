import { T, useTranslate } from '@tolgee/react'
import { useEffect, useState } from 'react'
import {
  ColumnDef,
  RowData,
  ColumnFiltersState,
  SortingState,
  ColumnVisibilityState,
  PaginationState,
  createFilteredRowModel,
  createPaginatedRowModel,
  createSortedRowModel,
  columnFilteringFeature,
  columnSizingFeature,
  columnVisibilityFeature,
  filterFns,
  flexRender,
  globalFilteringFeature,
  rowPaginationFeature,
  rowSelectionFeature,
  rowSortingFeature,
  sortFns,
  tableFeatures,
  useTable
} from '@tanstack/react-table'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow
} from '@/components/ui/table'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Checkbox } from '@/components/ui/checkbox'
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import {
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  Search,
  Settings2
} from 'lucide-react'
import {
  Pagination,
  PaginationContent,
  PaginationItem,
  PaginationLink
} from '@/components/ui/pagination'

const features = tableFeatures({
  columnFilteringFeature,
  columnSizingFeature,
  columnVisibilityFeature,
  globalFilteringFeature,
  rowPaginationFeature,
  rowSelectionFeature,
  rowSortingFeature,
  filteredRowModel: createFilteredRowModel(),
  sortedRowModel: createSortedRowModel(),
  paginatedRowModel: createPaginatedRowModel(),
  filterFns,
  sortFns
})

export type DataTableColumn<TData extends RowData> = ColumnDef<typeof features, TData>

interface DataTableSelection<TData> {
  ids: string[]
  onChange: (ids: string[]) => void
  getId: (row: TData) => string
  getLabel?: (row: TData) => string
  disabled?: boolean
}

interface DataTableProps<TData extends RowData> {
  columns: DataTableColumn<TData>[]
  columnLabel?: (id: string) => string
  data: TData[]
  searchKey?: string
  searchPlaceholder?: string
  pageSize?: number
  toolbar?: React.ReactNode
  selection?: DataTableSelection<TData>
}

export function DataTable<TData extends RowData>({
  columns,
  columnLabel,
  data,
  searchKey,
  searchPlaceholder,
  pageSize = 40,
  toolbar,
  selection
}: DataTableProps<TData>): React.ReactElement {
  const { t } = useTranslate('desktop')

  const [sorting, setSorting] = useState<SortingState>([])
  const [columnFilters, setColumnFilters] = useState<ColumnFiltersState>([])
  const [columnVisibility, setColumnVisibility] = useState<ColumnVisibilityState>({})
  const [globalFilter, setGlobalFilter] = useState('')
  const [pagination, setPagination] = useState<PaginationState>({ pageIndex: 0, pageSize })

  // Column definitions can change when selection changes. Reset pagination only
  // for data/search/sort changes, so ticking a row on page two keeps that page.
  useEffect(() => {
    setPagination((current) => (current.pageIndex === 0 ? current : { ...current, pageIndex: 0 }))
  }, [data, globalFilter, sorting])

  const selectionColumns: DataTableColumn<TData>[] = selection
    ? [
        {
          id: '__selection',
          size: 40,
          enableSorting: false,
          enableHiding: false,
          enableGlobalFilter: false,
          header: ({ table }) => {
            const pageIds = table.getRowModel().rows.map((row) => row.id)
            const selectedCount = pageIds.filter((id) => selection.ids.includes(id)).length
            return (
              <Checkbox
                aria-label={t('catalog.table.selectPage', 'Select all files on this page')}
                checked={
                  pageIds.length > 0 && selectedCount === pageIds.length
                    ? true
                    : selectedCount > 0
                      ? 'indeterminate'
                      : false
                }
                disabled={selection.disabled || pageIds.length === 0}
                onCheckedChange={(checked) =>
                  selection.onChange(
                    checked === true
                      ? [...selection.ids, ...pageIds.filter((id) => !selection.ids.includes(id))]
                      : selection.ids.filter((id) => !pageIds.includes(id))
                  )
                }
              />
            )
          },
          cell: ({ row }) => (
            <Checkbox
              aria-label={t('catalog.table.selectFile', 'Select {name}', {
                name: selection.getLabel?.(row.original) || row.id
              })}
              checked={row.getIsSelected()}
              disabled={selection.disabled}
              onCheckedChange={(checked) =>
                selection.onChange(
                  checked === true
                    ? [...selection.ids, row.id]
                    : selection.ids.filter((id) => id !== row.id)
                )
              }
            />
          )
        }
      ]
    : []

  const table = useTable({
    features,
    data,
    columns: [...selectionColumns, ...columns],
    getRowId: selection?.getId,
    enableRowSelection: !!selection,
    autoResetPageIndex: false,
    onPaginationChange: setPagination,
    onSortingChange: setSorting,
    onColumnFiltersChange: setColumnFilters,
    onColumnVisibilityChange: setColumnVisibility,
    onGlobalFilterChange: setGlobalFilter,
    globalFilterFn: 'includesString',
    state: {
      sorting,
      columnFilters,
      columnVisibility,
      globalFilter,
      pagination,
      rowSelection: Object.fromEntries((selection?.ids || []).map((id) => [id, true]))
    }
  })

  return (
    <div className="space-y-3">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center gap-3">
        {searchKey !== undefined && (
          <div className="relative flex-1 max-w-sm">
            <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-app-muted" />
            <Input
              placeholder={searchPlaceholder ?? t('catalog.table.search', 'Search...')}
              value={globalFilter ?? ''}
              onChange={(e) => setGlobalFilter(e.target.value)}
              className="pl-8 bg-app-primary border-app h-9"
            />
          </div>
        )}

        {toolbar}

        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="outline" size="sm" className="ml-auto bg-app-primary border-app h-9">
              <Settings2 className="h-4 w-4 mr-1" />
              {t('catalog.table.columns', 'Columns')}
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="bg-app-secondary border-app text-app-primary">
            {table
              .getAllColumns()
              .filter((column) => column.getCanHide())
              .map((column) => (
                <DropdownMenuCheckboxItem
                  key={column.id}
                  className="capitalize"
                  checked={column.getIsVisible()}
                  onCheckedChange={(value) => column.toggleVisibility(!!value)}
                >
                  {columnLabel?.(column.id) ?? column.id}
                </DropdownMenuCheckboxItem>
              ))}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      {/* Table */}
      <div className="border border-app rounded-md overflow-hidden">
        <Table>
          <TableHeader className="bg-app-primary">
            {table.getHeaderGroups().map((headerGroup) => (
              <TableRow key={headerGroup.id} className="border-app hover:bg-transparent">
                {headerGroup.headers.map((header) => (
                  <TableHead
                    key={header.id}
                    className="text-xs font-semibold text-app-muted uppercase h-10 px-3"
                    style={{
                      width: header.column.getSize() !== 150 ? header.column.getSize() : undefined
                    }}
                  >
                    {header.isPlaceholder
                      ? null
                      : flexRender(header.column.columnDef.header, header.getContext())}
                  </TableHead>
                ))}
              </TableRow>
            ))}
          </TableHeader>
          <TableBody>
            {table.getRowModel().rows?.length ? (
              table.getRowModel().rows.map((row) => (
                <TableRow
                  key={row.id}
                  data-row-id={row.id}
                  className="group border-app hover:bg-app-primary/50"
                  data-state={row.getIsSelected() && 'selected'}
                >
                  {row.getVisibleCells().map((cell) => (
                    <TableCell key={cell.id} className="px-3 py-2.5 text-sm">
                      {flexRender(cell.column.columnDef.cell, cell.getContext())}
                    </TableCell>
                  ))}
                </TableRow>
              ))
            ) : (
              <TableRow>
                <TableCell
                  colSpan={table.getVisibleLeafColumns().length}
                  className="h-24 text-center text-app-secondary"
                >
                  {t('catalog.table.noResults', 'No results.')}
                </TableCell>
              </TableRow>
            )}
          </TableBody>
        </Table>
      </div>

      {/* Pagination */}
      <div className="flex items-center justify-between text-sm text-app-muted">
        <div className="flex items-center gap-2">
          <span>
            {t('catalog.table.fileCount', '{count, plural, one {# file} other {# files}}', {
              count: table.getFilteredRowModel().rows.length
            })}
          </span>
          {table.getPageCount() > 1 && (
            <span className="text-app-muted/60">
              <T
                ns="desktop"
                keyName="catalog.table.pageOf"
                defaultValue={'· Page {page} of {pages}'}
                params={{
                  page: table.state.pagination.pageIndex + 1,
                  pages: table.getPageCount()
                }}
              />
            </span>
          )}
        </div>

        <div className="flex items-center gap-2">
          <Select
            value={`${table.state.pagination.pageSize}`}
            onValueChange={(value) => table.setPageSize(Number(value))}
          >
            <SelectTrigger className="h-8 w-[70px] bg-app-primary border-app text-xs">
              <SelectValue placeholder={table.state.pagination.pageSize} />
            </SelectTrigger>
            <SelectContent className="bg-app-secondary border-app text-app-primary">
              {[10, 20, 50, 100].map((size) => (
                <SelectItem key={size} value={`${size}`} className="text-xs">
                  {size}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          <Pagination className="w-auto" aria-label={t('catalog.table.pagination', 'Pagination')}>
            <PaginationContent>
              <PaginationItem>
                <PaginationLink
                  aria-label={t('catalog.table.firstPage', 'Go to first page')}
                  onClick={() => table.setPageIndex(0)}
                  className={!table.getCanPreviousPage() ? 'pointer-events-none opacity-40' : ''}
                >
                  <ChevronsLeft className="h-4 w-4" />
                </PaginationLink>
              </PaginationItem>
              <PaginationItem>
                <PaginationLink
                  aria-label={t('catalog.table.previousPage', 'Go to previous page')}
                  onClick={() => table.previousPage()}
                  className={!table.getCanPreviousPage() ? 'pointer-events-none opacity-40' : ''}
                >
                  <ChevronLeft className="h-4 w-4" />
                </PaginationLink>
              </PaginationItem>
              <PaginationItem>
                <PaginationLink
                  aria-label={t('catalog.table.nextPage', 'Go to next page')}
                  onClick={() => table.nextPage()}
                  className={!table.getCanNextPage() ? 'pointer-events-none opacity-40' : ''}
                >
                  <ChevronRight className="h-4 w-4" />
                </PaginationLink>
              </PaginationItem>
              <PaginationItem>
                <PaginationLink
                  aria-label={t('catalog.table.lastPage', 'Go to last page')}
                  onClick={() => table.setPageIndex(table.getPageCount() - 1)}
                  className={!table.getCanNextPage() ? 'pointer-events-none opacity-40' : ''}
                >
                  <ChevronsRight className="h-4 w-4" />
                </PaginationLink>
              </PaginationItem>
            </PaginationContent>
          </Pagination>
        </div>
      </div>
    </div>
  )
}
