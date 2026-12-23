import { CatalogRequestError, requestSignal } from "./catalog.js"

export type RawReasoningOption =
  | { readonly type: "effort"; readonly values: readonly string[] }
  | { readonly type: "toggle" }
  | { readonly type: "budget_tokens"; readonly min?: number; readonly max?: number }

export type RawModelStatus = "alpha" | "beta" | "deprecated" | "active"

export type RawModelCost = {
  readonly tier?: { readonly type: "context"; readonly size: number }
  readonly input: number
  readonly output: number
  readonly cacheRead?: number
  readonly cacheWrite?: number
}

export type RawModelMetadata = {
  readonly id?: string
  readonly name?: string
  readonly family?: string
  readonly npm?: string
  readonly attachment?: boolean
  readonly reasoning?: boolean
  readonly reasoningOptions?: readonly RawReasoningOption[]
  readonly toolCall?: boolean
  readonly temperature?: boolean
  readonly inputModalities?: readonly string[]
  readonly limit?: {
    readonly context?: number
    readonly input?: number
    readonly output?: number
  }
  readonly released?: number
  readonly type?: string
  readonly cost?: readonly RawModelCost[]
  readonly status?: RawModelStatus
}

export type RawProviderMetadata = {
  readonly id: string
  readonly npm?: string
  readonly models: ReadonlyMap<string, RawModelMetadata>
  readonly normalized: ReadonlyMap<string, RawModelMetadata>
}

export type RawModelCatalog = {
  readonly providers: ReadonlyMap<string, RawProviderMetadata>
  readonly global: ReadonlyMap<string, readonly RawGlobalEntry[]>
}

export type RawGlobalEntry = {
  readonly providerID: string
  readonly model: RawModelMetadata
}

export type RawLookup = {
  readonly providerID?: string
  readonly providerNpm?: string
  readonly model?: RawModelMetadata
}

const OWNER_ALIASES: Readonly<Record<string, readonly string[]>> = {
  anthropic: ["anthropic"],
  claude: ["anthropic"],
  openai: ["openai"],
  google: ["google", "google-vertex"],
  gemini: ["google"],
  xai: ["xai"],
  grok: ["xai"],
  moonshot: ["moonshotai"],
  kimi: ["moonshotai"],
  meta: ["meta"],
  copilot: ["github-copilot"],
  "github-copilot": ["github-copilot"],
  antigravity: ["google", "anthropic", "opencode", "opencode-go"],
  opencode: ["opencode", "opencode-go"],
  "opencode-go": ["opencode-go", "opencode"],
  deepseek: ["deepseek"],
  alibaba: ["alibaba"],
  qwen: ["alibaba"],
  zai: ["zai"],
  glm: ["zai"],
  minimax: ["minimax"],
  mistral: ["mistral"],
  devin: ["devin"],
}

const PROVIDER_PRIORITY = [
  "openai",
  "anthropic",
  "google",
  "xai",
  "moonshotai",
  "deepseek",
  "opencode",
  "opencode-go",
  "meta",
  "alibaba",
  "zai",
  "minimax",
  "mistral",
  "github-copilot",
] as const

const PRESET_PROVIDERS = new Set<string>(PROVIDER_PRIORITY)

export function orderedProviderCandidates(
  ownedBy: string | undefined,
  modelID: string,
): string[] {
  const result: string[] = []
  const add = (value: string | undefined) => {
    if (!value) return
    const normalized = value.trim().toLowerCase()
    if (normalized === "" || result.includes(normalized)) return
    result.push(normalized)
  }

  const owner = ownedBy?.trim().toLowerCase()
  add(owner)
  if (owner) for (const alias of OWNER_ALIASES[owner] ?? []) add(alias)

  const lowerID = modelID.trim().toLowerCase()
  const slash = lowerID.indexOf("/")
  if (slash > 0) {
    add(lowerID.slice(0, slash))
    add(lowerID.slice(slash + 1))
  }

  if (lowerID.startsWith("claude")) {
    add("anthropic")
    add("opencode-go")
    add("opencode")
  } else if (/^(gpt|o[134](?:-|$)|codex)/.test(lowerID)) {
    add("openai")
    add("opencode-go")
    add("opencode")
  } else if (/^(gemini|gemma)/.test(lowerID)) {
    add("google")
    add("opencode-go")
    add("opencode")
  } else if (lowerID.startsWith("grok")) {
    add("xai")
    add("opencode-go")
  } else if (lowerID.startsWith("kimi")) {
    add("moonshotai")
  } else if (lowerID.startsWith("qwen")) {
    add("alibaba")
    add("opencode-go")
  } else if (lowerID.startsWith("glm")) {
    add("zai")
  } else if (lowerID.startsWith("minimax")) {
    add("minimax")
  } else if (lowerID.startsWith("deepseek")) {
    add("deepseek")
  } else if (lowerID.startsWith("muse")) {
    add("meta")
  }

  for (const id of PROVIDER_PRIORITY) add(id)
  return result
}

