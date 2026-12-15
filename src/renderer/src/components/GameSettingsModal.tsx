import { useTranslate } from '@tolgee/react'
import React, { useState, useMemo, useEffect, useRef } from 'react'
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
  DialogFooter
} from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { Combobox } from '@/components/ui/combobox'
import {
  IProtocol,
  IModFile,
  IDoomVersion,
  InsertModFile,
  ISourcePort,
  IAppSettings
} from '@shared/schema'
import { useQuery } from '@tanstack/react-query'
import { api } from '@/api'
import ModFileList from './ModFileList'
import { ProtocolConfigControl } from './ProtocolConfigControl'
import { ProtocolScreenshotPicker } from './ProtocolScreenshotPicker'
import { DiscardChangesDialog } from './DiscardChangesDialog'
import { DeleteProtocolDialog } from './DeleteProtocolDialog'
import { useProtocolConfig } from '@/hooks/useProtocolConfig'
import { useConfigDraft } from '@/hooks/useConfigDraft'
import type { ConfigChoice } from '@shared/protocol-config'
import type { ModConfigTemplate } from '@shared/schema'
import { useProtocolActions } from '@/hooks/useProtocolActions'
import { useExportModpack } from '@/hooks/useExportModpack'
import { useCloneProtocol } from '@/hooks/useCloneProtocol'
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator
} from '@/components/ui/dropdown-menu'
import { LaunchCommandPreview } from './install/LaunchCommandPreview'
import {
  Copy,
  Download,
  Gamepad2,
  Trash2,
  Save,
  Play,
  ChevronDown,
  MoreHorizontal
} from 'lucide-react'
import { slugify, buildLaunchCommand } from '@/lib/utils'

interface GameSettingsModalProps {
  protocolId: string | null
  isOpen: boolean
  onClose: () => void
  doomVersions: IDoomVersion[] | undefined
}

interface GameSettingsContentProps {
  initialProtocol: IProtocol
  initialFiles: IModFile[]
  protocolId: string
  onClose: () => void
  doomVersions: IDoomVersion[] | undefined
  sourcePorts: ISourcePort[]
  defaultSourcePortId?: string
  showLaunchPreview?: boolean
  /** Lets the outer Dialog's outside-click/Escape handling defer to this component's dirty check. */
  registerAttemptClose: (fn: (event: Event) => void) => void
}

