export type CatalogModel = {
  readonly id: string
  readonly ownedBy?: string
}

export type CodexModel = {
  readonly id: string
  readonly name?: string
  readonly context?: number
  readonly output?: number
  readonly inputModalities?: readonly string[]
  readonly thinkingSupported?: boolean
  readonly reasoningLevels?: readonly string[]
  readonly defaultReasoningLevel?: string
  readonly multiAgentReasoningEffort?: string
}

export class CatalogRequestError extends Error {
  readonly status?: number
  readonly url?: string

  constructor(message: string, input: { status?: number; url?: string } = {}) {
    super(message)
    this.name = "CatalogRequestError"
    if (input.status !== undefined) this.status = input.status
    if (input.url !== undefined) this.url = input.url
  }
}

export function normalizeBaseURL(value: string): string {
  const url = new URL(value)
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error(`CLIProxyAPI baseURL must use http or https: ${value}`)
  }
  url.hash = ""
  url.search = ""
  const pathname = url.pathname.replace(/\/+$/, "")
  url.pathname = pathname.endsWith("/v1") ? pathname : `${pathname}/v1`
  return url.toString().replace(/\/$/, "")
}

export function parseCatalog(input: unknown): CatalogModel[] {
  if (!isRecord(input)) {
    throw new CatalogRequestError("CLIProxyAPI returned a non-object model catalog")
  }
  if (!Array.isArray(input.data)) {
    throw new CatalogRequestError("CLIProxyAPI model catalog is missing the data array")
  }

  const unique = new Map<string, CatalogModel>()
  for (const item of input.data) {
    if (!isRecord(item)) continue
    if (typeof item.id !== "string") continue
    const id = item.id.trim()
    if (id === "" || unique.has(id)) continue
    unique.set(id, {
      id,
      ...(typeof item.owned_by === "string" && item.owned_by.trim() !== ""
        ? { ownedBy: item.owned_by.trim() }
        : {}),
    })
  }

  if (unique.size === 0) {
    throw new CatalogRequestError("CLIProxyAPI returned no usable models")
  }
  return [...unique.values()]
}

export async function discoverModels(input: {
  readonly baseURL: string
  readonly apiKey?: string
  readonly timeoutMs: number
  readonly signal?: AbortSignal
  readonly fetcher?: typeof fetch
}): Promise<CatalogModel[]> {
  const url = `${input.baseURL}/models`
  const timeout = requestSignal(input.timeoutMs, input.signal)

  try {
    const response = await (input.fetcher ?? fetch)(url, {
      headers: requestHeaders(input.apiKey),
      signal: timeout.signal,
    })
    if (!response.ok) throw await responseError("model discovery", url, response)
    let payload: unknown
    try {
      payload = await response.json()
    } catch (error) {
      throw new CatalogRequestError(
        `CLIProxyAPI model discovery returned invalid JSON: ${errorMessage(error)}`,
        { url },
      )
    }
    return parseCatalog(payload)
  } catch (error) {
    if (error instanceof CatalogRequestError) throw error
    throw new CatalogRequestError(
      `CLIProxyAPI model discovery request failed: ${errorMessage(error)}`,
      { url },
    )
  } finally {
    timeout.dispose()
  }
}

