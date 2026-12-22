import { Model, Provider } from "@opencode/plugin"
import type { CatalogModel, CodexModel } from "./catalog.js"
import type { KnownCatalog } from "./known.js"
import {
  findRawModel,
  isAnthropicNpm,
  normalizedKeys,
  type RawModelCatalog,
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
  const models: Model.Info[] = []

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
    const knownType = normalizeType(known?.type) ?? normalizeType(raw?.type)
    const type = inferredType !== "chat" ? inferredType : (knownType ?? "chat")
    const anthropic =
      input.anthropicRouting && (isAnthropicNpm(metadataPackage) || isAnthropicNpm(rawNpm))
    const modelPackage = packageForType(type, anthropic, providerPackage)
    const packageOverride = modelPackage !== providerPackage ? modelPackage : undefined

    const inputModalities = resolveInputModalities({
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
      const tools = raw?.toolCall ?? known?.capabilities.tools ?? true
      const temperature = raw?.temperature ?? known?.capabilities.temperature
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
        hasMetadata,
      })
    }

    const name = codexEntry?.name ?? raw?.name ?? known?.name ?? displayName(item.id)
    const family = raw?.family ?? known?.family
    const released = raw?.released ?? known?.time.released ?? 0
    const limit = resolveLimits({ codex: codexEntry, raw, known })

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
      time: released > 0 ? { released } : { released: 0 },
      cost: [],
      status: "active",
      enabled: true,
      limit,
    }
    models.push(model)
  }

  return models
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
  codex?: CodexModel
  raw?: RawModelMetadata
  known?: Model.Info
}): Model.Info["limit"] {
  const context =
    positiveInt(input.codex?.context) ??
    positiveInt(input.raw?.limit?.context) ??
    positiveInt(input.known?.limit.context) ??
    200_000
  const output =
    positiveInt(input.codex?.output) ??
    positiveInt(input.raw?.limit?.output) ??
    positiveInt(input.known?.limit.output) ??
    32_000
  const rawInputLimit = positiveInt(input.raw?.limit?.input) ?? positiveInt(input.known?.limit.input)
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
  codex?: CodexModel
  raw?: RawModelMetadata
  known?: Model.Info
  modelID: string
  hasMetadata: boolean
}): string[] {
  const sources = [
    input.codex?.inputModalities,
    input.raw?.inputModalities,
    input.known?.capabilities.input,
  ]
  let hasImage: boolean | undefined
  for (const source of sources) {
    if (source && source.length > 0) {
      hasImage = source.some((item) => item.toLowerCase().startsWith("image"))
      break
    }
  }
  if (hasImage === undefined && input.raw?.attachment !== undefined) {
    hasImage = input.raw.attachment
  }
  if (hasImage === undefined && !input.hasMetadata) {
    hasImage = /^(?:claude|gemini|gpt)/i.test(input.modelID)
  }
  return hasImage ? ["text", "image"] : ["text"]
}

function buildVariants(input: {
  modelID: string
  modelPackage: string
  metadataPackage?: string
  known?: Model.Info
  raw?: RawModelMetadata
  codex?: CodexModel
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
}): ReasoningEvidence | undefined {
  const codex = input.codex
  if (codex && (codex.thinkingSupported !== undefined || codex.reasoningLevels !== undefined)) {
    if (codex.thinkingSupported === false) {
      return { supported: false, efforts: [], fromMetadata: true }
    }
    const efforts = codex.reasoningLevels ? normalizeEfforts(codex.reasoningLevels) : undefined
    return {
      supported: codex.thinkingSupported ?? (efforts && efforts.length > 0 ? true : undefined),
      ...(efforts !== undefined ? { efforts } : {}),
      toggle: false,
      ...(codex.multiAgentReasoningEffort
        ? { multiAgentEffort: codex.multiAgentReasoningEffort }
        : {}),
      fromMetadata: true,
    }
  }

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
