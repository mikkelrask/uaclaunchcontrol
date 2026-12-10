import { useTranslate } from '@tolgee/react'
import React, { useState } from 'react'
import type { UseMutationResult } from '@tanstack/react-query'
import type { IModFile, IAppSettings, IDoomVersion, IProtocol } from '@shared/schema'
import { deriveSaveDirectory } from '@/lib/install/saveDirectory'
import { api } from '@/api'
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage
} from '@/components/ui/form'
import { Input } from '@/components/ui/input'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { Combobox } from '@/components/ui/combobox'
import { ModFileSelector } from '@/components/ModFileSelector'
import { LaunchCommandPreview } from '@/components/install/LaunchCommandPreview'
import { FolderOpen, FlaskConical, Plus, ChevronDown } from 'lucide-react'
import type { UseFormReturn } from 'react-hook-form'
import type { z } from 'zod'
import type { formSchema } from '@/lib/install/schema'
import type { FileReorderHandlers } from '@/hooks/useFileReorder'

interface ToastLike {
  (opts: { title: string; description: string; variant?: 'destructive' }): void
  (opts: { title: string; description: string; duration: number }): void
}

export interface ConfigurationTabProps {
  form: UseFormReturn<z.infer<typeof formSchema>>
  versions: IDoomVersion[]
  settings: IAppSettings
  files: IModFile[]
  fileReorder: FileReorderHandlers
  launchCommand: string
  pendingConfig?: boolean
  createMutation: UseMutationResult<
    IProtocol,
    Error,
    { protocol: Omit<IProtocol, 'id'>; files: Omit<IModFile, 'id' | 'modId'>[] }
  >
  toast: ToastLike
  onSubmit: (data: z.infer<typeof formSchema>) => Promise<void>
  handleFilesChange: (newFiles: IModFile[]) => void
  configError?: string
  configControl: React.ReactNode
  isPreparingConfig: boolean
  onTest: () => Promise<void>
}

/**
 * The "Configuration" tab content — the main form for creating a new launch protocol.
 * Grouped into a "Protocol Identity" panel (label, cover, description — the fields
 * that make a protocol recognizable in the library) and a collapsed "Advanced"
 * section (base WAD / source port overrides, save dir, launch parameters), plus
 * mod file selection, explicit configuration choice, launch preview, and submit.
 */
