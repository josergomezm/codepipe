import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import * as api from '@/api/client'
import type { BriefSchedule, FocusItem, LeadStatus, NudgeSettings, NudgeStage, TodayView } from '@/api/client'
import { useSessionsStore } from '@/stores/sessions'

/**
 * The lead assistant, client side: who leads and their thread, your Focus
 * list, the brief schedule, and whether the thread has something you haven't
 * read — the same unread check chats use, on the lead's session — and
 * today's order (what to do, #1 first).
 */
export const useLeadStore = defineStore('lead', () => {
  const sessions = useSessionsStore()

  const status = ref<LeadStatus | null>(null)
  const focus = computed(() => status.value?.focus ?? [])

  /** The lead's thread, as listed with the other sessions. */
  const thread = computed(() => {
    const id = status.value?.sessionId
    return id ? sessions.sessions.find((s) => s.id === id) ?? null : null
  })
  const unread = computed(() => !!thread.value && sessions.isUnread(thread.value))
  /** Sidebar hint: a brief since you last looked, or just a message. */
  const unreadLabel = computed(() => {
    const t = thread.value
    const brief = status.value?.lastBriefAt
    return t && brief && brief > (sessions.lastRead[t.id] ?? 0) ? 'New brief' : 'New message'
  })

  async function fetchStatus() {
    try { status.value = await api.fetchLeadStatus() } catch { /* keep the last known */ }
  }

  /** Save the Focus list (shown at once; the server's copy wins on reply). */
  async function saveFocus(next: FocusItem[]) {
    if (status.value) status.value = { ...status.value, focus: next }
    try {
      const saved = await api.saveFocus(next)
      if (status.value) status.value = { ...status.value, focus: saved.focus }
      else await fetchStatus()
    } catch {
      await fetchStatus()
    }
  }

  /** Start a brief now; the answer says whether it started (and why not). */
  async function runBrief(): Promise<{ ran: boolean; reason?: string }> {
    try {
      const result = await api.runBrief()
      await fetchStatus()
      return result
    } catch (e) {
      return { ran: false, reason: e instanceof Error ? e.message : 'Could not start the brief' }
    }
  }

  async function saveSchedule(schedule: BriefSchedule) {
    if (status.value) status.value = { ...status.value, schedule }
    try { await api.saveBriefSchedule(schedule) } catch { /* the refetch shows the truth */ }
    await Promise.all([fetchStatus(), fetchToday()])
  }

  // ----- Nudges -----

  /** Your image for a stage, as a URL — null means the lead's avatar. */
  function stageImage(stage: NudgeStage): string | null {
    const file = status.value?.nudges.images[stage]
    return file ? api.nudgeImageUrl(file) : null
  }

  /** Save a nudge setting and keep the answer (the server's copy of the settings). */
  async function saveNudges(change: () => Promise<NudgeSettings>): Promise<string | null> {
    try {
      const nudges = await change()
      if (status.value) status.value = { ...status.value, nudges }
      return null
    } catch (e) {
      return e instanceof Error ? e.message : 'Could not save'
    }
  }

  // ----- Today's order -----

  const today = ref<TodayView | null>(null)
  /** #1 — what to do now. */
  const current = computed(() => today.value?.open[0] ?? null)
  const todayTotal = computed(() => (today.value ? today.value.open.length + today.value.cleared.length : 0))
  /** Where each item sits in today's open order (1 = #1), for its card. */
  const todayRank = computed(() => new Map((today.value?.open ?? []).flatMap((e, i) => (e.itemId ? [[e.itemId, i + 1] as const] : []))))
  /** The lead's verdict on each stalled item, for its card. */
  const verdicts = computed(() => new Map((today.value?.stalled ?? []).map((v) => [v.itemId, v])))

  /** Bumped by every write, so a read that started before it can't put the old order back. */
  let version = 0

  /** Refetch today's order. Calls while one is in flight fold into one more. */
  let fetching: Promise<void> | null = null
  let again = false
  function fetchToday(): Promise<void> {
    if (fetching) { again = true; return fetching }
    fetching = (async () => {
      do {
        again = false
        const seen = version
        try {
          const next = await api.fetchToday()
          if (seen === version) today.value = next
        } catch { /* keep the last known */ }
      } while (again)
      fetching = null
    })()
    return fetching
  }

  /**
   * A chat changed. Only worth a refetch when a chat is on today's order
   * (deleting it clears it), and chats change in bursts while a reply
   * streams — so once things settle.
   */
  let chatTimer: ReturnType<typeof setTimeout> | undefined
  function chatsChanged() {
    if (!today.value?.open.some((e) => e.sessionId)) return
    clearTimeout(chatTimer)
    chatTimer = setTimeout(() => void fetchToday(), 2000)
  }

  /** Reorder the open entries; `moved` + `reason`: what you moved down and why (read by the next brief). */
  async function reorderToday(order: string[], moved?: string, reason?: string): Promise<string | null> {
    version++
    try {
      today.value = await api.reorderToday(order, moved, reason)
      return null
    } catch (e) {
      await fetchToday()
      return e instanceof Error ? e.message : "Could not change today's order"
    }
  }

  /** Mark a chat on today's order done; null, or why it couldn't be. */
  async function clearTodayChat(sessionId: string): Promise<string | null> {
    version++
    try {
      today.value = await api.markTodayChatDone(sessionId)
      return null
    } catch (e) {
      await fetchToday()
      return e instanceof Error ? e.message : 'Could not mark it done'
    }
  }

  return {
    status, focus, unread, unreadLabel, fetchStatus, saveFocus, runBrief, saveSchedule,
    today, current, todayTotal, todayRank, verdicts, fetchToday, chatsChanged, reorderToday, clearTodayChat,
    stageImage, saveNudges,
  }
})
