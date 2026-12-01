<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useLeadStore } from '@/stores/lead'
import { useTeamStore } from '@/stores/team'
import { useSessionsStore } from '@/stores/sessions'
import { useUiStore } from '@/stores/ui'
import type { TodayEntry } from '@/api/client'
import ActionItemCard from '@/components/ActionItemCard.vue'
import LeadThread from '@/components/briefing/LeadThread.vue'
import CountdownRing from '@/components/briefing/CountdownRing.vue'
import { useNow } from '@/composables/useNow'
import { useCountdown } from '@/composables/useCountdown'

/**
 * Today: the lead's order, one thing at a time. #1 fills the card (answer
 * it right there); the rest wait below, fading. Skipping #1 asks why, and
 * the next brief reads the answer. The lead's thread sits beside it — on
 * narrower screens, behind a tab. See docs/today-queue-plan.md, phase 2.
 */
const lead = useLeadStore()
const team = useTeamStore()
const sessions = useSessionsStore()
const ui = useUiStore()
const route = useRoute()
const router = useRouter()

const persona = computed(() => team.lead)
const today = computed(() => lead.today)
const current = computed(() => lead.current)
const queue = computed(() => today.value?.open.slice(1) ?? [])
const refOf = (e: TodayEntry) => e.itemId ?? e.sessionId ?? ''

/** Your image for the stage #1 is at, if you set one (Nudges, in the lead's toolbar). */
const countdown = useCountdown(() => ({
  cutoffAt: today.value?.cutoffAt ?? null,
  startAt: today.value?.setAt ?? null,
  carried: !!today.value?.carried,
}))
const heroImage = computed(() => lead.stageImage(countdown.value.tone))

const item = computed(() => (current.value?.itemId ? team.actions.find((a) => a.id === current.value!.itemId) ?? null : null))
const chat = computed(() => (current.value?.sessionId ? sessions.sessions.find((s) => s.id === current.value!.sessionId) ?? null : null))

/** Below `lg`: the order or the lead's thread, one at a time. */
const pane = ref<'today' | 'chat'>(route.hash === '#lead' ? 'chat' : 'today')
/**
 * Wide enough for both side by side. The thread is mounted only while you
 * can see it: it borrows the active chat, and an open chat counts as read.
 */
const WIDE = window.matchMedia('(min-width: 1024px)')
const wide = ref(WIDE.matches)
const onWide = (e: MediaQueryListEvent) => { wide.value = e.matches }
const showThread = computed(() => wide.value || pane.value === 'chat')

onMounted(() => {
  WIDE.addEventListener('change', onWide)
  void lead.fetchToday()
})
onUnmounted(() => WIDE.removeEventListener('change', onWide))

// "Message the lead" (the app-icon shortcut): focus the composer once the thread is open.
watch(
  () => route.hash === '#lead' && !!lead.status?.sessionId && sessions.activeSessionId === lead.status.sessionId,
  async (ready) => {
    if (!ready) return
    pane.value = 'chat'
    await nextTick()
    document.querySelector<HTMLTextAreaElement>('#today-lead textarea')?.focus()
  },
  { immediate: true },
)

function openChat(sessionId: string) {
  void sessions.selectSession(sessionId)
  router.push('/')
}

const now = useNow()
const dateLabel = computed(() => new Date(now.value).toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' }))
/** The day a carried-over order was for, as words. */
const carriedFrom = computed(() => {
  const date = today.value?.date
  if (!date) return ''
  const [y, m, d] = date.split('-').map(Number)
  return new Date(y, m - 1, d).toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric' })
})

// ----- Moving things -----

const streak = computed(() => today.value?.streak ?? null)
const cutoffLabel = computed(() => (today.value?.cutoffAt ? new Date(today.value.cutoffAt).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }) : 'the cutoff'))

/**
 * A small celebration when you clear something here — bigger when it earns
 * the streak day. Not on the first load: only what changes while you watch.
 */