export function modelLookupCandidates(modelID: string): string[] {
  const result: string[] = []
  const add = (value: string) => {
    const trimmed = value.trim()
    if (trimmed !== "" && !result.includes(trimmed)) result.push(trimmed)
  }

  const visit = (value: string) => {
    add(value)
    add(value.replace(/\./g, "-"))
    const withoutDate = value.replace(/-\d{8}$/i, "")
    add(withoutDate)
    add(withoutDate.replace(/\./g, "-"))
    const withoutSuffix = withoutDate.replace(/-(?:thinking|high|medium|low|minimal|xhigh|max)$/i, "")
    add(withoutSuffix)
    add(withoutSuffix.replace(/\./g, "-"))
  }

  const trimmed = modelID.trim()
  visit(trimmed)
  const slash = trimmed.lastIndexOf("/")
  if (slash >= 0 && slash < trimmed.length - 1) visit(trimmed.slice(slash + 1))
  return result
}

export function normalizedKeys(modelID: string): string[] {
  const result = new Set<string>()
  for (const candidate of modelLookupCandidates(modelID)) {
    const key = candidate
      .toLowerCase()
      .replace(/\./g, "-")
      .replace(/-\d{8}$/, "")
      .replace(/-(?:thinking|high|medium|low|minimal|xhigh|max)$/, "")
    if (key !== "") result.add(key)
  }
  return [...result]
}

export function parseRawModelCatalog(input: unknown): RawModelCatalog {
  if (!isRecord(input)) {
    throw new Error("Model metadata service returned a non-object catalog")
  }

  const providers = new Map<string, RawProviderMetadata>()
  const global = new Map<string, RawGlobalEntry[]>()

  for (const [providerID, rawProvider] of Object.entries(input)) {
    if (!isRecord(rawProvider)) continue
    const providerNpm = stringValue(rawProvider.npm)
    const models = new Map<string, RawModelMetadata>()
    const normalized = new Map<string, RawModelMetadata>()

    if (isRecord(rawProvider.models)) {
      for (const [modelKey, rawModel] of Object.entries(rawProvider.models)) {
        const model = parseRawModel(rawModel, modelKey)
        if (!model) continue
        if (!models.has(modelKey)) models.set(modelKey, model)
        if (model.id && !models.has(model.id)) models.set(model.id, model)
        const keys = new Set([
          ...normalizedKeys(modelKey),
          ...(model.id ? normalizedKeys(model.id) : []),
        ])
        for (const key of keys) {
          if (!normalized.has(key)) normalized.set(key, model)
          const list = global.get(key)
          if (!list) global.set(key, [{ providerID, model }])
          else if (!list.some((entry) => entry.providerID === providerID && entry.model === model)) {
            list.push({ providerID, model })
          }
        }
      }
    }

    providers.set(providerID, {
      id: providerID,
      ...(providerNpm ? { npm: providerNpm } : {}),
      models,
      normalized,
    })
  }

  return { providers, global }
}

