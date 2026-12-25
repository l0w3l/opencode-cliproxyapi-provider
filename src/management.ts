import { errorMessage, requestSignal } from "./catalog.js"

const ACCOUNT_OBSERVATION_STALE_MS = 15 * 60 * 1000

export type ManagementAccountState =
  | "ok"
  | "limited"
  | "cooldown"
  | "needs_auth"
  | "disabled"
  | "error"

export type ManagementQuotaMetric = {
  readonly key: string
  readonly label: string
  readonly value: number
  readonly unit?: string
  readonly format?: string
  readonly currency?: string
}

export type ManagementQuotaWindow = {
  readonly group?: string
  readonly window?: string
  readonly label: string
  readonly remainingFraction: number
  readonly resetAt?: number
  readonly description?: string
}

export type ManagementAccount = {
  readonly id: string
  readonly name: string
  readonly provider: string
  readonly email?: string
  readonly plan?: string
  readonly state: ManagementAccountState
  readonly status?: string
  readonly statusMessage?: string
  readonly disabled: boolean
  readonly unavailable: boolean
  readonly requiresSignIn: boolean
  readonly renewalState?: string
  readonly recoveryStage?: string
  readonly nextRetryAt?: number
  readonly lastRefreshAt?: number
  readonly windows: readonly ManagementQuotaWindow[]
  readonly summary: readonly ManagementQuotaMetric[]
  readonly quotaAvailable: boolean
  readonly quotaError?: string
  readonly quotaObservedAt?: number
}

export type ManagementPoolWindow = {
  readonly group?: string
  readonly window?: string
  readonly label: string
  readonly remainingFraction: number
  readonly accounts: number
  readonly resetAt?: number
  readonly fullResetAt?: number
}

export type ManagementPool = {
  readonly provider: string
  readonly total: number
  readonly active: number
  readonly states: Readonly<Partial<Record<ManagementAccountState, number>>>
  readonly windows: readonly ManagementPoolWindow[]
  readonly summary: readonly ManagementQuotaMetric[]
}

export type ManagementSnapshot = {
  readonly managementBaseURL: string
  readonly apiVersion: "v8" | "v0"
  readonly fetchedAt: number
  readonly observedAt?: number
  readonly accounts: readonly ManagementAccount[]
  readonly pools: readonly ManagementPool[]
}

export type ManagementSidebarTone = "muted" | "base" | "warning" | "error"

export type ManagementSidebarLine = {
  readonly text: string
  readonly tone: ManagementSidebarTone
}

export type ManagementSidebarWindow = {
  readonly label: string
  readonly remainingFraction: number
  readonly resetAt?: number
}

export type ManagementSidebarPool = {
  readonly provider: string
  readonly active: number
  readonly total: number
  readonly stateDetails?: string
  readonly windows: readonly ManagementSidebarWindow[]
  readonly summary: readonly ManagementQuotaMetric[]
}

export type ManagementSidebarData = {
  readonly fetchedAt: number
  readonly pools: readonly ManagementSidebarPool[]
}

export type ManagementFetchInput = {
  /** CLIProxyAPI server root, with or without /v1, /v8/management or /v0/management. */
  readonly managementBaseURL: string
  readonly apiKey: string
  readonly timeoutMs: number
  readonly signal?: AbortSignal
  readonly fetcher?: typeof fetch
  readonly now?: () => number
}

export class ManagementRequestError extends Error {
  readonly status?: number
  readonly url?: string

  constructor(message: string, input: { readonly status?: number; readonly url?: string } = {}) {
    super(message)
    this.name = "ManagementRequestError"
    if (input.status !== undefined) this.status = input.status
    if (input.url !== undefined) this.url = input.url
  }
}

type ApiVersion = "v8" | "v0"

type PendingCredential = {
  readonly id: string
  readonly provider: string
  readonly name: string
  readonly email?: string
  readonly planHint?: string
  readonly status?: string
  readonly statusMessage?: string
  readonly disabled: boolean
  readonly unavailable: boolean
  readonly requiresSignIn: boolean
  readonly renewalState?: string
  readonly recoveryStage?: string
  readonly nextRetryAt?: number
  readonly lastRefreshAt?: number
  readonly supportsQuota: boolean
  readonly quotaPluginId?: string
  readonly codexAccountId?: string
  readonly passiveQuota?: ParsedQuota
  readonly passiveObservedAt?: number
}

type ParsedQuota = {
  readonly subscription?: {
    readonly plan?: string
    readonly tierName?: string
    readonly tierId?: string
  }
  readonly windows: readonly ManagementQuotaWindow[]
  readonly summary: readonly ManagementQuotaMetric[]
}

type CredentialFetchResult = {
  readonly apiVersion: ApiVersion
  readonly payload: unknown
}

type QuotaResult = {
  readonly quota?: ParsedQuota
  readonly error?: string
  readonly observedAt?: number
}

type CodexObservation = {
  readonly quota: ParsedQuota
  readonly observedAt?: number
}

export function deriveManagementBaseURL(baseURL: string, override?: string): string {
  const raw = override?.trim() || baseURL.trim()
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    throw new Error(`Invalid CLIProxyAPI management URL: ${raw}`)
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error(`CLIProxyAPI management URL must use http or https: ${raw}`)
  }
  url.hash = ""
  url.search = ""
  let pathname = url.pathname.replace(/\/+$/, "")
  for (const suffix of ["/v1", "/v8/management", "/v0/management"]) {
    if (pathname.endsWith(suffix)) {
      pathname = pathname.slice(0, -suffix.length)
      break
    }
  }
  url.pathname = pathname === "" ? "/" : pathname
  return url.toString().replace(/\/$/, "")
}

