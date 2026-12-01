/**
 * Small image uploads kept in a data folder and served statically: persona
 * avatars and the lead's stage images. One multer setup (a unique filename,
 * images only, a size cap) and one error handler that turns its failures
 * into 413 / 415 / 400 instead of a 500.
 */
import type { ErrorRequestHandler } from 'express'
import multer from 'multer'
import path from 'path'
import { randomUUID } from 'crypto'
import { mkdir, unlink } from 'fs/promises'

import { log } from './logger.js'

/**
 * The images we take, and the extension each is saved under. The extension
 * comes from the type, never the uploaded name: `x.html` sent as image/png
 * must not be served back as HTML.
 */
const IMAGE_EXTENSIONS: Record<string, string> = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/gif': '.gif',
  'image/webp': '.webp',
}

/** express.static options for uploaded images: never sniffed as anything else. */
export const IMAGE_STATIC = {
  setHeaders: (res: { setHeader(name: string, value: string): void }) => res.setHeader('X-Content-Type-Options', 'nosniff'),
}
const UNSUPPORTED = 'Unsupported image type'

/** multer for one image field, saved under `dir` with a fresh name. */
export function imageUpload(dir: string, maxSize: number): multer.Multer {
  return multer({
    storage: multer.diskStorage({
      destination: async (_req, _file, cb) => {
        try {
          await mkdir(dir, { recursive: true })
          cb(null, dir)
        } catch (err) {
          cb(err as Error, dir)
        }
      },
      filename: (_req, file, cb) => {
        cb(null, `${randomUUID()}${IMAGE_EXTENSIONS[file.mimetype] ?? '.img'}`)
      },
    }),
    limits: { fileSize: maxSize },
    fileFilter: (_req, file, cb) => {
      if (file.mimetype in IMAGE_EXTENSIONS) cb(null, true)
      else cb(new Error(`${UNSUPPORTED}: ${file.mimetype}`))
    },
  })
}

/** Errors from `imageUpload`, as the client can show them. `what`: "Avatar", "Image"… */
export function imageUploadErrors(what: string, maxSize: number): ErrorRequestHandler {
  return (err, _req, res, next) => {
    if (err instanceof multer.MulterError) {
      if (err.code === 'LIMIT_FILE_SIZE') {
        res.status(413).json({ error: `${what} too large. Maximum size is ${maxSize / 1024 / 1024}MB` })
        return
      }
      res.status(400).json({ error: err.message })
      return
    }
    if (err instanceof Error && err.message.startsWith(UNSUPPORTED)) {
      res.status(415).json({ error: `${err.message} — use PNG, JPEG, GIF or WebP` })
      return
    }
    if (err) {
      log.error('api', `${what} upload error`, err)
      res.status(500).json({ error: `${what} upload failed` })
      return
    }
    next()
  }
}

/** Delete a stored image by its file name (only within `dir`). */
export async function removeImage(dir: string, file: string | undefined): Promise<void> {
  if (file) await unlink(path.join(dir, path.basename(file))).catch(() => {})
}