export const ConfigurationTab: React.FC<ConfigurationTabProps> = ({
  form,
  versions,
  settings,
  files,
  fileReorder,
  launchCommand,
  pendingConfig,
  createMutation,
  toast,
  onSubmit,
  handleFilesChange,
  configControl,
  configError,
  isPreparingConfig,
  onTest
}) => {
  const { t } = useTranslate('desktop')

  const [advancedOpen, setAdvancedOpen] = useState(false)
  const sourcePortNotice = form.watch('sourcePortNotice')
  const includedConfig = form.watch('includedConfig')
  const configChoice = form.watch('configChoice')
  const usesIncludedConfig =
    !!includedConfig &&
    configChoice?.kind === 'template' &&
    configChoice.templateHash === includedConfig.hash

  return (
    <Form {...form}>
      <form
        onSubmit={form.handleSubmit(async (data) => {
          setAdvancedOpen(true)
          await onSubmit(data)
        })}
        className="space-y-6"
      >
        {/* Protocol Identity — what makes this protocol recognizable */}
        <div className="bg-app-secondary p-4 rounded-xl border border-app shadow-xs space-y-4">
          <div>
            <span className="text-xs uppercase tracking-widest text-app-muted font-mono font-bold">
              {t('install.configuration.protocolIdentity', 'Protocol Identity')}
            </span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <FormField
              control={form.control}
              name="title"
              render={({ field }) => (
                <FormItem>
                  <div>
                    <FormLabel className="text-xs uppercase tracking-widest text-app-muted font-mono font-bold">
                      {t('install.configuration.label', 'Label')}
                    </FormLabel>
                  </div>
                  <FormControl>
                    <Input
                      placeholder={t('install.configuration.iEBrutalDoom', "I.e. 'Brutal Doom'")}
                      className="bg-app-primary border-app"
                      {...field}
                      onChange={(e) => {
                        const currentTitle = e.target.value
                        field.onChange(currentTitle)

                        form.setValue(
                          'saveDirectory',
                          deriveSaveDirectory(
                            currentTitle,
                            form.getValues('saveDirectory') || '',
                            settings.savegamesPath
                          ),
                          { shouldValidate: true, shouldDirty: true }
                        )
                      }}
                    />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />

            <FormField
              control={form.control}
              name="screenshotPath"
              render={({ field }) => (
                <FormItem>
                  <div>
                    <FormLabel className="text-xs uppercase tracking-widest text-app-muted font-mono font-bold">
                      {t(
                        'install.configuration.screenshotCoverOptional',
                        'Screenshot/Cover (Optional)'
                      )}
                    </FormLabel>
                  </div>
                  <FormControl>
                    <div className="flex gap-2">
                      <Input
                        placeholder={t(
                          'install.configuration.enterScreenshotUrl',
                          'Enter screenshot URL'
                        )}
                        className="bg-app-primary border-app flex-1"
                        {...field}
                      />
                      <Button
                        type="button"
                        variant="outline"
                        size="icon"
                        className="bg-app-primary border-app shrink-0 h-10 w-10"
                        onClick={async () => {
                          const result = await api.showOpenDialog({
                            title: t('install.configuration.selectScreenshot', 'Select Screenshot'),
                            properties: ['openFile'],
                            filters: [
                              {
                                name: t('install.configuration.images', 'Images'),
                                extensions: ['png', 'jpg', 'jpeg', 'gif', 'webp']
                              }
                            ]
                          })
                          if (!result.canceled && result.filePaths.length > 0) {
                            try {
                              const { fileName } = await api.uploadScreenshot(result.filePaths[0])
                              field.onChange(fileName)
                              toast({
                                title: 'SYSTEM: image_ul',
                                description: t(
                                  'install.configuration.imageAddedSuccessfully',
                                  'Image added successfully.'
                                )
                              })
                            } catch (error: unknown) {
                              toast({
                                title: 'FATAL: err_284',
                                description: t(
                                  'install.configuration.failedToUploadImage',
                                  'Failed to upload image: {error}',
                                  { error: String(error) }
                                ),
                                variant: 'destructive'
                              })
                            }
                          }
                        }}
                      >
                        <FolderOpen className="h-4 w-4" />
                      </Button>
                    </div>
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
          </div>

          <FormField
            control={form.control}
            name="description"
            render={({ field }) => (
              <FormItem>
                <div>
                  <FormLabel className="text-xs uppercase tracking-widest text-app-muted font-mono font-bold">
                    {t('install.configuration.descriptionOptional', 'Description (Optional)')}
                  </FormLabel>
                </div>
                <FormControl>
                  <Textarea
                    placeholder={t(
                      'install.configuration.enterAFittingDescription',
                      'Enter a fitting description'
                    )}
                    className="bg-app-primary border-app"
                    {...field}
                  />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />
        </div>

        {/* Advanced — occasional per-protocol overrides, collapsed by default */}
        <div className="border border-app rounded-xl bg-app-secondary overflow-hidden">
          <button
            type="button"
            data-testid="protocol-advanced-toggle"
            aria-expanded={advancedOpen}
            aria-controls="install-protocol-advanced"
            onClick={() => setAdvancedOpen((open) => !open)}
            className="w-full flex items-center justify-between gap-3 px-4 py-3 text-xs uppercase tracking-widest text-app-muted font-mono font-bold hover:text-app-primary hover:bg-app-hover transition-colors"
          >
            <span className="min-w-0 flex-1 text-left">
              {t(
                'config.layout.installAdvanced',
                'Advanced — base WAD, source port, config and launch options'
              )}
            </span>
            {(configError || sourcePortNotice) && (
              <span className="ml-auto text-xs text-red-400">
                {t('config.layout.attention', 'Configuration needs attention')}
              </span>
            )}
            {!configError && !sourcePortNotice && includedConfig && (
              <span
                data-testid="included-config-status"
                className="ml-auto max-w-40 lg:max-w-none shrink-0 text-right text-xs normal-case tracking-normal text-app-secondary"
              >
                {usesIncludedConfig
                  ? t('protocol.share.includedSelected', 'Included settings selected')
                  : t('protocol.share.ownSettings', 'Using your own settings')}
              </span>
            )}
            <ChevronDown
              className={`w-4 h-4 shrink-0 transition-transform ${advancedOpen ? 'rotate-180' : ''}`}
            />
          </button>

          {advancedOpen && (
            <div
              id="install-protocol-advanced"
              data-testid="protocol-advanced-settings"
              className="p-4 pt-0 space-y-4 border-t border-app"
            >
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-4">
                <FormField
                  control={form.control}
                  name="doomVersionId"
                  render={({ field }) => (
                    <FormItem>
                      <div>
                        <FormLabel className="text-xs uppercase tracking-widest text-app-muted font-mono font-bold">
                          {t('install.configuration.baseWad', 'Base WAD')}
                        </FormLabel>
                      </div>
                      {/* key forces a fresh mount the instant a value is first
                          set programmatically (our default-fill effect in
                          InstallPage) — without it, Radix Select's onValueChange
                          spontaneously fires with '' right after a value is set
                          on an already-mounted-empty instance, resetting the
                          pre-fill before the user ever sees it. */}
                      <Select
                        key={field.value ? 'has-value' : 'no-value'}
                        onValueChange={field.onChange}
                        value={field.value}
                      >
                        <FormControl>
                          <SelectTrigger className="bg-app-primary border-app">
                            <SelectValue
                              placeholder={t(
                                'install.configuration.selectBaseGameVersion',
                                'Select Base Game/Version'
                              )}
                            />
                          </SelectTrigger>
                        </FormControl>
                        <SelectContent className="bg-app-secondary border-app text-app-primary">
                          {versions
                            .filter((v) => !v.ignored)
                            .map((version) => (
                              <SelectItem key={version.id} value={version.id.toString()}>
                                {version.name}
                              </SelectItem>
                            ))}
                        </SelectContent>
                      </Select>
                      <FormMessage />
                    </FormItem>
                  )}
                />

                <FormField
                  control={form.control}
                  name="sourcePortId"
                  render={({ field }) => (
                    <FormItem>
                      <div>
                        <FormLabel className="text-xs uppercase tracking-widest text-app-muted font-mono font-bold">
                          {t('install.configuration.sourcePort', 'Source Port')}
                        </FormLabel>
                      </div>
                      <FormControl>
                        <Combobox
                          value={field.value}
                          onValueChange={(value) => {
                            field.onChange(value)
                            form.setValue('sourcePortNotice', undefined)
                          }}
                          options={(settings?.sourcePorts || [])
                            .filter((p) => !p.ignored)
                            .map((p) => ({
                              value: p.id,
                              label: p.name,
                              description: p.version
                            }))}
                          placeholder={t(
                            'install.configuration.selectASourcePort',
                            'Select a source port'
                          )}
                          className="w-full bg-app-primary border-app"
                        />
                      </FormControl>
                      {sourcePortNotice && (
                        <p
                          role="alert"
                          data-testid="source-port-notice"
                          className="text-xs text-red-400"
                        >
                          {sourcePortNotice}
                        </p>
                      )}
                      <FormMessage />
                    </FormItem>
                  )}
                />
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <FormField
                  control={form.control}
                  name="saveDirectory"
                  render={({ field }) => (
                    <FormItem>
                      <div>
                        <FormLabel className="text-xs uppercase tracking-widest text-app-muted font-mono font-bold">
                          {t(
                            'install.configuration.saveDirectoryOptional',
                            'Save Directory (Optional)'
                          )}
                        </FormLabel>
                      </div>
                      <FormControl>
                        <Input
                          placeholder={settings?.savegamesPath || ''}
                          className="bg-app-primary border-app"
                          {...field}
                          value={field.value || ''}
                        />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />

                <FormField
                  control={form.control}
                  name="launchParameters"
                  render={({ field }) => (
                    <FormItem>
                      <div>
                        <FormLabel className="text-xs uppercase tracking-widest text-app-muted font-mono font-bold">
                          {t(
                            'install.configuration.launchParametersOptional',
                            'Launch Parameters (Optional)'
                          )}
                        </FormLabel>
                      </div>
                      <FormControl>
                        <Input
                          placeholder="-skill 4 -warp 01"
                          className="bg-app-primary border-app"
                          {...field}
                        />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
              </div>
              {includedConfig && (
                <div
                  data-testid="included-config-info"
                  className="space-y-1 border-t border-app pt-3"
                >
                  <p className="text-sm text-app-primary">
                    {t(
                      'protocol.share.reviewSettings',
                      'This protocol includes the creator’s settings. Choose another config below if you prefer your own.'
                    )}
                  </p>
                  {includedConfig.sourcePortFamily && (
                    <p className="text-xs text-app-muted">
                      {t('protocol.share.createdWith', 'Created with {port}', {
                        port: [includedConfig.sourcePortFamily, includedConfig.sourcePortVersion]
                          .filter(Boolean)
                          .join(' ')
                      })}
                    </p>
                  )}
                </div>
              )}
              {configControl}
            </div>
          )}
        </div>

        <div className="bg-app-secondary p-4 rounded-xl border border-app shadow-xs">
          <ModFileSelector value={files} onChange={handleFilesChange} fileReorder={fileReorder} />
        </div>

        <LaunchCommandPreview
          launchCommand={launchCommand}
          pendingConfig={pendingConfig}
          showPreview={settings?.showLaunchPreview}
        />

        <div className="flex justify-end gap-3">
          <Button
            type="button"
            variant="outline"
            className="border-accent-highlight/40 text-accent-highlight hover:bg-accent-highlight/10"
            disabled={isPreparingConfig || createMutation.isPending || !form.watch('doomVersionId')}
            onClick={async () => {
              setAdvancedOpen(true)
              try {
                await onTest()
                toast({
                  title: 'SYSTEM: test_launch',
                  description: t(
                    'install.configuration.gameLaunchedCloseItToReturnHere',
                    'Game launched. Close it to return here.'
                  )
                })
              } catch (err: unknown) {
                toast({
                  title: 'FATAL: test_failed',
                  description: String(err),
                  variant: 'destructive'
                })
              }
            }}
          >
            <FlaskConical className="w-4 h-4 mr-2" />
            {t('install.configuration.test', 'Test')}
          </Button>
          <Button
            type="submit"
            className="bg-accent-highlight hover:opacity-90"
            disabled={
              isPreparingConfig ||
              createMutation.isPending ||
              !form.watch('title') ||
              !form.watch('doomVersionId')
            }
          >
            <Plus className="w-4 h-4 mr-2" />
            {createMutation.isPending
              ? t('install.configuration.applying', 'Applying...')
              : t('install.configuration.createProtocol', 'Create Protocol')}
          </Button>
        </div>
      </form>
    </Form>
  )
}
