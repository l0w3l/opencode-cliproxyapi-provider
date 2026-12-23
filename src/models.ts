import { Model, Provider } from "@opencode/plugin"
import type { CatalogModel, CodexModel } from "./catalog.js"
import type { KnownCatalog } from "./known.js"
import {
  findRawModel,
  isAnthropicNpm,
  normalizedKeys,
  type RawModelCatalog,
  type RawModelCost,
  type RawModelMetadata,
} from "./metadata.js"
import type { PluginProtocol } from "./options.js"

export const PACKAGE_OPENAI_CHAT = "@opencode/ai/providers/openai-compatible"
export const PACKAGE_OPENAI_RESPONSES = "@opencode/ai/providers/openai-compatible/responses"
export const PACKAGE_ANTHROPIC = "@opencode/ai/providers/anthropic-compatible"
export const PACKAGE_IMAGES = "@opencode/ai/providers/openai-compatible/images"
export const PACKAGE_SPEECH = "@opencode/ai/providers/openai-compatible/speech"
export const PACKAGE_TRANSCRIPTIONS = "@opencode/ai/providers/openai-compatible/transcriptions"
export const PACKAGE_EMBEDDINGS = "@opencode/ai/providers/openai-compatible/embeddings"

export type BuildModelsInput = {
  readonly providerID: string
  readonly protocol: PluginProtocol
  readonly anthropicRouting: boolean
  readonly catalog: readonly CatalogModel[]
  readonly codexCatalog?: ReadonlyMap<string, CodexModel>
  readonly rawMetadata?: RawModelCatalog
  readonly knownCatalog?: KnownCatalog
  readonly modelCost?: boolean
}

type ReasoningEvidence = {
  readonly supported?: boolean
  readonly efforts?: readonly string[]
  readonly toggle?: boolean
  readonly multiAgentEffort?: string
  readonly fromMetadata: boolean
}

type CodexLookup = {
  get(modelID: string): CodexModel | undefined
}

export function basePackage(protocol: PluginProtocol): string {
  return protocol === "responses" ? PACKAGE_OPENAI_RESPONSES : PACKAGE_OPENAI_CHAT
}

