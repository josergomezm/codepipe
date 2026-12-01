/**
 * Lead nudges: the stage for a cutoff, the banner, and when one goes out.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtemp, readdir, rm } from 'fs/promises'
import { existsSync } from 'fs'
import { randomUUID } from 'crypto'
import os from 'os'
import path from 'path'
import express from 'express'
import request from 'supertest'

import { StorageLayer } from '../storage.js'
import type { Persona } from '../schemas.js'
import type { PushPayload } from '../push.js'
import type { TodayView } from './today.js'
import { LATER_MS, LeadNudgeService, buildNudge, stageAt } from './nudges.js'
import { LeadService } from './lead-service.js'
import { SessionManager } from '../session-manager.js'
import { createLeadRoutes } from '../routes/lead.js'
import { IMAGE_STATIC } from '../image-upload.js'

const MIN = 60_000
const HOUR = 60 * MIN
// Local Monday 2026-11-23, 10:00.
const T = new Date(2026, 10, 23, 10).getTime()
const lead = { name: 'Lead', avatar: 'lead.png' } as Persona

describe('stageAt', () => {
  it('matches the countdown ring: calm, warn under 3h, urgent under 1h, late', () => {
    const cutoff = T + 5 * HOUR
    expect(stageAt(cutoff, T)).toBe('calm')
    expect(stageAt(cutoff, cutoff - 3 * HOUR)).toBe('warn')
    expect(stageAt(cutoff, cutoff - HOUR)).toBe('urgent')
    expect(stageAt(cutoff, cutoff - MIN)).toBe('urgent')
    expect(stageAt(cutoff, cutoff)).toBe('late')
  })
})

describe('buildNudge', () => {
  const entry = { text: 'Pick the commission split', why: 'w', itemId: randomUUID() }

  it('says how long, what, and what else is due — one replacing banner with two buttons', () => {
    const warn = buildNudge('warn', lead, entry, T + 2 * HOUR + 15 * MIN, T, { dueCount: 2 })
    expect(warn).toMatchObject({
      title: '🟡 Lead: 2h 15m left on #1',
      badge: '/lead-badge.png',
      body: 'Pick the commission split (+2 due)',
      tag: 'lead-nudge',
      url: '/today',
      icon: '/api/avatars/lead.png',
      actions: [{ action: 'now', title: 'Do it now' }, { action: 'later', title: 'In 30 min' }],
    })
    expect(buildNudge('urgent', lead, entry, T + 40 * MIN, T, { dueCount: 0 }).title).toBe('🟠 Lead: 40m left — #1 is still waiting')
    expect(buildNudge('late', { name: 'Lead' }, entry, T - 90 * MIN, T, { dueCount: 0 })).toMatchObject({ title: '🔴 Lead: #1 is 1h 30m late', body: 'Pick the commission split' })
    expect(buildNudge('late', { name: 'Lead' }, entry, T - MIN, T, { dueCount: 0 }).icon).toBeUndefined()
  })

  it('says what streak is at stake', () => {
    expect(buildNudge('warn', lead, entry, T + 2 * HOUR, T, { dueCount: 0, streak: 4 }).title).toBe('🟡 Lead: 2h left on #1 · 4-day streak')
    expect(buildNudge('urgent', lead, entry, T + 47 * MIN, T, { dueCount: 0, streak: 4 }).title).toBe('🟠 Lead: 47m left on your 4-day streak')
    expect(buildNudge('late', lead, entry, T - 10 * MIN, T, { dueCount: 0, streak: 4 }).title).toBe('🔴 Lead: #1 is 10m late — your 4-day streak is gone')
  })
})

describe('LeadNudgeService', () => {
  let dir: string
  let storage: StorageLayer
  let sent: PushPayload[]
  let enabled: boolean
  let view: TodayView
  let now: number
  let persona: Persona | null

  const item = randomUUID()
  const service = () => new LeadNudgeService({
    storage,
    push: { isEnabled: () => enabled, sendToAll: async (p) => { sent.push(p) } },
    today: async () => view,
    leadPersona: async () => persona,
    now: () => now,
  })

  beforeEach(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), 'codepipe-nudges-'))
    storage = new StorageLayer(path.join(dir, 'data'))
    await storage.ensureDataDir()
    sent = []
    enabled = true
    now = T
    persona = lead
    view = {
      date: '2026-11-23', setAt: T - HOUR, carried: false, skipped: [], cleared: [],
      open: [{ text: 'Pick the commission split', why: 'w', itemId: item }],
      cutoffAt: T + 2 * HOUR, stalled: [],
    }
  })

  afterEach(async () => {
    await storage.whenIdle()
    await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
  })

  it('sends each stage once per #1, and starts over for a new #1', async () => {
    const nudges = service()
    expect(await nudges.check()).toBe('warn')
    expect(await nudges.check()).toBeNull() // already sent
    now = T + 90 * MIN
    expect(await nudges.check()).toBe('urgent')
    now = T + 2 * HOUR + MIN
    expect(await nudges.check()).toBe('late')
    expect(sent.map((p) => p.title)).toEqual(['🟡 Lead: 2h left on #1', '🟠 Lead: 30m left — #1 is still waiting', '🔴 Lead: #1 is 1m late'])

    // #1 cleared: the next one gets its own banner.
    view = { ...view, open: [{ text: 'Answer the deploy question', why: 'w', sessionId: randomUUID() }] }
    expect(await nudges.check()).toBe('late')
    // A restart remembers what went out.
    expect(await service().check()).toBeNull()
  })

  it("reads today's order on every tick, push or not (reading it settles the streak)", async () => {
    let reads = 0
    enabled = false
    const nudges = new LeadNudgeService({
      storage, push: { isEnabled: () => enabled, sendToAll: async () => {} },
      today: async () => { reads++; return view }, leadPersona: async () => persona, now: () => now,
    })
    expect(await nudges.check()).toBeNull()
    expect(reads).toBe(1)
  })

  it('puts a live streak in the banner, not one already earned today', async () => {
    await storage.updateLeadState((s) => { s.streak = { count: 3, best: 3, lastDay: '2026-11-22' } })
    await service().check()
    expect(sent[0].title).toBe('🟡 Lead: 2h left on #1 · 3-day streak')
    await storage.updateLeadState((s) => { s.streak = { count: 4, best: 4, lastDay: '2026-11-23' }; s.nudgeSent = undefined })
    await service().check()
    expect(sent[1].title).toBe('🟡 Lead: 2h left on #1')
  })

  it('stays quiet when calm, on a day off, for a carried or empty order, without push or a lead', async () => {
    const quiet = async () => expect(await service().check()).toBeNull()
    view = { ...view, cutoffAt: T + 5 * HOUR }
    await quiet()
    view = { ...view, cutoffAt: null }
    await quiet()
    // Carried over: an earlier day's order.
    view = { ...view, cutoffAt: T + HOUR, carried: true, date: '2026-11-22' }
    await quiet()
    view = { ...view, date: '2026-11-23', open: [] }
    await quiet()
    view = { ...view, open: [{ text: 'x', why: 'w', itemId: item }] }
    enabled = false
    await quiet()
    enabled = true
    persona = null
    await quiet()
    expect(sent).toEqual([])
  })

  it('"In 30 min" holds the nudges, then the same stage comes back', async () => {
    const nudges = service()
    expect(await nudges.check()).toBe('warn')
    now = T + 5 * MIN
    expect(await nudges.later()).toBe(T + 5 * MIN + LATER_MS)
    expect(await nudges.check()).toBeNull()
    now = T + 36 * MIN
    expect(await nudges.check()).toBe('warn')
    expect(sent).toHaveLength(2)
  })

  it('records a stage before sending, so a failed send is not retried every tick', async () => {
    let calls = 0
    const failing = new LeadNudgeService({
      storage,
      push: { isEnabled: () => true, sendToAll: async () => { calls++; throw new Error('push service down') } },
      today: async () => view,
      leadPersona: async () => persona,
        now: () => now,
    })
    expect(await failing.check()).toBeNull()
    expect(await failing.check()).toBeNull()
    expect(calls).toBe(1)
  })

  it("uses the lead's own line while #1 is the one it was written for", async () => {
    await storage.updateLeadState((s) => {
      s.today = { date: '2026-11-23', setAt: T - HOUR, order: view.open, cleared: [], skipped: [], nudgeLines: { ref: item, warn: 'Two hours. The split. Please.', late: 'I am melting.' } }
    })
    const nudges = service()
    await nudges.check()
    expect(sent[0]).toMatchObject({ title: '🟡 Lead: 2h left on #1', body: 'Two hours. The split. Please.' })
    // No line for this stage: the item itself.
    now = T + 90 * MIN
    await nudges.check()
    expect(sent[1].body).toBe('Pick the commission split')
    // A different #1: its lines were for the old one.
    view = { ...view, open: [{ text: 'Answer the deploy question', why: 'w', sessionId: randomUUID() }] }
    now = T + 3 * HOUR
    await nudges.check()
    expect(sent[2].body).toBe('Answer the deploy question')
  })

  it("shows your image for the stage, and sends nothing when you've turned nudges off", async () => {
    await storage.updateLeadState((s) => { s.nudgeImages = { warn: 'sweat.gif' } })
    await service().check()
    expect(sent[0].image).toBe('/api/lead/nudge-images/sweat.gif')
    await storage.updateLeadState((s) => { s.nudgesOff = true; s.nudgeSent = undefined })
    expect(await service().check()).toBeNull()
    expect(sent).toHaveLength(1)
  })

  it('counts other items due today in the banner', async () => {
    await storage.addActionItem({ projectId: randomUUID(), text: 'File the 1099', dueDate: '2026-11-23' })
    await service().check()
    expect(sent[0].body).toBe('Pick the commission split (+1 due)')
  })

  it('POST /api/lead/nudges/later holds them', async () => {
    const leadService = new LeadService(storage, new SessionManager(storage), path.join(dir, 'data'))
    const app = express()
    app.use(express.json())
    app.use('/api/lead', createLeadRoutes(leadService, service()))
    const res = await request(app).post('/api/lead/nudges/later')
    expect(res.status).toBe(200)
    expect(res.body.until).toBe(T + LATER_MS)
    expect((await storage.getLeadState()).nudgesHeldUntil).toBe(T + LATER_MS)
  })

  describe('settings routes', () => {
    const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8ffff3f0005fe02fea7d6a5a50000000049454e44ae426082', 'hex')
    let leadService: LeadService
    const app = () => {
      const a = express()
      a.use(express.json())
      a.use('/api/lead', createLeadRoutes(leadService, service()))
      return a
    }
    beforeEach(() => { leadService = new LeadService(storage, new SessionManager(storage), path.join(dir, 'data')) })

    it('PUT /nudges turns phone nudges off and on; 400 without a boolean', async () => {
      expect((await request(app()).put('/api/lead/nudges').send({ off: true })).body).toEqual({ off: true, images: {} })
      expect((await storage.getLeadState()).nudgesOff).toBe(true)
      expect((await request(app()).put('/api/lead/nudges').send({ off: false })).body.off).toBe(false)
      expect((await request(app()).put('/api/lead/nudges').send({ off: 'yes' })).status).toBe(400)
    })

    it('POST /nudges/images/:stage stores an image and replaces the last; DELETE clears it', async () => {
      const first = await request(app()).post('/api/lead/nudges/images/late').attach('file', PNG, { filename: 'melted.png', contentType: 'image/png' })
      expect(first.status).toBe(201)
      const file1 = first.body.images.late as string
      expect(existsSync(path.join(leadService.nudgeImagesDir, file1))).toBe(true)

      const second = await request(app()).post('/api/lead/nudges/images/late').attach('file', PNG, { filename: 'melted2.png', contentType: 'image/png' })
      const file2 = second.body.images.late as string
      expect(file2).not.toBe(file1)
      expect(existsSync(path.join(leadService.nudgeImagesDir, file1))).toBe(false)

      const cleared = await request(app()).delete('/api/lead/nudges/images/late')
      expect(cleared.body).toEqual({ off: false, images: {} })
      expect(existsSync(path.join(leadService.nudgeImagesDir, file2))).toBe(false)
    })

    it('saves an image under its type, never its uploaded name, and serves it unsniffable', async () => {
      const res = await request(app()).post('/api/lead/nudges/images/warn').attach('file', PNG, { filename: 'evil.html', contentType: 'image/png' })
      expect(res.status).toBe(201)
      expect(res.body.images.warn).toMatch(/^[0-9a-f-]{36}\.png$/)
      const served = express()
      served.use('/img', express.static(leadService.nudgeImagesDir, IMAGE_STATIC))
      const got = await request(served).get(`/img/${res.body.images.warn}`)
      expect(got.headers['content-type']).toBe('image/png')
      expect(got.headers['x-content-type-options']).toBe('nosniff')
    })

    it('refuses an unknown stage (400), a missing file (400) and a non-image (415)', async () => {
      expect((await request(app()).post('/api/lead/nudges/images/panic').attach('file', PNG, { filename: 'x.png', contentType: 'image/png' })).status).toBe(400)
      expect((await request(app()).post('/api/lead/nudges/images/warn')).status).toBe(400)
      expect((await request(app()).post('/api/lead/nudges/images/warn').attach('file', Buffer.from('hi'), { filename: 'x.txt', contentType: 'text/plain' })).status).toBe(415)
      expect((await request(app()).delete('/api/lead/nudges/images/panic')).status).toBe(400)
      // The refused upload left no file behind.
      expect(existsSync(leadService.nudgeImagesDir) ? (await readdir(leadService.nudgeImagesDir)).length : 0).toBe(0)
    })
  })
})
