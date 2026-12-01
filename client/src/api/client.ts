// Types matching backend schemas (redefined for frontend — can't import from server)

export type ProviderType = 'kiro' | 'gemini' | 'claude' | 'codex'

/**
 * Display names for providers. The `gemini` id predates Google replacing
 * Gemini CLI with Antigravity (`agy`); it stays as the stored id so existing
 * sessions keep working, but the UI always says Antigravity.
 */
export const PROVIDER_LABELS: Record<ProviderType, string> = {
  kiro: 'Kiro',
  gemini: 'Antigravity',
  claude: 'Claude',
  codex: 'Codex',
}

/**
 * Providers that can be chosen for new chats and personas — those with a
 * server adapter. Codex is planned; add it here once its adapter exists.
 */
export const SELECTABLE_PROVIDERS: ProviderType[] = ['kiro', 'gemini', 'claude']

export function providerLabel(provider: string): string {
  return PROVIDER_LABELS[provider as ProviderType] ?? provider.charAt(0).toUpperCase() + provider.slice(1)
}
export type SessionStatus = 'live' | 'archived'
export type MessageRole = 'user' | 'assistant' | 'system' | 'tool'
export type MessageStatus = 'streaming' | 'complete'

export interface Attachment {
  id: string
  filename: string
  mimeType: string
  size: number
  path: string
}

export interface ChatMessage {
  id: string
  role: MessageRole
  content: string
  timestamp: number
  status: MessageStatus
  metadata?: {
    toolName?: string
    thinkingContent?: string
    credits?: string
    time?: string
    /** Per-reply tokens and cost (Claude Code); `costUsd` is this reply alone. */
    usage?: ReplyUsage
    /** Persona who authored this message (team sessions). */
    personaId?: string
    /**
     * 'deliberation' = raw team output; 'prompt' = machine-built dispatch
     * prompt (both collapse in the UI); 'action' / 'idea' = a card an agent
     * tool posted; 'brief' = the lead's daily brief.
     */
    kind?: 'deliberation' | 'prompt' | 'action' | 'idea' | 'brief'
    action?: ChatActionCard
    idea?: ChatIdeaCard
    brief?: Brief
  }
  attachments?: Attachment[]
}

export interface ProjectDevServer {
  startCommand: string
  port: number
  tailscalePort?: number
  cwd?: string
}

export interface DevServerInfo {
  status: 'running' | 'stopped'
  port: number
  tailscalePort: number
  url: string | null
  tailscaleMapped: boolean
}

export type ServiceStatus = 'running' | 'stopped' | 'error'

export interface ServicePortInfo {
  host: string
  port: number
}

export interface ServiceConfig {
  id: string
  type: string
  label: string
  startCommand: string
  cwd?: string
  /** Stored ports by name (e.g. firebase.json emulator → port). */
  ports?: Record<string, number>
}

/** A repo's ports.json (see server/src/ports-file.ts). */
export interface PortsFile {
  app: Record<string, number>
  emulators: Record<string, number>
}

export interface ServiceState {
  status: ServiceStatus
  pid?: number
  ports: Record<string, ServicePortInfo>
  uiUrl?: string
  logs: string[]
  error?: string
}

export interface ServiceWithState extends ServiceConfig {
  state: ServiceState
}

export interface ProjectStandupConfig {
  enabled: boolean
  /** Local hour of day (0-23) the standup runs. */
  hour: number
}

export interface Project {
  id: string
  name: string
  path: string
  /** CodePipe's own Workspace project (lead thread, items with no product); hidden from project lists. */
  internal?: boolean
  devServer?: ProjectDevServer
  devServerStatus?: DevServerInfo | null
  services?: ServiceConfig[]
  /** The repo's ports.json, when it has one — it owns the project's ports. */
  portsFile?: PortsFile | null
  standup?: ProjectStandupConfig
  /** Launch-setting overrides for sessions in this project (over the global layer). */
  providerSettings?: ProviderSettingsOverrides
}

// --- Provider launch settings (see server/src/provider-settings.ts) ---

export type SettingValue = string | boolean | string[]
export type SettingValues = Record<string, SettingValue>
export type SettingSource = 'default' | 'env' | 'global' | 'project' | 'persona'
export type ProviderSettingsOverrides = Partial<Record<ProviderType, SettingValues>>

export interface SettingOption {
  value: string
  label: string
  caution?: string
}