const celebration = ref<{ title: string; sub?: string } | null>(null)
let celebrationTimer: ReturnType<typeof setTimeout> | undefined
function celebrate(title: string, sub?: string) {
  celebration.value = { title, sub }
  clearTimeout(celebrationTimer)
  celebrationTimer = setTimeout(() => (celebration.value = null), 2600)
}
onUnmounted(() => clearTimeout(celebrationTimer))
watch(
  () => [today.value?.date ?? null, today.value?.cleared.length ?? 0] as const,
  ([date, n], [dateBefore, before]) => {
    // Same day's order, loaded before: a real change, not the first load.
    if (date && date === dateBefore && n > before) celebrate(today.value?.open.length ? 'Cleared!' : 'All clear for today!')
  },
)
watch(() => streak.value?.today, (earned, before) => {
  if (earned && before === false) celebrate(`${streak.value!.count}-day streak!`, '#1 done before the cutoff.')
})

const note = ref<string | null>(null)
const busy = ref(false)
const skipping = ref(false)
const reason = ref('')
const QUICK_REASONS = ["It's blocked", 'Not today', 'Waiting on someone']

async function reorder(order: TodayEntry[], moved?: TodayEntry, why?: string) {
  busy.value = true
  note.value = await lead.reorderToday(order.map(refOf), moved && refOf(moved), why?.trim() || undefined)
  busy.value = false
}

/** #1 goes to the end; the reason (if any) goes to the next brief. */
async function skip(why: string) {
  const open = today.value?.open ?? []
  if (open.length < 2) return
  await reorder([...open.slice(1), open[0]], open[0], why)
  skipping.value = false
  reason.value = ''
}

/**
 * Done is for a chat, or an item known not to be a decision: a decision
 * closes by answering it, on its card — a plain Done would leave the team no
 * answer. (An item not loaded yet gets no Done until it is.)
 */
const isDecision = computed(() => item.value?.kind === 'decision')
const canMarkDone = computed(() => !!current.value?.sessionId || (!!item.value && !isDecision.value))

/** Done asks once more before it clears #1 (a chat's Done has no undo). */
const confirmingDone = ref(false)
// A new #1 starts with nothing half-asked.
watch(() => (current.value ? refOf(current.value) : null), () => {
  confirmingDone.value = false
  skipping.value = false
  reason.value = ''
})

/** #1 is done: an item is resolved (with an undo, in case of a mis-tap); a chat is marked done on the order. */
async function markDone() {
  const entry = current.value
  if (!entry || busy.value || !canMarkDone.value) return
  confirmingDone.value = false
  busy.value = true
  note.value = null
  if (entry.itemId) {
    const id = entry.itemId
    if (await team.setActionStatus(id, 'done')) {
      ui.offerUndo('Marked done', () => team.setActionStatus(id, 'open'))
      await lead.fetchToday()
    } else {
      note.value = 'Could not mark it done'
    }
  } else if (entry.sessionId) {
    note.value = await lead.clearTodayChat(entry.sessionId)
  }
  busy.value = false
}

function doFirst(entry: TodayEntry) {
  const open = today.value?.open ?? []
  return reorder([entry, ...open.filter((e) => e !== entry)])
}

const runningBrief = computed(() => !!lead.status?.briefRunning)
async function briefNow() {
  const result = await lead.runBrief()
  if (!result.ran) note.value = result.reason ?? 'Could not start the brief'
}

const card = 'rounded-2xl border bg-white dark:bg-gray-900'
</script>

