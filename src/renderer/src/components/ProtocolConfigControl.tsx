import { useState } from 'react'
import { useTranslate } from '@tolgee/react'
import { Label } from '@/components/ui/label'
import { Button } from '@/components/ui/button'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { FolderOpen, FilePlus } from 'lucide-react'
import { api } from '@/api'
import type { ConfigCandidate, ConfigChoice } from '@shared/protocol-config'
import type { ModConfigTemplate, ModProtocolConfig, SourcePortFamily } from '@shared/schema'

interface Props {
  draftId?: string
  choice: ConfigChoice
  resolved: ConfigChoice
  onChange: (choice: ConfigChoice) => void
  candidates: ConfigCandidate[]
  includedConfigHash?: string
  sourcePortFamily?: SourcePortFamily
  activeConfig?: ModProtocolConfig
  hasExistingConfig?: boolean
  error?: string
  disabled?: boolean
  onImport: (template: ModConfigTemplate) => void
  onOpen: (reveal: boolean) => Promise<void>
  onRestore?: () => void
}

export function ProtocolConfigControl({
  draftId,
  choice,
  resolved,
  onChange,
  candidates,
  includedConfigHash,
  sourcePortFamily,
  activeConfig,
  hasExistingConfig,
  error,
  disabled,
  onImport,
  onOpen,
  onRestore
}: Props): React.ReactElement {
  const { t } = useTranslate('desktop')
  const [localError, setLocalError] = useState('')
  const [isImporting, setIsImporting] = useState(false)
  const value = resolved.kind === 'template' ? `template:${resolved.templateHash}` : resolved.kind
  const attempt = async (action: () => Promise<void>): Promise<void> => {
    setLocalError('')
    try {
      await action()
    } catch (cause) {
      setLocalError(cause instanceof Error ? cause.message : String(cause))
    }
  }
  return (
    <section className="space-y-2" data-testid="protocol-config-control">
      <div>
        <Label htmlFor="protocol-config-choice">
          {t('config.layout.sourcePortConfig', 'Source port config')}
        </Label>
        <p className="text-xs text-app-muted mt-1">
          {resolved.kind === 'shared'
            ? t(
                'config.layout.sharedHelp',
                'In-game changes also affect protocols using shared settings.'
              )
            : t(
                'config.layout.privateHelp',
                'A private working copy keeps changes within this protocol.'
              )}
        </p>
      </div>
      <Select
        value={value}
        disabled={disabled || isImporting}
        onValueChange={(value) => {
          setLocalError('')
          const candidate = candidates.find((c) => `template:${c.md5Hash}` === value)
          onChange(
            candidate
              ? {
                  kind: 'template',
                  templateHash: candidate.md5Hash,
                  sourceName:
                    candidate.name || candidate.originalFileName || candidate.suppliedBy.join(', '),
                  sourcePortFamily: candidate.sourcePortFamily
                }
              : { kind: value as ConfigChoice['kind'] }
          )
        }}
      >
        <SelectTrigger id="protocol-config-choice" className="bg-app-primary border-app">
          <SelectValue />
        </SelectTrigger>
        <SelectContent className="bg-app-secondary text-app-primary border-app">
          {choice.kind === 'auto' && resolved.kind === 'auto' && (
            <SelectItem value="auto" data-config-choice="auto">
              {t('config.choice.choose', 'Choose a starting configuration')}
            </SelectItem>
          )}
          {hasExistingConfig && (
            <SelectItem value="keep" data-config-choice="keep">
              {t('config.choice.keep', 'Keep this protocol’s current config')}
            </SelectItem>
          )}
          <SelectItem value="current" data-config-choice="current">
            {t('config.choice.current', 'Private copy of my source port settings')}
          </SelectItem>
          {candidates.map((candidate) => (
            <SelectItem
              key={candidate.md5Hash}
              value={`template:${candidate.md5Hash}`}
              data-config-choice={`template:${candidate.md5Hash}`}
              disabled={
                !!candidate.sourcePortFamily && candidate.sourcePortFamily !== sourcePortFamily
              }
            >
              {candidate.md5Hash === includedConfigHash
                ? t('protocol.share.includedChoice', 'Included settings: {name}', {
                    name:
                      candidate.name ||
                      candidate.originalFileName ||
                      candidate.suppliedBy.join(', ')
                  })
                : candidate.name || candidate.originalFileName || candidate.suppliedBy.join(', ')}
              {candidate.md5Hash !== includedConfigHash &&
                (candidate.name || candidate.originalFileName) &&
                !candidate.suppliedBy.includes(
                  candidate.name || candidate.originalFileName || ''
                ) && (
                  <>
                    {' '}
                    {' ('}
                    {candidate.suppliedBy.join(', ')}
                    {')'}
                  </>
                )}
              {' — '}
              {candidate.sourcePortFamily ||
                t('config.choice.unknownPort', 'Source port unspecified')}
            </SelectItem>
          ))}
          <SelectItem value="fresh" data-config-choice="fresh">
            {t('config.choice.fresh', 'Fresh private config (source port defaults)')}
          </SelectItem>
          <SelectItem value="shared" data-config-choice="shared">
            {t('config.choice.shared', 'Use shared source port settings')}
          </SelectItem>
        </SelectContent>
      </Select>
      {candidates.length > 1 &&
        !error &&
        resolved.kind !== 'keep' &&
        (!includedConfigHash || resolved.templateHash !== includedConfigHash) && (
          <p className="text-xs text-app-muted">
            {t(
              'config.layout.multiple',
              'Choose one starting template. Other templates are not applied.'
            )}
          </p>
        )}
      {hasExistingConfig && resolved.kind !== 'keep' && (
        <p className="text-xs text-app-muted">
          {t(
            'config.layout.replaceHelp',
            'Replaces on save. Your previous config can be restored.'
          )}
        </p>
      )}
      {!activeConfig && !error && !['shared', 'auto'].includes(resolved.kind) && (
        <p className="text-xs text-app-muted">
          {t(
            'config.layout.pending',
            'Created when you test or save. Use Open config to edit it first.'
          )}
        </p>
      )}
      {activeConfig && (
        <p className="text-xs text-app-muted break-all">
          {activeConfig.sourceName
            ? t('config.choice.startedFrom', 'Started from {name}', {
                name: activeConfig.sourceName
              })
            : t('config.choice.ready', 'Private working config ready.')}
        </p>
      )}
      {(error || localError) && (
        <p role="alert" className="text-sm text-red-400">
          {localError || error}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={disabled || isImporting}
          onClick={() =>
            void attempt(async () => {
              setIsImporting(true)
              try {
                const result = await api.showOpenDialog({
                  properties: ['openFile'],
                  filters: [
                    {
                      name: t('config.choice.files', 'Configuration files'),
                      extensions: ['ini', 'cfg', 'conf', 'json']
                    }
                  ]
                })
                if (result.canceled || !result.filePaths[0]) return
                const originalFileName = result.filePaths[0].split(/[\\/]/).pop()!
                const upload = await api.uploadConfigFile(result.filePaths[0], draftId)
                const template = {
                  configFile: upload.configFile,
                  md5Hash: upload.hash,
                  originalFileName,
                  name: originalFileName,
                  sourcePortFamily
                }
                onImport(template)
                onChange({
                  kind: 'template',
                  templateHash: upload.hash,
                  sourceName: originalFileName,
                  sourcePortFamily
                })
              } finally {
                setIsImporting(false)
              }
            })
          }
        >
          <FilePlus className="w-3.5 h-3.5 mr-1.5" />
          {t('config.choice.import', 'Import config…')}
        </Button>
        {resolved.kind !== 'shared' && resolved.kind !== 'auto' && (
          <>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={disabled || isImporting}
              onClick={() => void attempt(() => onOpen(false))}
            >
              {t('config.choice.open', 'Open config')}
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={disabled || isImporting}
              onClick={() => void attempt(() => onOpen(true))}
            >
              <FolderOpen className="w-3.5 h-3.5 mr-1.5" />
              {t('config.choice.reveal', 'Show in folder')}
            </Button>
          </>
        )}
        {onRestore && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={disabled || isImporting}
            onClick={onRestore}
          >
            {t('config.choice.restore', 'Restore previous config')}
          </Button>
        )}
      </div>
    </section>
  )
}