export function buildModels(input: BuildModelsInput): Model.Info[] {
  const providerID = Provider.ID.make(input.providerID)
  const providerPackage = basePackage(input.protocol)
  const codex = createCodexLookup(input.codexCatalog)
  const built: Array<{ readonly model: Model.Info; readonly index: number; readonly priority: number }> = []

  for (const item of input.catalog) {
    const modelID = Model.ID.make(item.id)
    const knownLookup = input.knownCatalog?.lookup(item.ownedBy, item.id)
    const rawLookup = input.rawMetadata
      ? findRawModel(input.rawMetadata, item.ownedBy, item.id)
      : undefined
    const known = knownLookup?.model
    const raw = rawLookup?.model
    const codexEntry = codex.get(item.id)
    const rawNpm = raw?.npm ?? rawLookup?.providerNpm
    const metadataPackage = known?.package ?? knownLookup?.providerPackage
    const hasMetadata = Boolean(known || raw || codexEntry)

    const inferredType = inferType(item.id)
    const knownType =
      normalizeType(item.type) ?? normalizeType(known?.type) ?? normalizeType(raw?.type)
    const type = inferredType !== "chat" ? inferredType : (knownType ?? "chat")
    const anthropic =
      input.anthropicRouting && (isAnthropicNpm(metadataPackage) || isAnthropicNpm(rawNpm))
    const modelPackage = packageForType(type, anthropic, providerPackage)
    const packageOverride = modelPackage !== providerPackage ? modelPackage : undefined

    const inputModalities = resolveInputModalities({
      catalogModel: item,
      codex: codexEntry,
      raw,
      known,
      modelID: item.id,
      hasMetadata,
    })

    let capabilities: Model.Info["capabilities"]
    let variants: Model.Info["variants"] = []
    const modelType: string = type

    if (type === "image" || type === "video" || type === "speech" || type === "transcription" || type === "embedding" || type === "realtime" || type === "decision") {
      const nonChat = nonChatCapabilities(type, inputModalities)
      capabilities = nonChat.capabilities
      variants = []
    } else {
      const tools = item.toolCall ?? raw?.toolCall ?? known?.capabilities.tools ?? true
      const temperature = item.temperature ?? raw?.temperature ?? known?.capabilities.temperature
      capabilities = {
        tools,
        input: inputModalities,
        output: ["text"],
        ...(typeof temperature === "boolean" ? { temperature } : {}),
      }
      variants = buildVariants({
        modelID: item.id,
        modelPackage,
        metadataPackage,
        known,
        raw,
        codex: codexEntry,
        catalogModel: item,
        hasMetadata,
      })
    }

    const name = item.name ?? codexEntry?.name ?? raw?.name ?? known?.name ?? displayName(item.id)
    const family = item.family ?? raw?.family ?? known?.family
    const released = item.released ?? raw?.released ?? known?.time.released ?? 0
    const limit = resolveLimits({ catalogModel: item, codex: codexEntry, raw, known })
    const defaultVariant = resolveDefaultVariant(
      item.defaultReasoningLevel ?? codexEntry?.defaultReasoningLevel,
      variants,
    )

    const model: Model.Info = {
      ...Model.Info.default(providerID, modelID),
      id: modelID,
      modelID,
      providerID,
      name,
      type: modelType as Model.Info["type"],
      ...(family ? { family: Model.Family.make(String(family)) } : {}),
      ...(packageOverride ? { package: packageOverride } : {}),
      capabilities,
      variants,
      ...(defaultVariant ? { experimental: { defaultVariant } } : {}),
      time: released > 0 ? { released } : { released: 0 },
      cost: input.modelCost ? resolveCost({ raw, known }) : [],
      status: resolveStatus({ raw, known }),
      enabled: true,
      limit,
    }
    built.push({
      model,
      index: built.length,
      priority: finiteNumber(item.priority) ?? finiteNumber(codexEntry?.priority) ?? 100,
    })
  }

  built.sort((a, b) => a.priority - b.priority || a.index - b.index)
  return built.map((entry) => entry.model)
}

function nonChatCapabilities(
  type: string,
  inputModalities: readonly string[],
): { capabilities: Model.Info["capabilities"] } {
  if (type === "image" || type === "video") {
    return {
      capabilities: {
        tools: false,
        input: inputModalities,
        output: [type === "image" ? "image" : "video"],
      },
    }
  }
  if (type === "speech") {
    return { capabilities: { tools: false, input: ["text"], output: ["audio"] } }
  }
  if (type === "transcription") {
    return { capabilities: { tools: false, input: ["audio"], output: ["text"] } }
  }
  if (type === "embedding") {
    return { capabilities: { tools: false, input: ["text"], output: [] } }
  }
  if (type === "realtime") {
    return { capabilities: { tools: false, input: inputModalities, output: ["text"] } }
  }
  if (type === "decision") {
    return { capabilities: { tools: false, input: ["text"], output: ["decision"] } }
  }
  return { capabilities: { tools: false, input: ["text"], output: ["text"] } }
}

function packageForType(type: string, anthropic: boolean, fallback: string): string {
  if (type === "image") return PACKAGE_IMAGES
  if (type === "speech") return PACKAGE_SPEECH
  if (type === "transcription") return PACKAGE_TRANSCRIPTIONS
  if (type === "embedding") return PACKAGE_EMBEDDINGS
  if (type === "chat") return anthropic ? PACKAGE_ANTHROPIC : fallback
  return fallback
}

