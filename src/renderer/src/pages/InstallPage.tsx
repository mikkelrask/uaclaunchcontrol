import { T, useTranslate } from '@tolgee/react'
import { getTranslate } from '@/lib/i18n'
import React, { useState, useEffect, useMemo } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { useLocation } from 'wouter'
import Sidebar from '@/components/Sidebar'
import Header from '@/components/Header'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { useToast } from '@/hooks/use-toast'
import { IProtocol, IModFile, IAppSettings, IDoomVersion } from '@shared/schema'
import { buildLaunchCommand } from '@/lib/utils'
import { debug } from '@shared/debug'
import { dispatchAchievementEvent, buildUnlockToasts } from '@/lib/achievements'
import { CatalogManager } from '@/components/CatalogManager'
import { api } from '@/api'
import { formSchema } from '@/lib/install/schema'
import { useProtocolConfig } from '@/hooks/useProtocolConfig'
import { useConfigDraft } from '@/hooks/useConfigDraft'
import { useProtocolSaveDirectory } from '@/hooks/useProtocolSaveDirectory'
import { ProtocolConfigControl } from '@/components/ProtocolConfigControl'
import { useFileReorder } from '@/hooks/useFileReorder'
import { useJsonDrop } from '@/lib/install/useJsonDrop'
import { applyModpackImport, matchImportFiles } from '@/lib/install/applyModpackImport'
import {
  classifyMissingDownloads,
  openDownloadLinks,
  trackRegistryDownloads,
  type MissingDownloadClassification
} from '@/lib/install/classifyMissingDownloads'
import { consumePendingProtocolImport } from '@/lib/install/pendingProtocolImport'
import {
  consumePendingProtocolFiles,
  PROTOCOL_FILES_PREFILL_EVENT
} from '@/lib/install/pendingProtocolFiles'
import { notifyMissingSelectionDependencies } from '@/lib/install/catalogSelection'
import { useWadImport } from '@/lib/install/useWadImport'
import { ConfigurationTab } from '@/components/install/ConfigurationTab'
import { WadImportTab } from '@/components/install/WadImportTab'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter
} from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Download, ExternalLink, FileUp } from 'lucide-react'
import { createLogger } from '@shared/logger'

const log = createLogger('InstallPage')

