import { describe, expect, it } from 'vitest'
import { modFileDeletionSchema } from './mod-file-deletion'

describe('modFileDeletionSchema', () => {
  it('requires explicit boolean consent for filesystem deletion', () => {
    expect(modFileDeletionSchema.parse({ fileIds: [1] }).deleteFile).toBe(false)
    expect(modFileDeletionSchema.parse({ fileIds: [1], deleteFile: true }).deleteFile).toBe(true)
    expect(modFileDeletionSchema.safeParse({ fileIds: [1], deleteFile: 'true' }).success).toBe(
      false
    )
  })

  it('rejects empty or invalid selections while accepting legacy numeric identities', () => {
    for (const fileIds of [[], [0], [-1], [1.5], ['1'], [Infinity]]) {
      expect(modFileDeletionSchema.safeParse({ fileIds }).success).toBe(false)
    }
    expect(modFileDeletionSchema.safeParse({ fileIds: [17803422670702504] }).success).toBe(true)
  })
})
