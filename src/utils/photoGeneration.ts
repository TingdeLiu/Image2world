/** Shared limits for the browser and the server. Atlas accepts more inputs,
 * but the Next.js multipart handler buffers this whole request in memory. */
export const MAX_PHOTOS = 8
export const MAX_PHOTO_BYTES = 10 * 1024 * 1024
export const MAX_BATCH_BYTES = 48 * 1024 * 1024
export const MAX_PROMPT = 1000
export const IMAGE_EXTENSIONS = new Map([
  ['image/jpeg', 'jpg'], ['image/png', 'png'], ['image/webp', 'webp'],
])

export function validatePhotos(files: File[]) {
  if (!files.length || files.length > MAX_PHOTOS) return { status: 400, message: 'Choose 1–8 photos.' }
  if (files.some(file => !IMAGE_EXTENSIONS.has(file.type))) {
    return { status: 415, message: 'Choose a PNG, JPG, or WEBP image.' }
  }
  if (files.some(file => !file.size)) return { status: 400, message: 'Remove empty files.' }
  if (files.some(file => file.size > MAX_PHOTO_BYTES) ||
      files.reduce((total, file) => total + file.size, 0) > MAX_BATCH_BYTES) {
    return { status: 413, message: 'Photos must be at most 10 MB each and 48 MB in total.' }
  }
}

export type PhotoBackend = 'sharp' | 'atlas'
export interface AtlasSettings {
  apiKey: string
  prompt: string
  cameraHeight: number
  refine: boolean
}

type PhotoRequest =
  | { error: string; status: number }
  | { name: string; files: File[]; atlas?: AtlasSettings }

export function parsePhotoRequest(form: FormData): PhotoRequest {
  const invalid = (error: string, status = 400) => ({ error, status })
  if (form.has('marbleApiKey')) {
    return invalid('Marble generation has been retired. Reload the page and choose Atlas or local SHARP.')
  }
  const fields = ['name', 'provider', 'atlasApiKey', 'prompt', 'cameraHeight', 'quality']
  for (const key of fields) {
    if (form.getAll(key).length > 1 || (form.has(key) && typeof form.get(key) !== 'string')) {
      return invalid('Submit each text field only once.')
    }
  }
  const field = (key: string) => String(form.get(key) ?? '').trim()
  const name = field('name')
  if (!name || name.length > 80) return invalid('World name must contain 1–80 characters.')
  const files = form.getAll('file')
  if (!files.every((entry): entry is File => entry instanceof File)) return invalid('Expected image files.')
  const problem = validatePhotos(files)
  if (problem) return invalid(problem.message, problem.status)
  const provider = field('provider') || 'sharp'
  if (provider === 'sharp') {
    if (files.length !== 1 || field('prompt') || form.has('atlasApiKey') || form.has('quality')) {
      return invalid('Choose Atlas explicitly to use multiple images or a scene description.')
    }
    return { name, files }
  }
  if (provider !== 'atlas') return invalid('Unknown image generation provider.')
  const apiKey = field('atlasApiKey')
  if (!apiKey || apiKey.length > 512 || !/^[!-~]+$/.test(apiKey)) return invalid('Enter your Atlas Developer API key.')
  const prompt = field('prompt')
  if (prompt.length > MAX_PROMPT) return invalid('The scene description is limited to 1,000 characters.')
  const cameraHeight = Number(field('cameraHeight') || 1.6)
  if (!Number.isFinite(cameraHeight) || cameraHeight < 0.5 || cameraHeight > 3) {
    return invalid('First camera height must be between 0.5 and 3 metres.')
  }
  const quality = field('quality') || 'draft'
  if (!['draft', 'refined'].includes(quality)) return invalid('Choose draft or refined quality.')
  return { name, files, atlas: { apiKey, prompt, cameraHeight, refine: quality === 'refined' } }
}