export const InstallPage: React.FC = () => {
  const { t } = useTranslate('desktop')

  const { toast } = useToast()
  const queryClient = useQueryClient()
  const [location, setLocation] = useLocation()

  const [activeVersion] = useState<string | null>(null)
  const [files, setFiles] = useState<IModFile[]>([])
  const [catalogFiles, setCatalogFiles] = useState<IModFile[]>([])
  const [activeTab, setActiveTab] = useState('install')
  const [isImportingProtocol, setIsImportingProtocol] = useState(false)
  const [missingDownloadPrompt, setMissingDownloadPrompt] =
    useState<MissingDownloadClassification | null>(null)
  const [downloadsStarted, setDownloadsStarted] = useState(false)
  const [browserLinksOpened, setBrowserLinksOpened] = useState(false)

  // Generated up front (not at submit time) so it's stable across the whole
  // time the form is being filled out — used as the protocol's real id and
  // as the owner of a private config prepared for Test or Save. The page unmounts on
  // navigation back to '/', so a fresh value is naturally generated again
  // next time this page is visited.
  const [pendingProtocolId] = useState(() => Date.now().toString())
  const draftId = useConfigDraft()

  // Fetch doom versions
  const { data: versions = [] } = useQuery<IDoomVersion[]>({
    queryKey: ['/api/versions'],
    queryFn: api.getDoomVersions
  })

  // Fetch settings with proper typing
  const { data: settings = { savegamesPath: '' } as IAppSettings } = useQuery<IAppSettings>({
    queryKey: ['/api/settings'],
    queryFn: api.getSettings
  })

  // Fetch catalog files for Add Files tab
  const { data: catalogData } = useQuery<IModFile[]>({
    queryKey: ['/api/mod-files/catalog'],
    queryFn: () => api.getModFileCatalog()
  })

  useEffect(() => {
    if (catalogData) {
      setCatalogFiles(catalogData)
    }
  }, [catalogData])

  useEffect(() => {
    const handleTabChange = (): void => {
      const params = new URLSearchParams(window.location.search)
      const tab = params.get('tab')
      if (tab === 'install' || tab === 'files' || tab === 'wads') {
        setActiveTab(tab)
      }
    }

    handleTabChange()
    window.addEventListener('uac:switch-tab', handleTabChange)
    return () => window.removeEventListener('uac:switch-tab', handleTabChange)
  }, [location])

  // Default source port ID from settings
  const defaultPortId = (settings as IAppSettings)?.sourcePorts?.length
    ? (settings as IAppSettings).defaultSourcePortId
      ? (settings as IAppSettings).defaultSourcePortId
      : (settings as IAppSettings).sourcePorts.find((p) => !p.ignored)?.id || ''
    : ''

  // Setup form
  const form = useForm<z.infer<typeof formSchema>>({
    resolver: zodResolver(formSchema),
    defaultValues: {
      title: '',
      description: '',
      doomVersionId: '',
      sourcePortId: defaultPortId,
      saveDirectory: '',
      screenshotPath: '',
      launchParameters: '',
      configChoice: { kind: 'auto' },
      configTemplates: []
    }
  })

  useEffect(() => {
    if (Object.keys(form.formState.errors).length > 0) void form.trigger()
  }, [t, form])

  // Update sourcePortId default when settings load
  useEffect(() => {
    const ports = (settings as IAppSettings)?.sourcePorts
    if (ports && ports.length > 0 && !form.getValues('sourcePortId')) {
      const defaultId =
        (settings as IAppSettings).defaultSourcePortId ||
        ports.find((p) => !p.ignored)?.id ||
        ports[0].id
      form.setValue('sourcePortId', defaultId)
    }
  }, [settings, form])

  // Update doomVersionId default when settings/versions load — mirrors the
  // sourcePortId default above.
  useEffect(() => {
    if (versions.length > 0 && !form.getValues('doomVersionId')) {
      const defaultId =
        (settings as IAppSettings).defaultDoomVersionId ||
        versions.find((v) => !v.ignored)?.id ||
        versions[0].id
      form.setValue('doomVersionId', defaultId)
    }
  }, [settings, versions, form])

  // Catalogue handoff works both across navigation and from this page's
  // Mod Files tab. It only prefills files; saving remains an explicit action.
  useEffect(() => {
    const applySelection = (): void => {
      const selection = consumePendingProtocolFiles()
      if (!selection) return
      setFiles(selection.files)
      setActiveTab('install')
      notifyMissingSelectionDependencies(selection, toast)
    }
    applySelection()
    window.addEventListener(PROTOCOL_FILES_PREFILL_EVENT, applySelection)
    return () => window.removeEventListener(PROTOCOL_FILES_PREFILL_EVENT, applySelection)
  }, [toast])

  // Registry installs and local clones stash a document and navigate here.
  // Apply it like a JSON drop once
  // versions/settings have loaded (needed to match port and version).
  useEffect(() => {
    if (versions.length === 0 || !(settings as IAppSettings)?.sourcePorts?.length) return
    const pending = consumePendingProtocolImport()
    if (!pending) return
    const { document, source } = pending
    void applyModpackImport(document, {
      draftId,
      form,
      versions,
      settings: settings as IAppSettings,
      setFiles,
      toast
    })
      .then(async () => {
        toast({
          title: source === 'clone' ? 'SYSTEM: clone_protocol' : 'SYSTEM: registry_import',
          description:
            source === 'clone'
              ? t(
                  'protocol.clone.ready',
                  '"{title}" is ready to edit. Create it to keep a separate protocol with its own saves.',
                  { title: document.game.title }
                )
              : t(
                  'install.page.importedFromTheRegistryReviewThenCreate',
                  'Imported "{title}" from the registry — review, then create.',
                  { title: document.game.title }
                )
        })

        // Offer to auto-download the missing files the app can fetch itself
        // (GitHub release assets, ModDB start pages); everything else stays
        // a manual browser open. applyModpackImport doesn't return the
        // ordered list, so re-derive it — matchImportFiles is pure and
        // deterministic, so this matches exactly what's in the form.
        const catalog = await api.getModFileCatalog()
        const { files: orderedFiles } = matchImportFiles(document.files, catalog, document.configs)
        const registryFiles = orderedFiles.map((file) => ({
          ...file,
          registryHash: file.hashValue
        }))
        const classification = classifyMissingDownloads(registryFiles)
        if (classification.inApp.length > 0 || classification.browserOnly.length > 0) {
          setDownloadsStarted(false)
          setBrowserLinksOpened(false)
          setMissingDownloadPrompt(classification)
        }
      })
      .catch((err: unknown) => {
        log.error(`Failed to apply ${source} import:`, err)
        toast({
          title:
            source === 'clone'
              ? t('protocol.clone.failed', 'Could not clone protocol')
              : 'FATAL: registry_import_failed',
          description:
            source === 'clone'
              ? err instanceof Error
                ? err.message
                : String(err)
              : t(
                  'install.page.failedToApplyTheRegistryProtocol',
                  'Failed to apply the registry protocol.'
                ),
          variant: 'destructive'
        })
      })
  }, [versions, settings, form, toast, setFiles, t, draftId])

  const saveDirectory = useProtocolSaveDirectory(form, settings.savegamesPath, draftId)

  // Compute launch command preview
  const watchedSourcePortId = form.watch('sourcePortId')
  const watchedDoomVersionId = form.watch('doomVersionId')
  const watchedSaveDir = form.watch('saveDirectory')
  const watchedLaunchParams = form.watch('launchParameters')

  const configChoice = form.watch('configChoice') || { kind: 'auto' as const }
  const configTemplates = form.watch('configTemplates')
  const config = useProtocolConfig({
    protocolId: pendingProtocolId,
    title: form.watch('title'),
    draftId,
    choice: configChoice,
    files,
    templates: configTemplates,
    sourcePort: settings.sourcePorts?.find((p) => p.id === watchedSourcePortId)
  })
  const configControl = (
    <ProtocolConfigControl
      draftId={draftId}
      choice={configChoice}
      resolved={config.resolved}
      candidates={config.candidates}
      includedConfigHash={form.watch('includedConfig')?.hash}
      sourcePortFamily={settings.sourcePorts?.find((p) => p.id === watchedSourcePortId)?.family}
      activeConfig={config.activeConfig}
      error={config.error}
      disabled={config.isPreparing}
      onChange={(choice) => form.setValue('configChoice', choice, { shouldDirty: true })}
      onImport={(template) =>
        form.setValue('configTemplates', [
          ...(form.getValues('configTemplates') || []).filter(
            (c) => c.md5Hash !== template.md5Hash
          ),
          template
        ])
      }
      onOpen={async (reveal) => {
        const prepared = await config.prepare()
        if (prepared) await api.openConfigFile(prepared.configFile, reveal)
      }}
    />
  )

  const launchCommand = useMemo(() => {
    const sp = (settings as IAppSettings)?.sourcePorts?.find((p) => p.id === watchedSourcePortId)
    const dv = versions.find((v) => v.id === watchedDoomVersionId)

    return buildLaunchCommand({
      executable: sp?.executablePath,
      iwad: dv?.defaultIwad,
      doomVersionArgs: dv?.args,
      files,
      saveDirectory: watchedSaveDir,
      launchParameters: watchedLaunchParams,
      modsDirectory: (settings as IAppSettings)?.modsDirectory,
      savegamesPath: (settings as IAppSettings)?.savegamesPath,
      configPath:
        config.activeConfig && settings.configPath
          ? `${settings.configPath}/data/cfgs/${config.activeConfig.configFile}`
          : undefined
    })
  }, [
    config.activeConfig,
    watchedSourcePortId,
    watchedDoomVersionId,
    watchedSaveDir,
    watchedLaunchParams,
    files,
    settings,
    versions
  ])

  // Create mod mutation
  const createMutation = useMutation({
    mutationFn: (data: {
      protocol: Omit<IProtocol, 'id'>
      files: Omit<IModFile, 'id' | 'modId'>[]
    }) => api.createProtocol(data.protocol, data.files, draftId),
    onSuccess: async () => {
      toast({
        title: 'SYSTEM: params_accepted',
        description: t(
          'install.page.successfullyAddedNewLaunchConfiguration',
          'Successfully added new launch configuration.'
        )
      })

      // Dispatch achievement event for PROTOCOL_CREATED
      try {
        const result = await dispatchAchievementEvent({
          type: 'PROTOCOL_CREATED',
          count: 1,
          fileCount: files.length
        })

        // Show unlock toasts
        const unlockToasts = buildUnlockToasts(result)
        for (const t of unlockToasts) {
          toast({
            title: t.title,
            description: t.description,
            duration: t.duration as 6000 | 8000
          })
        }
      } catch (err: unknown) {
        // Fire-and-forget: don't block navigation on achievement failures
        log.error('Achievement dispatch failed:', err)
      }

      queryClient.invalidateQueries({ queryKey: ['/api/protocols'] })
      form.reset()
      setFiles([])
      // Navigate to the Games page
      setLocation('/')
    },
    onError: (error) => {
      toast({
        title: 'FATAL: install_failed',
        description: t('install.page.failedToInstallMod', 'Failed to install mod: {error}', {
          error: String(error)
        }),
        variant: 'destructive'
      })
    }
  })

  const handleVersionSelect = (version: string): void => {
    setLocation(`/?version=${encodeURIComponent(version)}`)
  }

  const handleSearch = (query: string): void => {
    // setSearchQuery(query); // Removed unused state
    setLocation(`/?search=${encodeURIComponent(query)}`)
  }

  const wadImport = useWadImport(settings as IAppSettings, toast)
  const jsonDrop = useJsonDrop({
    draftId,
    form,
    versions,
    settings: settings as IAppSettings,
    toast,
    setFiles
  })

  // Copy for the post-import download prompt (registry handoff).
  const missingDownloadCopy = useMemo(() => {
    const { t } = getTranslate('desktop')

    if (!missingDownloadPrompt) return ''
    const { inApp, browserOnly } = missingDownloadPrompt
    const total = inApp.length + browserOnly.length
    if (inApp.length > 0 && browserOnly.length > 0) {
      return t(
        'install.downloads.mixed',
        '{automatic, number} of {total, number} missing files can be downloaded automatically — the other {manual, number} can only be fetched in your browser. Start the downloads?',
        { automatic: inApp.length, total, manual: browserOnly.length }
      )
    }
    if (inApp.length > 0) {
      return t(
        'install.downloads.automatic',
        '{count, plural, one {# missing file can be downloaded automatically. Start now?} other {# missing files can be downloaded automatically. Start now?}}',
        { count: inApp.length }
      )
    }
    return t(
      'install.downloads.browser',
      '{count, plural, one {# missing file can only be fetched in your browser — open the link to download it manually.} other {# missing files can only be fetched in your browser — open the links to download them manually.}}',
      { count: browserOnly.length }
    )
  }, [missingDownloadPrompt, t])

  // Each action starts its links and keeps the prompt open so the user can
  // do both (in-app downloads + browser links); a used action disables its
  // button (double-clicking would re-download). The prompt closes itself
  // once every available action has been taken.
  const handleStartInAppDownloads = (): void => {
    if (!missingDownloadPrompt || downloadsStarted) return
    trackRegistryDownloads(missingDownloadPrompt.inApp)
    openDownloadLinks(missingDownloadPrompt.inApp.map((f) => f.url as string))
    setDownloadsStarted(true)
  }

  const handleOpenBrowserLinks = (): void => {
    if (!missingDownloadPrompt || browserLinksOpened) return
    trackRegistryDownloads(missingDownloadPrompt.browserOnly)
    openDownloadLinks(missingDownloadPrompt.browserOnly.map((f) => f.url as string))
    setBrowserLinksOpened(true)
  }

  const closeDownloadPrompt = (): void => {
    setMissingDownloadPrompt(null)
    setDownloadsStarted(false)
    setBrowserLinksOpened(false)
  }

  useEffect(() => {
    if (!missingDownloadPrompt) return
    const inAppDone = missingDownloadPrompt.inApp.length === 0 || downloadsStarted
    const browserDone = missingDownloadPrompt.browserOnly.length === 0 || browserLinksOpened
    if (inAppDone && browserDone) {
      setMissingDownloadPrompt(null)
      setDownloadsStarted(false)
      setBrowserLinksOpened(false)
    }
  }, [missingDownloadPrompt, downloadsStarted, browserLinksOpened])

  const onSubmit = async (data: z.infer<typeof formSchema>): Promise<void> => {
    const { t } = getTranslate('desktop')

    const fileData: IModFile[] = files.map((file) => ({
      ...file,
      hashValue: file.hashValue || ''
    }))

    let selectedSaveDir: string
    try {
      selectedSaveDir = await saveDirectory.prepare()
    } catch (error) {
      toast({
        title: t('install.directory.failed', 'Could not choose a save folder'),
        description: error instanceof Error ? error.message : String(error),
        variant: 'destructive'
      })
      return
    }
    const finalSaveDir = selectedSaveDir || settings?.savegamesPath || ''
    // Strip parent directory from saveDirectory if it starts with the default path
    let relativeSaveDir = finalSaveDir
    const saveRoot = settings?.savegamesPath?.replace(/[\\/]+$/, '')
    if (
      saveRoot &&
      (finalSaveDir === saveRoot ||
        finalSaveDir.startsWith(`${saveRoot}/`) ||
        finalSaveDir.startsWith(`${saveRoot}\\`))
    ) {
      relativeSaveDir = finalSaveDir.slice(saveRoot.length).replace(/^[\\/]/, '')
    }

    // Generated up front (not here) so a fresh config can be created against
    // a stable ID while the form is still being filled out — see pendingProtocolId.
    const uniqueId = pendingProtocolId

    // Download screenshot if it's a URL
    let localScreenshotPath = data.screenshotPath
    if (data.screenshotPath && data.screenshotPath.startsWith('http')) {
      try {
        debug(`[DEBUG] Downloading screenshot for mod: ${data.screenshotPath}`)
        const result = await api.downloadImage(data.screenshotPath, uniqueId)
        localScreenshotPath = result.fileName
        debug(`[DEBUG] Screenshot saved as: ${localScreenshotPath}`)
      } catch (error: unknown) {
        log.error('Failed to download screenshot, following with original URL:', error)
      }
    }

    const protocol: Omit<IProtocol, 'id'> & { id?: string } = {
      id: uniqueId,
      name: data.title,
      title: data.title,
      description: data.description || '',
      doomVersionId: data.doomVersionId,
      sourcePortId: data.sourcePortId,
      saveDirectory: relativeSaveDir,
      screenshotPath: localScreenshotPath,
      launchParameters: data.launchParameters,
      files: fileData
    }

    debug('[DEBUG] Final protocol object for submission:', protocol)
    debug('[DEBUG] files state at submit:', files)
    debug('[DEBUG] fileData to process:', fileData)

    try {
      protocol.protocolConfig = await config.prepare()
    } catch (error) {
      toast({
        title: t('config.choice.failed', 'Could not prepare configuration'),
        description: error instanceof Error ? error.message : String(error),
        variant: 'destructive'
      })
      return
    }

    createMutation.mutate({ protocol, files: fileData })
  }

  // Wrapper to update file list
  const handleFilesChange = (newFiles: IModFile[]): void => {
    setFiles(newFiles)
  }

  const {
    draggedIndex,
    insertionIndex,
    handleDragStart,
    handleDragOver,
    handleDrop,
    handleDragEnd
  } = useFileReorder(files, setFiles)

  return (
    <div className="flex h-screen overflow-hidden">
      <Sidebar activeVersion={activeVersion} onVersionSelect={handleVersionSelect} />

      <div className="flex-1 flex flex-col overflow-hidden">
        <Header onSearch={handleSearch} />

        <div className="flex-1 overflow-y-auto p-4 min-h-0">
          <Card
            className={`bg-app-secondary border-app mb-6 transition-all ${
              jsonDrop.isJsonDragging
                ? 'border-accent-highlight border-4 ring-2 ring-accent-highlight/30'
                : ''
            }`}
            data-testid="protocol-drop-target"
            onDrop={jsonDrop.handleJsonDrop}
            onDragOver={jsonDrop.handleJsonDragOver}
            onDragLeave={jsonDrop.handleJsonDragLeave}
          >
            <CardHeader>
              <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
                <div className="space-y-2">
                  <CardTitle>
                    {t('install.page.newLaunchProtocol', 'New Launch Protocol')}
                  </CardTitle>
                  <p className="text-sm text-app-muted">
                    {t(
                      'install.page.importHint',
                      'Start from scratch, import a protocol file, or drag one here.'
                    )}
                  </p>
                </div>
                <Button
                  type="button"
                  variant="outline"
                  className="self-start shrink-0 bg-app-primary border-app"
                  disabled={isImportingProtocol}
                  onClick={async () => {
                    setIsImportingProtocol(true)
                    try {
                      if (await jsonDrop.browseProtocol()) setActiveTab('install')
                    } finally {
                      setIsImportingProtocol(false)
                    }
                  }}
                >
                  <FileUp className="mr-2 h-4 w-4" aria-hidden="true" />
                  {t('install.page.importProtocol', 'Import Protocol…')}
                </Button>
              </div>
            </CardHeader>
            <CardContent>
              <Tabs value={activeTab} onValueChange={setActiveTab}>
                <TabsList className="mb-4 bg-app-primary border-app p-1">
                  <TabsTrigger
                    value="install"
                    className="data-[state=active]:bg-accent-highlight data-[state=active]:text-foreground data-[state=active]:shadow-xs rounded px-4 text-app-secondary dark:data-[state=active]:text-foreground"
                  >
                    {t('install.page.configuration', 'Configuration')}
                  </TabsTrigger>
                  <TabsTrigger
                    value="files"
                    className="data-[state=active]:bg-accent-highlight data-[state=active]:text-foreground data-[state=active]:shadow-xs rounded px-4 text-app-secondary dark:data-[state=active]:text-foreground"
                  >
                    {t('install.page.modFiles', 'Mod Files')}
                  </TabsTrigger>
                  <TabsTrigger
                    value="wads"
                    className="data-[state=active]:bg-accent-highlight data-[state=active]:text-foreground data-[state=active]:shadow-xs rounded px-4 text-app-secondary dark:data-[state=active]:text-foreground"
                  >
                    {t('install.page.wadFiles', 'WAD Files')}
                  </TabsTrigger>
                </TabsList>

                <TabsContent value="install">
                  <ConfigurationTab
                    form={form}
                    versions={versions}
                    settings={settings as IAppSettings}
                    files={files}
                    fileReorder={{
                      draggedIndex,
                      insertionIndex,
                      handleDragStart,
                      handleDragOver,
                      handleDrop,
                      handleDragEnd
                    }}
                    launchCommand={launchCommand}
                    pendingConfig={config.resolved.kind !== 'shared' && !config.activeConfig}
                    createMutation={createMutation}
                    toast={toast}
                    onSubmit={onSubmit}
                    handleFilesChange={handleFilesChange}
                    configControl={configControl}
                    configError={config.error || saveDirectory.error}
                    isPreparingConfig={config.isPreparing || saveDirectory.isPending}
                    onTest={async () => {
                      await saveDirectory.prepare()
                      const values = form.getValues()
                      const protocolConfig = await config.prepare()
                      await api.testLaunch(
                        {
                          id: pendingProtocolId,
                          name: values.title,
                          doomVersionId: values.doomVersionId,
                          sourcePortId: values.sourcePortId,
                          saveDirectory: values.saveDirectory,
                          launchParameters: values.launchParameters,
                          protocolConfig
                        },
                        files
                      )
                    }}
                  />
                </TabsContent>

                <TabsContent value="files">
                  <div className="space-y-4">
                    <p className="text-sm text-app-secondary">
                      {t(
                        'install.page.manageYourFileCatalogAddNewFilesOrRemove',
                        'Manage your file catalog. Add new files or remove existing ones from the catalog.'
                      )}
                    </p>
                    <CatalogManager
                      files={catalogFiles}
                      onChange={(newFiles) => setCatalogFiles(newFiles)}
                    />
                  </div>
                </TabsContent>

                <TabsContent value="wads">
                  <WadImportTab
                    wadImport={wadImport}
                    wadFilesDirectory={settings?.wadFilesDirectory}
                  />
                </TabsContent>
              </Tabs>
            </CardContent>
          </Card>
        </div>
      </div>

      {/* Registry-install download prompt: auto-start the in-app downloads,
          leave browser-only links to the user. */}
      <Dialog
        open={missingDownloadPrompt !== null}
        onOpenChange={(open) => {
          if (!open) closeDownloadPrompt()
        }}
      >
        <DialogContent className="sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>
              {t('install.page.downloadMissingModFiles', 'Download missing mod files?')}
            </DialogTitle>
            <DialogDescription>{missingDownloadCopy}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="ghost" onClick={closeDownloadPrompt}>
              {t('install.page.cancel', 'Cancel')}
            </Button>
            {missingDownloadPrompt && missingDownloadPrompt.browserOnly.length > 0 && (
              <Button
                variant="outline"
                onClick={handleOpenBrowserLinks}
                disabled={browserLinksOpened}
              >
                <ExternalLink className="w-4 h-4 mr-2" />
                <T
                  ns="desktop"
                  keyName="install.page.openInBrowser"
                  defaultValue={'Open {count} in browser'}
                  params={{ count: missingDownloadPrompt.browserOnly.length }}
                />
              </Button>
            )}
            {missingDownloadPrompt && missingDownloadPrompt.inApp.length > 0 && (
              <Button onClick={handleStartInAppDownloads} disabled={downloadsStarted}>
                <Download className="w-4 h-4 mr-2" />
                <T
                  ns="desktop"
                  keyName="install.page.downloadInApp"
                  defaultValue={'Download {count} in-app'}
                  params={{ count: missingDownloadPrompt.inApp.length }}
                />
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}

export default InstallPage