export interface ProviderSettingSpec {
  key: string
  label: string
  description: string
  type: 'enum' | 'boolean' | 'string' | 'list'
  options?: SettingOption[]
  /** Lists: known entries rendered as toggles; other entries are still allowed. */
  choices?: SettingOption[]
  /** Strings: common values offered in a picker, with a custom escape hatch. */
  suggestions?: SettingOption[]
  default: SettingValue
  env?: string
  caution?: string
  /** Strings: a multi-line editor. */
  multiline?: boolean
}

export interface ProviderSettingsSpec {
  provider: ProviderType
  docsUrl: string
  docsCheckedOn: string
  docsCheckedAgainst: string
  note?: string
  /** Why these settings are not in effect on this server right now, if they aren't. */
  inactive?: string
  settings: ProviderSettingSpec[]
}

export interface ResolvedSettings {
  values: SettingValues
  sources: Record<string, SettingSource>
}

/** One provider as the settings API describes it: schema, global layer, effective values. */
export interface ProviderSettingsInfo {
  spec: ProviderSettingsSpec
  global: SettingValues
  resolved: ResolvedSettings
  args: string[]
}

export type SessionKind = 'chat' | 'team' | 'work' | 'review' | 'lead'

export interface Session {
  id: string
  provider: ProviderType
  projectId: string
  title: string
  createdAt: number
  updatedAt: number
  status: SessionStatus
  messages: ChatMessage[]
  model?: string
  kind?: SessionKind
}

/** How a chat's last turn ended (server: ChatAttentionSchema). */
export interface ChatAttention {
  state: 'waiting_on_you' | 'pending_action' | 'done'
  /** The question it ended on (waiting_on_you). */
  question?: string
}

export interface SessionMeta {
  id: string
  provider: ProviderType
  projectId: string
  title: string
  createdAt: number
  updatedAt: number
  status: SessionStatus
  model?: string
  kind?: SessionKind
  /** Your chats only; absent while you're mid-conversation. */
  attention?: ChatAttention
  /** A prompt waiting in the composer, unsent (opened by the lead). Cleared when you send. */
  draft?: string
}

// --- Team layer (todos, personas, standup) ---

export type TodoStatus = 'inbox' | 'under_review' | 'proposed' | 'approved' | 'done'

export interface TodoProposal {
  summary: string
  approach: string
  effort?: string
  /** The execution-ready prompt the work session runs on. */
  brief?: string
  personaId?: string
}

export interface Todo {
  id: string
  projectId: string
  text: string
  notes?: string
  status: TodoStatus
  proposal?: TodoProposal
  createdAt: number
  updatedAt: number
  /** When the idea reached 'done' (stamped server-side, cleared on reopen). */
  completedAt?: number
  /** The implementation ('work') session spawned for this idea, if any. */
  workSessionId?: string
  /** Independent reviewer takes from the most recent standup review. */
  takes?: TodoTake[]
}

export interface TodoTake {
  personaId: string
  /** The reviewer's single most important point. */
  take: string
  concerns?: string[]
  effort?: string
  createdAt: number
}

/** 'dismissed' = the user declined it (won't do). */
export type ActionItemStatus = 'open' | 'done' | 'dismissed'
export type ActionItemKind = 'decision' | 'task'

/** One answer the team offers for a decision — a one-tap button. */
export interface ActionItemOption {
  label: string
  detail?: string
  recommended?: boolean
}

/** An action item's content as an agent proposed it (no id/status yet). */
export interface ActionDraft {
  text: string
  notes?: string
  kind?: ActionItemKind
  steps?: string[]
  options?: ActionItemOption[]
  blocking?: boolean
  dueDate?: string
}

/** An action-item card in a chat: an item the agent added, or one it suggests. */
export interface ChatActionCard {
  draft: ActionDraft
  /**
   * closed = the agent resolved an existing item; undo reopens it (reopened).
   * updated = the lead changed an existing item (see change); undo → reverted.
   */
  state: 'added' | 'suggested' | 'dismissed' | 'undone' | 'closed' | 'reopened' | 'updated' | 'reverted'
  /** The item the card is about, while it exists. */
  itemId?: string
  /** The item's project when it isn't the chat's own (the lead's cards). */
  projectId?: string
  /** Who raised it (the lead's suggestions). */
  personaId?: string
  /** updated: what changed, in a line. */
  change?: string
  /** updated: the changed fields as they were / as it set them (null = unset), for undo. */
  before?: Record<string, string | number | boolean | null>
  after?: Record<string, string | number | boolean | null>
  /** updated: the progress entry it added. */
  progressId?: string
  /** closed: the answer or what was done. */
  resolution?: string
  /** closed as won't-do. */
  declined?: boolean
}

