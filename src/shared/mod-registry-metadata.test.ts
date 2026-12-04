import { describe, expect, it } from 'vitest'
import type { IModFile } from './schema'
import { applyRegistryMetadata, recordRegistryEdits } from './mod-registry-metadata'

const linked: IModFile = {
  id: 1,
  name: 'local',
  fileName: 'local.pk3',
  hashValue: 'self',
  storage: { kind: 'linked', libraryId: 'library', relativePath: 'local.pk3' }
}
describe('registry field ownership', () => {
  it('fills filename defaults and refreshes only untouched registry fields', () => {
    const first = applyRegistryMetadata(linked, {
      name: 'Known name',
      version: '1',
      category: 'gameplay',
      url: 'https://example.com/one',
      sidecarOnly: true,
      loadOrder: { dependency: 1, self: 2 }
    })
    const updates = { name: 'My title', url: '', sidecarOnly: false, loadOrder: { self: 1 } }
    const edited = { ...first, ...updates, registryMetadata: recordRegistryEdits(first, updates) }
    const next = applyRegistryMetadata(edited, {
      name: 'New registry title',
      version: '2',
      category: 'mapset',
      url: 'https://example.com/two',
      sidecarOnly: true,
      loadOrder: { dependency: 1, self: 2 }
    })
    expect(next).toMatchObject({ ...updates, version: '2', category: 'mapset' })
    expect(next.registryMetadata?.overrides).toEqual(['name', 'url', 'sidecarOnly', 'loadOrder'])
  })
  it('does not mistake unchanged form values or reordered dependency keys for edits', () => {
    const file = applyRegistryMetadata(linked, {
      name: 'Known',
      sidecarOnly: false,
      loadOrder: { self: 1, dep: 2 }
    })
    const provenance = recordRegistryEdits(file, {
      name: 'Known',
      url: '',
      category: '',
      sidecarOnly: false,
      loadOrder: { dep: 2, self: 1 }
    })
    expect(provenance?.overrides).toEqual([])
  })
  it('keeps older custom values and fills only fields with safe defaults', () => {
    const file = {
      ...linked,
      name: 'Existing title',
      version: 'Local version',
      loadOrder: { self: 1 }
    }
    expect(
      applyRegistryMetadata(file, {
        name: 'Registry title',
        version: 'Registry version',
        category: 'mapset',
        loadOrder: { dep: 1, self: 2 }
      })
    ).toMatchObject({
      name: 'Existing title',
      version: 'Local version',
      category: 'mapset',
      loadOrder: { dep: 1, self: 2 }
    })
  })
  it('protects edits made before the first lookup, including later clearing them', () => {
    const edited = {
      ...linked,
      url: 'https://manual.test',
      registryMetadata: recordRegistryEdits(linked, { url: 'https://manual.test' })
    }
    const cleared = {
      ...edited,
      url: '',
      registryMetadata: recordRegistryEdits(edited, { url: '' })
    }
    expect(applyRegistryMetadata(cleared, { url: 'https://registry.test' }).url).toBe('')
  })
  it('keeps an explicit edit even when a later registry value temporarily matches it', () => {
    const first = applyRegistryMetadata(linked, { version: '1' })
    const edits = { version: '2' }
    const edited = { ...first, ...edits, registryMetadata: recordRegistryEdits(first, edits) }
    const matching = applyRegistryMetadata(edited, { version: '2' })
    expect(applyRegistryMetadata(matching, { version: '3' }).version).toBe('2')
  })
  it('detects external changes to previously enriched values', () => {
    const known = applyRegistryMetadata(linked, { version: '1' })
    const external = { ...known, version: '' }
    expect(applyRegistryMetadata(external, { version: '2' }).version).toBe('')
  })
})