export async function fetchManagementSnapshot(input: ManagementFetchInput): Promise<ManagementSnapshot> {
  const root = deriveManagementBaseURL(input.managementBaseURL)
  const now = input.now ?? Date.now
  const fetchedAt = now()
  const context: RequestContext = {
    root,
    apiKey: input.apiKey,
    timeoutMs: input.timeoutMs,
    signal: input.signal,
    fetcher: input.fetcher,
    now: fetchedAt,
  }

  const credentials = await fetchCredentials(context)
  const parsed = parseCredentialsPayload(credentials.payload)
  const pending = parsed.records
    .map((record) => parseCredential(record, fetchedAt))
    .filter((credential): credential is PendingCredential => credential !== undefined)

  const quotaResults = await mapWithConcurrency(pending, 4, async (credential) => {
    const result = await fetchQuotaForCredential(context, credential, credentials.apiVersion)
    return { credential, result }
  })

  const accounts = quotaResults.map(({ credential, result }) => {
    const quota = result.quota
    const windows = quota?.windows ?? []
    const plan =
      quota?.subscription?.plan ??
      quota?.subscription?.tierName ??
      credential.planHint
    const state = classifyAccountState(credential, windows)
    return {
      id: credential.id,
      name: credential.name,
      provider: credential.provider,
      ...(credential.email ? { email: credential.email } : {}),
      ...(plan ? { plan } : {}),
      state,
      ...(credential.status ? { status: credential.status } : {}),
      ...(credential.statusMessage ? { statusMessage: credential.statusMessage } : {}),
      disabled: credential.disabled,
      unavailable: credential.unavailable,
      requiresSignIn: credential.requiresSignIn,
      ...(credential.renewalState ? { renewalState: credential.renewalState } : {}),
      ...(credential.recoveryStage ? { recoveryStage: credential.recoveryStage } : {}),
      ...(credential.nextRetryAt !== undefined ? { nextRetryAt: credential.nextRetryAt } : {}),
      ...(credential.lastRefreshAt !== undefined ? { lastRefreshAt: credential.lastRefreshAt } : {}),
      windows,
      summary: quota?.summary ?? [],
      quotaAvailable: windows.length > 0,
      ...(result.error ? { quotaError: result.error } : {}),
      ...(result.observedAt !== undefined ? { quotaObservedAt: result.observedAt } : {}),
    } satisfies ManagementAccount
  })

  return {
    managementBaseURL: root,
    apiVersion: credentials.apiVersion,
    fetchedAt,
    ...(parsed.observedAt !== undefined ? { observedAt: parsed.observedAt } : {}),
    accounts,
    pools: aggregatePools(accounts),
  }
}

export function formatManagementSnapshot(
  snapshot: ManagementSnapshot,
  options: { readonly now?: number } = {},
): string {
  const now = options.now ?? Date.now()
  if (snapshot.accounts.length === 0) return "No CLIProxyAPI accounts found."
  const lines = [formatAccountSummary(snapshot)]
  if (snapshot.pools.length > 0) {
    lines.push("", "Pool limits", ...formatPoolSections(snapshot.pools, now))
  }
  lines.push("", "Accounts", ...formatAccountBlocks(snapshot.accounts, now))
  return lines.join("\n")
}

export function formatManagementOverview(
  snapshot: ManagementSnapshot,
  options: { readonly now?: number } = {},
): string {
  const now = options.now ?? Date.now()
  if (snapshot.accounts.length === 0) return "No CLIProxyAPI accounts found."
  const lines = [formatAccountSummary(snapshot)]
  if (snapshot.pools.length > 0) {
    lines.push("", ...formatPoolSections(snapshot.pools, now))
  }
  return lines.join("\n")
}

export function formatManagementDetails(
  snapshot: ManagementSnapshot,
  options: { readonly now?: number } = {},
): string {
  const now = options.now ?? Date.now()
  if (snapshot.accounts.length === 0) return "No CLIProxyAPI accounts found."
  return [formatAccountSummary(snapshot), "", ...formatAccountBlocks(snapshot.accounts, now)].join("\n")
}

export function buildManagementSidebarData(snapshot: ManagementSnapshot): ManagementSidebarData {
  return {
    fetchedAt: snapshot.fetchedAt,
    pools: snapshot.pools.map((pool) => {
      const stateDetails = formatStateCounts(pool.states, true)
      return {
        provider: providerLabel(pool.provider),
        active: pool.active,
        total: pool.total,
        ...(stateDetails ? { stateDetails } : {}),
        windows: pool.windows.map((window) => ({
          label: window.label,
          remainingFraction: window.remainingFraction,
          ...(window.resetAt !== undefined ? { resetAt: window.resetAt } : {}),
        })),
        summary: pool.summary,
      }
    }),
  }
}

export function renderManagementSidebarLines(
  data: ManagementSidebarData,
  options: { readonly now?: number } = {},
): ManagementSidebarLine[] {
  const now = options.now ?? Date.now()
  const lines: ManagementSidebarLine[] = []
  for (const pool of data.pools) {
    if (pool.stateDetails) {
      lines.push({
        text: `${pool.provider} · ${pool.active}/${pool.total} active (${pool.stateDetails})`,
        tone: pool.active === 0 ? "error" : "warning",
      })
    }
    if (pool.windows.length === 0) {
      const metrics = pool.summary.filter(
        (metric) =>
          metric.key !== "tracked_requests" &&
          metric.label.trim().toLowerCase() !== "tracked requests",
      )
      if (metrics.length > 0) {
        for (const metric of metrics) {
          lines.push({
            text: `${pool.provider}: ${formatSidebarMetric(metric)}`,
            tone: "muted",
          })
        }
      } else {
        lines.push({ text: `${pool.provider}: quota unavailable`, tone: "muted" })
      }
      continue
    }
    for (const window of pool.windows) {
      const resetPassed = window.resetAt !== undefined && now >= window.resetAt
      const parts = [`${window.label}: ${formatPercent(window.remainingFraction)} left`]
      if (window.resetAt !== undefined) {
        parts.push(resetPassed ? "resetting now" : formatResetShort(window.resetAt, now))
      }
      lines.push({
        text: parts.join(" · "),
        tone:
          window.remainingFraction <= 0
            ? "error"
            : window.remainingFraction < 0.15
              ? "warning"
              : "muted",
      })
    }
  }
  return lines
}

export function formatManagementSidebarLines(
  snapshot: ManagementSnapshot,
  options: { readonly now?: number } = {},
): ManagementSidebarLine[] {
  return renderManagementSidebarLines(buildManagementSidebarData(snapshot), options)
}

export function managementSnapshotHasDueReset(
  snapshot: ManagementSnapshot,
  now = Date.now(),
): boolean {
  return snapshot.accounts.some((account) =>
    account.windows.some((window) => window.resetAt !== undefined && window.resetAt <= now),
  )
}