/** An idea an agent put on the board (undo-able from the chat). */
export interface ChatIdeaCard {
  text: string
  notes?: string
  state: 'added' | 'undone'
  todoId?: string
}

export interface ActionItem {
  id: string
  projectId: string
  text: string
  notes?: string
  /** 'decision' = answer it; 'task' = follow the steps. */
  kind?: ActionItemKind
  /** Step-by-step guide to complete it (task-kind items). */
  steps?: string[]
  /** The answers the team offers (decision items). */
  options?: ActionItemOption[]
  /** False when it's useful to know but blocks nothing. Absent = blocking. */
  blocking?: boolean
  /** Hidden from the list (and the badge) until this time. */
  snoozedUntil?: number
  /** Deadline as a calendar date, YYYY-MM-DD. */
  dueDate?: string
  /** The idea this item gates (a prerequisite of that idea). */
  todoId?: string
  status: ActionItemStatus
  /** The user's answer (or, when dismissed, their reason) — relayed to the team. */
  resolution?: string
  /** Persona who raised it (absent for manually added items). */
  personaId?: string
  /** Progress the lead saw, oldest first. */
  progress?: { id: string; at: number; text: string; sessionId?: string }[]
  /** When it was marked done (kept apart from later edits). */
  resolvedAt?: number
  createdAt: number
  updatedAt: number
}

export interface Persona {
  id: string
  name: string
  role: string
  personality: string
  avatar?: string
  provider: ProviderType
  model?: string
  isLead: boolean
  /** Launch-setting overrides for this persona's sessions (over global and project). */
  providerSettings?: ProviderSettingsOverrides
}

export interface StandupState {
  projectId: string
  lastRunAt?: number
  lastHash?: string
  teamSessionId?: string
}

export interface StandupRunResult {
  ran: boolean
  reason?: string
  sessionId?: string
}

export interface ModelOption {
  id: string
  name?: string
}

export interface ModelState {
  available: ModelOption[]
  current: string | null
}

// --- Helpers ---

async function request<T>(url: string, options?: RequestInit): Promise<T> {
  const res = await fetch(url, options)
  if (!res.ok) {
    const body = await res.json().catch(() => ({ error: res.statusText }))
    throw new Error(body.error ?? res.statusText)
  }
  return res.json() as Promise<T>
}

// --- Sessions ---

export function fetchSessions(): Promise<SessionMeta[]> {
  return request<SessionMeta[]>('/api/sessions')
}

export function fetchSession(id: string): Promise<Session> {
  return request<Session>(`/api/sessions/${id}`)
}

export function createSession(provider: ProviderType, projectId: string): Promise<Session> {
  return request<Session>('/api/sessions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ provider, projectId }),
  })
}

export async function deleteSession(id: string): Promise<void> {
  await request<unknown>(`/api/sessions/${id}`, { method: 'DELETE' })
}

export async function renameSession(id: string, title: string): Promise<void> {
  await request<unknown>(`/api/sessions/${id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ title }),
  })
}

// --- Projects ---

export interface ReservedPort {
  port: number
  type: 'local'
  owner: string
  /** Project whose service holds the port, if any. */
  projectId?: string
}

export interface TailscaleMapping {
  tailscalePort: number
  localPort: number
  owner: string
}

export interface PortRegistry {
  reserved: ReservedPort[]
  tailscaleMappings: TailscaleMapping[]
}

export interface ProjectsResponse {
  projects: Project[]
  tailscaleHostname: string | null
  portRegistry?: PortRegistry
}

export async function fetchProjects(): Promise<ProjectsResponse> {
  return request<ProjectsResponse>('/api/projects')
}

export function createProject(name: string, path: string): Promise<Project> {
  return request<Project>('/api/projects', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, path }),
  })
}

export async function deleteProject(id: string): Promise<void> {
  await request<unknown>(`/api/projects/${id}`, { method: 'DELETE' })
}

export function updateProject(
  id: string,
  data: {
    name?: string
    devServer?: ProjectDevServer | null
    standup?: ProjectStandupConfig | null
    providerSettings?: ProviderSettingsOverrides | null
  },
): Promise<Project> {
  return request<Project>(`/api/projects/${id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  })
}