function resolveLimits(input: {
  catalogModel?: CatalogModel
  codex?: CodexModel
  raw?: RawModelMetadata
  known?: Model.Info
}): Model.Info["limit"] {
  const context =
    positiveInt(input.catalogModel?.limit?.context) ??
    positiveInt(input.codex?.context) ??
    positiveInt(input.raw?.limit?.context) ??
    positiveInt(input.known?.limit.context) ??
    200_000
  const output =
    positiveInt(input.catalogModel?.limit?.output) ??
    positiveInt(input.codex?.output) ??
    positiveInt(input.raw?.limit?.output) ??
    positiveInt(input.known?.limit.output) ??
    32_000
  const rawInputLimit =
    positiveInt(input.catalogModel?.limit?.input) ??
    positiveInt(input.raw?.limit?.input) ??
    positiveInt(input.known?.limit.input)
  // An input cap at or above the context window adds nothing and could contradict a configured context override.
  const inputLimit =
    rawInputLimit !== undefined && rawInputLimit < context ? rawInputLimit : undefined
  return {
    context,
    output,
    ...(inputLimit !== undefined ? { input: inputLimit } : {}),
  }
}

function resolveInputModalities(input: {
  catalogModel?: CatalogModel
  codex?: CodexModel
  raw?: RawModelMetadata
  known?: Model.Info
  modelID: string
  hasMetadata: boolean
}): string[] {
  const sources = [
    input.catalogModel?.inputModalities,
    input.codex?.inputModalities,
    input.raw?.inputModalities,
    input.known?.capabilities.input,
  ]
  for (const source of sources) {
    const normalized = normalizeInputModalities(source)
    if (normalized) return normalized
  }
  let hasImage: boolean | undefined
  if (input.raw?.attachment !== undefined) {
    hasImage = input.raw.attachment
  }
  if (hasImage === undefined && !input.hasMetadata) {
    hasImage = /^(?:claude|gemini|gpt)/i.test(input.modelID)
  }
  return hasImage ? ["text", "image"] : ["text"]
}

function normalizeInputModalities(values: readonly string[] | undefined): string[] | undefined {
  if (!values) return undefined
  const extras: string[] = []
  let hasText = false
  for (const value of values) {
    const normalized = value.trim().toLowerCase()
    if (normalized === "") continue
    if (normalized === "text") {
      hasText = true
      continue
    }
    if (!extras.includes(normalized)) extras.push(normalized)
  }
  if (!hasText && extras.length === 0) return undefined
  return ["text", ...extras]
}

function buildVariants(input: {
  modelID: string
  modelPackage: string
  metadataPackage?: string
  known?: Model.Info
  raw?: RawModelMetadata
  codex?: CodexModel
  catalogModel?: CatalogModel
  hasMetadata: boolean
}): Model.Info["variants"] {
  const known = input.known
  const knownUsesAnthropicProtocol =
    isAnthropicPackage(input.metadataPackage) ||
    Boolean(
      known?.variants.some((variant) => {
        const settings = variant.settings as Record<string, unknown> | undefined
        return settings !== undefined && typeof settings.thinking === "object" && settings.thinking !== null
      }),
    )
  if (
    input.modelPackage === PACKAGE_ANTHROPIC &&
    known &&
    known.variants.length > 0 &&
    knownUsesAnthropicProtocol
  ) {
    return known.variants.map(cloneVariant)
  }

  const reasoning = collectReasoning(input)
  if (reasoning?.supported === false) return []

  let efforts = reasoning?.efforts ? [...reasoning.efforts] : []
  const toggle = reasoning?.toggle ?? false

  if (efforts.length === 0 && !toggle && reasoning?.supported === true) {
    efforts = ["low", "medium", "high"]
  }
  if (!reasoning && !input.hasMetadata && isReasoningModel(input.modelID)) {
    efforts = ["low", "medium", "high"]
  }

  if (input.modelPackage === PACKAGE_ANTHROPIC) {
    return anthropicVariants(efforts, toggle)
  }
  if (input.modelPackage === PACKAGE_OPENAI_RESPONSES) {
    return openAIResponsesVariants(efforts, reasoning?.multiAgentEffort)
  }
  if (input.modelPackage === PACKAGE_OPENAI_CHAT) {
    return openAIChatVariants(efforts, reasoning?.multiAgentEffort)
  }
  return []
}