function formatAccountSummary(snapshot: ManagementSnapshot): string {
  const active = snapshot.accounts.filter((account) => account.state === "ok").length
  const accountStates = countStates(snapshot.accounts)
  const stateDetails = formatStateCounts(accountStates, true)
  return `Accounts: ${snapshot.accounts.length} total, ${active} active${stateDetails ? ` (${stateDetails})` : ""}`
}

function formatPoolSections(pools: readonly ManagementPool[], now: number): string[] {
  const lines: string[] = []
  pools.forEach((pool, poolIndex) => {
    if (poolIndex > 0) lines.push("")
    const provider = providerLabel(pool.provider)
    const details = formatStateCounts(pool.states, true)
    lines.push(`${provider} · ${pool.active}/${pool.total} active${details ? ` (${details})` : ""}`)
    if (pool.windows.length === 0) {
      if (pool.summary.length > 0) {
        for (const metric of pool.summary) {
          lines.push(`  ${metric.label}: ${formatMetric(metric)}`)
        }
      } else {
        lines.push("  quota unavailable")
      }
      return
    }
    const labels = pool.windows.map((window) => displayWindowLabel(window, pool.provider))
    const width = Math.max(...labels.map((label) => label.length))
    pool.windows.forEach((window, index) => {
      const label = labels[index] ?? window.label
      const parts = [`${formatPercent(window.remainingFraction).padStart(3)} left`]
      if (window.resetAt !== undefined) parts.push(formatReset(window.resetAt, now))
      const suffix = window.accounts > 1 ? ` (${window.accounts} accounts)` : ""
      lines.push(`  ${label.padEnd(width)}  ${parts.join(" · ")}${suffix}`)
    })
  })
  return lines
}

function formatAccountBlocks(accounts: readonly ManagementAccount[], now: number): string[] {
  const lines: string[] = []
  const accountNumbers = new Map<string, number>()
  accounts.forEach((account, accountIndex) => {
    if (accountIndex > 0) lines.push("")
    const accountNumber = (accountNumbers.get(account.provider) ?? 0) + 1
    accountNumbers.set(account.provider, accountNumber)
    const provider = providerLabel(account.provider)
    lines.push(account.name ? `${provider} #${accountNumber} · ${account.name}` : `${provider} #${accountNumber}`)

    let state = stateLabel(account.state)
    if (account.state === "cooldown" && account.nextRetryAt !== undefined) {
      state += ` · retry in ${formatDuration(account.nextRetryAt - now)}`
    }
    const meta = [providerLabel(account.provider), account.plan, state].filter(Boolean).join(" · ")
    lines.push(`  ${meta}`)
    if (
      account.quotaObservedAt !== undefined &&
      account.quotaAvailable &&
      now - account.quotaObservedAt > ACCOUNT_OBSERVATION_STALE_MS
    ) {
      lines.push(`  observed ${formatDuration(now - account.quotaObservedAt)} ago (stale)`)
    }
    if (account.statusMessage && account.state !== "ok") {
      const detail = statusDetail(account.statusMessage)
      if (detail) lines.push(`  ${detail}`)
    }

    if (account.windows.length > 0) {
      const labels = account.windows.map((window) => displayWindowLabel(window, account.provider))
      const width = Math.max(...labels.map((label) => label.length))
      account.windows.forEach((window, index) => {
        const label = labels[index] ?? window.label
        const parts = [`${formatPercent(window.remainingFraction).padStart(3)} left`]
        if (window.resetAt !== undefined) parts.push(formatReset(window.resetAt, now))
        lines.push(`  ${label.padEnd(width)}  ${parts.join(" · ")}`)
      })
    }

    if (account.quotaError) {
      lines.push(`  quota unavailable: ${compact(account.quotaError)}`)
    } else if (!account.quotaAvailable && account.state === "ok" && account.summary.length === 0) {
      lines.push("  quota unavailable")
    }
    for (const metric of account.summary) {
      lines.push(`  ${metric.label}: ${formatMetric(metric)}`)
    }
  })
  return lines
}

export function formatManagementError(error: unknown): string {
  if (error instanceof ManagementRequestError) {
    if (error.status === 401 || error.status === 403) {
      return "CLIProxyAPI Management API authentication failed (HTTP 401/403). Check managementApiKey or CLIPROXY_MANAGEMENT_API_KEY."
    }
    if (error.status === 429) {
      return "CLIProxyAPI Management API rate limit reached (HTTP 429). Try again later."
    }
    return error.message
  }
  return `CLIProxyAPI limits request failed: ${errorMessage(error)}`
}

export function maskEmail(value: string): string {
  const trimmed = value.trim()
  const at = trimmed.indexOf("@")
  if (at <= 0) return trimmed.length <= 2 ? "***" : `${trimmed.slice(0, 1)}***`
  const local = trimmed.slice(0, at)
  return `${local.slice(0, Math.min(2, local.length))}***${trimmed.slice(at)}`
}

type RequestContext = {
  readonly root: string
  readonly apiKey: string
  readonly timeoutMs: number
  readonly signal?: AbortSignal
  readonly fetcher?: typeof fetch
  readonly now: number
}

async function fetchCredentials(context: RequestContext): Promise<CredentialFetchResult> {
  try {
    const payload = await requestJSON({
      ...context,
      url: `${context.root}/v8/management/credentials`,
      headers: managementHeaders(context.apiKey),
    })
    return { apiVersion: "v8", payload }
  } catch (error) {
    if (!(error instanceof ManagementRequestError) || (error.status !== 404 && error.status !== 405)) {
      throw error
    }
    try {
      const payload = await requestJSON({
        ...context,
        url: `${context.root}/v0/management/auth-files`,
        headers: managementHeaders(context.apiKey),
      })
      return { apiVersion: "v0", payload }
    } catch (fallbackError) {
      if (fallbackError instanceof ManagementRequestError && fallbackError.status === 404) {
        throw new ManagementRequestError(
          "CLIProxyAPI Management API is disabled or unavailable (HTTP 404). Configure management.secret-key in CLIProxyAPI to enable it.",
          { status: 404, url: fallbackError.url },
        )
      }
      throw fallbackError
    }
  }
}