export function startDevServer(projectId: string): Promise<DevServerInfo> {
  return request<DevServerInfo>(`/api/projects/${projectId}/dev-server/start`, {
    method: 'POST',
  })
}

export function stopDevServer(projectId: string): Promise<{ ok: boolean }> {
  return request<{ ok: boolean }>(`/api/projects/${projectId}/dev-server/stop`, {
    method: 'POST',
  })
}

export interface DetectedDevServer {
  startCommand: string | null
  packageManager: 'npm' | 'bun' | 'pnpm' | 'yarn' | null
  script: string | null
  availableScripts: string[]
  subDir: string | null
  port: number | null
  tailscalePort: number | null
  framework: string | null
}

export function detectDevServer(projectId: string): Promise<DetectedDevServer> {
  return request<DetectedDevServer>(`/api/projects/${projectId}/detect-dev-server`)
}

// --- Services ---

export interface FirebaseDetectionResult {
  found: boolean
  firebaseDir: string | null
  scriptDir: string | null
  scriptName: string | null
  startCommand: string | null
  defaultPorts: Record<string, number>
}

export interface DetectFirebaseResponse {
  detection: FirebaseDetectionResult
  suggested: ServiceConfig | null
}

// --- Uncommitted changes (git) ---

export type ChangeStatus = 'modified' | 'added' | 'deleted' | 'renamed' | 'untracked' | 'conflicted' | 'typechange'

export interface ChangedFile {
  path: string
  oldPath?: string
  status: ChangeStatus
  staged: boolean
  additions: number | null
  deletions: number | null
  binary: boolean
}

export type ChangesResult =
  | { isRepo: false }
  | { isRepo: true; branch: string | null; files: ChangedFile[]; totalFiles: number }

export interface FileDiff {
  path: string
  diff: string
  truncated: boolean
  binary: boolean
}

// --- Diagnostics ---

export interface HealthSample {
  time: string
  uptimeSeconds: number
  rssMb: number
  heapUsedMb: number
  maxLoopDelayMs: number
  liveSessions?: number
  cliProcesses?: number
  acpAgents?: number
  busyTurns?: number
  shells?: number
  [count: string]: number | string | undefined
}

export interface CrashSummary {
  file: string
  time: string
  /** uncaughtException | unhandledRejection | process-exit */
  kind: string
  message: string
  sizeBytes: number
}

export interface RestartRecord {
  time: string
  exitCode: number | null
  signal: string | null
  uptimeSeconds: number
  report: string | null
}

export interface Diagnostics {
  process: { pid: number; node: string; platform: string; startedAt: string; supervised: boolean }
  current: HealthSample
  samples: HealthSample[]
  crashes: CrashSummary[]
  restarts: RestartRecord[]
  recentProblems: string[]
}

// --- Provider launch settings ---

export function fetchProviderSettings(): Promise<{ providers: ProviderSettingsInfo[] }> {
  return request<{ providers: ProviderSettingsInfo[] }>('/api/provider-settings')
}

/** Replace a provider's global layer (only the keys sent stay overridden). */
export function updateProviderSettings(provider: ProviderType, values: SettingValues): Promise<ProviderSettingsInfo> {
  return request<ProviderSettingsInfo>(`/api/provider-settings/${provider}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(values),
  })
}

export function fetchDiagnostics(): Promise<Diagnostics> {
  return request<Diagnostics>('/api/diagnostics')
}

export async function fetchCrashReport(file: string): Promise<string> {
  const res = await fetch(`/api/diagnostics/crashes/${encodeURIComponent(file)}`)
  if (!res.ok) throw new Error(res.statusText)
  return res.text()
}

export function fetchChanges(projectId: string): Promise<ChangesResult> {
  return request<ChangesResult>(`/api/projects/${projectId}/changes`)
}

// --- Provider plan usage (each CLI's /usage) ---

export interface UsageWindow {
  label: string
  /** 0–100; null when the CLI gives no percentage. */
  usedPercent: number | null
  resets?: string
  detail?: string
}

export interface ProviderUsage {
  provider: ProviderType
  status: 'ok' | 'error'
  plan?: string
  windows: UsageWindow[]
  notes: string[]
  error?: string
  checkedAt: number
}

/** `refresh` asks the server to re-run the CLIs instead of serving its cache. */
export function fetchUsage(refresh = false): Promise<{ providers: ProviderUsage[] }> {
  return request<{ providers: ProviderUsage[] }>(`/api/usage${refresh ? '?refresh=1' : ''}`)
}

/** Uncommitted file count per project id (null = not a git repo). */
export function fetchChangeCounts(): Promise<{ counts: Record<string, number | null> }> {
  return request<{ counts: Record<string, number | null> }>('/api/change-counts')
}

export function fetchFileDiff(projectId: string, path: string): Promise<FileDiff> {
  return request<FileDiff>(`/api/projects/${projectId}/changes/diff?path=${encodeURIComponent(path)}`)
}

export function fetchServices(projectId: string): Promise<{ services: ServiceWithState[] }> {
  return request<{ services: ServiceWithState[] }>(`/api/projects/${projectId}/services`)
}

export function addService(projectId: string, config: Omit<ServiceConfig, 'id'> & { id?: string }): Promise<ServiceConfig> {
  return request<ServiceConfig>(`/api/projects/${projectId}/services`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(config),
  })
}

export function updateService(projectId: string, serviceId: string, data: Partial<ServiceConfig>): Promise<ServiceConfig> {
  return request<ServiceConfig>(`/api/projects/${projectId}/services/${serviceId}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  })
}

