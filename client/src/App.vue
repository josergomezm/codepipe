<script setup lang="ts">
import { nextTick, onMounted, onUnmounted } from 'vue'
import { useRouter } from 'vue-router'
import { useSessionsStore } from '@/stores/sessions'
import { useProjectsStore } from '@/stores/projects'
import { useTeamStore } from '@/stores/team'
import { useUiStore } from '@/stores/ui'
import { useLeadStore } from '@/stores/lead'
import { startEvents } from '@/composables/useEvents'
import AppSidebar from '@/components/AppSidebar.vue'
import ActionQuickAddModal from '@/components/ActionQuickAddModal.vue'
import UsageModal from '@/components/UsageModal.vue'
import UndoToast from '@/components/UndoToast.vue'
import LeadFab from '@/components/briefing/LeadFab.vue'

const sessionsStore = useSessionsStore()
const leadStore = useLeadStore()
const projectsStore = useProjectsStore()
const teamStore = useTeamStore()
const ui = useUiStore()
const router = useRouter()

async function openSessionFromId(sessionId: string | null | undefined) {
  if (!sessionId) return
  // Scheduled standups create sessions in the background — refresh the list
  // first so the sidebar and header know about the session being opened.
  if (!sessionsStore.sessions.some((s) => s.id === sessionId)) {
    await sessionsStore.fetchSessions()
  }
  // The lead's thread lives on the lead's page, not in the chat list.
  if (sessionsStore.sessions.find((s) => s.id === sessionId)?.kind === 'lead') {
    await leadStore.fetchStatus()
    if (leadStore.status?.leadPersonaId) {
      router.push(`/team/${leadStore.status.leadPersonaId}`)
      return
    }
  }
  sessionsStore.selectSession(sessionId)
  // A notification tap may land while a workspace page is open.
  if (router.currentRoute.value.name !== 'chat') router.push('/')
}

// Fallback freshness: live change hints (startEvents) cover the common case,
// but a phone PWA can suspend the socket entirely — refetch on return so the
// sidebar, unread dots, and todos recover even if the reconnect is slow.
function onVisibilityChange() {
  if (document.visibilityState === 'visible') {
    sessionsStore.fetchSessions()
    teamStore.fetchTodos()
    teamStore.fetchActions()
    void leadStore.fetchToday()
  }
}

onMounted(async () => {
  // Last-known sidebar first (instant), then the server's. Opening the chat
  // waits only for the session list — never for projects, which also checks
  // dev servers and ports.
  await Promise.all([sessionsStore.hydrateFromCache(), projectsStore.hydrateFromCache()])
  const sessionsReady = sessionsStore.fetchSessions()
  void projectsStore.fetchProjects()
  if (sessionsStore.sessions.length === 0) await sessionsReady

  // Deep-link: opened from a push notification (/?session=<id>).
  const fromUrl = new URLSearchParams(window.location.search).get('session')
  if (fromUrl) {
    openSessionFromId(fromUrl)
    // Clean the URL so a refresh doesn't keep forcing this session.
    window.history.replaceState({}, '', window.location.pathname)
  } else {
    // The app opens on Today. Your last chat comes back quietly the first
    // time you go to the chat page; a workspace URL (/actions…) stays put.
    await router.isReady()
    if (router.currentRoute.value.path === '/') await router.replace('/today')
    if (router.currentRoute.value.name === 'chat') sessionsStore.restoreLastChat()
    else {
      const stop = router.afterEach((to) => {
        if (to.name !== 'chat') return
        stop()
        // After the page you left has handed back the chat it borrowed.
        void nextTick(() => sessionsStore.restoreLastChat())
      })
    }
  }

  // Notification tapped while the app was already open.
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.addEventListener('message', (event) => {
      if (event.data?.type === 'open-session') openSessionFromId(event.data.sessionId)
      else if (event.data?.type === 'open-url' && typeof event.data.url === 'string') router.push(event.data.url)
    })
  }

  document.addEventListener('visibilitychange', onVisibilityChange)
  void leadStore.fetchToday()
  startEvents()
})

onUnmounted(() => {
  document.removeEventListener('visibilitychange', onVisibilityChange)
})
</script>

<template>
  <div class="flex h-screen bg-white text-gray-900 dark:bg-gray-950 dark:text-gray-100">
    <!-- Mobile backdrop -->
    <Transition
      enter-active-class="transition-opacity duration-200"
      enter-from-class="opacity-0"
      enter-to-class="opacity-100"
      leave-active-class="transition-opacity duration-150"
      leave-from-class="opacity-100"
      leave-to-class="opacity-0"
    >
      <div
        v-if="ui.sidebarOpen"
        class="fixed inset-0 z-30 bg-black/40 md:hidden"
        @click="ui.closeSidebar()"
      />
    </Transition>

    <AppSidebar />
    <main class="min-w-0 flex-1 overflow-hidden">
      <router-view />
    </main>
    <ActionQuickAddModal />
    <UsageModal />
    <UndoToast />
    <LeadFab />
  </div>
</template>
