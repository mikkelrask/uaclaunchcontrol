import { describe, it, expect } from 'vitest'
import { configCandidates, resolveConfigChoice } from './protocol-config'
import type { ModConfigTemplate } from './schema'
const one: ModConfigTemplate = { md5Hash: 'one', configFile: 'one.ini', sourcePortFamily: 'gzdoom' }
const two: ModConfigTemplate = { md5Hash: 'two', configFile: 'two.ini', sourcePortFamily: 'gzdoom' }

describe('protocol configuration choices', () => {
  it('deduplicates shared templates while preserving all suppliers', () => {
    const candidates = configCandidates([
      { name: 'Weapons', configTemplate: one },
      { name: 'Maps', configTemplate: one }
    ])
    expect(candidates).toHaveLength(1)
    expect(candidates[0].suppliedBy).toEqual(['Weapons', 'Maps'])
    expect(resolveConfigChoice({ kind: 'auto' }, candidates, 'gzdoom')).toMatchObject({
      kind: 'template',
      templateHash: 'one'
    })
  })
  it('requires an explicit choice with several templates, independent of load order', () => {
    const candidates = configCandidates([
      { name: 'Weapons', configTemplate: one },
      { name: 'HUD', configTemplate: two }
    ])
    for (const ordered of [candidates, [...candidates].reverse()])
      expect(() => resolveConfigChoice({ kind: 'auto' }, ordered, 'gzdoom')).toThrow('Several')
    expect(
      resolveConfigChoice({ kind: 'template', templateHash: 'two' }, candidates, 'gzdoom')
        .templateHash
    ).toBe('two')
  })
  it('offers standalone modpack configs independently of mod file links', () => {
    const candidates = configCandidates([], [one])
    expect(
      resolveConfigChoice({ kind: 'template', templateHash: 'one' }, candidates, 'gzdoom').kind
    ).toBe('template')
  })
  it('rejects stale and incompatible selections and respects explicit shared/fresh choices', () => {
    const candidates = configCandidates([], [one])
    expect(() =>
      resolveConfigChoice({ kind: 'template', templateHash: 'gone' }, candidates, 'gzdoom')
    ).toThrow('no longer')
    expect(() =>
      resolveConfigChoice({ kind: 'template', templateHash: 'one' }, candidates, 'zandronum')
    ).toThrow('different source port')
    for (const kind of ['shared', 'fresh', 'keep', 'current'] as const)
      expect(resolveConfigChoice({ kind }, candidates, 'gzdoom')).toEqual({ kind })
    expect(resolveConfigChoice({ kind: 'auto' }, [], 'gzdoom')).toEqual({ kind: 'current' })
  })
})