export function findRawModel(
  catalog: RawModelCatalog,
  ownedBy: string | undefined,
  modelID: string,
): RawLookup {
  const candidates = orderedProviderCandidates(ownedBy, modelID)
  let fallback: RawLookup = {}

  for (const providerID of candidates) {
    const provider = catalog.providers.get(providerID)
    if (!provider) continue
    if (!fallback.providerID) {
      fallback = {
        providerID,
        ...(provider.npm ? { providerNpm: provider.npm } : {}),
      }
    }
    const model = findRawInProvider(provider, modelID)
    if (model) {
      return {
        providerID,
        ...(provider.npm ? { providerNpm: provider.npm } : {}),
        model,
      }
    }
  }

  const ranks = new Map(candidates.map((id, index) => [id, index]))
  for (const key of normalizedKeys(modelID)) {
    const entries = catalog.global.get(key)
    if (!entries?.length) continue
    const best = [...entries].sort(
      (a, b) => (ranks.get(a.providerID) ?? Number.MAX_SAFE_INTEGER) - (ranks.get(b.providerID) ?? Number.MAX_SAFE_INTEGER),
    )[0]
    if (!best) continue
    const provider = catalog.providers.get(best.providerID)
    return {
      providerID: best.providerID,
      ...(provider?.npm ? { providerNpm: provider.npm } : {}),
      model: best.model,
    }
  }

  return fallback
}

function findRawInProvider(provider: RawProviderMetadata, modelID: string): RawModelMetadata | undefined {
  for (const candidate of modelLookupCandidates(modelID)) {
    const exact = provider.models.get(candidate)
    if (exact) return exact
  }
  for (const key of normalizedKeys(modelID)) {
    const found = provider.normalized.get(key)
    if (found) return found
  }
  return undefined
}

export async function fetchRawModelCatalog(input: {
  readonly url: string
  readonly timeoutMs: number
  readonly signal?: AbortSignal
  readonly fetcher?: typeof fetch
}): Promise<RawModelCatalog> {
  const timeout = requestSignal(input.timeoutMs, input.signal)
  try {
    const response = await (input.fetcher ?? fetch)(input.url, {
      headers: { Accept: "application/json" },
      signal: timeout.signal,
    })
    if (!response.ok) {
      let detail = ""
      try {
        detail = (await response.text()).trim().slice(0, 300)
      } catch {
        // Ignore an unreadable error body.
      }
      throw new CatalogRequestError(
        `Model metadata request failed with HTTP ${response.status}${detail ? `: ${detail}` : ""}`,
        { status: response.status, url: input.url },
      )
    }
    let payload: unknown
    try {
      payload = await response.json()
    } catch (error) {
      throw new CatalogRequestError(
        `Model metadata returned invalid JSON: ${error instanceof Error ? error.message : String(error)}`,
        { url: input.url },
      )
    }
    return parseRawModelCatalog(payload)
  } catch (error) {
    if (error instanceof CatalogRequestError) throw error
    throw new CatalogRequestError(
      `Model metadata request failed: ${error instanceof Error ? error.message : String(error)}`,
      { url: input.url },
    )
  } finally {
    timeout.dispose()
  }
}

export function parseRawModel(input: unknown, fallbackID: string): RawModelMetadata | undefined {
  if (!isRecord(input)) return undefined
  const id = stringValue(input.id) ?? fallbackID
  const family = stringValue(input.family)
  const npm = isRecord(input.provider) ? stringValue(input.provider.npm) : undefined
  const name = stringValue(input.name)
  const type = stringValue(input.type)
  const attachment = booleanValue(input.attachment)
  const reasoning = booleanValue(input.reasoning)
  const toolCall = booleanValue(input.tool_call)
  const temperature = booleanValue(input.temperature)
  const reasoningOptions = parseReasoningOptions(input.reasoning_options)
  const inputModalities = isRecord(input.modalities) && Array.isArray(input.modalities.input)
    ? input.modalities.input
        .filter((item): item is string => typeof item === "string")
        .map((item) => item.trim().toLowerCase())
        .filter(Boolean)
    : undefined

  const limit: { context?: number; input?: number; output?: number } = {}
  if (isRecord(input.limit)) {
    const context = positiveInt(input.limit.context)
    const inputLimit = positiveInt(input.limit.input)
    const output = positiveInt(input.limit.output)
    if (context !== undefined) limit.context = context
    if (inputLimit !== undefined) limit.input = inputLimit
    if (output !== undefined) limit.output = output
  }

  let released: number | undefined
  if (typeof input.release_date === "string") {
    const parsed = Date.parse(input.release_date)
    if (Number.isFinite(parsed) && parsed > 0) released = parsed
  }

  const cost = parseCost(input.cost)
  const status = parseStatus(input.status)

  return {
    id,
    ...(name ? { name } : {}),
    ...(family ? { family } : {}),
    ...(npm ? { npm } : {}),
    ...(attachment !== undefined ? { attachment } : {}),
    ...(reasoning !== undefined ? { reasoning } : {}),
    ...(reasoningOptions ? { reasoningOptions } : {}),
    ...(toolCall !== undefined ? { toolCall } : {}),
    ...(temperature !== undefined ? { temperature } : {}),
    ...(inputModalities && inputModalities.length > 0 ? { inputModalities } : {}),
    ...(Object.keys(limit).length > 0 ? { limit } : {}),
    ...(released !== undefined ? { released } : {}),
    ...(type ? { type } : {}),
    ...(cost ? { cost } : {}),
    ...(status ? { status } : {}),
  }
}

