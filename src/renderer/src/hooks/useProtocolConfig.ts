import { useMemo, useRef, useState } from 'react'
import { api } from '@/api'
import { configCandidates, resolveConfigChoice, type ConfigChoice } from '@shared/protocol-config'
import type { IModFile, ISourcePort, ModConfigTemplate, ModProtocolConfig } from '@shared/schema'

interface Options {
  protocolId: string
  title?: string
  draftId?: string
  choice: ConfigChoice
  files: Pick<IModFile, 'name' | 'fileName' | 'configTemplate'>[]
  templates?: ModConfigTemplate[]
  sourcePort?: ISourcePort
  existingConfig?: ModProtocolConfig
}

/** Test, save and opening a draft all use the same working copy. */
export function useProtocolConfig({
  protocolId,
  title,
  draftId,
  choice,
  files,
  templates,
  sourcePort,
  existingConfig
}: Options) {
  const candidates = useMemo(() => configCandidates(files, templates), [files, templates])
  let resolved = choice
  let error: string | undefined
  try {
    resolved = resolveConfigChoice(choice, candidates, sourcePort?.family)
  } catch (cause) {
    error = cause instanceof Error ? cause.message : String(cause)
  }
  if (
    resolved.kind === 'keep' &&
    existingConfig?.sourcePortFamily &&
    sourcePort &&
    existingConfig.sourcePortFamily !== sourcePort.family
  )
    error =
      'The saved config belongs to a different source port. Replace the configuration before continuing.'
  const key = JSON.stringify([protocolId, resolved, sourcePort?.id, existingConfig?.configFile])
  const copies = useRef(new Map<string, Promise<ModProtocolConfig>>())
  const [prepared, setPrepared] = useState<{ key: string; config: ModProtocolConfig }>()
  const [isPreparing, setIsPreparing] = useState(false)
  const activeConfig =
    resolved.kind === 'keep' ? existingConfig : prepared?.key === key ? prepared.config : undefined

  const prepare = async (): Promise<ModProtocolConfig | undefined> => {
    if (error) throw new Error(error)
    if (resolved.kind === 'shared') return undefined
    if (!sourcePort) throw new Error('Select a source port before preparing its configuration.')
    if (resolved.kind === 'keep') {
      if (existingConfig?.sourcePortFamily && existingConfig.sourcePortFamily !== sourcePort.family)
        throw new Error(
          'The saved config belongs to a different source port. Replace the configuration before continuing.'
        )
      return existingConfig
    }
    setIsPreparing(true)
    try {
      let pending = copies.current.get(key)
      if (!pending) {
        pending = api.prepareProtocolConfig(protocolId, sourcePort.id, resolved, draftId, title)
        copies.current.set(key, pending)
      }
      const config = await pending
      setPrepared({ key, config })
      return config
    } catch (cause) {
      copies.current.delete(key)
      throw cause
    } finally {
      setIsPreparing(false)
    }
  }
  return { candidates, resolved, error, prepare, activeConfig, isPreparing }
}