<template>
  <div class="flex h-full flex-col">
    <!-- Header -->
    <div class="flex shrink-0 items-center gap-2 border-b border-gray-200 px-3 py-2 dark:border-gray-800">
      <button
        class="rounded-lg p-1.5 text-gray-600 hover:bg-gray-100 md:hidden dark:text-gray-400 dark:hover:bg-gray-800"
        aria-label="Open the sidebar"
        @click="ui.toggleSidebar()"
      >
        <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20" fill="currentColor" class="h-5 w-5" aria-hidden="true">
          <path fill-rule="evenodd" d="M2 4.75A.75.75 0 0 1 2.75 4h14.5a.75.75 0 0 1 0 1.5H2.75A.75.75 0 0 1 2 4.75Zm0 10.5a.75.75 0 0 1 .75-.75h14.5a.75.75 0 0 1 0 1.5H2.75a.75.75 0 0 1-.75-.75ZM2 10a.75.75 0 0 1 .75-.75h7.5a.75.75 0 0 1 0 1.5h-7.5A.75.75 0 0 1 2 10Z" clip-rule="evenodd" />
        </svg>
      </button>
      <div class="min-w-0">
        <h1 class="text-sm font-semibold text-gray-900 dark:text-gray-100">Today</h1>
        <p class="truncate text-xs text-gray-400 dark:text-gray-500">{{ dateLabel }}</p>
      </div>
      <div class="flex-1" />
      <div class="flex rounded-lg bg-gray-100 p-0.5 text-xs lg:hidden dark:bg-gray-800" role="group" aria-label="Show">
        <button
          v-for="p in (['today', 'chat'] as const)"
          :key="p"
          :aria-pressed="pane === p"
          class="flex items-center gap-1 rounded-md px-2.5 py-1 font-medium transition"
          :class="pane === p ? 'bg-white text-gray-900 shadow-sm dark:bg-gray-700 dark:text-gray-100' : 'text-gray-500 dark:text-gray-400'"
          @click="pane = p"
        >
          {{ p === 'today' ? 'Today' : persona?.name ?? 'Lead' }}
          <template v-if="p === 'chat' && lead.unread">
            <span class="h-1.5 w-1.5 rounded-full bg-blue-600 dark:bg-blue-400" aria-hidden="true" />
            <span class="sr-only">(unread)</span>
          </template>
        </button>
      </div>
    </div>

    <div class="flex min-h-0 flex-1">
      <!-- The order -->
      <section
        class="min-h-0 w-full flex-col gap-4 overflow-y-auto px-4 py-4 lg:flex lg:w-[30rem] lg:shrink-0 lg:border-r lg:border-gray-200 lg:dark:border-gray-800"
        :class="pane === 'today' ? 'flex' : 'hidden'"
        aria-label="Today's order"
      >
        <!-- Streak -->
        <div v-if="today?.date && streak" class="flex items-center gap-2 text-xs">
          <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20" fill="currentColor" class="h-4 w-4 shrink-0" :class="streak.count ? 'text-orange-500 dark:text-orange-400' : 'text-gray-300 dark:text-gray-600'" aria-hidden="true">
            <path fill-rule="evenodd" d="M13.5 4.938a7 7 0 1 1-9.006 1.737c.202-.257.59-.218.793.039.278.352.594.672.943.954.332.269.786-.049.773-.476a5.977 5.977 0 0 1 .572-2.759 6.026 6.026 0 0 1 2.486-2.665c.247-.14.55-.016.677.238A6.967 6.967 0 0 0 13.5 4.938ZM14 12a4 4 0 0 1-4 4c-1.913 0-3.52-1.398-3.91-3.182-.093-.429.44-.643.814-.413a4.043 4.043 0 0 0 1.601.564c.303.038.531-.24.51-.544a5.975 5.975 0 0 1 1.315-4.192.447.447 0 0 1 .431-.16A4.001 4.001 0 0 1 14 12Z" clip-rule="evenodd" />
          </svg>
          <span v-if="streak.count" class="font-semibold text-gray-800 dark:text-gray-200">
            {{ streak.count }}-day streak<span v-if="streak.today" class="font-normal text-green-700 dark:text-green-400"> · today's done</span><span v-else class="font-normal text-gray-500 dark:text-gray-400"> · clear #1 by {{ cutoffLabel }} to keep it</span>
          </span>
          <span v-else class="text-gray-500 dark:text-gray-400">Clear #1 by {{ cutoffLabel }} to start a streak<span v-if="streak.best"> (best: {{ streak.best }} days)</span></span>
        </div>

        <!-- Progress -->
        <div v-if="today?.date && lead.todayTotal" class="flex items-center gap-3">
          <div class="grid flex-1 gap-1" :style="{ gridTemplateColumns: `repeat(${lead.todayTotal}, minmax(0, 1fr))` }">
            <div v-for="i in lead.todayTotal" :key="i" class="h-2 rounded-full"
              :class="i <= today.cleared.length
                ? 'bg-green-500 dark:bg-green-400'
                : i === today.cleared.length + 1 ? 'bg-amber-400 dark:bg-amber-500' : 'bg-gray-200 dark:bg-gray-700'" />
          </div>
          <span class="shrink-0 text-xs font-medium tabular-nums text-gray-600 dark:text-gray-300">{{ today.cleared.length }} of {{ lead.todayTotal }} cleared</span>
        </div>

        <!-- No order yet -->
        <div v-if="today && !today.date" :class="card" class="flex flex-col items-center gap-3 border-gray-200 px-6 py-8 text-center dark:border-gray-800">
          <p class="text-sm text-gray-600 dark:text-gray-300">No order for today yet. {{ persona?.name ?? 'Your lead' }} sets one with each brief.</p>
          <button class="rounded-lg bg-violet-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-violet-700 disabled:opacity-60" :disabled="runningBrief" @click="briefNow">
            {{ runningBrief ? 'Writing your brief…' : 'Brief me now' }}
          </button>
        </div>

        <!-- Carried over -->
        <p v-if="today?.carried && current" class="rounded-lg bg-orange-50 px-3 py-2 text-xs text-orange-800 dark:bg-orange-900/20 dark:text-orange-200">
          Left over from {{ carriedFrom }}. The next brief sets today's order.
        </p>

        <!-- All clear -->
        <div v-if="today?.date && !current && lead.todayTotal" :class="card" class="flex flex-col items-center gap-2 border-green-200 px-6 py-8 text-center dark:border-green-900">
          <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20" fill="currentColor" class="h-8 w-8 text-green-500 dark:text-green-400" aria-hidden="true"><path fill-rule="evenodd" d="M10 18a8 8 0 1 0 0-16 8 8 0 0 0 0 16Zm3.857-9.809a.75.75 0 0 0-1.214-.882l-3.483 4.79-1.88-1.88a.75.75 0 1 0-1.06 1.061l2.5 2.5a.75.75 0 0 0 1.137-.089l4-5.5Z" clip-rule="evenodd" /></svg>
          <p class="text-sm font-semibold text-gray-900 dark:text-gray-100">All clear for today.</p>
        </div>

        <!-- #1 -->
        <article v-if="current" :class="card" class="flex flex-col gap-3 border-amber-300 p-4 dark:border-amber-700/70" aria-label="Up now">
          <img v-if="heroImage" :src="heroImage" alt="" class="aspect-[2/1] w-full rounded-xl object-cover">
          <div class="flex items-center gap-4">
            <CountdownRing :cutoff-at="today?.cutoffAt ?? null" :start-at="today?.setAt ?? null" :carried="today?.carried" />
            <div class="min-w-0 flex-1">
              <p class="text-[11px] font-semibold uppercase tracking-wide text-amber-700 dark:text-amber-400">Up now · #1</p>
              <!-- An item's card below already says what it is. -->
              <h2 v-if="!item" class="mt-0.5 text-lg font-bold leading-snug text-gray-900 dark:text-gray-50">{{ current.text }}</h2>
              <p class="mt-1 text-xs text-gray-600 dark:text-gray-400">{{ current.why }}</p>
            </div>
          </div>

          <ActionItemCard v-if="item" :item="item" :show-idea="false" :show-rank="false" />
          <div v-else-if="current.sessionId" class="flex flex-col gap-2 rounded-xl bg-gray-50 p-3 dark:bg-gray-800/60">
            <p v-if="chat?.attention?.question" class="text-sm italic text-gray-700 dark:text-gray-300">“{{ chat.attention.question }}”</p>
            <button class="self-start rounded-lg bg-violet-600 px-3 py-2 text-sm font-semibold text-white hover:bg-violet-700" @click="openChat(current.sessionId)">
              Open “{{ chat?.title ?? current.text }}”
            </button>
          </div>
          <router-link v-else-if="current.itemId" to="/actions" class="self-start rounded-lg bg-violet-600 px-3 py-2 text-sm font-semibold text-white hover:bg-violet-700">
            Open in Action items
          </router-link>

          <!-- Done, or skip (with why) — each asks before it moves #1 -->
          <div class="flex flex-col gap-2 border-t border-gray-100 pt-3 dark:border-gray-800">
            <div v-if="confirmingDone" class="flex flex-wrap items-center gap-2" role="group" aria-label="Confirm done">
              <p class="min-w-0 flex-1 text-sm font-medium text-gray-800 dark:text-gray-200">Mark #1 done?</p>
              <button type="button" :disabled="busy"
                class="rounded-lg bg-green-600 px-3 py-1.5 text-sm font-semibold text-white hover:bg-green-700 disabled:opacity-60 dark:bg-green-500 dark:text-gray-950 dark:hover:bg-green-400"
                @click="markDone">Yes, it's done</button>
              <button type="button" class="px-1 text-xs text-gray-500 hover:underline dark:text-gray-400" @click="confirmingDone = false">Cancel</button>
            </div>
            <div v-else-if="!skipping" class="flex items-center gap-3">
              <p v-if="isDecision" class="text-xs text-gray-500 dark:text-gray-400">Answer it above to clear #1.</p>
              <button v-else-if="canMarkDone" type="button" :disabled="busy"
                class="flex items-center gap-1.5 rounded-lg bg-green-600 px-3 py-2 text-sm font-semibold text-white hover:bg-green-700 disabled:opacity-60 dark:bg-green-500 dark:text-gray-950 dark:hover:bg-green-400"
                @click="confirmingDone = true">
                <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20" fill="currentColor" class="h-4 w-4" aria-hidden="true"><path fill-rule="evenodd" d="M16.704 4.153a.75.75 0 0 1 .143 1.052l-8 10.5a.75.75 0 0 1-1.127.075l-4.5-4.5a.75.75 0 0 1 1.06-1.06l3.894 3.893 7.48-9.817a.75.75 0 0 1 1.05-.143Z" clip-rule="evenodd" /></svg>
                Done
              </button>
              <div class="flex-1" />
              <button v-if="queue.length" type="button" class="text-xs text-gray-500 hover:text-gray-800 hover:underline dark:text-gray-400 dark:hover:text-gray-200" @click="skipping = true">
                Skip for now…
              </button>
            </div>
            <form v-else class="flex flex-col gap-2" @submit.prevent="skip(reason)">
              <label for="skip-reason" class="text-xs font-medium text-gray-700 dark:text-gray-300">Why later? {{ persona?.name ?? 'Your lead' }} reads this at the next brief.</label>
              <!-- A quick reason fills the box; "Skip #1" is what moves it. -->
              <div class="flex flex-wrap gap-1.5">
                <button v-for="r in QUICK_REASONS" :key="r" type="button" :disabled="busy" :aria-pressed="reason === r"
                  class="rounded-full border px-2.5 py-1 text-xs disabled:opacity-50"
                  :class="reason === r
                    ? 'border-violet-400 bg-violet-50 text-violet-800 dark:border-violet-500 dark:bg-violet-900/30 dark:text-violet-200'
                    : 'border-gray-200 text-gray-700 hover:bg-gray-50 dark:border-gray-700 dark:text-gray-300 dark:hover:bg-gray-800'"
                  @click="reason = r">{{ r }}</button>
              </div>
              <div class="flex gap-2">
                <input id="skip-reason" v-model="reason" maxlength="500" placeholder="Or say why…"
                  class="min-w-0 flex-1 rounded-lg border border-gray-200 bg-white px-2.5 py-1.5 text-sm text-gray-800 focus:border-violet-400 focus:outline-none dark:border-gray-700 dark:bg-gray-900 dark:text-gray-200">
                <button type="submit" :disabled="busy" class="shrink-0 rounded-lg bg-gray-800 px-3 py-1.5 text-xs font-medium text-white hover:bg-gray-900 disabled:opacity-50 dark:bg-gray-200 dark:text-gray-900 dark:hover:bg-white">Skip #1</button>
                <button type="button" class="px-1 text-xs text-gray-500 hover:underline dark:text-gray-400" @click="skipping = false; reason = ''">Cancel</button>
              </div>
            </form>
          </div>
        </article>

        <p v-if="note" class="text-xs text-amber-700 dark:text-amber-400">{{ note }}</p>

        <!-- The rest, in order -->
        <ol v-if="queue.length" class="flex flex-col gap-2" aria-label="Next up">
          <li
            v-for="(e, i) in queue"
            :key="refOf(e)"
            class="flex items-center gap-3 rounded-xl border border-gray-200 bg-white px-3 py-2.5 dark:border-gray-800 dark:bg-gray-900"
            :style="{ opacity: Math.max(1 - (i + 1) * 0.12, 0.5) }"
          >
            <span class="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-gray-100 text-xs font-semibold text-gray-600 dark:bg-gray-800 dark:text-gray-300">{{ i + 2 }}</span>
            <div class="min-w-0 flex-1">
              <p class="truncate text-sm font-medium text-gray-800 dark:text-gray-200" :title="e.text">{{ e.text }}</p>
              <p class="truncate text-xs text-gray-500 dark:text-gray-400" :title="e.why">{{ e.why }}</p>
            </div>
            <button class="shrink-0 rounded-md px-2 py-1 text-xs text-gray-600 hover:bg-gray-100 disabled:opacity-50 dark:text-gray-300 dark:hover:bg-gray-800" :disabled="busy" @click="doFirst(e)">Do first</button>
          </li>
        </ol>

        <!-- Cleared -->
        <details v-if="today?.cleared.length" class="text-xs text-gray-500 dark:text-gray-400">
          <summary class="cursor-pointer select-none">Cleared today · {{ today.cleared.length }}</summary>
          <ul class="mt-2 flex flex-col gap-1">
            <li v-for="e in today.cleared" :key="refOf(e)" class="flex gap-2">
              <span class="text-green-600 dark:text-green-400" aria-hidden="true">✓</span>
              <span class="line-through">{{ e.text }}</span>
            </li>
          </ul>
        </details>
      </section>

      <!-- Celebration -->
      <Transition
        enter-active-class="motion-safe:transition motion-safe:duration-300"
        enter-from-class="opacity-0 motion-safe:scale-90"
        leave-active-class="motion-safe:transition motion-safe:duration-300"
        leave-to-class="opacity-0"
      >
        <div v-if="celebration" role="status" class="pointer-events-none fixed inset-x-0 top-20 z-30 mx-auto flex w-fit items-center gap-3 rounded-2xl bg-green-600 px-5 py-3 text-white shadow-lg dark:bg-green-500 dark:text-gray-950">
          <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20" fill="currentColor" class="h-7 w-7 shrink-0 motion-safe:animate-bounce" aria-hidden="true"><path fill-rule="evenodd" d="M10 18a8 8 0 1 0 0-16 8 8 0 0 0 0 16Zm3.857-9.809a.75.75 0 0 0-1.214-.882l-3.483 4.79-1.88-1.88a.75.75 0 1 0-1.06 1.061l2.5 2.5a.75.75 0 0 0 1.137-.089l4-5.5Z" clip-rule="evenodd" /></svg>
          <div>
            <p class="text-base font-bold">{{ celebration.title }}</p>
            <p v-if="celebration.sub" class="text-xs opacity-90">{{ celebration.sub }}</p>
          </div>
        </div>
      </Transition>

      <!-- The lead's thread -->
      <div
        id="today-lead"
        class="min-h-0 min-w-0 flex-1 flex-col lg:flex"
        :class="pane === 'chat' ? 'flex' : 'hidden'"
      >
        <template v-if="showThread">
          <LeadThread v-if="persona" :lead="persona" />
          <p v-else class="m-auto px-6 text-center text-sm text-gray-500 dark:text-gray-400">Add a team lead in team settings to get a daily order.</p>
        </template>
      </div>
    </div>
  </div>
</template>
