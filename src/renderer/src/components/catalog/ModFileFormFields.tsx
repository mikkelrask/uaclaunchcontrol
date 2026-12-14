import { getCategoryLabel } from '@/lib/i18n/catalog-labels'
import { useTranslate } from '@tolgee/react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Checkbox } from '@/components/ui/checkbox'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { FolderOpen, X } from 'lucide-react'
import type { IModFile, SourcePortFamily } from '@shared/schema'
import type { RequiredModEntry } from '@/lib/catalog/types'
import { CATEGORIES } from '@shared/categories'
import type { RequiredModsActions } from '@/lib/catalog/useRequiredModsActions'
import { RequiredModsEditor } from '@/components/catalog/RequiredModsEditor'
import { InfoTooltip } from '@/components/ui/info-tooltip'

/** The subset of AddFormState/EditFormState this shared block actually reads and writes. */
export interface ModFileFormFieldsState {
  name: string
  version: string
  url: string
  category: string
  configTemplate: {
    filePath: string
    configFile: string
    name?: string
    originalFileName?: string
    sourcePortFamily?: SourcePortFamily
    md5Hash: string
  } | null
  sidecarOnly: boolean
  loadOrder: RequiredModEntry[]
}

interface ModFileFormFieldsProps<T extends ModFileFormFieldsState> {
  /** Distinguishes element ids between the add/edit dialogs (e.g. "add", "edit"). */
  idPrefix: string
  form: T
  setForm: React.Dispatch<React.SetStateAction<T>>
  selectableFiles: IModFile[]
  requiredModsActions: RequiredModsActions
  onBrowseConfigFile?: () => Promise<void>
  onClearConfigFile?: () => void
  /** Copy under the "Config Template" label — differs between add (forward-looking) and edit (already-linked) framing. */
  configTemplateHelpText: string
  configTemplatePlaceholder: string
  namePlaceholder?: string
  versionPlaceholder?: string
  urlLabel?: string
  urlPlaceholder?: string
}

/**
 * Fields shared by AddFileDialog and EditFileDialog: name/version/url,
 * category, config template linking, required-mods editor, and the sidecar
 * checkbox. Each dialog still owns its own header, footer, and any
 * dialog-specific fields (Add's file-path picker, Edit's hash display).
 */