async function fetchQuotaForCredential(
  context: RequestContext,
  credential: PendingCredential,
  apiVersion: ApiVersion,
): Promise<QuotaResult> {
  if (credential.disabled || credential.requiresSignIn) return {}

  let result: QuotaResult = {}
  if (credential.supportsQuota || credential.quotaPluginId) {
    result = await fetchPluginQuota(context, credential, apiVersion)
  }

  if (credential.provider === "codex" && (result.quota?.windows.length ?? 0) === 0) {
    if ((credential.passiveQuota?.windows.length ?? 0) > 0) {
      return {
        quota: credential.passiveQuota,
        ...(credential.passiveObservedAt !== undefined
          ? { observedAt: credential.passiveObservedAt }
          : {}),
      }
    }
    const fallback = await fetchCodexQuota(context, credential, apiVersion)
    if ((fallback.quota?.windows.length ?? 0) > 0) return fallback
    if (!result.error && fallback.error) return fallback
  }
  return result
}

async function fetchPluginQuota(
  context: RequestContext,
  credential: PendingCredential,
  apiVersion: ApiVersion,
): Promise<QuotaResult> {
  try {
    if (apiVersion === "v8" && credential.quotaPluginId) {
      try {
        const payload = await requestJSON({
          ...context,
          url: `${context.root}/v8/management/plugins/${encodeURIComponent(credential.quotaPluginId)}/quota?auth_index=${encodeURIComponent(credential.id)}`,
          headers: managementHeaders(context.apiKey),
        })
        return { quota: parseQuota(payload) }
      } catch (error) {
        if (
          !credential.supportsQuota ||
          !(error instanceof ManagementRequestError) ||
          (error.status !== 404 && error.status !== 405)
        ) {
          return { error: errorMessage(error) }
        }
      }
    }

    if (credential.supportsQuota) {
      const payload = await requestJSON({
        ...context,
        url: `${context.root}/v0/management/quota/fetch`,
        method: "POST",
        headers: managementHeaders(context.apiKey, true),
        body: JSON.stringify({
          auth_index: credential.id,
          provider: credential.provider,
        }),
      })
      return { quota: parseQuota(payload) }
    }
    return {}
  } catch (error) {
    return { error: errorMessage(error) }
  }
}

const CODEX_USAGE_URL = "https://chatgpt.com/backend-api/wham/usage"
const CODEX_USER_AGENT =
  "codex-tui/0.149.1 (Mac OS 26.5.2; arm64) iTerm.app/3.6.11 (codex-tui; 0.149.1)"

async function fetchCodexQuota(
  context: RequestContext,
  credential: PendingCredential,
  apiVersion: ApiVersion,
): Promise<QuotaResult> {
  try {
    const url =
      apiVersion === "v8"
        ? `${context.root}/v8/management/requests/api-call`
        : `${context.root}/v0/management/api-call`
    const headers: Record<string, string> = {
      Authorization: "Bearer $TOKEN$",
      "Content-Type": "application/json",
      "User-Agent": CODEX_USER_AGENT,
    }
    if (credential.codexAccountId) {
      headers["Chatgpt-Account-Id"] = credential.codexAccountId
    }
    const response = await requestJSON({
      ...context,
      url,
      method: "POST",
      headers: managementHeaders(context.apiKey, true),
      body: JSON.stringify({
        auth_index: credential.id,
        method: "GET",
        url: CODEX_USAGE_URL,
        header: headers,
      }),
    })
    if (!isRecord(response)) {
      return { error: "CLIProxyAPI Codex usage request returned a non-object response" }
    }
    const status = finiteNumber(response.status_code ?? response.statusCode)
    const rawBody = response.body
    const bodyText =
      typeof rawBody === "string"
        ? rawBody
        : rawBody !== undefined
          ? JSON.stringify(rawBody)
          : ""
    if (status !== undefined && (status < 200 || status >= 300)) {
      return { error: codexStatusError(status, bodyText) }
    }
    let payload: unknown = rawBody
    if (typeof rawBody === "string") {
      try {
        payload = JSON.parse(rawBody)
      } catch {
        return { error: "CLIProxyAPI Codex usage response contained invalid JSON" }
      }
    }
    const quota = parseCodexQuota(payload, context.now)
    if (quota.windows.length === 0) {
      return { error: "Codex usage response contained no quota windows" }
    }
    return { quota }
  } catch (error) {
    return { error: errorMessage(error) }
  }
}

function parseCodexQuota(payload: unknown, now: number): ParsedQuota {
  if (!isRecord(payload)) return { windows: [], summary: [] }
  const windows: ManagementQuotaWindow[] = []

  const addLimit = (
    rawLimit: unknown,
    group: string,
    primaryFallback: string,
    secondaryFallback: string,
  ) => {
    if (!isRecord(rawLimit)) return
    const limitReached =
      rawLimit.limit_reached === true ||
      rawLimit.limitReached === true ||
      rawLimit.allowed === false
    addCodexWindow(
      windows,
      rawLimit.primary_window ?? rawLimit.primaryWindow,
      group,
      primaryFallback,
      limitReached,
      now,
    )
    addCodexWindow(
      windows,
      rawLimit.secondary_window ?? rawLimit.secondaryWindow,
      group,
      secondaryFallback,
      limitReached,
      now,
    )
  }

  addLimit(payload.rate_limit ?? payload.rateLimit, "Codex", "5h", "weekly")
  addLimit(payload.code_review_rate_limit ?? payload.codeReviewRateLimit, "Codex review", "5h", "weekly")

  const additional = Array.isArray(payload.additional_rate_limits)
    ? payload.additional_rate_limits
    : Array.isArray(payload.additionalRateLimits)
      ? payload.additionalRateLimits
      : []
  for (const rawAdditional of additional) {
    if (!isRecord(rawAdditional)) continue
    const name =
      stringValue(rawAdditional.limit_name) ??
      stringValue(rawAdditional.limitName) ??
      stringValue(rawAdditional.metered_feature) ??
      stringValue(rawAdditional.meteredFeature) ??
      "Codex extra"
    addLimit(
      rawAdditional.rate_limit ?? rawAdditional.rateLimit,
      name,
      "5h",
      "weekly",
    )
  }

  const rawPlan = stringValue(payload.plan_type) ?? stringValue(payload.planType)
  const plan = rawPlan ? formatCodexPlan(rawPlan) : undefined
  const subscription = plan ? { plan } : undefined

  const summary: ManagementQuotaMetric[] = []
  if (isRecord(payload.credits)) {
    const balance = numberLike(payload.credits.balance)
    const hasCredits =
      booleanLike(payload.credits.has_credits) ?? booleanLike(payload.credits.hasCredits)
    if (balance !== undefined && hasCredits !== false) {
      summary.push({ key: "credits", label: "Credits", value: balance })
    }
  }

  return {
    ...(subscription ? { subscription } : {}),
    windows,
    summary,
  }
}

