import { describe, expect, test } from "vitest"
import {
  findRawModel,
  orderedProviderCandidates,
  parseRawModelCatalog,
  parseRawModel,
} from "./metadata.js"

describe("orderedProviderCandidates", () => {
  test("maps CLIProxyAPI owners to models.dev providers", () => {
    expect(orderedProviderCandidates("moonshot", "kimi-k2.6").slice(0, 3)).toEqual([
      "moonshot",
      "moonshotai",
      "openai",
    ])
    expect(orderedProviderCandidates("anthropic", "claude-sonnet-4-6").slice(0, 3)).toEqual([
      "anthropic",
      "opencode-go",
      "opencode",
    ])
    expect(orderedProviderCandidates(undefined, "gemini-4-argon").slice(0, 3)).toEqual([
      "google",
      "opencode-go",
      "opencode",
    ])
    expect(orderedProviderCandidates(undefined, "claude-sonnet-5").slice(0, 3)).toEqual([
      "anthropic",
      "opencode-go",
      "opencode",
    ])
  })
})

describe("parseRawModel", () => {
  test("parses models.dev fields", () => {
    expect(
      parseRawModel(
        {
          id: "claude-sonnet-4-6",
          name: "Claude Sonnet 4.6",
          family: "claude-sonnet",
          attachment: true,
          reasoning: true,
          reasoning_options: [
            { type: "effort", values: ["low", "medium", "high", "default"] },
            { type: "toggle" },
            { type: "budget_tokens", min: 1024, max: 63999 },
          ],
          tool_call: true,
          temperature: false,
          modalities: { input: ["text", "image", "pdf"], output: ["text"] },
          limit: { context: 1_000_000, input: 900_000, output: 128_000 },
          release_date: "2026-02-17",
          type: "chat",
          provider: { npm: "@ai-sdk/anthropic" },
        },
        "claude-sonnet-4-6",
      ),
    ).toEqual({
      id: "claude-sonnet-4-6",
      name: "Claude Sonnet 4.6",
      family: "claude-sonnet",
      npm: "@ai-sdk/anthropic",
      attachment: true,
      reasoning: true,
      reasoningOptions: [
        { type: "effort", values: ["low", "medium", "high"] },
        { type: "toggle" },
        { type: "budget_tokens", min: 1024, max: 63999 },
      ],
      toolCall: true,
      temperature: false,
      inputModalities: ["text", "image", "pdf"],
      limit: { context: 1_000_000, input: 900_000, output: 128_000 },
      released: Date.parse("2026-02-17"),
      type: "chat",
    })
  })

  test("parses cost and status from models.dev", () => {
    expect(
      parseRawModel(
        {
          id: "tiered-model",
          status: "deprecated",
          cost: {
            input: 2,
            output: 12,
            cache_read: 0.2,
            cache_write: 0.5,
            tiers: [
              {
                input: 4,
                output: 18,
                cache_read: 0.4,
                cache_write: 0.5,
                tier: { type: "context", size: 200_000 },
              },
              {
                input: 1,
                output: 2,
                tier: { type: "other", size: 1 },
              },
            ],
          },
        },
        "tiered-model",
      ),
    ).toEqual({
      id: "tiered-model",
      cost: [
        { input: 2, output: 12, cacheRead: 0.2, cacheWrite: 0.5 },
        {
          input: 4,
          output: 18,
          cacheRead: 0.4,
          cacheWrite: 0.5,
          tier: { type: "context", size: 200_000 },
        },
      ],
      status: "deprecated",
    })

    expect(
      parseRawModel(
        {
          cost: {
            input: 0,
            output: 0,
            context_over_200k: { input: 1, output: 2 },
          },
          status: "experimental",
        },
        "free-model",
      ),
    ).toEqual({
      id: "free-model",
      cost: [
        { input: 0, output: 0 },
        { input: 1, output: 2, tier: { type: "context", size: 200_000 } },
      ],
    })
  })
})

describe("raw model lookup", () => {
  const catalog = parseRawModelCatalog({
    moonshotai: {
      npm: "@ai-sdk/openai-compatible",
      models: {
        "kimi-k2.6": { id: "kimi-k2.6", name: "Kimi K2.6", limit: { context: 262144, output: 65536 } },
      },
    },
    anthropic: {
      npm: "@ai-sdk/anthropic",
      models: {
        "claude-sonnet-4-6": {
          id: "claude-sonnet-4-6",
          name: "Claude Sonnet 4.6",
          reasoning: true,
          limit: { context: 1000000, output: 128000 },
        },
      },
    },
    "opencode-go": {
      npm: "@ai-sdk/openai-compatible",
      models: {
        "minimax-m2.7": {
          id: "minimax-m2.7",
          name: "MiniMax-M2.7",
          provider: { npm: "@ai-sdk/anthropic" },
          limit: { context: 204800, output: 131072 },
        },
      },
    },
  })

  test("resolves aliases, dated snapshots, and model-level npm", () => {
    expect(findRawModel(catalog, "moonshot", "kimi-k2.6")).toMatchObject({
      providerID: "moonshotai",
      providerNpm: "@ai-sdk/openai-compatible",
      model: { name: "Kimi K2.6" },
    })
    expect(findRawModel(catalog, "anthropic", "claude-sonnet-4-6-20260217")).toMatchObject({
      providerID: "anthropic",
      providerNpm: "@ai-sdk/anthropic",
      model: { name: "Claude Sonnet 4.6" },
    })
    expect(findRawModel(catalog, "", "minimax-m2.7")).toMatchObject({
      providerID: "opencode-go",
      model: { npm: "@ai-sdk/anthropic" },
    })
  })

  test("returns the provider npm when the model is not listed", () => {
    expect(findRawModel(catalog, "anthropic", "claude-future-model")).toEqual({
      providerID: "anthropic",
      providerNpm: "@ai-sdk/anthropic",
    })
  })

  test("finds model-level npm from a provider that does not own the model", () => {
    expect(findRawModel(catalog, "unknown-owner", "minimax-m2.7")).toMatchObject({
      providerID: "opencode-go",
      model: { npm: "@ai-sdk/anthropic" },
    })
  })
})
