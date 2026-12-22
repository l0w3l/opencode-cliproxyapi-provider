import { describe, expect, test } from "vitest"
import { Model, Provider } from "@opencode/plugin"
import { KnownCatalog, type ProviderRecordLike } from "./known.js"
import type { CodexModel } from "./catalog.js"
import { buildModels, PACKAGE_ANTHROPIC, PACKAGE_IMAGES, PACKAGE_OPENAI_RESPONSES } from "./models.js"
import { parseRawModelCatalog } from "./metadata.js"

function record(
  id: string,
  packageName: string,
  models: Model.Info[],
): ProviderRecordLike {
  const providerID = Provider.ID.make(id)
  return {
    provider: { ...Provider.Info.empty(providerID), package: packageName },
    models: new Map(models.map((model) => [String(model.id), model])),
  }
}

function catalogModel(
  providerID: string,
  id: string,
  overrides: Partial<Model.Info> = {},
): Model.Info {
  const pid = Provider.ID.make(providerID)
  const mid = Model.ID.make(id)
  return {
    ...Model.Info.default(pid, mid),
    id: mid,
    modelID: mid,
    providerID: pid,
    name: id,
    ...overrides,
  }
}

const anthropicVariants: Model.Info["variants"] = [
  { id: Model.VariantID.make("none"), settings: { thinking: { type: "disabled" } } },
  {
    id: Model.VariantID.make("low"),
    settings: { thinking: { type: "adaptive", display: "summarized" }, effort: "low" },
  },
  {
    id: Model.VariantID.make("high"),
    settings: { thinking: { type: "adaptive", display: "summarized" }, effort: "high" },
  },
]