function addCodexWindow(
  windows: ManagementQuotaWindow[],
  rawWindow: unknown,
  group: string,
  fallbackLabel: string,
  limitReached: boolean,
  now: number,
): void {
  if (!isRecord(rawWindow)) return
  const used = numberLike(rawWindow.used_percent ?? rawWindow.usedPercent)
  if (used === undefined && !limitReached) return
  const usedPercent = Math.min(100, Math.max(0, used ?? (limitReached ? 100 : 0)))
  const seconds = numberLike(
    rawWindow.limit_window_seconds ?? rawWindow.limitWindowSeconds,
  )
  const window = codexWindowLabel(seconds, fallbackLabel)
  let resetAt = parseResetTimestamp(rawWindow.reset_at ?? rawWindow.resetAt)
  if (resetAt === undefined) {
    const resetAfter = numberLike(
      rawWindow.reset_after_seconds ?? rawWindow.resetAfterSeconds,
    )
    if (resetAfter !== undefined && resetAfter > 0) {
      resetAt = now + resetAfter * 1000
    }
  }
  const label = `${group} · ${window}`
  windows.push({
    group,
    window,
    label,
    remainingFraction: Math.min(1, Math.max(0, 1 - usedPercent / 100)),
    ...(resetAt !== undefined ? { resetAt } : {}),
  })
}

function codexWindowLabel(seconds: number | undefined, fallback: string): string {
  if (seconds === undefined || seconds <= 0) return fallback
  if (seconds === 18000) return "5h"
  if (seconds === 604800) return "weekly"
  if (seconds >= 28 * 86400 && seconds <= 31 * 86400) return "monthly"
  const hours = seconds / 3600
  return Number.isInteger(hours) ? `${hours}h` : fallback
}

function codexStatusError(status: number, body: string): string {
  let detail = body.trim()
  try {
    const parsed = JSON.parse(detail) as unknown
    if (isRecord(parsed)) {
      const error = parsed.error
      if (isRecord(error) && typeof error.message === "string") {
        detail = error.message
      } else if (typeof error === "string") {
        detail = error
      } else if (typeof parsed.message === "string") {
        detail = parsed.message
      }
    }
  } catch {
    // Use the raw body as the detail.
  }
  detail = compact(detail).slice(0, 200)
  return `Codex usage request failed with HTTP ${status}${detail ? `: ${detail}` : ""}`
}

function formatCodexPlan(value: string): string {
  return value
    .split(/[\s_-]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1).toLowerCase())
    .join(" ")
}

function parseResetTimestamp(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value) && value > 0) {
    return Math.floor(value < 1e12 ? value * 1000 : value)
  }
  const text = stringValue(value)
  if (!text) return undefined
  if (/^\d+(?:\.\d+)?$/.test(text)) {
    const numeric = Number(text)
    if (Number.isFinite(numeric) && numeric > 0) {
      return Math.floor(numeric < 1e12 ? numeric * 1000 : numeric)
    }
  }
  const parsed = Date.parse(text)
  return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined
}

function numberLike(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value)) return value
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value.trim())
    if (Number.isFinite(parsed)) return parsed
  }
  return undefined
}

function booleanLike(value: unknown): boolean | undefined {
  if (typeof value === "boolean") return value
  if (typeof value === "string") return parseSignalBool(value)
  return undefined
}

async function requestJSON(input: {
  readonly url: string
  readonly method?: string
  readonly headers: HeadersInit
  readonly body?: string
  readonly timeoutMs: number
  readonly signal?: AbortSignal
  readonly fetcher?: typeof fetch
}): Promise<unknown> {
  const timeout = requestSignal(input.timeoutMs, input.signal)
  try {
    const response = await (input.fetcher ?? fetch)(input.url, {
      method: input.method ?? "GET",
      headers: input.headers,
      ...(input.body !== undefined ? { body: input.body } : {}),
      signal: timeout.signal,
    })
    if (!response.ok) {
      let detail = ""
      try {
        detail = (await response.text()).trim().slice(0, 300)
      } catch {
        // Ignore an unreadable error body.
      }
      throw new ManagementRequestError(
        `CLIProxyAPI management request failed with HTTP ${response.status}${detail ? `: ${detail}` : ""}`,
        { status: response.status, url: input.url },
      )
    }
    try {
      return await response.json()
    } catch (error) {
      throw new ManagementRequestError(
        `CLIProxyAPI management API returned invalid JSON: ${errorMessage(error)}`,
        { url: input.url },
      )
    }
  } catch (error) {
    if (error instanceof ManagementRequestError) throw error
    throw new ManagementRequestError(
      `CLIProxyAPI management request failed: ${errorMessage(error)}`,
      { url: input.url },
    )
  } finally {
    timeout.dispose()
  }
}

function managementHeaders(apiKey: string, json = false): HeadersInit {
  const headers = new Headers({
    Accept: "application/json",
    Authorization: `Bearer ${apiKey}`,
  })
  if (json) headers.set("Content-Type", "application/json")
  return headers
}

function parseCredentialsPayload(payload: unknown): {
  readonly records: readonly Record<string, unknown>[]
  readonly observedAt?: number
} {
  if (Array.isArray(payload)) {
    return { records: payload.filter(isRecord) }
  }
  if (!isRecord(payload)) {
    throw new ManagementRequestError("CLIProxyAPI Management API returned a non-object credentials response")
  }
  let records: Record<string, unknown>[] | undefined
  for (const key of ["files", "credentials", "data"]) {
    if (Array.isArray(payload[key])) {
      records = payload[key].filter(isRecord)
      break
    }
  }
  if (!records) {
    throw new ManagementRequestError("CLIProxyAPI Management API response is missing the credentials list")
  }
  const observedAt = parseTimestamp(payload.observed_at)
  return {
    records,
    ...(observedAt !== undefined ? { observedAt } : {}),
  }
}