export async function deleteService(projectId: string, serviceId: string): Promise<void> {
  await request<unknown>(`/api/projects/${projectId}/services/${serviceId}`, { method: 'DELETE' })
}

export function startService(projectId: string, serviceId: string): Promise<ServiceState> {
  return request<ServiceState>(`/api/projects/${projectId}/services/${serviceId}/start`, {
    method: 'POST',
  })
}

export function stopService(projectId: string, serviceId: string): Promise<{ ok: boolean; wasRunning: boolean }> {
  return request<{ ok: boolean; wasRunning: boolean }>(`/api/projects/${projectId}/services/${serviceId}/stop`, {
    method: 'POST',
  })
}

export function getServiceStatus(projectId: string, serviceId: string): Promise<ServiceState> {
  return request<ServiceState>(`/api/projects/${projectId}/services/${serviceId}/status`)
}

export function detectFirebase(projectId: string): Promise<DetectFirebaseResponse> {
  return request<DetectFirebaseResponse>(`/api/projects/${projectId}/services/detect/firebase`)
}

/** The agent prompt that centralizes a project's ports in ports.json. */
export function fetchPortsSetupPrompt(projectId: string): Promise<{ prompt: string }> {
  return request<{ prompt: string }>(`/api/projects/${projectId}/ports-setup`)
}
// --- Todos ---

export function fetchTodos(projectId?: string): Promise<Todo[]> {
  const url = projectId ? `/api/todos?projectId=${encodeURIComponent(projectId)}` : '/api/todos'
  return request<Todo[]>(url)
}

export function createTodo(projectId: string, text: string, notes?: string): Promise<Todo> {
  return request<Todo>('/api/todos', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ projectId, text, ...(notes ? { notes } : {}) }),
  })
}

