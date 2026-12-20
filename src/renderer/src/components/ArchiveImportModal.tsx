import { getCategoryLabel } from '@/lib/i18n/catalog-labels'
import { useTranslate } from '@tolgee/react'
import { getTranslate } from '@/lib/i18n'
import { Fragment, useEffect, useState, useRef, useMemo } from 'react'
import { Archive, Upload, GripVertical } from 'lucide-react'
import type { ArchiveScanResult } from '@/types/archiveImport'
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
  DialogFooter
} from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { useToast } from '@/hooks/use-toast'
import { useFileReorder } from '@/hooks/useFileReorder'
import { deriveFileType } from '@/lib/install/parsers'
import { getArchiveExtension } from '@shared/archive'
import { detectArchiveImport, type ArchiveImportMode } from '@shared/archive-detection'
import { api, type IRegistryMod } from '@/api'
import { formatRegistryName, pickRegistryDownloadUrl } from '@shared/registry-metadata'
import { REGISTRY_API_URL } from '@shared/registry-config'
import { CATEGORIES } from '@shared/categories'
import type { ModDownloadRegistryMeta } from '@shared/modDownload'
import type { IModFile } from '@shared/schema'
import { withProtocolOffer } from '@/components/catalog/importNotification'
import { archiveImportNotification } from '@/lib/install/archiveImportNotification'
import { ImportCleanupCheckbox } from '@/components/catalog/ImportCleanupCheckbox'
import { useImportCleanup } from '@/hooks/useImportCleanup'
import type { SourceCleanupResult } from '@shared/schema'

export interface ArchiveImportModalProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  scanResult: ArchiveScanResult | null
  onImportComplete: (files: IModFile[]) => void | Promise<void>
  confirmLabel?: string
  offerProtocol?: boolean
  archiveFilePath?: string
  /** Registry metadata of the downloaded archive — pre-fills the import fields. */
  registryMeta?: ModDownloadRegistryMeta
}

interface FileMeta {
  tempPath: string
  hashValue: string
  name: string
  version: string
  url: string
  sidecarOnly: boolean
  enabled: boolean
  category: string
}

/**
 * Build the load-order record shared by every file in this archive.
 * Files get offsets 1, 2, 3, … in the order they appear.
 * Every imported file stores this identical record so that whichever
 * file a player picks from the catalog, all archive siblings auto-load.
 */
function buildArchiveLoadOrder(fileMeta: FileMeta[]): Record<string, number> {
  const record: Record<string, number> = {}
  let offset = 1
  for (const m of fileMeta) {
    if (m.enabled && m.hashValue) {
      record[m.hashValue] = offset++
    }
  }
  return record
}