function collectReasoning(input: {
  known?: Model.Info
  raw?: RawModelMetadata
  codex?: CodexModel
  catalogModel?: CatalogModel
}): ReasoningEvidence | undefined {
  const catalogReasoning = effortModelReasoning(input.catalogModel)
  if (catalogReasoning) return catalogReasoning

  const codexReasoning = effortModelReasoning(input.codex)
  if (codexReasoning) return codexReasoning

  const raw = input.raw
  if (raw && (raw.reasoning !== undefined || raw.reasoningOptions !== undefined)) {
    if (raw.reasoning === false && !(raw.reasoningOptions && raw.reasoningOptions.length > 0)) {
      return { supported: false, efforts: [], fromMetadata: true }
    }
    let efforts: string[] | undefined
    let toggle = false
    for (const option of raw.reasoningOptions ?? []) {
      if (option.type === "effort") efforts = normalizeEfforts(option.values)
      else if (option.type === "toggle") toggle = true
    }
    return {
      supported: raw.reasoning ?? true,
      ...(efforts !== undefined ? { efforts } : {}),
      toggle,
      fromMetadata: true,
    }
  }

  const known = input.known
  if (known) {
    if (known.variants.length === 0) {
      return { supported: false, efforts: [], fromMetadata: true }
    }
    const efforts: string[] = []
    let toggle = false
    for (const variant of known.variants) {
      const id = String(variant.id)
      if (id.toLowerCase() === "thinking") {
        toggle = true
        continue
      }
      const settings = variant.settings as Record<string, unknown> | undefined
      const wire =
        typeof settings?.reasoningEffort === "string"
          ? settings.reasoningEffort
          : typeof settings?.effort === "string"
            ? settings.effort
            : id
      if (
        isEffortLike(id) ||
        isEffortLike(wire) ||
        id.toLowerCase() === "thinking"
      ) {
        if (!efforts.some((item) => item.toLowerCase() === id.toLowerCase())) efforts.push(id)
      } else if (settings && typeof settings.thinking === "object") {
        toggle = true
      }
    }
    return { supported: true, efforts, toggle, fromMetadata: true }
  }

  return undefined
}

function effortModelReasoning(
  entry:
    | {
        readonly thinkingSupported?: boolean
        readonly reasoningLevels?: readonly string[]
        readonly multiAgentReasoningEffort?: string
      }
    | undefined,
): ReasoningEvidence | undefined {
  if (!entry) return undefined
  if (entry.thinkingSupported === undefined && entry.reasoningLevels === undefined) return undefined
  if (entry.thinkingSupported === false) {
    return { supported: false, efforts: [], fromMetadata: true }
  }
  const efforts = entry.reasoningLevels ? normalizeEfforts(entry.reasoningLevels) : undefined
  return {
    supported: entry.thinkingSupported ?? (efforts && efforts.length > 0 ? true : undefined),
    ...(efforts !== undefined ? { efforts } : {}),
    toggle: false,
    ...(entry.multiAgentReasoningEffort
      ? { multiAgentEffort: entry.multiAgentReasoningEffort }
      : {}),
    fromMetadata: true,
  }
}

function resolveDefaultVariant(
  level: string | undefined,
  variants: Model.Info["variants"],
): Model.Info["variants"][number]["id"] | undefined {
  const normalized = level?.trim().toLowerCase()
  if (!normalized) return undefined
  return variants.find((variant) => String(variant.id).toLowerCase() === normalized)?.id
}

function resolveCost(input: {
  raw?: RawModelMetadata
  known?: Model.Info
}): Model.Info["cost"] {
  if (input.raw?.cost && input.raw.cost.length > 0) {
    return input.raw.cost.map(rawCostEntry)
  }
  return input.known ? cloneCost(input.known.cost) : []
}

function rawCostEntry(entry: RawModelCost): Model.Info["cost"][number] {
  return {
    ...(entry.tier ? { tier: { type: "context" as const, size: entry.tier.size } } : {}),
    input: entry.input,
    output: entry.output,
    cache: { read: entry.cacheRead ?? 0, write: entry.cacheWrite ?? 0 },
  } as unknown as Model.Info["cost"][number]
}

