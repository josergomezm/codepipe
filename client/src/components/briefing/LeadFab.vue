<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useLeadStore } from '@/stores/lead'
import { useTeamStore } from '@/stores/team'
import { useCountdown } from '@/composables/useCountdown'
import * as api from '@/api/client'
import type { TodayEntry } from '@/api/client'
import PersonaAvatar from '@/components/PersonaAvatar.vue'
import SheetModal from '@/components/SheetModal.vue'
import MarkdownContent from '@/components/MarkdownContent.vue'
import CountdownRing from '@/components/briefing/CountdownRing.vue'

/**
 * The lead on every page but Today and the lead's own page, while
 * something on today's order is open: a button with the lead's avatar in a
 * ring that drains toward #1's cutoff, and the number left. It speaks up in
 * a bubble — on the first page you open after Today, and again each time
 * the countdown reaches a new stage — never stacking, never covering the
 * page. "Later" quiets it until the next
 * stage. Tapping the button opens a sheet: what's left, or a word with the
 * lead without leaving the page. See docs/today-queue-plan.md, phase 3.
 */
const lead = useLeadStore()
const team = useTeamStore()
const route = useRoute()
const router = useRouter()

const persona = computed(() => team.lead)
const today = computed(() => lead.today)
const current = computed(() => lead.current)
const countdown = useCountdown(() => ({
  cutoffAt: today.value?.cutoffAt ?? null,
  startAt: today.value?.setAt ?? null,
  carried: !!today.value?.carried,
}))

/** Not on Today, nor on the lead's own page: both already show the lead. */
const onLeadPage = computed(() => route.name === 'today' || (route.name === 'persona' && route.params.personaId === persona.value?.id))
/** Your image for the stage #1 is at (null: the lead's avatar). */
const stageImage = computed(() => lead.stageImage(countdown.value.tone))
const visible = computed(() => !!persona.value && !!current.value && !onLeadPage.value)

// ----- The bubble -----

const DISMISSED_KEY = 'codepipe:leadBubbleDismissed'
const refOf = (e: TodayEntry) => e.itemId ?? e.sessionId ?? ''
/** #1 at its current stage: the bubble shows once per key. */
const stageKey = computed(() => (current.value && today.value?.date ? `${today.value.date}:${refOf(current.value)}:${countdown.value.tone}` : null))
const dismissed = ref<string | null>(readDismissed())
function readDismissed(): string | null {
  try { return localStorage.getItem(DISMISSED_KEY) } catch { return null }
}
function dismiss() {
  dismissed.value = stageKey.value
  try { if (stageKey.value) localStorage.setItem(DISMISSED_KEY, stageKey.value) } catch { /* private mode */ }
}
const sheetOpen = ref(false)
const showBubble = computed(() => visible.value && !sheetOpen.value && !!stageKey.value && dismissed.value !== stageKey.value)
/**
 * What a screen reader hears: once per stage, from a live region that's
 * always there (the bubble's own countdown changes every minute).
 */
const announcement = ref('')
let announced: string | null = null
watch([showBubble, stageKey], ([shown, key]) => {
  if (!shown || !key || key === announced || !current.value) return
  announced = key
  announcement.value = `${persona.value?.name}: #1, ${current.value.text}, ${countdown.value.label}`
})

const BUBBLE_TONE = {
  calm: 'border-violet-200 dark:border-violet-800',
  warn: 'border-amber-300 dark:border-amber-700',
  urgent: 'border-orange-400 dark:border-orange-600',
  late: 'border-red-400 dark:border-red-600',
} as const

function doItNow() {
  dismiss()
  sheetOpen.value = false
  router.push('/today')
}

// ----- The sheet -----

const tab = ref<'left' | 'chat'>('left')
const draft = ref('')
const sending = ref(false)
const sent = ref(false)
const error = ref<string | null>(null)
/** The lead's latest reply in its thread, read when the chat tab opens. */
const lastReply = ref<string | null>(null)