function parseCredential(
  record: Record<string, unknown>,
  now: number,
): PendingCredential | undefined {
  const id = stringValue(record.auth_index) ?? stringValue(record.id) ?? stringValue(record.name)
  if (!id) return undefined

  const provider = stringValue(record.provider) ?? stringValue(record.type) ?? "unknown"
  const codexObservation =
    provider.toLowerCase() === "codex" ? parseCodexObservation(record, now) : undefined
  const rawEmail = stringValue(record.email)
  const email = rawEmail ? maskEmails(rawEmail) : undefined
  const rawLabel = stringValue(record.label)
  const safeLabel = rawLabel ? maskEmails(rawLabel) : undefined
  const rawAccount = stringValue(record.account)
  const safeAccount = rawAccount ? maskEmails(rawAccount) : undefined
  const name = safeLabel ?? email ?? stringValue(record.name) ?? safeAccount ?? id
  const status = stringValue(record.status)
  const disabled = record.disabled === true || status?.toLowerCase() === "disabled"
  const unavailable = record.unavailable === true
  const renewalState = stringValue(record.renewal_state)
  const recoveryStage = stringValue(record.recovery_stage)
  const requiresSignIn =
    record.requires_sign_in === true ||
    renewalState === "sign_in_required" ||
    renewalState === "expired_sign_in_required" ||
    recoveryStage === "sign_in_required"
  const supportsQuota = record.supports_quota === true || isRecord(record.quota_probe)
  const quotaPluginId = stringValue(record.quota_plugin_id)
  const idToken = isRecord(record.id_token) ? record.id_token : undefined
  const codexAccountId = stringValue(idToken?.chatgpt_account_id)
  const idTokenPlan = stringValue(idToken?.plan_type)
  const planHint =
    stringValue(record.rate_limit_tier) ??
    stringValue(record.organization_type) ??
    (idTokenPlan ? formatCodexPlan(idTokenPlan) : undefined)
  const nextRetryAt = parseTimestamp(record.next_retry_after)
  const lastRefreshAt = parseTimestamp(record.last_refresh)

  return {
    id,
    provider,
    name,
    ...(email ? { email } : {}),
    ...(planHint ? { planHint } : {}),
    ...(status ? { status } : {}),
    ...(stringValue(record.status_message)
      ? { statusMessage: stringValue(record.status_message) }
      : {}),
    disabled,
    unavailable,
    requiresSignIn,
    ...(renewalState ? { renewalState } : {}),
    ...(recoveryStage ? { recoveryStage } : {}),
    ...(nextRetryAt !== undefined ? { nextRetryAt } : {}),
    ...(lastRefreshAt !== undefined ? { lastRefreshAt } : {}),
    supportsQuota,
    ...(quotaPluginId ? { quotaPluginId } : {}),
    ...(codexAccountId ? { codexAccountId } : {}),
    ...(codexObservation?.quota ? { passiveQuota: codexObservation.quota } : {}),
    ...(codexObservation?.observedAt !== undefined
      ? { passiveObservedAt: codexObservation.observedAt }
      : {}),
  }
}

function parseCodexObservation(
  record: Record<string, unknown>,
  now: number,
): CodexObservation | undefined {
  const candidates: CodexObservation[] = []
  if (isRecord(record.quota)) {
    const parsed = parseCodexSignalsObservation(record.quota, now)
    if (parsed) candidates.push(parsed)
  }
  if (isRecord(record.model_quotas)) {
    for (const value of Object.values(record.model_quotas)) {
      if (!isRecord(value)) continue
      const parsed = parseCodexSignalsObservation(value, now)
      if (parsed) candidates.push(parsed)
    }
  }
  if (candidates.length === 0) return undefined
  candidates.sort((left, right) => (right.observedAt ?? 0) - (left.observedAt ?? 0))
  return candidates[0]
}

function parseCodexSignalsObservation(
  raw: Record<string, unknown>,
  now: number,
): CodexObservation | undefined {
  if (!isRecord(raw.signals)) return undefined
  const observedAt = parseTimestamp(raw.observed_at)
  const signals = new Map<string, string>()
  for (const [key, value] of Object.entries(raw.signals)) {
    if (typeof value === "string" && value.trim() !== "") {
      signals.set(key.trim().toLowerCase(), value.trim())
    } else if (typeof value === "number" || typeof value === "boolean") {
      signals.set(key.trim().toLowerCase(), String(value))
    }
  }

  const windows: ManagementQuotaWindow[] = []
  const addWindow = (name: "primary" | "secondary", fallbackLabel: string) => {
    const used = numberLike(signals.get(`x-codex-${name}-used-percent`))
    const minutes = numberLike(signals.get(`x-codex-${name}-window-minutes`))
    if (used === undefined || minutes === undefined || minutes <= 0) return
    let resetAt = parseResetTimestamp(signals.get(`x-codex-${name}-reset-at`))
    if (resetAt === undefined) {
      const resetAfter = numberLike(signals.get(`x-codex-${name}-reset-after-seconds`))
      if (resetAfter !== undefined && resetAfter >= 0) {
        resetAt = (observedAt ?? now) + resetAfter * 1000
      }
    }
    const resetPassed = resetAt !== undefined && resetAt <= now
    const usedPercent = Math.min(100, Math.max(0, used))
    const window = codexWindowLabel(minutes * 60, fallbackLabel)
    windows.push({
      group: "Codex",
      window,
      label: `Codex · ${window}`,
      remainingFraction: resetPassed ? 1 : Math.min(1, Math.max(0, 1 - usedPercent / 100)),
      ...(resetAt !== undefined && !resetPassed ? { resetAt } : {}),
    })
  }
  addWindow("primary", "5h")
  addWindow("secondary", "weekly")
  if (windows.length === 0) return undefined

  const rawPlan = signals.get("x-codex-plan-type")
  const plan = rawPlan ? formatCodexPlan(rawPlan) : undefined
  const subscription = plan ? { plan } : undefined

  const summary: ManagementQuotaMetric[] = []
  const hasCredits = parseSignalBool(signals.get("x-codex-credits-has-credits"))
  const balance = numberLike(signals.get("x-codex-credits-balance"))
  if (balance !== undefined && hasCredits !== false) {
    summary.push({ key: "credits", label: "Credits", value: balance })
  }

  return {
    quota: {
      ...(subscription ? { subscription } : {}),
      windows,
      summary,
    },
    ...(observedAt !== undefined ? { observedAt } : {}),
  }
}

