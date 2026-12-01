<script setup lang="ts">
import { computed, ref } from 'vue'
import * as api from '@/api/client'
import type { NudgeStage, Persona } from '@/api/client'
import { useLeadStore } from '@/stores/lead'
import PersonaAvatar from '@/components/PersonaAvatar.vue'

/**
 * The lead's nudges: phone banners on or off, and your image for each
 * stage — on the Today card, the lead button and the phone banner. An image
 * comes from a file, or straight from the phone keyboard: search a GIF in
 * Gboard and send it into a stage's paste box (or copy it, then paste).
 * See docs/today-queue-plan.md, phase 5.
 */
const props = defineProps<{ lead: Persona }>()
const leadStore = useLeadStore()

const STAGES: { stage: NudgeStage; name: string; when: string }[] = [
  { stage: 'calm', name: 'Calm', when: 'With the brief' },
  { stage: 'warn', name: 'Uneasy', when: '3 hours before the cutoff' },
  { stage: 'urgent', name: 'Panicking', when: 'The last hour' },
  { stage: 'late', name: 'Melted', when: 'Past the cutoff' },
]
const ACCEPT = 'image/png,image/jpeg,image/gif,image/webp'

const off = computed(() => !!leadStore.status?.nudges.off)
const busy = ref<NudgeStage | 'off' | null>(null)
const errors = ref<Partial<Record<NudgeStage | 'off', string>>>({})

async function run(key: NudgeStage | 'off', change: () => Promise<api.NudgeSettings>) {
  busy.value = key
  const error = await leadStore.saveNudges(change)
  errors.value = { ...errors.value, [key]: error ?? undefined }
  busy.value = null
}

function upload(stage: NudgeStage, file: File | null | undefined) {
  if (!file) return
  if (!ACCEPT.split(',').includes(file.type)) {
    errors.value = {
      ...errors.value,
      [stage]: file.type.startsWith('video/')
        ? "That's a video — pick the GIF (or a PNG / WebP) instead."
        : 'Use a PNG, JPEG, GIF or WebP image.',
    }
    return
  }
  void run(stage, () => api.uploadNudgeImage(stage, file))
}

function onFile(stage: NudgeStage, e: Event) {
  const input = e.target as HTMLInputElement
  upload(stage, input.files?.[0])
  input.value = ''
}

/**
 * A paste (Ctrl+V, long-press Paste, or a keyboard that pastes what you
 * sent). Nothing lands in the box: pasted web content could make the browser
 * fetch its images from another site.
 */
function onPaste(stage: NudgeStage, e: ClipboardEvent) {
  e.preventDefault()
  const file = [...(e.clipboardData?.items ?? [])].find((i) => i.kind === 'file')?.getAsFile()
  if (file) upload(stage, file)
  else errors.value = { ...errors.value, [stage]: 'That was text — copy an image or GIF, then paste it here.' }
}

/** The switch: back to what's saved if the save failed. */
async function toggleOff(e: Event) {
  const box = e.target as HTMLInputElement
  await run('off', () => api.setNudgesOff(!box.checked))
  box.checked = !off.value
}

function onDrop(stage: NudgeStage, e: DragEvent) {
  e.preventDefault()
  upload(stage, e.dataTransfer?.files[0])
}

/**
 * A keyboard that inserts the image into the box itself (rich content):
 * take it out and upload it. Only local images (blob:/data:) are read —
 * the app never fetches another site.
 */
async function onInput(stage: NudgeStage, e: Event) {
  const box = e.target as HTMLElement
  const img = box.querySelector('img')
  const src = img?.getAttribute('src') ?? ''
  box.replaceChildren()
  if (!img) return
  if (!src.startsWith('blob:') && !src.startsWith('data:')) {
    errors.value = { ...errors.value, [stage]: "Couldn't read that image here — long-press it, Copy, then paste in this box." }
    return
  }
  try {
    const blob = await (await fetch(src)).blob()
    upload(stage, new File([blob], `keyboard.${blob.type.split('/')[1] ?? 'gif'}`, { type: blob.type }))
  } catch {
    errors.value = { ...errors.value, [stage]: "Couldn't read that image — try Copy, then paste." }
  }
}
</script>