function cloneCost(cost: Model.Info["cost"]): Model.Info["cost"] {
  return cost.map((entry) => ({
    ...entry,
    ...(entry.tier ? { tier: { ...entry.tier } } : {}),
    cache: { ...entry.cache },
  }))
}

function resolveStatus(input: {
  raw?: RawModelMetadata
  known?: Model.Info
}): Model.Info["status"] {
  return input.raw?.status ?? normalizeStatus(input.known?.status) ?? "active"
}

function normalizeStatus(value: unknown): Model.Info["status"] | undefined {
  return value === "alpha" || value === "beta" || value === "deprecated" || value === "active"
    ? value
    : undefined
}

function anthropicVariants(efforts: readonly string[], toggle: boolean): Model.Info["variants"] {
  const variants: Array<{ id: string; settings?: Record<string, unknown> }> = []
  const seen = new Set<string>()
  const add = (id: string, settings?: Record<string, unknown>) => {
    const key = id.toLowerCase()
    if (seen.has(key)) return
    seen.add(key)
    variants.push({ id, ...(settings ? { settings } : {}) })
  }

  if (toggle && !efforts.some((effort) => effort.toLowerCase() === "none")) {
    add("none", { thinking: { type: "disabled" } })
  }
  if (toggle && efforts.length === 0) {
    add("thinking", { thinking: { type: "adaptive", display: "summarized" } })
  }

  for (const effort of efforts) {
    const lower = effort.toLowerCase()
    if (lower === "none") {
      add("none", { thinking: { type: "disabled" } })
    } else if (lower === "thinking") {
      add("thinking", { thinking: { type: "adaptive", display: "summarized" } })
    } else if (lower === "persistent") {
      add("persistent", { thinking: { type: "disabled" } })
    } else {
      add(lower, {
        thinking: { type: "adaptive", display: "summarized" },
        effort: lower,
      })
    }
  }

  return variants.map((variant) => ({
    id: Model.VariantID.make(variant.id),
    ...(variant.settings ? { settings: variant.settings } : {}),
  }))
}

function openAIChatVariants(
  efforts: readonly string[],
  multiAgentEffort: string | undefined,
): Model.Info["variants"] {
  const variants: Array<Model.Info["variants"][number]> = []
  const seen = new Set<string>()
  for (const effort of efforts) {
    const lower = effort.toLowerCase()
    if (lower === "thinking") continue
    const id = lower === "persistent" ? "none" : lower
    if (seen.has(id)) continue
    seen.add(id)
    const wire = effortWire(effort, efforts, multiAgentEffort, "none")
    if (!wire) continue
    variants.push({
      id: Model.VariantID.make(id),
      settings: { reasoningEffort: wire },
    })
  }
  return variants
}

function openAIResponsesVariants(
  efforts: readonly string[],
  multiAgentEffort: string | undefined,
): Model.Info["variants"] {
  const variants: Array<Model.Info["variants"][number]> = []
  const seen = new Set<string>()
  for (const effort of efforts) {
    const lower = effort.toLowerCase()
    if (lower === "thinking") continue
    const id = lower
    if (seen.has(id)) continue
    seen.add(id)
    const wire = effortWire(effort, efforts, multiAgentEffort, "disabled")
    if (!wire) continue
    variants.push({
      id: Model.VariantID.make(id),
      settings: {
        reasoningEffort: wire,
        reasoningSummary: "auto",
        include: ["reasoning.encrypted_content"],
      },
    })
  }
  return variants
}

function effortWire(
  effort: string,
  allEfforts: readonly string[],
  multiAgentEffort: string | undefined,
  persistentWire: string,
): string | undefined {
  const lower = effort.toLowerCase()
  if (lower === "persistent") return persistentWire
  if (lower === "ultra") {
    const wireEfforts = allEfforts
      .map((item) => item.toLowerCase())
      .filter((item) => item !== "ultra" && item !== "persistent")
    const agent = multiAgentEffort?.trim().toLowerCase()
    if (agent && agent !== "ultra" && agent !== "persistent" && wireEfforts.includes(agent)) {
      return agent
    }
    if (wireEfforts.includes("max")) return "max"
    return wireEfforts.at(-1) ?? "medium"
  }
  return lower
}