function parseSignalBool(value: string | undefined): boolean | undefined {
  if (value === undefined) return undefined
  const normalized = value.trim().toLowerCase()
  if (normalized === "true" || normalized === "1") return true
  if (normalized === "false" || normalized === "0") return false
  return undefined
}

function parseQuota(payload: unknown): ParsedQuota {
  if (!isRecord(payload)) return { windows: [], summary: [] }
  const subscriptionRaw = isRecord(payload.subscription) ? payload.subscription : undefined
  const plan = stringValue(subscriptionRaw?.plan)
  const tierName = stringValue(subscriptionRaw?.tierName) ?? stringValue(subscriptionRaw?.tier_name)
  const tierId = stringValue(subscriptionRaw?.tierId) ?? stringValue(subscriptionRaw?.tier_id)
  const subscription =
    plan || tierName || tierId
      ? {
          ...(plan ? { plan } : {}),
          ...(tierName ? { tierName } : {}),
          ...(tierId ? { tierId } : {}),
        }
      : undefined

  const windows: ManagementQuotaWindow[] = []
  if (Array.isArray(payload.groups)) {
    for (const rawGroup of payload.groups) {
      if (!isRecord(rawGroup)) continue
      const group =
        stringValue(rawGroup.displayName) ?? stringValue(rawGroup.display_name)
      if (!Array.isArray(rawGroup.buckets)) continue
      for (const rawBucket of rawGroup.buckets) {
        if (!isRecord(rawBucket)) continue
        const fraction = finiteNumber(
          rawBucket.remainingFraction ?? rawBucket.remaining_fraction,
        )
        if (fraction === undefined) continue
        const remainingFraction = Math.min(1, Math.max(0, fraction))
        const window = stringValue(rawBucket.window)
        const description = stringValue(rawBucket.description)
        const resetAt = parseTimestamp(rawBucket.resetTime ?? rawBucket.reset_time)
        const label =
          [group, window].filter(Boolean).join(" · ") || description || "limit"
        windows.push({
          ...(group ? { group } : {}),
          ...(window ? { window } : {}),
          label,
          remainingFraction,
          ...(resetAt !== undefined ? { resetAt } : {}),
          ...(description ? { description } : {}),
        })
      }
    }
  }

  const summary: ManagementQuotaMetric[] = []
  if (Array.isArray(payload.summary)) {
    for (const rawMetric of payload.summary) {
      if (!isRecord(rawMetric)) continue
      const key = stringValue(rawMetric.key)
      const label = stringValue(rawMetric.label)
      const value = finiteNumber(rawMetric.value)
      if (!key || !label || value === undefined) continue
      const unit = stringValue(rawMetric.unit)
      const format = stringValue(rawMetric.format)
      const currency = stringValue(rawMetric.currency)
      summary.push({
        key,
        label,
        value,
        ...(unit ? { unit } : {}),
        ...(format ? { format } : {}),
        ...(currency ? { currency } : {}),
      })
    }
  }

  return {
    ...(subscription ? { subscription } : {}),
    windows,
    summary,
  }
}

function classifyAccountState(
  credential: PendingCredential,
  windows: readonly ManagementQuotaWindow[],
): ManagementAccountState {
  if (credential.disabled) return "disabled"
  const message = credential.statusMessage?.toLowerCase() ?? ""
  if (
    credential.requiresSignIn ||
    /sign.?in|unauthor|invalid.?grant|token expired/.test(message)
  ) {
    return "needs_auth"
  }
  const quotaExhausted = windows.some((window) => window.remainingFraction <= 0.0001)
  const quotaMessage = /quota|rate.?limit|usage.?limit|limit.*(?:reach|exceed|exhaust)|too many requests|\b429\b/.test(message)
  if (quotaExhausted || quotaMessage) return "limited"
  if (credential.unavailable || credential.status?.toLowerCase() === "error") {
    return credential.nextRetryAt !== undefined ? "cooldown" : "error"
  }
  return "ok"
}

function aggregatePools(accounts: readonly ManagementAccount[]): ManagementPool[] {
  const byProvider = new Map<string, ManagementAccount[]>()
  for (const account of accounts) {
    const list = byProvider.get(account.provider)
    if (list) list.push(account)
    else byProvider.set(account.provider, [account])
  }

  const pools: ManagementPool[] = []
  for (const [provider, list] of byProvider) {
    const states: Partial<Record<ManagementAccountState, number>> = {}
    for (const account of list) {
      states[account.state] = (states[account.state] ?? 0) + 1
    }

    type WindowAccumulator = {
      group?: string
      window?: string
      label: string
      sum: number
      accounts: number
      resetAt?: number
      fullResetAt?: number
    }
    const windows = new Map<string, WindowAccumulator>()
    for (const account of list) {
      for (const window of account.windows) {
        const key = `${window.group ?? ""}\u0000${window.window ?? ""}`
        let aggregate = windows.get(key)
        if (!aggregate) {
          aggregate = {
            ...(window.group ? { group: window.group } : {}),
            ...(window.window ? { window: window.window } : {}),
            label: window.label,
            sum: 0,
            accounts: 0,
          }
          windows.set(key, aggregate)
        }
        aggregate.sum += window.remainingFraction
        aggregate.accounts += 1
        if (window.remainingFraction < 0.999 && window.resetAt !== undefined) {
          if (aggregate.resetAt === undefined || window.resetAt < aggregate.resetAt) {
            aggregate.resetAt = window.resetAt
          }
          if (aggregate.fullResetAt === undefined || window.resetAt > aggregate.fullResetAt) {
            aggregate.fullResetAt = window.resetAt
          }
        }
      }
    }

    const summary = new Map<string, ManagementQuotaMetric>()
    for (const account of list) {
      for (const metric of account.summary) {
        const key = metric.key || metric.label
        const existing = summary.get(key)
        if (existing) {
          summary.set(key, { ...existing, value: existing.value + metric.value })
        } else {
          summary.set(key, { ...metric })
        }
      }
    }

    pools.push({
      provider,
      total: list.length,
      active: states.ok ?? 0,
      states,
      windows: [...windows.values()].map((aggregate) => ({
        ...(aggregate.group ? { group: aggregate.group } : {}),
        ...(aggregate.window ? { window: aggregate.window } : {}),
        label: aggregate.label,
        remainingFraction:
          aggregate.accounts > 0 ? aggregate.sum / aggregate.accounts : 0,
        accounts: aggregate.accounts,
        ...(aggregate.resetAt !== undefined ? { resetAt: aggregate.resetAt } : {}),
        ...(aggregate.fullResetAt !== undefined
          ? { fullResetAt: aggregate.fullResetAt }
          : {}),
      })),
      summary: [...summary.values()],
    })
  }
  return pools
}