export function ModFileFormFields<T extends ModFileFormFieldsState>({
  idPrefix,
  form,
  setForm,
  selectableFiles,
  requiredModsActions,
  onBrowseConfigFile,
  onClearConfigFile,
  configTemplateHelpText,
  configTemplatePlaceholder,
  namePlaceholder,
  versionPlaceholder,
  urlLabel = 'URL',
  urlPlaceholder
}: ModFileFormFieldsProps<T>): React.ReactElement {
  const { t } = useTranslate('desktop')

  return (
    <>
      <div className="space-y-2">
        <div>
          <Label htmlFor={`${idPrefix}-name`}>{t('catalog.fields.name', 'Name')}</Label>
        </div>
        <Input
          id={`${idPrefix}-name`}
          value={form.name}
          onChange={(e) => setForm((prev) => ({ ...prev, name: e.target.value }))}
          placeholder={namePlaceholder}
          className="bg-app-secondary border-app"
        />
      </div>

      <div className="space-y-2">
        <div>
          <Label htmlFor={`${idPrefix}-version`}>{t('catalog.fields.version', 'Version')}</Label>
        </div>
        <Input
          id={`${idPrefix}-version`}
          value={form.version}
          onChange={(e) => setForm((prev) => ({ ...prev, version: e.target.value }))}
          placeholder={versionPlaceholder}
          className="bg-app-secondary border-app"
        />
      </div>

      <div className="space-y-2">
        <div>
          <Label htmlFor={`${idPrefix}-url`}>{urlLabel}</Label>
        </div>
        <Input
          id={`${idPrefix}-url`}
          value={form.url}
          onChange={(e) => setForm((prev) => ({ ...prev, url: e.target.value }))}
          placeholder={urlPlaceholder}
          className="bg-app-secondary border-app"
        />
      </div>

      <div className="space-y-2">
        <div>
          <Label>{t('catalog.fields.category', 'Category')}</Label>
        </div>
        <Select
          value={form.category}
          onValueChange={(val) => setForm((prev) => ({ ...prev, category: val }))}
        >
          <SelectTrigger className="bg-app-secondary border-app">
            <SelectValue placeholder={t('catalog.fields.uncategorized', 'Uncategorized')} />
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

      {/* Config Template Section */}
      <div className="space-y-2">
        <div>
          <Label>{t('config.catalog.attach', 'Attach configuration template (optional)')}</Label>
        </div>
        <p className="text-xs text-app-muted">{configTemplateHelpText}</p>
        <div className="flex gap-2">
          <Input
            value={form.configTemplate?.originalFileName || form.configTemplate?.filePath || ''}
            readOnly
            placeholder={configTemplatePlaceholder}
            className="bg-app-secondary border-app flex-1 text-xs"
          />
          {form.configTemplate ? (
            <Button
              type="button"
              variant="outline"
              onClick={onClearConfigFile}
              className="bg-app-secondary border-app"
              title={t('catalog.fields.removeConfigTemplate', 'Remove config template')}
            >
              <X className="h-4 w-4" />
            </Button>
          ) : null}
          <Button
            type="button"
            variant="outline"
            onClick={onBrowseConfigFile}
            className="bg-app-secondary border-app"
          >
            <FolderOpen className="h-4 w-4" />
          </Button>
        </div>
        {form.configTemplate ? (
          <div className="space-y-2">
            <Label htmlFor={`${idPrefix}-template-name`}>
              {t('config.catalog.name', 'Template name')}
            </Label>
            <Input
              id={`${idPrefix}-template-name`}
              value={form.configTemplate.name || ''}
              placeholder={form.configTemplate.originalFileName || form.configTemplate.filePath}
              className="bg-app-secondary border-app"
              onChange={(event) =>
                setForm((previous) => ({
                  ...previous,
                  configTemplate: { ...previous.configTemplate!, name: event.target.value }
                }))
              }
            />
            <Label htmlFor={`${idPrefix}-template-port`}>
              {t('config.catalog.port', 'Intended source port')}
            </Label>
            <Select
              value={form.configTemplate.sourcePortFamily || 'unspecified'}
              onValueChange={(value) =>
                setForm((previous) => ({
                  ...previous,
                  configTemplate: {
                    ...previous.configTemplate!,
                    sourcePortFamily:
                      value === 'unspecified' ? undefined : (value as SourcePortFamily)
                  }
                }))
              }
            >
              <SelectTrigger
                id={`${idPrefix}-template-port`}
                className="bg-app-secondary border-app"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent className="bg-app-secondary text-app-primary border-app">
                <SelectItem value="unspecified">
                  {t('config.choice.unknownPort', 'Source port unspecified')}
                </SelectItem>
                {['uzdoom', 'gzdoom', 'zdoom', 'lzdoom', 'zandronum', 'helion', 'other'].map(
                  (family) => (
                    <SelectItem key={family} value={family}>
                      {family}
                    </SelectItem>
                  )
                )}
              </SelectContent>
            </Select>
          </div>
        ) : null}
      </div>

      <RequiredModsEditor
        loadOrder={form.loadOrder}
        selectableFiles={selectableFiles}
        onAddFromCatalog={requiredModsActions.handleAddFromCatalog}
        onBrowseFile={requiredModsActions.handleBrowseFile}
        onRemove={requiredModsActions.handleRemove}
        onMoveUp={requiredModsActions.handleMoveUp}
        onMoveDown={requiredModsActions.handleMoveDown}
        onToggleSidecar={requiredModsActions.handleToggleSidecar}
        onNameChange={requiredModsActions.handleNameChange}
      />

      <div className="flex items-center gap-2">
        <Checkbox
          id={`${idPrefix}-sidecar`}
          checked={form.sidecarOnly}
          onCheckedChange={(checked) =>
            setForm((prev) => ({ ...prev, sidecarOnly: checked === true }))
          }
        />
        <Label htmlFor={`${idPrefix}-sidecar`} className="text-sm font-normal">
          {t('catalog.fields.sidecarMod', 'Sidecar mod')}
        </Label>
        <InfoTooltip
          text={t(
            'catalog.sidecar.explanation',
            "A sidecar file only makes sense alongside another mod - it won't do anything if loaded by itself (e.g. a compatibility patch or add-on)."
          )}
        />
      </div>
    </>
  )
}

export default ModFileFormFields