export function updateTodo(id: string, data: { text?: string; notes?: string; status?: TodoStatus }): Promise<Todo> {
  return request<Todo>(`/api/todos/${id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  })
}

export async function deleteTodo(id: string): Promise<void> {
  await request<unknown>(`/api/todos/${id}`, { method: 'DELETE' })
}

export async function refineTodo(id: string, feedback: string): Promise<StandupRunResult> {
  const res = await fetch(`/api/todos/${id}/refine`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ feedback }),
  })
  if (res.status === 409) return res.json() as Promise<StandupRunResult>
  if (!res.ok) {
    const body = await res.json().catch(() => ({ error: res.statusText }))
    throw new Error(body.error ?? res.statusText)
  }
  return res.json() as Promise<StandupRunResult>
}

export async function implementTodo(id: string): Promise<StandupRunResult> {
  const res = await fetch(`/api/todos/${id}/implement`, { method: 'POST' })
  // 409 = skipped (no proposal / already building) — the body says why.
  if (res.status === 409) return res.json() as Promise<StandupRunResult>
  if (!res.ok) {
    const body = await res.json().catch(() => ({ error: res.statusText }))
    throw new Error(body.error ?? res.statusText)
  }
  return res.json() as Promise<StandupRunResult>
}

// --- Action items ---

export function fetchActionItems(projectId?: string): Promise<ActionItem[]> {
  const url = projectId ? `/api/actions?projectId=${encodeURIComponent(projectId)}` : '/api/actions'
  return request<ActionItem[]>(url)
}

export function createActionItem(
  projectId: string,
  text: string,
  notes?: string,
  /** YYYY-MM-DD */
  dueDate?: string,
): Promise<ActionItem> {
  return request<ActionItem>('/api/actions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ projectId, text, ...(notes ? { notes } : {}), ...(dueDate ? { dueDate } : {}) }),
  })
}

/**
 * Act on a card an agent tool posted: accept or dismiss a suggested action
 * item, undo an added one (or re-add it), reopen one the agent closed, undo
 * an added idea. Returns the card's new state.
 */
export function cardOp<T extends ChatActionCard | ChatIdeaCard>(
  sessionId: string,
  messageId: string,
  op: 'accept' | 'dismiss' | 'undo',
): Promise<T> {
  return request<T>(
    `/api/agent/sessions/${encodeURIComponent(sessionId)}/messages/${encodeURIComponent(messageId)}/card`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ op }),
    },
  )
}

/** Open tasks with deadlines as an importable .ics (stable UIDs — no duplicates on re-import). */
export function actionItemsCalendarUrl(projectId?: string): string {
  return projectId
    ? `/api/actions/calendar.ics?projectId=${encodeURIComponent(projectId)}`
    : '/api/actions/calendar.ics'
}

export function updateActionItem(
  id: string,
  data: {
    text?: string
    notes?: string
    status?: ActionItemStatus
    resolution?: string
    /** null un-snoozes. */
    snoozedUntil?: number | null
    /** YYYY-MM-DD; null clears the deadline. */
    dueDate?: string | null
  },
): Promise<ActionItem> {
  return request<ActionItem>(`/api/actions/${id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  })
}

export async function deleteActionItem(id: string): Promise<void> {
  await request<unknown>(`/api/actions/${id}`, { method: 'DELETE' })
}

// --- Personas ---

export function fetchPersonas(): Promise<Persona[]> {
  return request<Persona[]>('/api/personas')
}

export function createPersona(data: Omit<Persona, 'id' | 'avatar'>): Promise<Persona> {
  return request<Persona>('/api/personas', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  })
}

