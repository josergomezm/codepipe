import { Router } from 'express'
import { LeadMessageError, TodayOrderError, type LeadService } from '../lead/lead-service.js'
import type { LeadNudgeService } from '../lead/nudges.js'
import { LeadMessageRequestSchema, NudgeStageSchema, PutBriefScheduleRequestSchema, PutFocusRequestSchema, PutNudgesRequestSchema, PostTodayDoneRequestSchema, PutTodayOrderRequestSchema } from '../schemas.js'
import { imageUpload, imageUploadErrors, removeImage } from '../image-upload.js'
import { log } from '../logger.js'

/** A stage image: a GIF from the keyboard can be a few MB; banners are downloaded on the phone. */
const MAX_NUDGE_IMAGE_SIZE = 5 * 1024 * 1024

/** The lead assistant: /api/lead */
export function createLeadRoutes(lead: LeadService, nudges: Pick<LeadNudgeService, 'later'>): Router {
  const router = Router()
  const upload = imageUpload(lead.nudgeImagesDir, MAX_NUDGE_IMAGE_SIZE)

  // GET /api/lead — who leads, their thread, your Focus list, the memo
  router.get('/', async (_req, res) => {
    try {
      res.json(await lead.status())
    } catch (err) {
      log.error('api', 'Failed to read the lead status', err)
      res.status(500).json({ error: 'Failed to read the lead status' })
    }
  })

  // GET /api/lead/digest — what the lead reads (the Sources sheet)
  router.get('/digest', async (_req, res) => {
    try {
      res.json(await lead.digest())
    } catch (err) {
      log.error('api', 'Failed to build the lead digest', err)
      res.status(500).json({ error: 'Failed to build the digest' })
    }
  })

  // PUT /api/lead/focus — replace your Focus list (ranked, up to 5)
  router.put('/focus', async (req, res) => {
    const parsed = PutFocusRequestSchema.safeParse(req.body)
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.format() })
      return
    }
    try {
      res.json({ focus: await lead.setFocus(parsed.data.focus) })
    } catch (err) {
      log.error('api', 'Failed to save the Focus list', err)
      res.status(500).json({ error: 'Failed to save the Focus list' })
    }
  })

  // POST /api/lead/brief — "Brief me now": starts a brief, answers at once
  // ({ ran, reason?, sessionId? }); the brief lands in the lead's thread.
  router.post('/brief', async (_req, res) => {
    try {
      res.json(await lead.runBrief({ scheduled: false }))
    } catch (err) {
      log.error('api', 'Failed to start the brief', err)
      res.status(500).json({ error: 'Failed to start the brief' })
    }
  })

  // GET /api/lead/today — today's order: open entries in order, what's cleared, when #1 is due
  router.get('/today', async (_req, res) => {
    try {
      res.json(await lead.today())
    } catch (err) {
      log.error('api', "Failed to read today's order", err)
      res.status(500).json({ error: "Failed to read today's order" })
    }
  })

  // PUT /api/lead/today/order — reorder today's open entries; moved + reason: what you moved down and why
  router.put('/today/order', async (req, res) => {
    const parsed = PutTodayOrderRequestSchema.safeParse(req.body)
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.format() })
      return
    }
    const { order, moved, reason } = parsed.data
    try {
      res.json(await lead.reorderToday(order, moved ? { id: moved, reason: reason ?? '' } : undefined))
    } catch (err) {
      if (err instanceof TodayOrderError) {
        res.status(400).json({ error: err.message })
        return
      }
      log.error('api', "Failed to reorder today's order", err)
      res.status(500).json({ error: "Failed to reorder today's order" })
    }
  })

  // POST /api/lead/today/done — a chat on today's order is done ({ sessionId }); answers today's order
  router.post('/today/done', async (req, res) => {
    const parsed = PostTodayDoneRequestSchema.safeParse(req.body)
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.format() })
      return
    }
    try {
      res.json(await lead.clearChat(parsed.data.sessionId))
    } catch (err) {
      if (err instanceof TodayOrderError) {
        res.status(400).json({ error: err.message })
        return
      }
      log.error('api', 'Failed to mark the chat done', err)
      res.status(500).json({ error: 'Failed to mark the chat done' })
    }
  })

  // POST /api/lead/message — say something to the lead without opening its thread;
  // answers at once (202), the reply lands in the thread
  router.post('/message', async (req, res) => {
    const parsed = LeadMessageRequestSchema.safeParse(req.body)
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.format() })
      return
    }
    try {
      res.status(202).json(await lead.message(parsed.data.text))
    } catch (err) {
      if (err instanceof LeadMessageError) {
        res.status(409).json({ error: err.message })
        return
      }
      log.error('api', 'Failed to message the lead', err)
      res.status(500).json({ error: 'Failed to message the lead' })
    }
  })

  // POST /api/lead/nudges/later — a banner's "In 30 min": hold the nudges ({ until })
  router.post('/nudges/later', async (_req, res) => {
    try {
      res.json({ until: await nudges.later() })
    } catch (err) {
      log.error('api', 'Failed to hold the nudges', err)
      res.status(500).json({ error: 'Failed to hold the nudges' })
    }
  })

  // PUT /api/lead/nudges — phone nudges on or off ({ off })
  router.put('/nudges', async (req, res) => {
    const parsed = PutNudgesRequestSchema.safeParse(req.body)
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.format() })
      return
    }
    try {
      await lead.setNudgesOff(parsed.data.off)
      res.json((await lead.status()).nudges)
    } catch (err) {
      log.error('api', 'Failed to save the nudge setting', err)
      res.status(500).json({ error: 'Failed to save the nudge setting' })
    }
  })

  // POST /api/lead/nudges/images/:stage — your image for a stage (multipart `file`; replaces the last)
  router.post('/nudges/images/:stage', upload.single('file'), async (req, res) => {
    const stage = NudgeStageSchema.safeParse(req.params.stage)
    if (!stage.success || !req.file) {
      if (req.file) await removeImage(lead.nudgeImagesDir, req.file.filename)
      res.status(400).json({ error: !req.file ? 'No file provided' : `Unknown stage: ${req.params.stage}` })
      return
    }
    try {
      await lead.setNudgeImage(stage.data, req.file.filename)
      res.status(201).json((await lead.status()).nudges)
    } catch (err) {
      log.error('api', 'Failed to save the stage image', err)
      res.status(500).json({ error: 'Failed to save the image' })
    }
  })

  // DELETE /api/lead/nudges/images/:stage — back to the lead's avatar
  router.delete('/nudges/images/:stage', async (req, res) => {
    const stage = NudgeStageSchema.safeParse(req.params.stage)
    if (!stage.success) {
      res.status(400).json({ error: `Unknown stage: ${req.params.stage}` })
      return
    }
    try {
      await lead.setNudgeImage(stage.data, null)
      res.json((await lead.status()).nudges)
    } catch (err) {
      log.error('api', 'Failed to remove the stage image', err)
      res.status(500).json({ error: 'Failed to remove the image' })
    }
  })

  // PUT /api/lead/schedule — when the brief runs on its own
  router.put('/schedule', async (req, res) => {
    const parsed = PutBriefScheduleRequestSchema.safeParse(req.body)
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.format() })
      return
    }
    try {
      res.json({ schedule: await lead.setSchedule(parsed.data.schedule) })
    } catch (err) {
      log.error('api', 'Failed to save the brief schedule', err)
      res.status(500).json({ error: 'Failed to save the brief schedule' })
    }
  })

  router.use(imageUploadErrors('Image', MAX_NUDGE_IMAGE_SIZE))

  return router
}