export function parseCodexCatalog(input: unknown): Map<string, CodexModel> {
  if (!isRecord(input) || !Array.isArray(input.models)) {
    throw new CatalogRequestError("CLIProxyAPI Codex model catalog is missing the models array")
  }

  const models = new Map<string, CodexModel>()
  for (const raw of input.models) {
    if (!isRecord(raw)) continue
    const id =
      typeof raw.slug === "string" && raw.slug.trim() !== ""
        ? raw.slug.trim()
        : typeof raw.id === "string" && raw.id.trim() !== ""
          ? raw.id.trim()
          : undefined
    if (!id || models.has(id)) continue

    const levels = Array.isArray(raw.supported_reasoning_levels)
      ? raw.supported_reasoning_levels.flatMap((level) => {
          if (typeof level === "string") {
            const effort = level.trim()
            return effort === "" || effort.toLowerCase() === "unsupported" ? [] : [effort]
          }
          if (!isRecord(level)) return []
          const effort = typeof level.effort === "string" ? level.effort.trim() : ""
          return effort === "" || effort.toLowerCase() === "unsupported" ? [] : [effort]
        })
      : undefined

    const inputModalities = Array.isArray(raw.input_modalities)
      ? raw.input_modalities
          .filter((item): item is string => typeof item === "string")
          .map((item) => item.trim())
          .filter(Boolean)
      : undefined

    const displayName = stringValue(raw.display_name)
    const context = positiveInt(raw.context_window) ?? positiveInt(raw.max_context_window)
    const output = positiveInt(raw.max_tokens) ?? positiveInt(raw.max_output_tokens)

    models.set(id, {
      id,
      ...(displayName ? { name: displayName } : {}),
      ...(context !== undefined ? { context } : {}),
      ...(output !== undefined ? { output } : {}),
      ...(inputModalities && inputModalities.length > 0 ? { inputModalities } : {}),
      ...(typeof raw.thinking_supported === "boolean" ? { thinkingSupported: raw.thinking_supported } : {}),
      ...(levels ? { reasoningLevels: uniqueStrings(levels) } : {}),
      ...(stringValue(raw.default_reasoning_level)
        ? { defaultReasoningLevel: stringValue(raw.default_reasoning_level) }
        : {}),
      ...(stringValue(raw.multi_agent_reasoning_effort)
        ? { multiAgentReasoningEffort: stringValue(raw.multi_agent_reasoning_effort) }
        : {}),
    })
  }
  return models
}

export async function discoverCodexCatalog(input: {
  readonly baseURL: string
  readonly apiKey?: string
  readonly clientVersion: string
  readonly timeoutMs: number
  readonly signal?: AbortSignal
  readonly fetcher?: typeof fetch
}): Promise<Map<string, CodexModel>> {
  const url = `${input.baseURL}/models?client_version=${encodeURIComponent(input.clientVersion)}`
  const timeout = requestSignal(input.timeoutMs, input.signal)

  try {
    const response = await (input.fetcher ?? fetch)(url, {
      headers: requestHeaders(input.apiKey),
      signal: timeout.signal,
    })
    if (!response.ok) throw await responseError("model catalog", url, response)
    let payload: unknown
    try {
      payload = await response.json()
    } catch (error) {
      throw new CatalogRequestError(
        `CLIProxyAPI model catalog returned invalid JSON: ${errorMessage(error)}`,
        { url },
      )
    }
    return parseCodexCatalog(payload)
  } catch (error) {
    if (error instanceof CatalogRequestError) throw error
    throw new CatalogRequestError(
      `CLIProxyAPI model catalog request failed: ${errorMessage(error)}`,
      { url },
    )
  } finally {
    timeout.dispose()
  }
}

export function requestHeaders(apiKey?: string): HeadersInit {
  const headers = new Headers({ Accept: "application/json" })
  if (apiKey) headers.set("Authorization", `Bearer ${apiKey}`)
  return headers
}

export function requestSignal(timeoutMs: number, outer?: AbortSignal) {
  const controller = new AbortController()
  const timer = setTimeout(() => {
    controller.abort(new DOMException(`Request timed out after ${timeoutMs}ms`, "TimeoutError"))
  }, timeoutMs)
  const onAbort = () => controller.abort(outer?.reason)
  if (outer) {
    if (outer.aborted) controller.abort(outer.reason)
    else outer.addEventListener("abort", onAbort, { once: true })
  }
  return {
    signal: controller.signal as AbortSignal,
    dispose() {
      clearTimeout(timer)
      outer?.removeEventListener("abort", onAbort)
    },
  }
}

async function responseError(kind: string, url: string, response: Response) {
  let detail = ""
  try {
    detail = (await response.text()).trim().slice(0, 300)
  } catch {
    // Ignore an unreadable error body.
  }
  return new CatalogRequestError(
    `CLIProxyAPI ${kind} failed with HTTP ${response.status}${detail ? `: ${detail}` : ""}`,
    { status: response.status, url },
  )
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function positiveInt(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? Math.floor(value) : undefined
}

function stringValue(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() !== "" ? value.trim() : undefined
}

function uniqueStrings(values: readonly string[]): string[] {
  return [...new Set(values)]
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}
