import { EventEmitter } from 'events'
import { describe, expect, it } from 'vitest'
import { trackConfigSession, isConfigInUse } from './configSessions'

describe('active config exports', () => {
  it('keeps a config busy until every launch using it closes, including unsaved tests', () => {
    const one = new EventEmitter(),
      two = new EventEmitter()
    const file = '/fixture/private.ini'
    trackConfigSession(['-file', 'mod.pk3', '-config', file], one)
    trackConfigSession(['-config', file], two)
    expect(isConfigInUse(file)).toBe(true)
    one.emit('close')
    expect(isConfigInUse(file)).toBe(true)
    two.emit('close')
    expect(isConfigInUse(file)).toBe(false)
  })
  it('does not let a failed old process unlock a later session when both error and close fire', () => {
    const failed = new EventEmitter(),
      replacement = new EventEmitter()
    const file = '/fixture/retry.ini'
    trackConfigSession(['-config', file], failed)
    failed.emit('error')
    trackConfigSession(['-config', file], replacement)
    failed.emit('close')
    expect(isConfigInUse(file)).toBe(true)
    replacement.emit('close')
    expect(isConfigInUse(file)).toBe(false)
  })
})