async function loadLastReply() {
  const id = lead.status?.sessionId
  if (!id) return
  try {
    const session = await api.fetchSession(id)
    // The last finished reply to you — not the brief's sign-off (a reply to CodePipe's own prompt).
    let reply: string | null = null
    let toYou = false
    for (const m of session.messages) {
      if (m.role === 'user') toYou = m.metadata?.kind !== 'prompt'
      else if (toYou && m.role === 'assistant' && m.status === 'complete' && m.content.trim() && m.metadata?.kind !== 'deliberation') reply = m.content
    }
    lastReply.value = reply
  } catch { /* keep what we had */ }
}

watch(tab, (t) => { if (t === 'chat' && sheetOpen.value) void loadLastReply() })

function open() {
  // Opening the sheet answers the bubble.
  dismiss()
  sheetOpen.value = true
  sent.value = false
  error.value = null
  if (tab.value === 'chat') void loadLastReply()
}

async function send() {
  const text = draft.value.trim()
  if (!text || sending.value) return
  sending.value = true
  error.value = null
  try {
    await api.messageLead(text)
    draft.value = ''
    sent.value = true
  } catch (e) {
    error.value = e instanceof Error ? e.message : 'Could not send'
  } finally {
    sending.value = false
  }
}

function goToday(hash = '') {
  sheetOpen.value = false
  router.push(`/today${hash}`)
}

/** Clear of the chat composer, which sits at the bottom of the chat page. */
const lift = computed(() => (route.name === 'chat' ? 'bottom-24' : 'bottom-5'))
</script>