describe("buildModels", () => {
  test("uses the Codex catalog for names, limits, modalities and reasoning efforts", () => {
    const known = new KnownCatalog([
      record("openai", "@opencode/ai/providers/openai", [
        catalogModel("openai", "gpt-6.2-astra", {
          name: "GPT-6.2 Astra (models.dev)",
          family: Model.Family.make("gpt-astra"),
          capabilities: {
            tools: true,
            input: ["text", "image", "pdf"],
            output: ["text"],
            temperature: false,
          },
          limit: { context: 1_050_000, output: 128_000 },
          variants: [
            { id: Model.VariantID.make("low"), settings: { reasoningEffort: "low" } },
            { id: Model.VariantID.make("high"), settings: { reasoningEffort: "high" } },
          ],
          time: { released: 123 },
        }),
      ]),
    ])

    const codex = new Map<string, CodexModel>([
      [
        "gpt-6.2-astra",
        {
          id: "gpt-6.2-astra",
          name: "GPT-6.2 Astra",
          context: 272_000,
          output: 64_000,
          inputModalities: ["text", "image", "audio"],
          thinkingSupported: true,
          reasoningLevels: ["low", "medium", "high", "max", "ultra"],
          multiAgentReasoningEffort: "max",
        },
      ],
    ])

    const [model] = buildModels({
      providerID: "cliproxyapi",
      protocol: "chat",
      anthropicRouting: true,
      catalog: [{ id: "gpt-6.2-astra", ownedBy: "openai" }],
      codexCatalog: codex,
      knownCatalog: known,
    })

    expect(model).toMatchObject({
      id: "gpt-6.2-astra",
      modelID: "gpt-6.2-astra",
      providerID: "cliproxyapi",
      name: "GPT-6.2 Astra",
      family: "gpt-astra",
      type: "chat",
      capabilities: {
        tools: true,
        input: ["text", "image"],
        output: ["text"],
        temperature: false,
      },
      limit: { context: 272_000, output: 64_000 },
      time: { released: 123 },
      cost: [],
      status: "active",
      enabled: true,
    })
    expect(model?.package).toBeUndefined()
    expect(model?.variants).toEqual([
      { id: "low", settings: { reasoningEffort: "low" } },
      { id: "medium", settings: { reasoningEffort: "medium" } },
      { id: "high", settings: { reasoningEffort: "high" } },
      { id: "max", settings: { reasoningEffort: "max" } },
      { id: "ultra", settings: { reasoningEffort: "max" } },
    ])
  })

  test("routes Anthropic-backed models through the Anthropic-compatible package", () => {
    const known = new KnownCatalog([
      record("anthropic", "@opencode/ai/providers/anthropic", [
        catalogModel("anthropic", "claude-sonnet-4-6", {
          name: "Claude Sonnet 4.6",
          family: Model.Family.make("claude-sonnet"),
          capabilities: {
            tools: true,
            input: ["text", "image", "pdf"],
            output: ["text"],
            temperature: false,
          },
          limit: { context: 1_000_000, output: 128_000 },
          variants: anthropicVariants,
          time: { released: 456 },
        }),
      ]),
    ])

    const [routed] = buildModels({
      providerID: "cliproxyapi",
      protocol: "chat",
      anthropicRouting: true,
      catalog: [{ id: "claude-sonnet-4-6", ownedBy: "anthropic" }],
      knownCatalog: known,
    })

    expect(routed).toMatchObject({
      name: "Claude Sonnet 4.6",
      package: PACKAGE_ANTHROPIC,
      capabilities: { tools: true, input: ["text", "image"], output: ["text"], temperature: false },
      limit: { context: 1_000_000, output: 128_000 },
    })
    expect(routed?.variants).toEqual(anthropicVariants.map((variant) => ({ ...variant })))

    const [chat] = buildModels({
      providerID: "cliproxyapi",
      protocol: "chat",
      anthropicRouting: false,
      catalog: [{ id: "claude-sonnet-4-6", ownedBy: "anthropic" }],
      knownCatalog: known,
    })
    expect(chat?.package).toBeUndefined()
    expect(chat?.variants).toEqual([
      { id: "none", settings: { reasoningEffort: "none" } },
      { id: "low", settings: { reasoningEffort: "low" } },
      { id: "high", settings: { reasoningEffort: "high" } },
    ])
  })

  test("builds Responses API variants for the responses protocol", () => {
    const known = new KnownCatalog([
      record("openai", "@opencode/ai/providers/openai", [
        catalogModel("openai", "gpt-6.2-astra", {
          variants: [
            { id: Model.VariantID.make("low"), settings: { reasoningEffort: "low" } },
            { id: Model.VariantID.make("high"), settings: { reasoningEffort: "high" } },
          ],
        }),
      ]),
    ])

    const [model] = buildModels({
      providerID: "cliproxyapi",
      protocol: "responses",
      anthropicRouting: true,
      catalog: [{ id: "gpt-6.2-astra", ownedBy: "openai" }],
      knownCatalog: known,
    })

    expect(model?.package).toBeUndefined()
    expect(model?.variants).toEqual([
      {
        id: "low",
        settings: {
          reasoningEffort: "low",
          reasoningSummary: "auto",
          include: ["reasoning.encrypted_content"],
        },
      },
      {
        id: "high",
        settings: {
          reasoningEffort: "high",
          reasoningSummary: "auto",
          include: ["reasoning.encrypted_content"],
        },
      },
    ])
    expect(PACKAGE_OPENAI_RESPONSES).toBe("@opencode/ai/providers/openai-compatible/responses")
  })

  test("uses fetched models.dev metadata when the built-in catalog has no entry", () => {
    const raw = parseRawModelCatalog({
      "opencode-go": {
        npm: "@ai-sdk/openai-compatible",
        models: {
          "claude-haiku-5-5": {
            id: "claude-haiku-5-5",
            name: "Claude Haiku 5.5",
            family: "claude-haiku",
            attachment: true,
            reasoning: true,
            reasoning_options: [{ type: "effort", values: ["low", "medium", "high"] }],
            tool_call: true,
            modalities: { input: ["text", "image", "pdf"] },
            limit: { context: 1_000_000, output: 128_000 },
            provider: { npm: "@ai-sdk/anthropic" },
          },
        },
      },
    })

    const [model] = buildModels({
      providerID: "cliproxyapi",
      protocol: "chat",
      anthropicRouting: true,
      catalog: [{ id: "claude-haiku-5-5", ownedBy: "opencode-go" }],
      rawMetadata: raw,
    })

    expect(model).toMatchObject({
      name: "Claude Haiku 5.5",
      package: PACKAGE_ANTHROPIC,
      capabilities: { tools: true, input: ["text", "image"], output: ["text"] },
      limit: { context: 1_000_000, output: 128_000 },
    })
    expect(model?.variants).toEqual([
      {
        id: "low",
        settings: { thinking: { type: "adaptive", display: "summarized" }, effort: "low" },
      },
      {
        id: "medium",
        settings: { thinking: { type: "adaptive", display: "summarized" }, effort: "medium" },
      },
      {
        id: "high",
        settings: { thinking: { type: "adaptive", display: "summarized" }, effort: "high" },
      },
    ])
  })

  test("finds dated snapshot ids in the built-in catalog", () => {
    const known = new KnownCatalog([
      record("anthropic", "@opencode/ai/providers/anthropic", [
        catalogModel("anthropic", "claude-haiku-4-5", {
          name: "Claude 4.5 Haiku",
          limit: { context: 200_000, output: 64_000 },
          variants: anthropicVariants,
        }),
      ]),
    ])

    const [model] = buildModels({
      providerID: "cliproxyapi",
      protocol: "chat",
      anthropicRouting: true,
      catalog: [{ id: "claude-haiku-4-5-20251001", ownedBy: "anthropic" }],
      knownCatalog: known,
    })

    expect(model).toMatchObject({
      id: "claude-haiku-4-5-20251001",
      name: "Claude 4.5 Haiku",
      package: PACKAGE_ANTHROPIC,
      limit: { context: 200_000, output: 64_000 },
    })
  })

  test("handles unknown models with conservative heuristics", () => {
    const models = buildModels({
      providerID: "cliproxyapi",
      protocol: "chat",
      anthropicRouting: true,
      catalog: [
        { id: "custom-model" },
        { id: "gpt-oss-120b" },
      ],
    })

    const custom = models.find((model) => model.id === "custom-model")
    expect(custom).toMatchObject({
      name: "Custom Model",
      type: "chat",
      capabilities: { tools: true, input: ["text"], output: ["text"] },
      limit: { context: 200_000, output: 32_000 },
    })
    expect(custom?.package).toBeUndefined()
    expect(custom?.variants).toEqual([])

    const reasoning = models.find((model) => model.id === "gpt-oss-120b")
    expect(reasoning).toMatchObject({
      name: "GPT OSS 120b",
      capabilities: { tools: true, input: ["text", "image"], output: ["text"] },
    })
    expect(reasoning?.variants).toEqual([
      { id: "low", settings: { reasoningEffort: "low" } },
      { id: "medium", settings: { reasoningEffort: "medium" } },
      { id: "high", settings: { reasoningEffort: "high" } },
    ])
  })

  test("maps image models to the images package", () => {
    const known = new KnownCatalog([
      record("openai", "@opencode/ai/providers/openai", [
        catalogModel("openai", "gpt-image-2", {
          type: "image",
          capabilities: { tools: false, input: ["text", "image"], output: ["image"] },
        }),
      ]),
    ])

    const [image, video] = buildModels({
      providerID: "cliproxyapi",
      protocol: "chat",
      anthropicRouting: true,
      catalog: [
        { id: "gpt-image-2", ownedBy: "openai" },
        { id: "grok-imagine-video", ownedBy: "xai" },
      ],
      knownCatalog: known,
    })

    expect(image).toMatchObject({
      type: "image",
      package: PACKAGE_IMAGES,
      capabilities: { tools: false, input: ["text", "image"], output: ["image"] },
      variants: [],
    })
    expect(video).toMatchObject({
      type: "video",
      capabilities: { tools: false, input: ["text"], output: ["video"] },
      variants: [],
    })
    expect(video?.package).toBeUndefined()
  })

  test("uses the provider-level Anthropic package even for unknown models", () => {
    const known = new KnownCatalog([
      record("anthropic", "@opencode/ai/providers/anthropic", []),
    ])

    const [model] = buildModels({
      providerID: "cliproxyapi",
      protocol: "chat",
      anthropicRouting: true,
      catalog: [{ id: "claude-future-model", ownedBy: "anthropic" }],
      knownCatalog: known,
    })

    expect(model).toMatchObject({
      name: "Claude Future Model",
      package: PACKAGE_ANTHROPIC,
      capabilities: { tools: true, input: ["text", "image"], output: ["text"] },
      variants: [],
    })
  })
})
