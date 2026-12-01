import { Router } from 'express'

import type { IStorageLayer } from '../storage.js'
import { PersonaBodySchema, UpdatePersonaRequestSchema } from '../schemas.js'
import { cleanProviderOverrides } from '../provider-settings.js'
import { log } from '../logger.js'
import { imageUpload, imageUploadErrors, removeImage } from '../image-upload.js'

/** Avatar uploads: images only, small. */
const MAX_AVATAR_SIZE = 2 * 1024 * 1024

/**
 * Create an Express Router for persona CRUD + avatar upload.
 * Avatars are stored under `avatarsDir` and served at /api/avatars/<file>.
 */
export function createPersonaRoutes(storage: IStorageLayer, avatarsDir: string): Router {
  const router = Router()

  const upload = imageUpload(avatarsDir, MAX_AVATAR_SIZE)

  // GET /api/personas — the team roster
  router.get('/', async (_req, res) => {
    try {
      res.json(await storage.listPersonas())
    } catch (err) {
      log.error('api', 'Failed to list personas', err)
      res.status(500).json({ error: 'Failed to list personas' })
    }
  })

  // POST /api/personas — add a team member
  router.post('/', async (req, res) => {
    const parsed = PersonaBodySchema.safeParse(req.body)
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.format() })
      return
    }
    const settings = cleanProviderOverrides(parsed.data.providerSettings)
    if (!settings.ok) {
      res.status(400).json({ error: settings.error })
      return
    }

    try {
      const { providerSettings: _ignored, ...rest } = parsed.data
      const persona = await storage.addPersona({
        ...rest,
        ...(settings.overrides ? { providerSettings: settings.overrides } : {}),
      })
      res.status(201).json(persona)
    } catch (err) {
      log.error('api', 'Failed to add persona', err)
      res.status(500).json({ error: 'Failed to add persona' })
    }
  })

  // PATCH /api/personas/:id
  router.patch('/:id', async (req, res) => {
    const parsed = UpdatePersonaRequestSchema.safeParse(req.body)
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.format() })
      return
    }
    const settings = cleanProviderOverrides(parsed.data.providerSettings)
    if (!settings.ok) {
      res.status(400).json({ error: settings.error })
      return
    }

    try {
      // An explicit `providerSettings` (even `{}`) replaces the whole map.
      const { providerSettings: _ignored, ...rest } = parsed.data
      const data = 'providerSettings' in parsed.data ? { ...rest, providerSettings: settings.overrides } : rest
      const persona = await storage.updatePersona(req.params.id, data)
      res.json(persona)
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to update persona'
      if (message.includes('not found')) {
        res.status(404).json({ error: message })
        return
      }
      log.error('api', `Failed to update persona ${req.params.id}`, err)
      res.status(500).json({ error: 'Failed to update persona' })
    }
  })

  // DELETE /api/personas/:id — also removes the avatar file
  router.delete('/:id', async (req, res) => {
    try {
      const personas = await storage.listPersonas()
      const persona = personas.find((p) => p.id === req.params.id)
      await storage.removePersona(req.params.id)
      await removeImage(avatarsDir, persona?.avatar)
      res.json({ ok: true })
    } catch (err) {
      log.error('api', `Failed to delete persona ${req.params.id}`, err)
      res.status(500).json({ error: 'Failed to delete persona' })
    }
  })

  // POST /api/personas/:id/avatar — upload/replace the profile picture
  router.post('/:id/avatar', upload.single('file'), async (req, res) => {
    if (!req.file) {
      res.status(400).json({ error: 'No file provided' })
      return
    }

    try {
      const personas = await storage.listPersonas()
      const existing = personas.find((p) => p.id === req.params.id)
      if (!existing) {
        await removeImage(avatarsDir, req.file.filename)
        res.status(404).json({ error: 'Persona not found' })
        return
      }

      // Replace: delete the previous avatar file if there was one.
      await removeImage(avatarsDir, existing.avatar)

      const persona = await storage.updatePersona(String(req.params.id), {
        avatar: req.file.filename,
      })
      res.status(201).json(persona)
    } catch (err) {
      log.error('api', `Failed to set avatar for persona ${req.params.id}`, err)
      res.status(500).json({ error: 'Failed to set avatar' })
    }
  })

  router.use(imageUploadErrors('Avatar', MAX_AVATAR_SIZE))

  return router
}