export function updatePersona(id: string, data: Partial<Omit<Persona, 'id' | 'avatar'>>): Promise<Persona> {
  return request<Persona>(`/api/personas/${id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  })
}

export async function deletePersona(id: string): Promise<void> {
  await request<unknown>(`/api/personas/${id}`, { method: 'DELETE' })
}

export async function uploadPersonaAvatar(id: string, file: File): Promise<Persona> {
  const formData = new FormData()
  formData.append('file', file)
  const res = await fetch(`/api/personas/${id}/avatar`, { method: 'POST', body: formData })
  if (!res.ok) {
    const body = await res.json().catch(() => ({ error: res.statusText }))
    throw new Error(body.error ?? res.statusText)
  }
  return res.json() as Promise<Persona>
}

export function personaAvatarUrl(persona: Persona): string | null {
  return persona.avatar ? `/api/avatars/${persona.avatar}` : null
}

// --- Standup ---

export async function runStandup(projectId: string): Promise<StandupRunResult> {
  const res = await fetch(`/api/standup/${projectId}/run`, { method: 'POST' })
  // 409 = skipped (already running / nothing to do) — the body says why.
  if (res.status === 409) return res.json() as Promise<StandupRunResult>
  if (!res.ok) {
    const body = await res.json().catch(() => ({ error: res.statusText }))
    throw new Error(body.error ?? res.statusText)
  }
  return res.json() as Promise<StandupRunResult>
}

export function fetchStandupState(projectId: string): Promise<StandupState> {
  return request<StandupState>(`/api/standup/${projectId}`)
}

// --- Browse (filesystem directory picker) ---

export interface BrowseResult {
  current: string
  parent: string | null
  entries: { name: string; type: 'directory' }[]
}

export function browsePath(path?: string): Promise<BrowseResult> {
  const url = path ? `/api/browse?path=${encodeURIComponent(path)}` : '/api/browse'
  return request<BrowseResult>(url)
}

// --- Upload ---

export async function uploadFile(file: File): Promise<Attachment> {
  const formData = new FormData()
  formData.append('file', file)

  const res = await fetch('/api/upload', {
    method: 'POST',
    body: formData,
  })
  if (!res.ok) {
    const body = await res.json().catch(() => ({ error: res.statusText }))
    throw new Error(body.error ?? res.statusText)
  }
  return res.json() as Promise<Attachment>
}

// --- Project files (Files tab) ---

export type FileKind = 'video' | 'image' | 'audio' | 'pdf' | 'markdown' | 'text' | 'other'

export interface FileEntry {
  name: string
  /** Project-relative, forward slashes. */
  path: string
  type: 'dir' | 'file'
  kind?: FileKind
  size?: number
  mtime: number
}

export interface DirListing {
  path: string
  entries: FileEntry[]
}

export interface MediaIndex {
  files: FileEntry[]
  total: number
  truncated: boolean
}

export function fetchDir(projectId: string, path: string): Promise<DirListing> {
  return request<DirListing>(`/api/projects/${projectId}/files?path=${encodeURIComponent(path)}`)
}

export function fetchMedia(projectId: string, kinds: FileKind[] = []): Promise<MediaIndex> {
  const q = kinds.length ? `?kind=${kinds.join(',')}` : ''
  return request<MediaIndex>(`/api/projects/${projectId}/files/media${q}`)
}

/** Same-origin URL for a project file (Range-capable; `download` forces a save). */
export function rawFileUrl(projectId: string, path: string, opts: { download?: boolean; v?: number } = {}): string {
  let url = `/api/projects/${projectId}/files/raw?path=${encodeURIComponent(path)}`
  if (opts.v) url += `&v=${Math.round(opts.v)}`
  if (opts.download) url += '&download=1'
  return url
}

export interface ReplyUsage {
  costUsd: number
  sessionCostUsd?: number
  cliTotalUsd?: number
  cliCumulativeTokens?: number
  inputTokens: number
  cacheReadTokens: number
  cacheWriteTokens: number
  outputTokens: number
}

/** `listable: false` = nothing to pick from (can't enumerate, not installed) — use free text. */
export interface ProviderModels {
  listable: boolean
  models: ModelOption[]
}

/** A provider's model list for pickers outside a live session (cached server-side). */
export function fetchProviderModels(provider: ProviderType): Promise<ProviderModels> {
  return request<ProviderModels>(`/api/provider-settings/${provider}/models`)
}

// --- Lead assistant ---

/** Most items a Focus list holds (server: MAX_FOCUS_ITEMS). */
export const MAX_FOCUS_ITEMS = 5

/** One of your priorities, in order (server: FocusItemSchema). */
export interface FocusItem {
  id: string
  label: string
  /** The project it maps to, so activity can be compared with it. */
  projectId?: string
}

/** When the daily brief runs on its own (local time). */
export interface BriefSchedule {
  enabled: boolean
  hour: number
  weekdaysOnly: boolean
  /** When today's #1 is due (local hour); absent = 18. */
  cutoffHour?: number
}

export interface LeadStatus {
  leadPersonaId: string | null
  sessionId: string | null
  workspaceProjectId: string
  focus: FocusItem[]
  memo: string | null
  lastBriefAt: number | null
  schedule: BriefSchedule
  /** A brief is being written right now. */
  briefRunning: boolean
  /** Phone nudges, and your image per stage (file names; see nudgeImageUrl). */
  nudges: NudgeSettings
}

/** The nudge stages: the countdown's tones (calm is the brief itself). */
export type NudgeStage = 'calm' | 'warn' | 'urgent' | 'late'

export interface NudgeSettings {
  off: boolean
  images: Partial<Record<NudgeStage, string>>
}

export function nudgeImageUrl(file: string): string {
  return `/api/lead/nudge-images/${file}`
}

/** Phone nudges on or off. */
export function setNudgesOff(off: boolean): Promise<NudgeSettings> {
  return request<NudgeSettings>('/api/lead/nudges', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ off }),
  })
}

/** Your image for a stage (replaces the last). */
export function uploadNudgeImage(stage: NudgeStage, file: File): Promise<NudgeSettings> {
  const body = new FormData()
  body.append('file', file)
  return request<NudgeSettings>(`/api/lead/nudges/images/${stage}`, { method: 'POST', body })
}

/** Back to the lead's avatar for a stage. */
export function removeNudgeImage(stage: NudgeStage): Promise<NudgeSettings> {
  return request<NudgeSettings>(`/api/lead/nudges/images/${stage}`, { method: 'DELETE' })
}

/** "Brief me now": started (it lands in the lead's thread) or why not. */
export function runBrief(): Promise<{ ran: boolean; reason?: string; sessionId?: string }> {
  return request('/api/lead/brief', { method: 'POST' })
}

export function saveBriefSchedule(schedule: BriefSchedule): Promise<{ schedule: BriefSchedule }> {
  return request<{ schedule: BriefSchedule }>('/api/lead/schedule', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ schedule }),
  })
}

/** Today's order as it stands (server: TodayView in lead/today.ts). */
export interface TodayView {
  /** The day the order was set for (null before the first brief). */
  date: string | null
  setAt: number | null
  /** From an earlier day: what was left open. */
  carried: boolean
  open: TodayEntry[]
  cleared: TodayEntry[]
  skipped: { text: string; reason: string; at: number }[]
  /** When today's #1 is due (null on a day off). */
  cutoffAt: number | null
  /** Working days in a row with #1 cleared by its cutoff; `today`: already earned today. */
  streak: { count: number; best: number; today: boolean }
  /** The last brief's verdicts on stalled items still open (shown on their cards). */
  stalled: StalledVerdict[]
}

/** The lead's verdict on an item that hasn't moved for several briefs. */
export interface StalledVerdict {
  itemId: string
  briefDays: number
  suggestion: 'push' | 'snooze' | 'unblock' | 'drop'
  why: string
}

/** What each verdict asks of you, as the cards say it. */
export const STALLED_LABEL: Record<StalledVerdict['suggestion'], string> = { push: 'Do it', snooze: 'Snooze it', unblock: 'Unblock it', drop: 'Drop it' }

export function fetchToday(): Promise<TodayView> {
  return request<TodayView>('/api/lead/today')
}

/** Reorder today's open entries (every one, by item or chat id); `moved` + `reason`: what you moved down, and why. */
export function reorderToday(order: string[], moved?: string, reason?: string): Promise<TodayView> {
  return request<TodayView>('/api/lead/today/order', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ order, ...(moved ? { moved, reason } : {}) }),
  })
}

/** A chat on today's order is done (an item is resolved on its own card instead). */
export function markTodayChatDone(sessionId: string): Promise<TodayView> {
  return request<TodayView>('/api/lead/today/done', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ sessionId }),
  })
}

/** Say something to the lead without opening its thread; the reply lands there. */
export function messageLead(text: string): Promise<{ sessionId: string }> {
  return request<{ sessionId: string }>('/api/lead/message', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text }),
  })
}

export function fetchLeadStatus(): Promise<LeadStatus> {
  return request<LeadStatus>('/api/lead')
}

export function saveFocus(focus: FocusItem[]): Promise<{ focus: FocusItem[] }> {
  return request<{ focus: FocusItem[] }>('/api/lead/focus', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ focus }),
  })
}

/** One thing to do today: an action item or a chat (server: TodayEntrySchema). */
export interface TodayEntry { text: string; why: string; sessionId?: string; itemId?: string }

/** The lead's daily brief (server: BriefSchema). */
export interface Brief {
  at: number
  since: number
  headline: string
  /** Today's order, #1 first (briefs from before it have top3 instead). */
  order?: TodayEntry[]
  top3?: TodayEntry[]
  /** Items quiet for several briefs, with the lead's verdict. */
  stalled?: (StalledVerdict & { text: string; projectName: string })[]
  /** Items the lead updated in this run — its 'updated' cards, each undoable. */
  updates?: { messageId: string; itemId: string; text: string; change: string }[]
  waiting: { sessionId: string; title: string; projectName: string; question: string }[]
  focusCheck: {
    verdict: 'on_plan' | 'shifted' | 'mixed'
    note: string
    question?: string
    suggestions: { kind: 'add' | 'drop'; label: string; projectId?: string; focusItemId?: string; why: string }[]
  }
  done: { text: string; projectName?: string }[]
  cleanUp: { itemId: string; text: string; projectName: string; ageDays: number; suggestion: 'close' | 'snooze'; why: string }[]
  activity: { projectId: string; projectName: string; mine24: number; mine7: number }[]
}

/** What the lead reads (GET /api/lead/digest) — the parts the Sources sheet shows. */
export interface LeadDigest {
  chats: {
    sessionId: string
    projectId: string
    projectName: string
    title: string
    lastActivityAt: number
    mine24: number
    mine7: number
    firstRequest: string
    lastTurns: { you: string; reply: string; at: number }[]
    attention: ChatAttention | null
  }[]
  openActions: { id: string }[]
  ideas: { proposed: { id: string }[]; inboxCount: number }
}

export function fetchLeadDigest(): Promise<LeadDigest> {
  return request<LeadDigest>('/api/lead/digest')
}
