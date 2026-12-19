import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { parsePhotoRequest, validatePhotos, MAX_BATCH_BYTES } from './photoGeneration.ts'

function photos(count: number, extra: Record<string, string> = {}) {
  const form = new FormData()
  form.append('name', 'Office')
  for (let i = 0; i < count; i++) form.append('file', new File(['abc'], i + '.jpg', { type: 'image/jpeg' }))
  for (const [key, value] of Object.entries(extra)) form.append(key, value)
  return form
}

describe('photo generation contract', () => {
  it('keeps existing one-photo SHARP clients local', () => {
    const result = parsePhotoRequest(photos(1))
    assert.ok('files' in result && !result.atlas)
  })

  it('preserves order and defaults to a draft for explicit Atlas jobs', () => {
    const result = parsePhotoRequest(photos(3, { provider: 'atlas', atlasApiKey: 'key', prompt: '  木地板  ' }))
    assert.ok('files' in result)
    assert.deepEqual(result.files.map(file => file.name), ['0.jpg', '1.jpg', '2.jpg'])
    assert.deepEqual(result.atlas, { apiKey: 'key', prompt: '木地板', cameraHeight: 1.6, refine: false })
  })

  it('never silently drops unsupported prompt, photos or credentials', () => {
    const atlas = { provider: 'atlas', atlasApiKey: 'key' }
    for (const form of [
      photos(0), photos(2), photos(1, { prompt: 'test' }), photos(1, { marbleApiKey: 'old' }),
      photos(1, { atlasApiKey: 'key' }), photos(1, { provider: 'atlas' }), photos(9, atlas),
      photos(1, { ...atlas, quality: 'unexpected' }), photos(1, { ...atlas, cameraHeight: 'NaN' }),
      photos(1, { ...atlas, cameraHeight: '0' }), photos(1, { ...atlas, prompt: 'a'.repeat(1001) }),
    ]) assert.ok('error' in parsePhotoRequest(form))
    const duplicate = photos(1, atlas)
    duplicate.append('prompt', 'one')
    duplicate.append('prompt', 'two')
    assert.ok('error' in parsePhotoRequest(duplicate))
  })

  it('rejects empty files, videos mixed with images, and oversized batches', () => {
    const valid = new File(['abc'], 'first.png', { type: 'image/png' })
    assert.equal(validatePhotos([valid, new File(['b'], 'x.mp4', { type: 'video/mp4' })])?.status, 415)
    assert.equal(validatePhotos([new File([], 'empty.png', { type: 'image/png' })])?.status, 400)
    const photo = { type: 'image/jpeg', size: MAX_BATCH_BYTES / 5 + 1 } as File
    assert.equal(validatePhotos(Array(5).fill(photo))?.status, 413)
  })
})