<template>
  <div class="flex flex-col gap-4">
    <label class="flex items-center gap-3 rounded-xl border border-gray-200 px-3 py-2.5 dark:border-gray-800">
      <input
        type="checkbox"
        class="h-4 w-4 accent-violet-600 dark:accent-violet-400"
        :checked="!off"
        :disabled="busy === 'off'"
        @change="toggleOff"
      >
      <span class="min-w-0 flex-1">
        <span class="block text-sm font-medium text-gray-800 dark:text-gray-200">Phone nudges</span>
        <span class="block text-xs text-gray-500 dark:text-gray-400">Banners about #1 at 3h left, 1h left and when it's late. The in-app bubble stays either way.</span>
      </span>
    </label>
    <p v-if="errors.off" role="alert" class="-mt-2 text-xs text-red-600 dark:text-red-400">{{ errors.off }}</p>

    <ol class="flex flex-col gap-2">
      <li v-for="s in STAGES" :key="s.stage" class="flex flex-col gap-2 rounded-xl border border-gray-200 p-2.5 dark:border-gray-800">
        <div class="flex items-center gap-3">
          <img v-if="leadStore.stageImage(s.stage)" :src="leadStore.stageImage(s.stage)!" :alt="`${s.name} image`" class="h-14 w-14 shrink-0 rounded-lg object-cover">
          <div v-else class="flex h-14 w-14 shrink-0 items-center justify-center rounded-lg bg-gray-100 dark:bg-gray-800">
            <PersonaAvatar :persona="props.lead" />
          </div>
          <div class="min-w-0 flex-1">
            <p class="text-sm font-semibold text-gray-800 dark:text-gray-200">{{ s.name }}</p>
            <p class="text-xs text-gray-500 dark:text-gray-400">{{ s.when }}</p>
          </div>
          <label class="shrink-0 cursor-pointer rounded-lg border border-gray-200 px-2.5 py-1.5 text-xs font-medium text-gray-700 focus-within:ring-2 focus-within:ring-violet-400 hover:bg-gray-50 dark:border-gray-700 dark:text-gray-300 dark:focus-within:ring-violet-500 dark:hover:bg-gray-800">
            {{ busy === s.stage ? 'Saving…' : leadStore.stageImage(s.stage) ? 'Replace' : 'Choose' }}
            <input type="file" :accept="ACCEPT" class="sr-only" :disabled="busy === s.stage" @change="onFile(s.stage, $event)">
          </label>
          <button
            v-if="leadStore.stageImage(s.stage)"
            class="shrink-0 rounded-lg px-2 py-1.5 text-xs text-gray-500 hover:bg-gray-100 dark:text-gray-400 dark:hover:bg-gray-800"
            :disabled="busy === s.stage"
            :aria-label="`Remove the ${s.name} image`"
            @click="run(s.stage, () => api.removeNudgeImage(s.stage))"
          >Remove</button>
        </div>
        <!-- Paste box: Ctrl+V, a drop, or a GIF sent from the phone keyboard -->
        <div
          contenteditable="true"
          role="textbox"
          :aria-label="`Paste or send a GIF for ${s.name}`"
          :data-placeholder="'Paste or send a GIF from your keyboard'"
          class="paste-box min-h-9 rounded-lg border border-dashed border-gray-300 px-2.5 py-2 text-xs text-gray-500 outline-none focus:border-violet-400 dark:border-gray-700 dark:text-gray-400 dark:focus:border-violet-500"
          @paste="onPaste(s.stage, $event)"
          @drop="onDrop(s.stage, $event)"
          @dragover.prevent
          @input="onInput(s.stage, $event)"
        />
        <p v-if="errors[s.stage]" role="alert" class="text-xs text-red-600 dark:text-red-400">{{ errors[s.stage] }}</p>
      </li>
    </ol>
    <p class="text-xs text-gray-500 dark:text-gray-400">
      Images are cropped square on the lead button and 2:1 on the Today card and the bubble. GIFs move in the app; phone banners show their first frame. Up to 5 MB.
    </p>
  </div>
</template>

<style scoped>
.paste-box:empty::before {
  content: attr(data-placeholder);
}
</style>
