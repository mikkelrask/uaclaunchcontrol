import { describe, expect, it } from 'vitest'
import { detectArchiveImport } from './archive-detection'

function detect(
  supported: string[],
  skipped: string[] = [],
  archive = 'mod.zip',
  batFiles?: unknown
) {
  return detectArchiveImport(archive, {
    supported: supported.map((relativePath) => ({ relativePath })),
    skipped: skipped.map((relativePath) => ({ relativePath })),
    batFiles
  })
}

describe('local archive import detection', () => {
  it.each([
    [['mod.wad'], []],
    [['mod.pk3'], ['readme.txt']],
    [
      ['mod.wad', 'patch.deh'],
      ['readme.md', 'LICENSE', 'docs/manual.pdf']
    ],
    [['MyMod/mod.pk3'], ['MyMod/readme.txt']],
    [['mod.pk3'], ['__MACOSX/._mod.pk3', '.DS_Store', 'Thumbs.db']],
    [['mod.pk3'], ['screenshots/preview.png']]
  ])('recommends extracting standalone files: %j', (supported, skipped) => {
    expect(detect(supported, skipped)).toEqual({ mode: 'extract', reason: 'standalone' })
  })

  it.each([
    [[], ['ZSCRIPT']],
    [[], ['DECORATE.txt']],
    [['base.wad'], ['MAPINFO', 'textures/wall.png']],
    [['maps/MAP01.wad'], []],
    [[], ['sounds/ambient/wind.ogg']],
    [[], ['sprites/monster/DEMONA1.png']],
    [[], ['ACS/script.o']],
    [['.\\MAPS\\MAP01.WAD'], ['SNDINFO.TXT']]
  ])('keeps engine resources together: %j', (supported, skipped) => {
    expect(detect(supported, skipped)).toEqual({ mode: 'archive', reason: 'resources' })
  })

  it.each([
    [['mod.wad'], ['unknown.bin']],
    [['mod.wad'], ['preview.png', 'source.cpp']],
    [['mod.wad'], ['docs/MAPINFO.txt']],
    [['MyMod/maps/MAP01.wad'], ['MyMod/ZSCRIPT']],
    [['MyMod/maps/MAP01.wad'], []],
    [['Download/v1/maps/MAP01.wad'], []],
    [['maps/MAP01.wad', 'optional/addon.pk3'], ['ZSCRIPT']],
    [['mod.pk3'], ['ZSCRIPT', 'textures/wall.png']],
    [['mod.wad'], ['gzdoom.exe']],
    [[], ['ZSCRIPT', 'launch.sh']],
    [[], ['readme.txt']],
    [[], ['arbitrary/folder/asset.bin']]
  ])('asks for a choice for uncertain or mixed contents: %j', (supported, skipped) => {
    expect(detect(supported, skipped)).toEqual({ mode: null, reason: 'mixed' })
  })

  it('does not use launch scripts as proof of either import method', () => {
    expect(detect(['mod.wad'], [], 'mod.zip', { fileName: 'play.bat' })).toEqual({
      mode: null,
      reason: 'mixed'
    })
  })

  it('recommends unpacking a RAR distribution', () => {
    expect(detect(['mod.pk3'], ['readme.txt'], 'mod.RAR')).toEqual({
      mode: 'extract',
      reason: 'rar'
    })
  })

  it('does not recommend importing incomplete files from a RAR resource package', () => {
    expect(detect(['maps/MAP01.wad'], ['ZSCRIPT'], 'mod.rar')).toEqual({
      mode: null,
      reason: 'rarResources'
    })
  })

  it('also detects loadable 7z packages', () => {
    expect(detect([], ['ZSCRIPT'], 'mod.7z').mode).toBe('archive')
  })

  it('does not invent a recommendation for empty archives or metadata only', () => {
    expect(detect([], [])).toEqual({ mode: null, reason: 'empty' })
    expect(detect([], ['.DS_Store', '__MACOSX/._readme.txt'])).toEqual({
      mode: null,
      reason: 'empty'
    })
  })
})