function parseCost(input: unknown): RawModelCost[] | undefined {
  if (!isRecord(input)) return undefined
  const entries: RawModelCost[] = []
  const base = parseCostEntry(input)
  if (base) entries.push(base)

  let tiers: RawModelCost[] = []
  if (Array.isArray(input.tiers)) {
    for (const rawTier of input.tiers) {
      if (!isRecord(rawTier)) continue
      const tier = isRecord(rawTier.tier) ? rawTier.tier : undefined
      const type = stringValue(tier?.type)?.toLowerCase()
      const size = positiveInt(tier?.size)
      if (type !== "context" || size === undefined) continue
      const entry = parseCostEntry(rawTier)
      if (!entry) continue
      tiers.push({ ...entry, tier: { type: "context", size } })
    }
  }
  if (tiers.length === 0 && isRecord(input.context_over_200k)) {
    const entry = parseCostEntry(input.context_over_200k)
    if (entry) tiers = [{ ...entry, tier: { type: "context", size: 200_000 } }]
  }
  entries.push(...tiers)
  return entries.length > 0 ? entries : undefined
}

function parseCostEntry(input: unknown): RawModelCost | undefined {
  if (!isRecord(input)) return undefined
  const entryInput = nonNegativeNumber(input.input)
  const output = nonNegativeNumber(input.output)
  if (entryInput === undefined || output === undefined) return undefined
  const cacheRead = nonNegativeNumber(input.cache_read)
  const cacheWrite = nonNegativeNumber(input.cache_write)
  return {
    input: entryInput,
    output,
    ...(cacheRead !== undefined ? { cacheRead } : {}),
    ...(cacheWrite !== undefined ? { cacheWrite } : {}),
  }
}

function parseStatus(input: unknown): RawModelStatus | undefined {
  const value = stringValue(input)?.toLowerCase()
  if (value === "alpha" || value === "beta" || value === "deprecated" || value === "active") {
    return value
  }
  return undefined
}

function parseReasoningOptions(input: unknown): RawReasoningOption[] | undefined {
  if (!Array.isArray(input)) return undefined
  const options: RawReasoningOption[] = []
  for (const raw of input) {
    if (!isRecord(raw)) continue
    if (raw.type === "effort" && Array.isArray(raw.values)) {
      const values = raw.values
        .filter((item): item is string => typeof item === "string")
        .map((item) => item.trim())
        .filter((item) => item !== "" && item.toLowerCase() !== "default")
      if (values.length > 0) options.push({ type: "effort", values: [...new Set(values)] })
    } else if (raw.type === "toggle") {
      options.push({ type: "toggle" })
    } else if (raw.type === "budget_tokens") {
      const min = nonNegativeInt(raw.min)
      const max = positiveInt(raw.max)
      options.push({
        type: "budget_tokens",
        ...(min !== undefined ? { min } : {}),
        ...(max !== undefined ? { max } : {}),
      })
    }
  }
  return options.length > 0 ? options : undefined
}

export function isAnthropicNpm(npm: string | undefined): boolean {
  if (!npm) return false
  return (
    npm === "@ai-sdk/anthropic" ||
    npm.startsWith("@ai-sdk/anthropic/") ||
    npm.includes("/anthropic-compatible") ||
    npm.endsWith("/anthropic") ||
    npm === "@opencode/ai/providers/anthropic"
  )
}

export { PRESET_PROVIDERS }

function booleanValue(value: unknown): boolean | undefined {
  return typeof value === "boolean" ? value : undefined
}

function positiveInt(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? Math.floor(value) : undefined
}

function nonNegativeNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : undefined
}

function nonNegativeInt(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? Math.floor(value) : undefined
}

function stringValue(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() !== "" ? value.trim() : undefined
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}