function cloneVariant(variant: Model.Info["variants"][number]): Model.Info["variants"][number] {
  const copy = structuredClone(variant) as Model.Info["variants"][number]
  ;(copy as { id: Model.VariantID }).id = Model.VariantID.make(String(variant.id))
  return copy
}

function createCodexLookup(catalog?: ReadonlyMap<string, CodexModel>): CodexLookup {
  if (!catalog) return { get: () => undefined }
  let normalized: Map<string, CodexModel> | undefined
  return {
    get(modelID) {
      const exact = catalog.get(modelID)
      if (exact) return exact
      if (modelID.includes("/")) {
        const bare = catalog.get(modelID.slice(modelID.lastIndexOf("/") + 1))
        if (bare) return bare
      }
      if (!normalized) {
        normalized = new Map()
        for (const [key, value] of catalog) {
          for (const alias of normalizedKeys(key)) {
            if (!normalized.has(alias)) normalized.set(alias, value)
          }
        }
      }
      for (const key of normalizedKeys(modelID)) {
        const found = normalized.get(key)
        if (found) return found
      }
      return undefined
    },
  }
}

function inferType(modelID: string): string {
  const lower = modelID.toLowerCase()
  if (
    /(?:^|[-_/])image(?:[-_]|$)/.test(lower) ||
    lower.includes("imagine-image") ||
    /(?:^|[-_/])imagen(?:[-_]|$)/.test(lower)
  ) {
    return "image"
  }
  if (
    /(?:^|[-_/])video(?:[-_]|$)/.test(lower) ||
    lower.includes("imagine-video") ||
    /(?:^|[-_/])sora(?:[-_]|$)/.test(lower)
  ) {
    return "video"
  }
  if (/(?:^|[-_])tts(?:[-_]|$)/.test(lower) || /(?:^|[-_])speech(?:[-_]|$)/.test(lower)) {
    return "speech"
  }
  if (/transcrib|transcription|whisper/.test(lower)) return "transcription"
  if (/(?:^|[-_])embedding(?:[-_]|$)/.test(lower)) return "embedding"
  return "chat"
}

function normalizeType(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined
  const lower = value.trim().toLowerCase()
  if (
    lower === "chat" ||
    lower === "image" ||
    lower === "video" ||
    lower === "speech" ||
    lower === "transcription" ||
    lower === "embedding" ||
    lower === "realtime" ||
    lower === "decision"
  ) {
    return lower
  }
  return undefined
}

function isEffortLike(value: string): boolean {
  return ["none", "minimal", "low", "medium", "high", "xhigh", "max", "ultra", "persistent"].includes(
    value.toLowerCase(),
  )
}

function normalizeEfforts(values: readonly string[]): string[] {
  const result: string[] = []
  for (const value of values) {
    const trimmed = value.trim()
    const lower = trimmed.toLowerCase()
    if (trimmed === "" || lower === "default" || lower === "unsupported") continue
    if (result.some((item) => item.toLowerCase() === lower)) continue
    result.push(trimmed)
  }
  return result
}

function isAnthropicPackage(pkg: string | undefined): boolean {
  if (!pkg) return false
  return (
    pkg === PACKAGE_ANTHROPIC ||
    pkg === "@opencode/ai/providers/anthropic" ||
    pkg.includes("/anthropic-compatible") ||
    pkg.endsWith("/anthropic")
  )
}

function isReasoningModel(modelID: string): boolean {
  return /thinking|reasoning|codex|gpt-(?:5|6|oss)/i.test(modelID)
}

export function displayName(modelID: string): string {
  return modelID
    .split("-")
    .map((part) => {
      const lower = part.toLowerCase()
      if (lower === "gpt") return "GPT"
      if (lower === "oss") return "OSS"
      if (lower === "codex") return "Codex"
      if (lower === "ai") return "AI"
      return part.charAt(0).toUpperCase() + part.slice(1)
    })
    .join(" ")
}

function positiveInt(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? Math.floor(value) : undefined
}

function finiteNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined
}