const GameSettingsContent: React.FC<GameSettingsContentProps> = ({
  initialProtocol,
  initialFiles,
  protocolId,
  onClose,
  doomVersions,
  sourcePorts,
  defaultSourcePortId,
  showLaunchPreview = true,
  registerAttemptClose
}) => {
  const { t } = useTranslate('desktop')

  const draftId = useConfigDraft()
  const [protocol, setProtocol] = useState<IProtocol>(initialProtocol)
  const [files, setFiles] = useState<InsertModFile[]>(initialFiles)
  const [configChoice, setConfigChoice] = useState<ConfigChoice>({
    kind: initialProtocol.protocolConfig ? 'keep' : 'shared'
  })
  const [configTemplates, setConfigTemplates] = useState<ModConfigTemplate[]>([])
  const configChanged = configChoice.kind !== (initialProtocol.protocolConfig ? 'keep' : 'shared')
  const [advancedOpen, setAdvancedOpen] = useState(false)
  const [showDiscardConfirm, setShowDiscardConfirm] = useState(false)
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false)

  // Unsaved-changes detection — covers every field edit and mod file change
  const isDirty = useMemo(
    () =>
      configChanged ||
      JSON.stringify(protocol) !== JSON.stringify(initialProtocol) ||
      JSON.stringify(files) !== JSON.stringify(initialFiles),
    [protocol, files, initialProtocol, initialFiles, configChanged]
  )

  const { data: settings } = useQuery<IAppSettings>({
    queryKey: ['/api/settings'],
    queryFn: api.getSettings
  })

  const selectedPort =
    sourcePorts.find((p) => p.id === protocol.sourcePortId) ||
    sourcePorts.find((p) => p.id === defaultSourcePortId) ||
    sourcePorts.find((p) => !p.ignored)
  const config = useProtocolConfig({
    draftId,
    protocolId,
    choice: configChoice,
    files,
    templates: configTemplates,
    sourcePort: selectedPort,
    title: protocol.title || protocol.name,
    existingConfig: protocol.protocolConfig
  })
  const prepareProtocol = async (): Promise<IProtocol> => {
    let protocolConfig: IProtocol['protocolConfig']
    try {
      protocolConfig = await config.prepare()
    } catch (error) {
      setAdvancedOpen(true)
      throw error
    }
    const previous = protocol.protocolConfig
    const configHistory =
      previous && previous.configFile !== protocolConfig?.configFile
        ? [...(protocol.configHistory || []), previous]
        : protocol.configHistory
    return { ...protocol, protocolConfig, configHistory }
  }

  // Compute launch command preview
  const launchCommand = useMemo(() => {
    const sourcePort = selectedPort
    const doomVersion = doomVersions?.find((v) => v.id === protocol.doomVersionId)

    // Compute config file path for protocol-specific config
    let configPath: string | undefined
    if (config.activeConfig?.configFile && settings?.configPath) {
      configPath = `${settings.configPath}/data/cfgs/${config.activeConfig.configFile}`
    }

    return buildLaunchCommand({
      executable: sourcePort?.executablePath,
      iwad: doomVersion?.defaultIwad,
      doomVersionArgs: doomVersion?.args,
      files,
      saveDirectory: protocol.saveDirectory,
      launchParameters: protocol.launchParameters,
      modsDirectory: settings?.modsDirectory,
      savegamesPath: settings?.savegamesPath,
      configPath
    })
  }, [protocol, files, selectedPort, doomVersions, settings, config.activeConfig])

  const { handleSave, handleDelete, handleLaunch, isSaving, isDeleting, isLaunching } =
    useProtocolActions({
      protocolId,
      protocol,
      files,
      onClose,
      prepareProtocol
    })

  const { handleExport } = useExportModpack(
    protocol,
    files,
    doomVersions,
    sourcePorts,
    prepareProtocol,
    defaultSourcePortId
  )

  const { handleClone, isCloning } = useCloneProtocol({
    protocol,
    files,
    doomVersions,
    sourcePorts,
    prepareProtocol,
    defaultSourcePortId,
    onClose
  })

  // Keep the draft alive while taking its snapshot, and protect other unsaved edits.
  useEffect(() => {
    registerAttemptClose((event: Event) => {
      if (isCloning) event.preventDefault()
      else if (isDirty) {
        event.preventDefault()
        setShowDiscardConfirm(true)
      }
    })
  }, [isDirty, isCloning, registerAttemptClose])

  const handleInputChange = (
    e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>
  ): void => {
    const { name, value } = e.target
    setProtocol((prev) => ({ ...prev, [name]: value }))
  }

  const handleSelectChange = (name: string, value: string): void => {
    setProtocol((prev) => ({ ...prev, [name]: value }))
  }

  return (
    <div className="flex flex-col min-h-0">
      <div className="space-y-4 p-5 min-h-0 overflow-y-auto">
        <div className="flex items-start gap-4">
          <ProtocolScreenshotPicker
            compact
            title={protocol.title || protocol.name || ''}
            screenshotPath={protocol.screenshotPath}
            onScreenshotChange={(fileName) =>
              setProtocol((prev) => ({ ...prev, screenshotPath: fileName }))
            }
          />
          <div className="flex-1 min-w-0 space-y-3">
            <div>
              <Label htmlFor="title" className="text-sm text-app-secondary">
                {t('library.editor.label', 'Label')}
              </Label>
              <Input
                id="title"
                name="title"
                value={protocol.title || protocol.name || ''}
                onChange={handleInputChange}
                className="bg-app-primary border-app "
              />
            </div>
            <div>
              <Label htmlFor="description" className="text-sm text-app-secondary">
                {t('library.editor.description', 'Description')}
              </Label>
              <Textarea
                id="description"
                name="description"
                value={protocol.description || ''}
                onChange={handleInputChange}
                className="bg-app-primary border-app min-h-16 resize-y"
                rows={2}
              />
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <Label htmlFor="doomVersionId" className="text-sm text-app-secondary">
              {t('library.editor.baseWad', 'Base WAD')}
            </Label>
            <Select
              value={protocol.doomVersionId?.toString() || ''}
              onValueChange={(value) => handleSelectChange('doomVersionId', value)}
            >
              <SelectTrigger className="bg-app-secondary border-app">
                <SelectValue
                  placeholder={t('library.editor.selectDoomVersion', 'Select Doom Version')}
                />
              </SelectTrigger>
              <SelectContent className="bg-app-secondary border-app text-app-primary">
                {doomVersions?.map((version) => (
                  <SelectItem key={version.id} value={version.id.toString()}>
                    {version.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div>
            <Label htmlFor="sourcePortId" className="text-sm text-app-secondary">
              {t('library.editor.sourcePort', 'Source Port')}
            </Label>
            <Combobox
              value={protocol.sourcePortId || ''}
              onValueChange={(value) => handleSelectChange('sourcePortId', value)}
              options={sourcePorts
                .filter((p) => !p.ignored)
                .map((p) => ({
                  value: p.id,
                  label: p.name,
                  description: p.version
                }))}
              placeholder={t('library.editor.selectASourcePort', 'Select a source port')}
              className="w-full bg-app-secondary border-app"
            />
          </div>
        </div>

        <section className="space-y-3 border-t border-app pt-4">
          <h3 className="text-base font-semibold">{t('library.editor.modFiles', 'Mod Files')}</h3>
          <ModFileList files={files} onChange={setFiles} />
        </section>

        <section className="border-t border-app pt-1">
          <button
            type="button"
            data-testid="protocol-advanced-toggle"
            aria-expanded={advancedOpen}
            aria-controls="protocol-editor-advanced"
            onClick={() => setAdvancedOpen((open) => !open)}
            className="flex w-full items-center justify-between gap-3 py-3 text-left hover:text-app-primary text-app-secondary"
          >
            <span className="text-sm font-semibold">{t('config.layout.advanced', 'Advanced')}</span>
            <span className={`ml-auto text-xs ${config.error ? 'text-red-400' : 'text-app-muted'}`}>
              {config.error
                ? t('config.layout.attention', 'Configuration needs attention')
                : t('config.layout.editorSummary', 'Config, save folder and launch options')}
            </span>
            <ChevronDown
              className={`h-4 w-4 shrink-0 transition-transform ${advancedOpen ? 'rotate-180' : ''}`}
            />
          </button>
          {advancedOpen && (
            <div
              id="protocol-editor-advanced"
              data-testid="protocol-advanced-settings"
              className="space-y-5 pb-2 pt-2"
            >
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <Label htmlFor="saveDirectory" className="text-sm text-app-secondary">
                    {t('library.editor.saveDirectory', 'Save Directory')}
                  </Label>
                  <Input
                    id="saveDirectory"
                    name="saveDirectory"
                    value={protocol.saveDirectory || ''}
                    placeholder={t('library.editor.savePathExample', 'e.g. {path}', {
                      path: `~/saves/${slugify(protocol.title || 'game')}`
                    })}
                    onChange={handleInputChange}
                    className="bg-app-secondary border-app"
                  />
                </div>
                <div>
                  <Label htmlFor="launchParameters" className="text-sm text-app-secondary">
                    {t('library.editor.launchParameters', 'Launch Parameters')}
                  </Label>
                  <Input
                    id="launchParameters"
                    name="launchParameters"
                    value={protocol.launchParameters || ''}
                    onChange={handleInputChange}
                    placeholder="-skill 4 -warp 01"
                    className="bg-app-primary border-app font-mono text-sm"
                  />
                </div>
              </div>
              <ProtocolConfigControl
                draftId={draftId}
                choice={configChoice}
                resolved={config.resolved}
                candidates={config.candidates}
                onChange={setConfigChoice}
                sourcePortFamily={selectedPort?.family}
                activeConfig={config.activeConfig}
                hasExistingConfig={!!protocol.protocolConfig}
                error={config.error}
                disabled={config.isPreparing || isSaving || isLaunching || isCloning}
                onImport={(template) =>
                  setConfigTemplates((previous) => [
                    ...previous.filter((c) => c.md5Hash !== template.md5Hash),
                    template
                  ])
                }
                onOpen={async (reveal) => {
                  const prepared = await config.prepare()
                  if (prepared) await api.openConfigFile(prepared.configFile, reveal)
                }}
                onRestore={
                  protocol.configHistory?.length
                    ? () => {
                        setProtocol((previous) => ({
                          ...previous,
                          protocolConfig: previous.configHistory!.at(-1),
                          configHistory: [
                            ...previous.configHistory!.slice(0, -1),
                            ...(previous.protocolConfig ? [previous.protocolConfig] : [])
                          ]
                        }))
                        setConfigChoice({ kind: 'keep' })
                      }
                    : undefined
                }
              />
            </div>
          )}
        </section>
        {showLaunchPreview && (
          <LaunchCommandPreview
            launchCommand={launchCommand}
            pendingConfig={config.resolved.kind !== 'shared' && !config.activeConfig}
          />
        )}
      </div>

      <DialogFooter className="flex flex-row justify-between sm:justify-between items-center gap-3 bg-app-secondary border-t border-app p-4 shrink-0">
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="text-app-muted"
              data-testid="protocol-more-actions"
            >
              <MoreHorizontal className="h-4 w-4 mr-1.5" />
              {t('config.layout.more', 'More')}
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent
            align="start"
            side="top"
            className="bg-app-secondary text-app-primary border-app"
          >
            <DropdownMenuItem
              onSelect={handleClone}
              disabled={isCloning || config.isPreparing || isSaving || isLaunching || isDeleting}
            >
              <Copy className="h-4 w-4" />
              {isCloning
                ? t('protocol.clone.cloning', 'Cloning…')
                : t('protocol.clone.action', 'Clone protocol…')}
            </DropdownMenuItem>
            <DropdownMenuItem
              onSelect={() => void handleExport()}
              disabled={
                files.length === 0 || config.isPreparing || isSaving || isLaunching || isCloning
              }
            >
              <Download className="h-4 w-4" />
              {t('protocol.share.exportProtocol', 'Export protocol…')}
            </DropdownMenuItem>
            <DropdownMenuSeparator className="bg-app-primary" />
            <DropdownMenuItem
              onSelect={() => setShowDeleteConfirm(true)}
              disabled={isDeleting || isSaving || isLaunching || config.isPreparing || isCloning}
              className="text-red-400"
            >
              <Trash2 className="h-4 w-4" />
              {t('library.editor.deleteInstance', 'Delete Instance')}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            onClick={handleSave}
            className="bg-app-primary hover:bg-app-hover text-app-primary border-app"
            disabled={isSaving || config.isPreparing || isLaunching || isCloning}
          >
            <Save className="w-4 h-4 mr-1.5" />
            {t('library.editor.saveChanges', 'Save Changes')}
          </Button>
          <Button
            onClick={handleLaunch}
            className="bg-accent-highlight hover:opacity-90 text-white"
            disabled={isLaunching || config.isPreparing || isSaving || isCloning}
          >
            <Play className="w-4 h-4 mr-1.5 fill-current" />
            {isLaunching
              ? t('library.editor.launching', 'LAUNCHING...')
              : t('library.editor.launch', 'LAUNCH')}
          </Button>
        </div>
      </DialogFooter>

      <DiscardChangesDialog
        open={showDiscardConfirm}
        onOpenChange={setShowDiscardConfirm}
        onDiscard={() => {
          setShowDiscardConfirm(false)
          onClose()
        }}
        onSaveAndClose={() => {
          setShowDiscardConfirm(false)
          handleSave()
        }}
        isSaving={isSaving}
      />

      <DeleteProtocolDialog
        open={showDeleteConfirm}
        onOpenChange={setShowDeleteConfirm}
        onConfirm={() => {
          setShowDeleteConfirm(false)
          handleDelete()
        }}
        isDeleting={isDeleting}
      />
    </div>
  )
}

export const GameSettingsModal: React.FC<GameSettingsModalProps> = ({
  protocolId,
  isOpen,
  onClose,
  doomVersions
}) => {
  const { t } = useTranslate('desktop')

  // Fetch protocol details
  const { data, isLoading } = useQuery({
    queryKey: [`/api/protocols/${protocolId}`],
    queryFn: () => (protocolId ? api.getProtocol(protocolId) : Promise.resolve(null)),
    enabled: !!protocolId && isOpen
  })

  // Fetch settings for source ports list
  const { data: settings } = useQuery<IAppSettings>({
    queryKey: ['/api/settings'],
    queryFn: () => api.getSettings(),
    enabled: isOpen
  })

  const sourcePorts: ISourcePort[] = (settings as IAppSettings)?.sourcePorts || []
  const defaultSourcePortId = (settings as IAppSettings)?.defaultSourcePortId
  const showLaunchPreview = (settings as IAppSettings)?.showLaunchPreview ?? true

  // Fetch catalog for hydrating files with hashValue
  const { data: catalogFiles } = useQuery({
    queryKey: ['/api/mod-files/catalog'],
    queryFn: () => api.getModFileCatalog(),
    enabled: isOpen
  })

  const { hydratedProtocol, hydratedFiles } = useMemo(() => {
    if (!data || !('protocol' in data) || !data.protocol)
      return { hydratedProtocol: null, hydratedFiles: [] }

    const proto = data.protocol as IProtocol
    const protoFiles = (data.files || []) as IModFile[]

    if (catalogFiles && catalogFiles.length > 0) {
      const files = protoFiles.map((file) => {
        const catalogMatch = catalogFiles.find((c) =>
          file.hashValue
            ? c.hashValue === file.hashValue
            : !!file.fileName && c.fileName === file.fileName
        )
        if (catalogMatch) {
          return {
            ...file,
            hashValue: file.hashValue || catalogMatch.hashValue || '',
            filePath: file.filePath || catalogMatch.filePath || '',
            url: file.url || catalogMatch.url || '',
            configTemplate: file.configTemplate || catalogMatch.configTemplate
          }
        }
        return file
      })
      return { hydratedProtocol: proto, hydratedFiles: files }
    }

    return { hydratedProtocol: proto, hydratedFiles: protoFiles }
  }, [data, catalogFiles])

  // Lets GameSettingsContent's dirty-check intercept outside-click/Escape
  // dismissal before the outer Dialog actually closes.
  const attemptCloseRef = useRef<(event: Event) => void>(() => {})

  if (!isOpen) return null

  return (
    <Dialog
      open={isOpen}
      onOpenChange={(open) => {
        if (open) return
        const event = new Event('close', { cancelable: true })
        attemptCloseRef.current(event)
        if (!event.defaultPrevented) onClose()
      }}
    >
      <DialogContent
        className="bg-app-primary shadow-2xl border-app max-w-3xl max-h-[85vh] flex flex-col gap-0 p-0 overflow-hidden"
        onPointerDownOutside={(event) => attemptCloseRef.current(event)}
        onEscapeKeyDown={(event) => attemptCloseRef.current(event)}
      >
        <div className="flex items-center justify-between p-4 border-b border-app bg-app-secondary">
          <div className="flex items-center gap-3">
            <div className="p-2 bg-accent-highlight/10 rounded-md">
              <Gamepad2 className="w-5 h-5 text-accent-highlight" />
            </div>
            <div>
              <DialogTitle className="text-xl font-bold tracking-tight text-app-primary lowercase">
                {hydratedProtocol?.title ||
                  hydratedProtocol?.name ||
                  t('library.editor.modSettings', 'mod_settings')}
              </DialogTitle>
              <DialogDescription className="text-xs font-semibold font-mono text-app-muted uppercase tracking-widest opacity-80">
                {t(
                  'library.editor.uacLaunchControlModConfiguration',
                  'UAC Launch Control // Mod Configuration'
                )}
              </DialogDescription>
            </div>
          </div>
        </div>

        {isLoading || !hydratedProtocol ? (
          <div className="p-4 text-center">
            {t('library.editor.loadingProtocolDetails', 'Loading protocol details...')}
          </div>
        ) : (
          <GameSettingsContent
            initialProtocol={hydratedProtocol}
            initialFiles={hydratedFiles}
            protocolId={protocolId!}
            onClose={onClose}
            doomVersions={doomVersions}
            sourcePorts={sourcePorts}
            defaultSourcePortId={defaultSourcePortId}
            showLaunchPreview={showLaunchPreview}
            registerAttemptClose={(fn) => {
              attemptCloseRef.current = fn
            }}
          />
        )}
      </DialogContent>
    </Dialog>
  )
}

export default GameSettingsModal