function countStates(
  accounts: readonly ManagementAccount[],
): Partial<Record<ManagementAccountState, number>> {
  const states: Partial<Record<ManagementAccountState, number>> = {}
  for (const account of accounts) {
    states[account.state] = (states[account.state] ?? 0) + 1
  }
  return states
}

function formatStateCounts(
  states: Partial<Record<ManagementAccountState, number>>,
  excludeOk: boolean,
): string {
  const order: ManagementAccountState[] = [
    "ok",
    "limited",
    "cooldown",
    "needs_auth",
    "disabled",
    "error",
  ]
  return order
    .filter((state) => !excludeOk || state !== "ok")
    .flatMap((state) => {
      const count = states[state] ?? 0
      if (count === 0) return []
      return `${count} ${stateLabel(state)}`
    })
    .join(", ")
}

function stateLabel(state: ManagementAccountState): string {
  switch (state) {
    case "ok":
      return "active"
    case "limited":
      return "limit reached"
    case "cooldown":
      return "cooldown"
    case "needs_auth":
      return "needs sign in"
    case "disabled":
      return "disabled"
    case "error":
      return "error"
  }
}

function displayWindowLabel(
  window: Pick<ManagementQuotaWindow, "group" | "window" | "label">,
  provider: string,
): string {
  if (window.window && (!window.group || sameName(window.group, provider))) return window.window
  return window.label
}

function providerLabel(provider: string): string {
  const trimmed = provider.trim()
  if (trimmed === "") return "Unknown"
  const lower = trimmed.toLowerCase()
  const known: Record<string, string> = {
    codex: "Codex",
    qwen: "Qwen",
    claude: "Claude",
    gemini: "Gemini",
    copilot: "Copilot",
  }
  return known[lower] ?? `${trimmed.charAt(0).toUpperCase()}${trimmed.slice(1)}`
}

function sameName(left: string, right: string): boolean {
  return left.trim().toLowerCase() === right.trim().toLowerCase()
}

function formatPercent(fraction: number): string {
  return `${Math.round(fraction * 100)}%`
}

function formatReset(resetAt: number, now: number): string {
  const remaining = resetAt - now
  if (remaining <= 0) return "resetting now"
  return `resets in ${formatDuration(remaining)}`
}

function formatResetShort(resetAt: number, now: number): string {
  const remaining = resetAt - now
  return remaining <= 0 ? "now" : formatDuration(remaining)
}

function formatDuration(ms: number): string {
  const totalSeconds = Math.max(0, Math.ceil(ms / 1000))
  if (totalSeconds < 60) return `${totalSeconds}s`
  const totalMinutes = Math.floor(totalSeconds / 60)
  const days = Math.floor(totalMinutes / 1440)
  const hours = Math.floor((totalMinutes % 1440) / 60)
  const minutes = totalMinutes % 60
  if (days > 0) return hours > 0 ? `${days}d ${hours}h` : `${days}d`
  if (hours > 0) return minutes > 0 ? `${hours}h ${minutes}m` : `${hours}h`
  return `${minutes}m`
}

function formatMetric(metric: ManagementQuotaMetric): string {
  if (metric.format === "currency" && metric.currency) {
    return `${metric.value.toLocaleString("en-US", {
      minimumFractionDigits: 0,
      maximumFractionDigits: 2,
    })} ${metric.currency}`
  }
  const value = metric.value.toLocaleString("en-US", { maximumFractionDigits: 2 })
  return metric.unit ? `${value} ${metric.unit}` : value
}

function formatSidebarMetric(metric: ManagementQuotaMetric): string {
  const label = metric.label.toLowerCase()
  const value =
    metric.format === "currency" && metric.currency
      ? `${compactNumber(metric.value)} ${metric.currency}`
      : [compactNumber(metric.value), metric.unit].filter(Boolean).join(" ")
  return `${label} ${value}`
}

function compactNumber(value: number): string {
  const abs = Math.abs(value)
  if (abs >= 1_000_000_000) return `${trimCompact(value / 1_000_000_000)}B`
  if (abs >= 1_000_000) return `${trimCompact(value / 1_000_000)}M`
  if (abs >= 100_000) return `${trimCompact(value / 1_000)}K`
  return value.toLocaleString("en-US", { maximumFractionDigits: 2 })
}

function trimCompact(value: number): string {
  return value.toFixed(1).replace(/\.0$/, "")
}

function maskEmails(value: string): string {
  return value.replace(
    /[A-Za-z0-9._%+*-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g,
    (match) => maskEmail(match),
  )
}

function statusDetail(value: string): string {
  let text = value.trim()
  if (text.startsWith("{")) {
    try {
      const parsed = JSON.parse(text) as unknown
      if (isRecord(parsed)) {
        const error = parsed.error
        if (isRecord(error) && typeof error.message === "string") {
          text = error.message
        } else if (typeof error === "string") {
          text = error
        } else if (typeof parsed.message === "string") {
          text = parsed.message
        }
      }
    } catch {
      // Keep the original text when it is not valid JSON.
    }
  }
  return compact(text)
}

function compact(value: string): string {
  const normalized = value.replace(/\s+/g, " ").trim()
  return normalized.length > 180 ? `${normalized.slice(0, 177)}...` : normalized
}

function parseTimestamp(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value) && value > 0) {
    return Math.floor(value < 1e12 ? value * 1000 : value)
  }
  const text = stringValue(value)
  if (!text) return undefined
  const parsed = Date.parse(text)
  return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined
}

function stringValue(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() !== "" ? value.trim() : undefined
}

function finiteNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

async function mapWithConcurrency<T, R>(
  items: readonly T[],
  limit: number,
  mapper: (item: T) => Promise<R>,
): Promise<R[]> {
  const results: R[] = new Array(items.length)
  let next = 0
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (true) {
      const index = next
      next += 1
      const item = items[index]
      if (item === undefined) return
      results[index] = await mapper(item)
    }
  })
  await Promise.all(workers)
  return results
}
