import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useTranslate } from '@tolgee/react'
import { FolderOpen, Link2, Loader2, RefreshCw, Search, Unlink } from 'lucide-react'
import type { IModFile, LibraryScan, LibraryScanFile, LocalLibrary } from '@shared/schema'
import { getArchiveExtension } from '@shared/archive'
import { api } from '@/api'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Checkbox } from '@/components/ui/checkbox'
import { useToast } from '@/hooks/use-toast'
import { withProtocolOffer } from '@/components/catalog/importNotification'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'

interface Props {
  catalog: IModFile[]
  onChange: (files: IModFile[]) => void
}

export function LocalLibraries({ catalog, onChange }: Props): React.ReactElement {
  const { t } = useTranslate('desktop')
  const { toast } = useToast()
  const queryClient = useQueryClient()
  const {
    data: libraries = [],
    isError,
    refetch
  } = useQuery({
    queryKey: ['/api/local-libraries'],
    queryFn: api.getLocalLibraries
  })
  const [open, setOpen] = useState(false)
  const [rootPath, setRootPath] = useState('')
  const [recursive, setRecursive] = useState(true)
  const [scan, setScan] = useState<LibraryScan | null>(null)
  const [selected, setSelected] = useState<string[]>([])
  const [search, setSearch] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [removing, setRemoving] = useState<LocalLibrary | null>(null)
  const scanId = useRef<string | null>(null)

  const latestOnChange = useRef(onChange)
  useEffect(() => {
    latestOnChange.current = onChange
  }, [onChange])
  const mounted = useRef(true)
  const refresh = useCallback(async (): Promise<void> => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['/api/local-libraries'] }),
      queryClient.invalidateQueries({ queryKey: ['/api/mod-files/catalog'] }),
      queryClient.invalidateQueries({ queryKey: ['/api/protocols'] })
    ])
    if (mounted.current) {
      const files = await api.getModFileCatalog()
      if (mounted.current) latestOnChange.current(files)
    }
  }, [queryClient])

  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      if (scanId.current)
        void api
          .cancelLibraryScan(scanId.current)
          .then(refresh)
          .catch(() => {})
    }
  }, [refresh])

  const existing = useMemo(() => new Map(catalog.map((file) => [file.id, file])), [catalog])
  const shouldSelect = useCallback(
    (file: LibraryScanFile): boolean =>
      getArchiveExtension(file.fileName) !== 'zip' &&
      (file.existingId === undefined ||
        (existing.get(file.existingId)?.availability !== 'available' &&
          !!existing.get(file.existingId)?.storage)),
    [existing]
  )
  const activeScanId = scan?.id
  const scanStatus = scan?.status
  // Poll only while the dialog owns an active scan; late replies cannot reopen it.
  useEffect(() => {
    if (!activeScanId || scanStatus !== 'scanning') return
    let active = true
    let timer: ReturnType<typeof setTimeout>
    const poll = async (): Promise<void> => {
      try {
        const result = await api.getLibraryScan(activeScanId)
        if (!active) return
        setScan(result)
        if (result.status === 'ready') {
          setSelected(result.files.filter(shouldSelect).map((file) => file.relativePath))
          // Rescans can enrich known files even when nothing is selected to add.
          void refresh().catch((cause) => {
            if (mounted.current) setError(String(cause instanceof Error ? cause.message : cause))
          })
        } else if (result.status === 'scanning') timer = setTimeout(() => void poll(), 350)
      } catch (cause) {
        if (active) {
          setError(String(cause instanceof Error ? cause.message : cause))
          setScan((current) => current && { ...current, status: 'error' })
        }
      }
    }
    timer = setTimeout(() => void poll(), 100)
    return () => {
      active = false
      clearTimeout(timer)
    }
  }, [activeScanId, scanStatus, shouldSelect, refresh])

  const fail = (cause: unknown): void =>
    setError(cause instanceof Error ? cause.message : String(cause))
  const close = async (): Promise<void> => {
    if (busy) return
    setOpen(false)
    const id = scanId.current
    scanId.current = null
    setScan(null)
    if (id) {
      await api.cancelLibraryScan(id).catch(() => {})
      await refresh().catch(fail)
    }
  }
  const begin = async (library?: LocalLibrary): Promise<void> => {
    setError('')
    setSelected([])
    setSearch('')
    setBusy(true)
    try {
      if (scanId.current) await api.cancelLibraryScan(scanId.current)
      if (library) await refresh()
      const result = await api.startLibraryScan(
        library?.rootPath || rootPath,
        library?.includeSubfolders ?? recursive,
        library?.id
      )
      scanId.current = result.id
      setScan(result)
      if (result.status === 'ready') {
        setSelected(result.files.filter(shouldSelect).map((file) => file.relativePath))
        await refresh()
      }
    } catch (cause) {
      fail(cause)
    } finally {
      setBusy(false)
    }
  }
  const browse = async (): Promise<void> => {
    setBusy(true)
    setError('')
    try {
      const result = await api.showOpenDialog({
        properties: ['openDirectory'],
        defaultPath: rootPath || undefined
      })
      if (!result.canceled && result.filePaths[0]) setRootPath(result.filePaths[0])
    } catch (cause) {
      fail(cause)
    } finally {
      setBusy(false)
    }
  }
  const add = async (): Promise<void> => {
    if (!scan) return
    setBusy(true)
    setError('')
    try {
      const imported = await api.importLibrarySelection(
        scan.id,
        selected,
        scan.files.some(
          (file) =>
            selected.includes(file.relativePath) && getArchiveExtension(file.fileName) === 'zip'
        )
      )
      await refresh()
      if (mounted.current)
        toast(
          withProtocolOffer(
            {
              title: 'SYSTEM: library_linked',
              description: t(
                'libraries.added',
                'Library linked. Your files stay in their original folder.'
              )
            },
            imported
          )
        )
      scanId.current = null
      setOpen(false)
      setScan(null)
      setNotice(t('libraries.added', 'Library linked. Your files stay in their original folder.'))
    } catch (cause) {
      fail(cause)
      await refresh().catch(() => {})
    } finally {
      setBusy(false)
    }
  }
  const relink = async (library: LocalLibrary): Promise<void> => {
    setError('')
    setBusy(true)
    setNotice('')
    try {
      const result = await api.showOpenDialog({
        properties: ['openDirectory'],
        defaultPath: library.rootPath
      })
      if (result.canceled || !result.filePaths[0]) return
      await api.relinkLocalLibrary(library.id, result.filePaths[0])
      await refresh()
      setNotice(
        t(
          'libraries.relinked',
          'Library folder updated. Missing or changed files remain marked in the catalogue.'
        )
      )
    } catch (cause) {
      fail(cause)
    } finally {
      setBusy(false)
    }
  }
  const remove = async (): Promise<void> => {
    if (!removing) return
    setBusy(true)
    setError('')
    try {
      await api.removeLocalLibrary(removing.id)
      await refresh()
      setRemoving(null)
    } catch (cause) {
      fail(cause)
    } finally {
      setBusy(false)
    }
  }
  const visible = (scan?.files || []).filter((file) =>
    file.relativePath.toLowerCase().includes(search.trim().toLowerCase())
  )
  const visibleMods = visible.filter((file) => getArchiveExtension(file.fileName) !== 'zip')
  const visibleZips = visible.filter((file) => getArchiveExtension(file.fileName) === 'zip')
  const hasZips = scan?.files.some((file) => getArchiveExtension(file.fileName) === 'zip')
  const allVisible =
    visibleMods.length > 0 && visibleMods.every((file) => selected.includes(file.relativePath))
  const allZipsSelected =
    visibleZips.length > 0 && visibleZips.every((file) => selected.includes(file.relativePath))
  const scanning = scan?.status === 'scanning'

  return (
    <section
      className="rounded-md border border-app bg-app-secondary"
      data-testid="local-libraries"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 p-4">
        <div>
          <h3 className="flex items-center gap-2 text-sm">
            <Link2 className="h-4 w-4 text-app-muted" />
            {t('libraries.title', 'Linked libraries')}
          </h3>
          <p className="mt-1 text-xs text-app-muted">
            {t(
              'libraries.description',
              'Use an existing mod collection without copying or renaming its files.'
            )}
          </p>
        </div>
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={busy}
          data-testid="add-library"
          onClick={() => {
            setRootPath('')
            setRecursive(true)
            setScan(null)
            setSelected([])
            setSearch('')
            setError('')
            setNotice('')
            setOpen(true)
          }}
        >
          <FolderOpen className="mr-2 h-4 w-4" />
          {t('libraries.add', 'Add existing library')}
        </Button>
      </div>
      {isError && (
        <p className="px-4 pb-4 text-sm text-red-400" role="alert">
          {t('libraries.loadFailed', 'Could not load linked libraries.')}{' '}
          <button type="button" className="underline" onClick={() => void refetch()}>
            {t('install.picker.retry', 'Retry')}
          </button>
        </p>
      )}
      {libraries.map((library) => {
        const files = catalog.filter((file) => file.storage?.libraryId === library.id)
        const unavailable = files.filter((file) => file.availability !== 'available').length
        return (
          <div
            key={library.id}
            className="flex flex-wrap items-center justify-between gap-3 border-t border-app px-4 py-3"
            data-library-id={library.id}
          >
            <div className="min-w-0 flex-1 text-sm">
              <div className="flex flex-wrap items-center gap-2">
                <span>{library.name}</span>
                <span className="text-xs text-app-muted">
                  {t('libraries.fileCount', '{count} files', { count: files.length })}
                </span>
                {unavailable > 0 && (
                  <span className="text-xs text-amber-500">
                    {t('libraries.unavailableCount', '{count} unavailable', { count: unavailable })}
                  </span>
                )}
              </div>
              <p className="mt-1 truncate text-xs text-app-muted" title={library.rootPath}>
                {library.rootPath}
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                size="sm"
                variant="ghost"
                disabled={busy}
                data-action="rescan-library"
                onClick={() => {
                  setRootPath(library.rootPath)
                  setRecursive(library.includeSubfolders)
                  setScan(null)
                  setOpen(true)
                  void begin(library)
                }}
              >
                <RefreshCw className="mr-2 h-3.5 w-3.5" />
                {t('libraries.rescan', 'Rescan')}
              </Button>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                disabled={busy}
                data-action="relink-library"
                onClick={() => void relink(library)}
              >
                {t('libraries.relink', 'Relink folder')}
              </Button>
              <Button
                type="button"
                size="icon"
                variant="ghost"
                disabled={busy}
                data-action="remove-library"
                aria-label={t('libraries.unlink', 'Unlink library')}
                onClick={() => {
                  setError('')
                  setRemoving(library)
                }}
              >
                <Unlink className="h-3.5 w-3.5" />
              </Button>
            </div>
          </div>
        )
      })}
      {notice && (
        <p role="status" className="px-4 pb-3 text-xs text-app-secondary">
          {notice}
        </p>
      )}
      {error && !open && !removing && (
        <p role="alert" className="px-4 pb-3 text-sm text-red-400">
          {error}
        </p>
      )}

      <Dialog open={open} onOpenChange={(next) => !next && void close()}>
        <DialogContent
          className="w-[calc(100%-2rem)] flex max-h-[90vh] transition-none flex-col overflow-hidden bg-app-primary border-app sm:max-w-3xl"
          data-testid="library-dialog"
        >
          <DialogHeader>
            <DialogTitle>
              {t('libraries.dialog.title', 'Add files from a local library')}
            </DialogTitle>
            <DialogDescription>
              {t(
                'libraries.dialog.description',
                'Select the files to link. Downloads and extracted archives still use your managed mod folder.'
              )}
            </DialogDescription>
          </DialogHeader>
          {!scan ? (
            <div className="space-y-4">
              <label htmlFor="library-root" className="text-sm">
                {t('libraries.folder', 'Library folder')}
              </label>
              <div className="flex gap-2">
                <Input
                  id="library-root"
                  data-testid="library-root"
                  value={rootPath}
                  onChange={(event) => setRootPath(event.target.value)}
                  disabled={busy}
                  className="min-w-0 bg-app-primary border-app"
                />
                <Button
                  type="button"
                  variant="outline"
                  disabled={busy}
                  onClick={() => void browse()}
                >
                  {t('libraries.browse', 'Browse…')}
                </Button>
              </div>
              <label className="flex items-center gap-2 text-sm">
                <Checkbox
                  checked={recursive}
                  onCheckedChange={(checked) => setRecursive(checked === true)}
                  disabled={busy}
                />
                {t('libraries.recursive', 'Include subfolders')}
              </label>
            </div>
          ) : (
            <>
              <p className="truncate text-xs text-app-muted shrink-0" title={scan.rootPath}>
                {scan.rootPath}
              </p>
              {scan.status === 'ready' && scan.registry && (
                <p className="text-xs text-app-muted shrink-0" role="status">
                  {scan.registry.unavailable
                    ? t(
                        'libraries.registryUnavailable',
                        'Some registry lookups were unavailable. Files were kept; successful matches were applied.'
                      )
                    : t(
                        'libraries.registryUpdated',
                        'Registry matched {matched, plural, one {# file} other {# files}}; updated {updated, plural, one {# catalogue entry} other {# catalogue entries}}.',
                        { matched: scan.registry.matched, updated: scan.registry.updated }
                      )}
                </p>
              )}
              {scanning ? (
                <div className="py-10 text-center space-y-3" role="status">
                  <Loader2 className="mx-auto h-6 w-6 animate-spin text-accent-highlight" />
                  <p>
                    {scan.registry
                      ? t(
                          'libraries.registryProgress',
                          'Looking up registry: {processed} / {total}',
                          { processed: scan.registry.processed, total: scan.registry.total }
                        )
                      : t('libraries.progress', 'Scanning files: {processed} / {total}', {
                          processed: scan.processed,
                          total: scan.total
                        })}
                  </p>
                  <p className="text-xs text-app-muted">
                    {t(
                      'libraries.hashing',
                      'The first scan checks file contents. Later scans reuse unchanged hashes.'
                    )}
                  </p>
                </div>
              ) : scan.status === 'ready' ? (
                <>
                  <div className="relative shrink-0">
                    <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-app-muted" />
                    <Input
                      className="h-9 pl-8 bg-app-primary border-app"
                      value={search}
                      disabled={busy}
                      onChange={(event) => setSearch(event.target.value)}
                      placeholder={t('libraries.search', 'Search file paths…')}
                      aria-label={t('libraries.search', 'Search file paths…')}
                    />
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs shrink-0">
                    <span role="status">
                      {t('libraries.selected', '{selected} of {total} selected', {
                        selected: selected.length,
                        total: scan.files.length
                      })}
                    </span>
                    <div className="flex flex-wrap items-center gap-3">
                      <label className="flex items-center gap-2 cursor-pointer">
                        <Checkbox
                          checked={allVisible}
                          disabled={busy || !visibleMods.length}
                          onCheckedChange={(checked) =>
                            setSelected((current) =>
                              checked === true
                                ? [
                                    ...new Set([
                                      ...current,
                                      ...visibleMods.map((file) => file.relativePath)
                                    ])
                                  ]
                                : current.filter(
                                    (p) => !visibleMods.some((file) => file.relativePath === p)
                                  )
                            )
                          }
                        />
                        {hasZips
                          ? t('libraries.selectNonZips', 'Select non-ZIP files')
                          : t('libraries.selectVisible', 'Select visible')}
                      </label>
                      {visibleZips.length > 0 && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          className="h-7 px-2 text-xs"
                          data-testid="link-library-zips"
                          disabled={busy}
                          onClick={() =>
                            setSelected((current) =>
                              allZipsSelected
                                ? current.filter(
                                    (entry) =>
                                      !visibleZips.some((file) => file.relativePath === entry)
                                  )
                                : [
                                    ...new Set([
                                      ...current,
                                      ...visibleZips.map((file) => file.relativePath)
                                    ])
                                  ]
                            )
                          }
                        >
                          {allZipsSelected
                            ? t('libraries.deselectZips', 'Deselect ZIPs')
                            : t('libraries.linkZips', 'Link ZIPs as-is')}
                        </Button>
                      )}
                    </div>
                  </div>
                  <div
                    className="min-h-0 overflow-y-auto rounded-md border border-app divide-y divide-app"
                    data-testid="library-preview"
                  >
                    {visible.map((file) => (
                      <label
                        key={file.relativePath}
                        className="flex min-w-0 cursor-pointer items-center gap-3 p-3 hover:bg-app-hover"
                        data-library-file={file.relativePath}
                      >
                        <Checkbox
                          checked={selected.includes(file.relativePath)}
                          disabled={busy}
                          aria-label={
                            getArchiveExtension(file.fileName) === 'zip'
                              ? t('libraries.linkZip', 'Link {name} as-is', { name: file.fileName })
                              : undefined
                          }
                          onCheckedChange={(checked) =>
                            setSelected((current) =>
                              checked === true
                                ? [...current, file.relativePath]
                                : current.filter((p) => p !== file.relativePath)
                            )
                          }
                        />
                        <span className="min-w-0 flex-1">
                          <span className="flex min-w-0 items-center gap-2">
                            <span className="truncate text-sm" title={file.fileName}>
                              {file.fileName}
                            </span>
                            {getArchiveExtension(file.fileName) === 'zip' && (
                              <span className="shrink-0 rounded bg-app-secondary px-1.5 py-0.5 text-xs text-app-muted">
                                {t('libraries.zipAsIs', 'ZIP · as-is')}
                              </span>
                            )}
                          </span>
                          <span
                            className="block truncate text-xs text-app-muted"
                            title={file.relativePath}
                          >
                            {file.relativePath}
                          </span>
                        </span>
                        {file.existingId !== undefined && (
                          <span className="text-xs text-app-muted">
                            {t('libraries.known', 'Already in catalogue')}
                          </span>
                        )}
                        <span className="text-xs text-app-muted whitespace-nowrap">
                          {(file.size / 1024 / 1024).toLocaleString(undefined, {
                            maximumFractionDigits: 1
                          })}{' '}
                          MB
                        </span>
                      </label>
                    ))}
                    {visible.length === 0 && (
                      <p className="p-8 text-center text-sm text-app-muted">
                        {scan.files.length
                          ? t('libraries.noMatches', 'No files match your search.')
                          : t('libraries.empty', 'No supported mod files found in this folder.')}
                      </p>
                    )}
                  </div>
                  {hasZips && (
                    <p className="text-xs text-app-muted shrink-0">
                      {t(
                        'libraries.zipHint',
                        'ZIPs are linked as-is. Use the regular file importer for archives that need unpacking.'
                      )}
                    </p>
                  )}
                  {scan.skippedArchives > 0 && (
                    <p className="text-xs text-app-muted shrink-0">
                      {t(
                        'libraries.archives',
                        '{count} compressed archives skipped. Use the regular file import to unpack them or import a supported archive as-is.',
                        { count: scan.skippedArchives }
                      )}
                    </p>
                  )}
                  {scan.warnings.length > 0 && (
                    <details className="text-xs text-amber-500 overflow-auto max-h-24 shrink-0">
                      <summary>
                        {t(
                          'libraries.warnings',
                          'Some files or folders could not be scanned. Review before adding.'
                        )}
                      </summary>
                      {scan.warnings.map((warning) => (
                        <p key={warning} className="break-all">
                          {warning}
                        </p>
                      ))}
                    </details>
                  )}
                </>
              ) : (
                <p role="alert" className="text-sm text-red-400">
                  {scan.error ||
                    t('libraries.scanFailed', 'Scan stopped. Close this dialog and try again.')}
                </p>
              )}
            </>
          )}
          {error && (
            <p role="alert" className="text-sm text-red-400 shrink-0">
              {error}
            </p>
          )}
          <DialogFooter className="gap-2 shrink-0">
            <Button type="button" variant="ghost" disabled={busy} onClick={() => void close()}>
              {scanning ? t('libraries.cancelScan', 'Cancel scan') : t('libraries.close', 'Close')}
            </Button>
            {!scan && (
              <Button
                type="button"
                data-testid="scan-library"
                disabled={busy || !rootPath.trim()}
                onClick={() => void begin()}
              >
                {busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                {t('libraries.scan', 'Scan folder')}
              </Button>
            )}
            {scan?.status === 'ready' && (
              <Button
                type="button"
                data-testid="import-library"
                disabled={busy || selected.length === 0}
                onClick={() => void add()}
              >
                {busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                {t('libraries.import', 'Add selected without copying')}
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={!!removing} onOpenChange={(next) => !next && !busy && setRemoving(null)}>
        <DialogContent
          className="bg-app-primary border-app sm:max-w-md"
          data-testid="unlink-library-dialog"
        >
          <DialogHeader>
            <DialogTitle>{t('libraries.unlink', 'Unlink library')}</DialogTitle>
            <DialogDescription>
              {t(
                'libraries.unlinkDescription',
                'Remove this library and its linked catalogue entries from UAC? Original files stay untouched. Protocols using these files will need them linked again.'
              )}
            </DialogDescription>
          </DialogHeader>
          <p className="break-all text-sm">{removing?.rootPath}</p>
          {error && (
            <p role="alert" className="text-sm text-red-400">
              {error}
            </p>
          )}
          <DialogFooter>
            <Button type="button" variant="ghost" disabled={busy} onClick={() => setRemoving(null)}>
              {t('libraries.close', 'Close')}
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={busy}
              onClick={() => void remove()}
            >
              {t('libraries.unlink', 'Unlink library')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  )
}