export function ArchiveImportModal({
  open,
  onOpenChange,
  scanResult,
  onImportComplete,
  confirmLabel,
  offerProtocol = true,
  archiveFilePath,
  registryMeta
}: ArchiveImportModalProps): React.ReactElement | null {
  const { t } = useTranslate('desktop')
  const archiveExt = getArchiveExtension(archiveFilePath || '')
  // ZIP and 7z can be loaded as mods; RAR always requires extraction.
  const canImportAsIs = archiveExt === 'zip' || archiveExt === '7z'
  const keepOnly = canImportAsIs && scanResult?.supported.length === 0

  const { toast } = useToast()
  const [fileMeta, setFileMeta] = useState<FileMeta[]>([])
  const [importing, setImporting] = useState(false)
  const [importMode, setImportMode] = useState<ArchiveImportMode | null>(null)
  const importAsArchive = importMode === 'archive'
  const detection = useMemo(
    () => (scanResult ? detectArchiveImport(archiveFilePath || '', scanResult) : null),
    [scanResult, archiveFilePath]
  )
  const [importName, setImportName] = useState('')
  const [importVersion, setImportVersion] = useState('')
  const [importUrl, setImportUrl] = useState('')
  const [importHash, setImportHash] = useState('')
  const [importCategory, setImportCategory] = useState('')
  const cleanup = useImportCleanup(open, scanResult?.tempDir)
  const registryCache = useRef<Map<string, IRegistryMod | null>>(new Map())

  // ── Registry lookup helpers ──
  const doRegistryLookup = async (
    hash: string
  ): Promise<{ found: boolean; data: IRegistryMod | null }> => {
    const cached = registryCache.current.get(hash)
    if (cached !== undefined) return { found: cached !== null, data: cached }

    try {
      const settings = await api.getSettings()
      if (!settings.registryLookupEnabled) {
        registryCache.current.set(hash, null)
        return { found: false, data: null }
      }
      const data = await api.lookupMod(hash, REGISTRY_API_URL)
      registryCache.current.set(hash, data)
      return { found: data !== null, data }
    } catch {
      registryCache.current.set(hash, null)
      return { found: false, data: null }
    }
  }

  const submitToRegistry = (
    hash: string,
    name: string,
    version: string,
    url: string,
    sidecarOnly: boolean,
    category?: string,
    loadOrder?: Record<string, number>
  ): void => {
    const cached = registryCache.current.get(hash)
    let shouldSubmit = false
    if (cached === null) {
      // Hash not found in registry → new submission
      shouldSubmit = true
    } else if (cached) {
      // Hash found — submit only if user provided new info
      const urlInRegistry = cached.urls?.some((u) => u.url === url)
      const hasNewUrl = !!url && !urlInRegistry
      const hasNewVersion = !!version && !cached.version
      shouldSubmit = hasNewUrl || hasNewVersion
    }
    if (!shouldSubmit) return

    void api.submitToPending(
      {
        hash,
        suggested_name: name,
        url,
        version: version || undefined,
        category: category || undefined,
        is_sidecar: sidecarOnly ? 1 : 0,
        load_order: loadOrder ? JSON.stringify(loadOrder) : undefined
      },
      REGISTRY_API_URL
    )
  }

  // ── Init fileMeta from scan result ──
  useEffect(() => {
    let active = true
    if (scanResult?.supported) {
      const initial = scanResult.supported.map((f) => ({
        tempPath: f.tempPath,
        hashValue: f.hashValue,
        name: f.name || f.fileName.replace(/\.[^.]+$/, ''),
        version: '',
        url: '',
        sidecarOnly: false,
        enabled: true,
        category: ''
      }))

      // The downloaded archive IS the registered mod — carry its metadata
      // onto every extracted file. Per-file lookups below refine any row
      // whose own hash is registered too.
      if (registryMeta) {
        for (const m of initial) {
          m.name = registryMeta.name
          m.version = registryMeta.version || ''
          m.url = registryMeta.url || ''
          m.category = registryMeta.category || ''
        }
      }

      setFileMeta(initial)

      // Registry lookup for each file that has a hash
      const doLookups = async (): Promise<void> => {
        const updates: {
          index: number
          name: string
          version: string
          url: string
          category: string
        }[] = []
        for (let i = 0; i < scanResult.supported.length; i++) {
          const f = scanResult.supported[i]
          if (!f.hashValue) continue
          const { data } = await doRegistryLookup(f.hashValue)
          if (!active) return
          if (data) {
            updates.push({
              index: i,
              name: formatRegistryName(data.family_name, data.display_name),
              version: data.version || '',
              url: pickRegistryDownloadUrl(data.urls),
              category: data.category || ''
            })
          }
        }
        if (updates.length > 0) {
          setFileMeta((prev) => {
            const copy = [...prev]
            for (const u of updates) {
              copy[u.index] = {
                ...copy[u.index],
                name: u.name,
                version: u.version,
                url: u.url,
                category: u.category
              }
            }
            return copy
          })
        }
      }
      doLookups()
    }
    return () => {
      active = false
    }
  }, [scanResult, registryMeta])

  // Apply local advice once per scan, including packages with no standalone files.
  // Later metadata lookups must not change the user's import choice.
  useEffect(() => {
    if (open && scanResult) {
      const extractionOnly = archiveExt === 'rar' && detection?.reason !== 'rarResources'
      const defaultMode = keepOnly ? 'archive' : (detection?.mode ?? null)
      setImportMode(!archiveFilePath || extractionOnly ? 'extract' : defaultMode)
    }
  }, [open, scanResult, archiveFilePath, archiveExt, detection, keepOnly])

  useEffect(() => {
    if (open && scanResult) {
      const pathParts = (archiveFilePath || '').split(/[\\/]/)
      const lastPart = pathParts.pop() || ''
      const defaultName = lastPart.replace(/\.[^.]+$/, '')
      setImportName(registryMeta?.name ?? defaultName)
      setImportVersion(registryMeta?.version ?? '')
      setImportUrl(registryMeta?.url ?? '')
      setImportHash('')
      setImportCategory(registryMeta?.category ?? '')
    }
  }, [open, scanResult, archiveFilePath, registryMeta])

  // ── Existing metadata lookup for the archive when keeping it intact ──
  useEffect(() => {
    if (!open || !importAsArchive || !archiveFilePath) return
    let active = true

    const doLookup = async (): Promise<void> => {
      try {
        const hash = await api.computeHash(archiveFilePath)
        if (!active) return
        setImportHash(hash)
        if (!hash) return
        const { data } = await doRegistryLookup(hash)
        if (active && data) {
          if (data.family_name)
            setImportName(formatRegistryName(data.family_name, data.display_name))
          if (data.version) setImportVersion(data.version)
          if (data.category) setImportCategory(data.category)
          const url = pickRegistryDownloadUrl(data.urls)
          if (url) setImportUrl(url)
        }
      } catch {
        // hash computation or lookup failed silently
      }
    }
    doLookup()
    return () => {
      active = false
    }
  }, [open, importAsArchive, archiveFilePath, scanResult?.tempDir])

  const handleMetaChange = (
    index: number,
    field: keyof Omit<FileMeta, 'tempPath' | 'enabled' | 'hashValue'>,
    value: string | boolean
  ): void => {
    setFileMeta((prev) => {
      const copy = [...prev]
      copy[index] = { ...copy[index], [field]: value }
      return copy
    })
  }

  const {
    draggedIndex,
    insertionIndex,
    handleDragStart,
    handleDragOver,
    handleDrop,
    handleDragEnd
  } = useFileReorder(fileMeta, setFileMeta)

  const handleImport = async (): Promise<void> => {
    const { t } = getTranslate('desktop')

    if (!scanResult || !cleanup.ready || !importMode) return
    setImporting(true)

    try {
      let completedFiles: IModFile[]
      let sourceCleanup: SourceCleanupResult | undefined
      if (importAsArchive && archiveFilePath) {
        // Import the archive file itself as a single mod
        const fileName = archiveFilePath.split(/[\\/]/).pop() || archiveFilePath
        const importNameValue = importName || fileName.replace(/\.[^.]+$/, '')
        // Server-side getFileType() derives the same label from the extension.
        const fileType = deriveFileType(fileName.split('.').pop() ?? '')

        const {
          file: created,
          existing,
          restored,
          sourceCleanup: archiveCleanup
        } = await api.addToCatalog(
          {
            name: importNameValue,
            filePath: archiveFilePath,
            fileType,
            fileName,
            version: importVersion || '',
            url: importUrl || '',
            hashValue: '', // computed from the archive by the server
            sidecarOnly: false,
            category: importCategory || undefined
          },
          cleanup.trashOriginal
        )
        completedFiles = [created]
        sourceCleanup = archiveCleanup

        // Submit to pending registry if appropriate
        const finalHash = created.hashValue || importHash
        if (finalHash && importUrl) {
          submitToRegistry(
            finalHash,
            importNameValue,
            importVersion,
            importUrl,
            false,
            importCategory || undefined
          )
        }

        toast(
          withProtocolOffer(
            existing
              ? {
                  title: restored ? 'SYSTEM: file_restored' : 'SYSTEM: already_in_catalog',
                  description: restored
                    ? t('libraries.restored', 'Restored "{name}" to your managed mod folder.', {
                        name: String(created.name || created.fileName)
                      })
                    : t(
                        'install.archive.isAlreadyInYourCatalogNothingWasAdded',
                        '"{fileName}" is already in your catalog — nothing was added.',
                        { fileName: String(created.name || created.fileName) }
                      ),
                  variant: 'default'
                }
              : {
                  title: 'SYSTEM: archive_accepted',
                  description: t(
                    'install.archive.addedToCatalog',
                    '"{importNameValue}" added to catalog.',
                    { importNameValue: String(importNameValue) }
                  )
                },
            completedFiles,
            offerProtocol,
            sourceCleanup
          )
        )
      } else {
        // Import individual extracted files
        const activeMeta = fileMeta.filter((m) => m.enabled)

        // Compute the shared load order — same for every file in the archive
        const archiveLoadOrder = buildArchiveLoadOrder(activeMeta)

        const filesToImport = activeMeta.map((m) => ({
          tempPath: m.tempPath,
          name: m.name,
          version: m.version,
          url: m.url,
          sidecarOnly: m.sidecarOnly,
          category: m.category || undefined,
          loadOrder: archiveLoadOrder
        }))

        const importResult = await api.archiveImport(
          scanResult.tempDir,
          filesToImport,
          cleanup.trashOriginal && canTrashArchive
        )
        const importedFiles = importResult.files
        sourceCleanup = importResult.sourceCleanup
        completedFiles = importedFiles

        // Submit each imported file to pending registry with the shared load order
        for (const file of importedFiles) {
          const meta = activeMeta.find(
            (m) => m.name === file.name || m.hashValue === file.hashValue
          )
          if (file.hashValue && meta?.url) {
            submitToRegistry(
              file.hashValue,
              meta.name,
              meta.version,
              meta.url,
              meta.sidecarOnly,
              meta.category || undefined,
              archiveLoadOrder
            )
          }
        }

        toast(
          withProtocolOffer(
            archiveImportNotification(importResult),
            completedFiles,
            offerProtocol,
            sourceCleanup
          )
        )
      }

      await onImportComplete(completedFiles)
      onOpenChange(false)
    } catch (e: unknown) {
      toast({
        title: 'FATAL: err_586',
        description: (e as Error).message,
        variant: 'destructive'
      })
    } finally {
      setImporting(false)
    }
  }

  const supportedCount = fileMeta.filter((m) => m.enabled).length
  const canTrashArchive = supportedCount > 0 && supportedCount === fileMeta.length
  const skippedCount = scanResult?.skipped?.length ?? 0
  const batName = scanResult?.batFiles?.fileName
  const archiveBaseName = (archiveFilePath || '').split(/[\\/]/).pop() || ''

  // Guard against render with null scanResult (can happen during close transition)
  if (!scanResult) return null

  const detectionText =
    keepOnly && detection?.mode !== 'archive'
      ? t('install.archive.noStandaloneFiles', 'No standalone mod files to unpack.')
      : {
          resources: t(
            'install.archive.detect.resources',
            'Mod resources found. Keep them together.'
          ),
          standalone: t('install.archive.detect.standalone', 'Mod files found inside.'),
          mixed: t('install.archive.detect.mixed', 'Mixed contents. Check the files, then choose.'),
          rar: t('install.archive.detect.rar', 'RAR files must be unpacked.'),
          rarResources: t(
            'install.archive.detect.rarResources',
            'Resource package. This RAR needs manual setup.'
          ),
          empty: t('install.archive.detect.empty', 'No mod files detected. Check the contents.')
        }[detection?.reason ?? 'mixed']

  return (
    <Dialog open={open} onOpenChange={(next) => !importing && onOpenChange(next)}>
      <DialogContent
        data-testid="archive-import-dialog"
        className="bg-app-primary shadow-2xl border-app max-w-4xl max-h-[85vh] p-0 overflow-hidden flex flex-col"
      >
        {/* ── Header ── */}
        <div className="flex items-center justify-between p-4 border-b border-app bg-app-secondary shrink-0">
          <div className="flex items-center gap-3">
            <div className="p-2 bg-accent-highlight/10 rounded-md">
              <Archive className="w-5 h-5 text-accent-highlight" />
            </div>
            <div>
              <DialogTitle className="text-xl font-bold tracking-tight text-app-primary lowercase">
                {archiveExt
                  ? t('install.archive.importArchive', 'import {archiveExt} archive', {
                      archiveExt: String(archiveExt)
                    })
                  : t('install.archive.importArchive2', 'import archive')}
              </DialogTitle>
              <DialogDescription className="text-xs font-semibold font-mono text-app-muted uppercase tracking-widest opacity-80">
                {!importMode && canImportAsIs
                  ? t('install.archive.chooseMethod', 'Choose how to import.')
                  : importAsArchive
                    ? t(
                        'install.archive.importTheArchiveAsASingleModFile',
                        'Import the archive as a single mod file'
                      )
                    : t(
                        'install.archive.filesToImport',
                        '{count, plural, one {# file to import} other {# files to import}}',
                        { count: supportedCount }
                      )}
                {!importAsArchive && skippedCount > 0
                  ? t('install.archive.skipped', ' · {skippedCount} skipped', {
                      skippedCount: String(skippedCount)
                    })
                  : ''}
                {!importAsArchive && batName
                  ? t('install.archive.batDetected', ' · .bat detected: {batName}', {
                      batName: String(batName)
                    })
                  : ''}
              </DialogDescription>
            </div>
          </div>
        </div>

        {/* ── Body ── */}
        <div className="flex-1 overflow-y-auto p-4 space-y-4">
          {archiveFilePath && canImportAsIs && (
            <fieldset
              className="space-y-2"
              disabled={importing}
              aria-describedby="archive-detection-hint"
            >
              <legend className="text-sm font-semibold text-app-primary">
                {t('install.archive.importMethod', 'Import method')}
              </legend>
              <p id="archive-detection-hint" className="text-xs text-app-muted">
                {detectionText}
              </p>
              <div className="grid gap-2 sm:grid-cols-2">
                {(['extract', 'archive'] as const).map((mode) => {
                  const disabled = mode === 'extract' && fileMeta.length === 0
                  return (
                    <label
                      key={mode}
                      className={`flex items-start gap-2 rounded-md border p-3 ${
                        disabled ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer'
                      } ${
                        importMode === mode
                          ? 'border-accent-highlight bg-accent-highlight/10'
                          : 'border-app bg-app-secondary/50'
                      }`}
                    >
                      <input
                        type="radio"
                        name="archive-import-method"
                        value={mode}
                        checked={importMode === mode}
                        disabled={disabled}
                        onChange={() => setImportMode(mode)}
                        className="mt-0.5 h-4 w-4 shrink-0 accent-accent-highlight"
                      />
                      <span className="min-w-0 space-y-1">
                        <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm font-medium text-app-primary">
                          {mode === 'extract'
                            ? t('install.archive.unpackFiles', 'Unpack files')
                            : t('install.archive.keepIntact', 'Keep archive intact')}
                        </span>
                        <span className="block text-xs text-app-muted">
                          {mode === 'extract'
                            ? t('install.archive.unpackHint', 'Add the mod files inside.')
                            : t('install.archive.keepHint', 'Add the archive as one mod.')}
                        </span>
                      </span>
                    </label>
                  )
                })}
              </div>
              {importMode === 'extract' && detection?.mode === 'archive' && (
                <p className="text-xs text-yellow-500" role="status">
                  {t('install.archive.unpackWarning', 'Unpacking may leave required files behind.')}
                </p>
              )}
            </fieldset>
          )}
          {archiveExt === 'rar' && detection?.reason === 'rarResources' && (
            <p className="text-xs text-app-muted" role="status">
              {detectionText}
            </p>
          )}

          {importAsArchive ? (
            /* ── Archive-as-mod form (matches add_mod_file modal style) ── */
            <div className="space-y-4 p-2">
              <div className="space-y-2">
                <div>
                  <Label htmlFor="archive-as-name">{t('install.archive.name', 'Name')}</Label>
                </div>
                <Input
                  id="archive-as-name"
                  value={importName}
                  onChange={(e) => setImportName(e.target.value)}
                  placeholder={t('install.archive.prettyNameForTheMod', 'Pretty name for the mod')}
                  className="bg-app-secondary border-app"
                />
              </div>
              <div className="space-y-2">
                <div>
                  <Label htmlFor="archive-as-version">
                    {t('install.archive.version', 'Version')}
                  </Label>
                </div>
                <Input
                  id="archive-as-version"
                  value={importVersion}
                  onChange={(e) => setImportVersion(e.target.value)}
                  placeholder={t('install.archive.eG10V21', 'e.g., 1.0, v2.1')}
                  className="bg-app-secondary border-app"
                />
              </div>
              <div className="space-y-2">
                <div>
                  <Label htmlFor="archive-as-url">
                    {t('install.archive.urlModdbForum', 'URL (ModDB, forum)')}
                  </Label>
                </div>
                <Input
                  id="archive-as-url"
                  value={importUrl}
                  onChange={(e) => setImportUrl(e.target.value)}
                  placeholder="https://www.moddb.com/mods/..."
                  className="bg-app-secondary border-app"
                />
              </div>
              <div className="space-y-2">
                <div>
                  <Label>{t('install.archive.category', 'Category')}</Label>
                </div>
                <Select value={importCategory} onValueChange={setImportCategory}>
                  <SelectTrigger className="bg-app-secondary border-app">
                    <SelectValue
                      placeholder={t('install.archive.uncategorized', 'Uncategorized')}
                    />
                  </SelectTrigger>
                  <SelectContent>
                    {CATEGORIES.map((cat) => (
                      <SelectItem key={cat} value={cat}>
                        {getCategoryLabel(cat)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
          ) : (
            /* ── Supported files table ── */
            <>
              {fileMeta.length > 0 && (
                <div className="space-y-2">
                  <p className="text-xs text-app-muted italic">
                    {t(
                      'install.archive.reorderHint',
                      'Drag to reorder. Selected files will load together.'
                    )}
                  </p>
                  <div className="overflow-x-auto">
                    {/* Header and rows inherit the same column tracks, including the drag controls. */}
                    <div className="grid min-w-[48rem] grid-cols-[auto_auto_auto_minmax(0,1fr)_minmax(0,1fr)_5rem_auto_10rem] gap-2">
                      <div className="col-span-full grid grid-cols-subgrid gap-2 text-xs font-semibold uppercase text-app-muted tracking-widest font-mono">
                        <span></span>
                        <span className="text-center">#</span>
                        <span></span>
                        <span>{t('install.archive.file', 'File')}</span>
                        <span>{t('install.archive.displayName', 'Display Name')}</span>
                        <span>{t('install.archive.version', 'Version')}</span>
                        <span>{t('install.archive.cat', 'Cat')}</span>
                        <span>URL</span>
                      </div>
                      <div
                        className="col-span-full grid grid-cols-subgrid gap-x-2"
                        onDragOver={handleDragOver}
                        onDrop={handleDrop}
                      >
                        {fileMeta.map((meta, idx) => {
                          const f = scanResult.supported.find((sf) => sf.tempPath === meta.tempPath)
                          if (!f) return null
                          const loadIdx = fileMeta.filter((m) => m.enabled).indexOf(meta)
                          const isDragged = draggedIndex === idx
                          const showPlaceholderBefore =
                            insertionIndex === idx && draggedIndex !== idx

                          return (
                            <Fragment key={meta.tempPath}>
                              {showPlaceholderBefore && (
                                <div className="col-span-full h-8 mb-2 border-2 border-dashed border-accent-highlight/30 rounded-md flex items-center justify-center bg-accent-highlight/5 animate-in fade-in zoom-in-95 duration-200">
                                  <span className="text-accent-highlight text-[10px] tracking-widest uppercase opacity-60">
                                    {t('install.archive.dropHere', 'drop here')}
                                  </span>
                                </div>
                              )}
                              <div
                                data-drag-index={idx}
                                className={`col-span-full grid grid-cols-subgrid gap-2 items-center mb-2 ${
                                  isDragged ? 'hidden' : meta?.enabled ? '' : 'opacity-50'
                                }`}
                              >
                                <button
                                  type="button"
                                  draggable
                                  onDragStart={(e) => handleDragStart(e, idx)}
                                  onDragEnd={handleDragEnd}
                                  className="cursor-grab active:cursor-grabbing text-app-muted hover:text-app-primary opacity-40 hover:opacity-100 transition-opacity p-0.5"
                                  tabIndex={-1}
                                  aria-label={t('install.archive.reorder', 'Reorder')}
                                >
                                  <GripVertical className="w-3.5 h-3.5" />
                                </button>

                                <span className="text-xs font-mono text-app-muted w-5 text-center">
                                  {meta?.enabled ? loadIdx + 1 : '-'}
                                </span>

                                <input
                                  type="checkbox"
                                  checked={meta?.enabled ?? true}
                                  onChange={(e) =>
                                    setFileMeta((prev) => {
                                      const copy = [...prev]
                                      copy[idx] = { ...copy[idx], enabled: e.target.checked }
                                      return copy
                                    })
                                  }
                                  className="w-4 h-4 accent-accent-highlight"
                                />

                                <div className="text-sm truncate" title={f.relativePath}>
                                  <span className="font-mono text-xs text-app-muted mr-1">
                                    [{f.fileType}]
                                  </span>
                                  {f.relativePath}
                                  {f.isReferencedByBat && (
                                    <span className="ml-1 text-xs text-yellow-500">
                                      {t('install.archive.bat', '.bat')}
                                    </span>
                                  )}
                                </div>

                                <input
                                  className="border border-app rounded p-1 text-sm bg-app-primary min-w-0 w-full"
                                  placeholder={t('install.archive.displayName2', 'Display name')}
                                  value={meta?.name ?? ''}
                                  onChange={(e) => handleMetaChange(idx, 'name', e.target.value)}
                                />
                                <input
                                  className="border border-app rounded p-1 text-sm bg-app-primary w-20"
                                  placeholder={t('install.archive.version', 'Version')}
                                  value={meta?.version ?? ''}
                                  onChange={(e) => handleMetaChange(idx, 'version', e.target.value)}
                                />
                                <select
                                  className="border border-app rounded p-1 text-sm bg-app-primary"
                                  value={meta?.category ?? ''}
                                  onChange={(e) =>
                                    handleMetaChange(idx, 'category', e.target.value)
                                  }
                                >
                                  <option value="">—</option>
                                  {CATEGORIES.map((cat) => (
                                    <option key={cat} value={cat}>
                                      {getCategoryLabel(cat)}
                                    </option>
                                  ))}
                                </select>
                                <input
                                  className="border border-app rounded p-1 text-sm bg-app-primary w-40"
                                  placeholder="URL"
                                  value={meta?.url ?? ''}
                                  onChange={(e) => handleMetaChange(idx, 'url', e.target.value)}
                                />
                              </div>
                            </Fragment>
                          )
                        })}

                        {insertionIndex === fileMeta.length &&
                          draggedIndex !== fileMeta.length - 1 && (
                            <div className="col-span-full h-8 mb-2 border-2 border-dashed border-accent-highlight/30 rounded-md flex items-center justify-center bg-accent-highlight/5 animate-in fade-in zoom-in-95 duration-200">
                              <span className="text-accent-highlight text-[10px] tracking-widest uppercase opacity-60">
                                {t('install.archive.newPlacement', 'new placement')}
                              </span>
                            </div>
                          )}
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {/* Skipped files */}
              {skippedCount > 0 && (
                <div>
                  <p className="text-sm font-semibold text-app-muted mb-1">
                    {t('install.archive.skippedFiles', 'Skipped files')}
                  </p>
                  <ul className="text-xs space-y-1">
                    {scanResult.skipped.map((s, i) => (
                      <li key={i} className="text-app-muted">
                        <span className="font-mono">{s.relativePath}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </>
          )}
          {importAsArchive && (
            <details className="text-xs text-app-muted">
              <summary className="cursor-pointer">
                {t('install.archive.contents', 'Archive contents')}
              </summary>
              <ul className="mt-2 max-h-40 overflow-auto space-y-1 font-mono">
                {[...scanResult.supported, ...scanResult.skipped].map((file) => (
                  <li key={file.relativePath} className="break-all">
                    {file.relativePath}
                  </li>
                ))}
                {scanResult.batFiles && <li>{scanResult.batFiles.relativePath}</li>}
              </ul>
            </details>
          )}
        </div>

        <div className="px-4 pb-4 shrink-0">
          <ImportCleanupCheckbox
            checked={cleanup.trashOriginal}
            onChange={cleanup.setTrashOriginal}
            disabled={importing || !cleanup.ready}
            partial={!importAsArchive && !canTrashArchive}
            archive={!importAsArchive}
          />
        </div>

        {/* ── Footer ── */}
        <DialogFooter className="bg-app-secondary border-t border-app p-4 shrink-0">
          <div className="flex justify-between w-full">
            <Button
              variant="outline"
              onClick={() => onOpenChange(false)}
              disabled={importing}
              className="bg-app-primary hover:bg-app-hover text-app-primary border-app"
            >
              {t('install.archive.cancel', 'Cancel')}
            </Button>
            <Button
              data-testid="archive-import-confirm"
              onClick={handleImport}
              disabled={
                importing ||
                !cleanup.ready ||
                !importMode ||
                (importAsArchive ? false : supportedCount === 0)
              }
              className="bg-accent-highlight hover:opacity-90 text-white"
            >
              <Upload className="w-4 h-4 mr-2" />
              {importing
                ? t('install.archive.importing', 'Importing…')
                : (confirmLabel ??
                  (importAsArchive
                    ? t('install.archive.import', 'Import {archiveBaseName}', {
                        archiveBaseName: String(archiveBaseName)
                      })
                    : t(
                        'install.archive.importFiles',
                        '{count, plural, one {Import # file} other {Import # files}}',
                        { count: supportedCount }
                      )))}
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