<template>
  <p class="sr-only" role="status">{{ visible ? announcement : '' }}</p>
  <div v-if="visible" class="pointer-events-none fixed right-4 z-20 flex items-end gap-3" :class="lift">
    <!-- The bubble -->
    <div
      v-if="showBubble && current"
      class="pointer-events-auto mb-2 w-[min(20rem,calc(100vw-7rem))] rounded-2xl rounded-br-md border-2 bg-white p-3 shadow-lg dark:bg-gray-900"
      :class="BUBBLE_TONE[countdown.tone]"
    >
      <img v-if="stageImage" :src="stageImage" alt="" class="mb-2 aspect-[2/1] w-full rounded-xl object-cover">
      <div class="flex items-baseline gap-2 text-xs">
        <span class="font-semibold text-gray-900 dark:text-gray-100">{{ persona?.name }}</span>
        <span class="ml-auto font-semibold tabular-nums" :class="countdown.tone === 'late' ? 'text-red-600 dark:text-red-400' : 'text-gray-500 dark:text-gray-400'">#1 · {{ countdown.label }}</span>
      </div>
      <p class="mt-1 line-clamp-2 text-sm text-gray-800 dark:text-gray-200">{{ current.text }}</p>
      <div class="mt-2 flex gap-2">
        <button class="flex-1 rounded-lg bg-violet-600 px-3 py-1.5 text-sm font-semibold text-white hover:bg-violet-700" @click="doItNow">Do it now</button>
        <button class="rounded-lg border border-gray-200 px-3 py-1.5 text-sm text-gray-700 hover:bg-gray-50 dark:border-gray-700 dark:text-gray-300 dark:hover:bg-gray-800" @click="dismiss">Later</button>
      </div>
    </div>

    <!-- The button -->
    <button
      class="pointer-events-auto relative rounded-full bg-white shadow-lg ring-1 ring-black/5 transition hover:scale-105 motion-reduce:transition-none dark:bg-gray-900 dark:ring-white/10"
      :aria-label="`${persona?.name}: ${lead.today?.open.length} left today, #1 ${countdown.label}`"
      aria-haspopup="dialog"
      @click="open"
    >
      <CountdownRing small :cutoff-at="today?.cutoffAt ?? null" :start-at="today?.setAt ?? null" :carried="today?.carried">
        <img v-if="stageImage" :src="stageImage" alt="" class="h-9 w-9 rounded-full object-cover">
        <PersonaAvatar v-else-if="persona" :persona="persona" />
      </CountdownRing>
      <span
        class="absolute -right-1 -top-1 flex h-5 min-w-5 items-center justify-center rounded-full border-2 border-white px-1 text-[10px] font-bold tabular-nums text-white dark:border-gray-900"
        :class="countdown.tone === 'late' ? 'bg-red-600 dark:bg-red-500' : 'bg-violet-600 dark:bg-violet-500'"
        aria-hidden="true"
      >{{ today?.open.length }}</span>
    </button>

    <!-- The sheet -->
    <SheetModal
      v-if="sheetOpen && persona"
      :title="persona.name"
      :subtitle="`${today?.open.length ?? 0} left today · #1 ${countdown.label}`"
      @close="sheetOpen = false"
    >
      <div class="mb-3 flex rounded-lg bg-gray-100 p-0.5 text-xs dark:bg-gray-800" role="group" aria-label="Show">
        <button
          v-for="t in (['left', 'chat'] as const)"
          :key="t"
          :aria-pressed="tab === t"
          class="flex-1 rounded-md px-2.5 py-1.5 font-medium transition"
          :class="tab === t ? 'bg-white text-gray-900 shadow-sm dark:bg-gray-700 dark:text-gray-100' : 'text-gray-500 dark:text-gray-400'"
          @click="tab = t"
        >{{ t === 'left' ? 'Needs you' : 'Chat' }}</button>
      </div>

      <!-- What's left, in order -->
      <ol v-if="tab === 'left'" class="flex flex-col gap-1.5">
        <li v-for="(e, i) in today?.open ?? []" :key="refOf(e)">
          <button class="flex w-full items-start gap-2.5 rounded-lg px-2 py-2 text-left hover:bg-gray-50 dark:hover:bg-gray-800/60" @click="goToday()">
            <span
              class="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold"
              :class="i === 0 ? 'bg-amber-400 text-gray-900 dark:bg-amber-500' : 'bg-gray-100 text-gray-600 dark:bg-gray-800 dark:text-gray-300'"
            >{{ i + 1 }}</span>
            <span class="min-w-0">
              <span class="block text-sm font-medium text-gray-800 dark:text-gray-200">{{ e.text }}</span>
              <span class="block text-xs text-gray-500 dark:text-gray-400">{{ e.why }}</span>
            </span>
          </button>
        </li>
      </ol>

      <!-- A word with the lead, without leaving the page -->
      <div v-else class="flex flex-col gap-3">
        <div v-if="lastReply" class="max-h-60 overflow-y-auto rounded-xl bg-gray-50 px-3 py-2 text-sm dark:bg-gray-800/60">
          <MarkdownContent :source="lastReply" compact />
        </div>
        <form class="flex flex-col gap-2" @submit.prevent="send">
          <label for="lead-fab-message" class="sr-only">Message {{ persona.name }}</label>
          <textarea
            id="lead-fab-message"
            v-model="draft"
            rows="3"
            maxlength="20000"
            :placeholder="`Tell ${persona.name} what changed…`"
            class="w-full resize-none rounded-lg border border-gray-200 bg-white px-3 py-2 text-sm text-gray-800 focus:border-violet-400 focus:outline-none dark:border-gray-700 dark:bg-gray-900 dark:text-gray-200"
            @keydown.enter.exact.prevent="send"
          />
          <div class="flex items-center gap-2">
            <p v-if="sent" class="text-xs text-green-700 dark:text-green-400">Sent — the reply lands in the thread.</p>
            <p v-else-if="error" class="text-xs text-red-600 dark:text-red-400">{{ error }}</p>
            <button type="button" class="ml-auto text-xs text-violet-700 hover:underline dark:text-violet-300" @click="goToday('#lead')">Full thread</button>
            <button type="submit" :disabled="sending || !draft.trim()" class="rounded-lg bg-violet-600 px-3 py-1.5 text-sm font-semibold text-white hover:bg-violet-700 disabled:opacity-50">Send</button>
          </div>
        </form>
      </div>
    </SheetModal>
  </div>
</template>
