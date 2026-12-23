import { describe, expect, test } from "vitest"
import {
  CatalogRequestError,
  discoverCodexCatalog,
  discoverModels,
  normalizeBaseURL,
  parseCatalog,
  parseCodexCatalog,
} from "./catalog.js"

describe("normalizeBaseURL", () => {
  test.each([
    ["http://cliproxy.test:8317", "http://cliproxy.test:8317/v1"],
    ["http://cliproxy.test:8317/", "http://cliproxy.test:8317/v1"],
    ["http://cliproxy.test:8317/v1", "http://cliproxy.test:8317/v1"],
    ["http://cliproxy.test:8317/v1/", "http://cliproxy.test:8317/v1"],
    ["https://example.com/proxy/", "https://example.com/proxy/v1"],
    ["https://example.com/proxy/v1?x=1#frag", "https://example.com/proxy/v1"],
  ])("%s becomes %s", (input, expected) => {
    expect(normalizeBaseURL(input)).toBe(expected)
  })

  test("rejects non-http protocols", () => {
    expect(() => normalizeBaseURL("file:///tmp/proxy")).toThrow("must use http or https")
  })
})

describe("parseCatalog", () => {
  test("returns unique valid models", () => {
    expect(
      parseCatalog({
        object: "list",
        data: [
          { id: "gpt-6.2-astra", object: "model", owned_by: "openai" },
          { id: "claude-sonnet-4-6", object: "model" },
          { id: "gpt-6.2-astra", object: "model", owned_by: "other" },
          { id: "  " },
          null,
        ],
      }),
    ).toEqual([
      { id: "gpt-6.2-astra", ownedBy: "openai" },
      { id: "claude-sonnet-4-6" },
    ])
  })

  test("rejects malformed responses", () => {
    expect(() => parseCatalog([])).toThrow("non-object model catalog")
    expect(() => parseCatalog({ data: {} })).toThrow("missing the data array")
    expect(() => parseCatalog({ data: [] })).toThrow("no usable models")
  })

  test("parses extended metadata fields from forks and response interceptors", () => {
    const released = Date.parse("2026-02-17T00:00:00Z")
    expect(
      parseCatalog({
        data: [
          {
            id: "claude-opus-5-5",
            owned_by: "anthropic",
            display_name: "Claude Opus 5.5",
            family: "claude-opus",
            type: "chat",
            context_length: 1_000_000,
            max_context_length: 1_050_000,
            max_completion_tokens: 128_000,
            inputTokenLimit: 900_000,
            supportedInputModalities: ["TEXT", "IMAGE", "pdf", "image"],
            supported_reasoning_levels: ["low", "high", "default", "unsupported"],
            default_reasoning_level: "high",
            multi_agent_reasoning_effort: "max",
            tool_call: true,
            temperature: false,
            created: 1_790_035_200,
            priority: 7,
          },
          {
            id: "thinking-model",
            thinking: { levels: ["low", "medium", { effort: "high" }] },
          },
          {
            id: "non-reasoning-model",
            reasoning: false,
          },
          {
            id: "nested-limit",
            limit: { context: 1_000, input: 800, output: 100 },
            modalities: { input: ["text", "audio"] },
            created_at: "2026-02-17T00:00:00Z",
          },
        ],
      }),
    ).toEqual([
      {
        id: "claude-opus-5-5",
        ownedBy: "anthropic",
        name: "Claude Opus 5.5",
        family: "claude-opus",
        type: "chat",
        limit: { context: 1_050_000, input: 900_000, output: 128_000 },
        inputModalities: ["text", "image", "pdf"],
        reasoningLevels: ["low", "high"],
        defaultReasoningLevel: "high",
        multiAgentReasoningEffort: "max",
        toolCall: true,
        temperature: false,
        released: 1_790_035_200_000,
        priority: 7,
      },
      {
        id: "thinking-model",
        thinkingSupported: true,
        reasoningLevels: ["low", "medium", "high"],
      },
      {
        id: "non-reasoning-model",
        thinkingSupported: false,
      },
      {
        id: "nested-limit",
        limit: { context: 1_000, input: 800, output: 100 },
        inputModalities: ["text", "audio"],
        released,
      },
    ])
  })
})

describe("discoverModels", () => {
  test("uses bearer authentication", async () => {
    let url = ""
    let authorization = ""
    const models = await discoverModels({
      baseURL: "http://cliproxy.test/v1",
      apiKey: "secret",
      timeoutMs: 1_000,
      fetcher: async (input, init) => {
        url = String(input)
        authorization = new Headers(init?.headers).get("authorization") ?? ""
        return Response.json({ data: [{ id: "gemini-4-argon", owned_by: "google" }] })
      },
    })

    expect(url).toBe("http://cliproxy.test/v1/models")
    expect(authorization).toBe("Bearer secret")
    expect(models).toEqual([{ id: "gemini-4-argon", ownedBy: "google" }])
  })

  test("omits authorization without a key", async () => {
    let authorization: string | null = "missing"
    await discoverModels({
      baseURL: "http://cliproxy.test/v1",
      timeoutMs: 1_000,
      fetcher: async (_input, init) => {
        authorization = new Headers(init?.headers).get("authorization")
        return Response.json({ data: [{ id: "model" }] })
      },
    })
    expect(authorization).toBeNull()
  })

  test("reports an API error with status and detail", async () => {
    await expect(
      discoverModels({
        baseURL: "http://cliproxy.test/v1",
        timeoutMs: 1_000,
        fetcher: async () => Response.json({ error: "Missing API key" }, { status: 401 }),
      }),
    ).rejects.toMatchObject({
      name: "CatalogRequestError",
      status: 401,
      message: 'CLIProxyAPI model discovery failed with HTTP 401: {"error":"Missing API key"}',
    })
  })

  test("wraps network errors", async () => {
    await expect(
      discoverModels({
        baseURL: "http://cliproxy.test/v1",
        timeoutMs: 1_000,
        fetcher: async () => {
          throw new Error("connection refused")
        },
      }),
    ).rejects.toThrow("CLIProxyAPI model discovery request failed: connection refused")
  })

  test("times out slow requests", async () => {
    await expect(
      discoverModels({
        baseURL: "http://cliproxy.test/v1",
        timeoutMs: 20,
        fetcher: (_input, init) =>
          new Promise((_resolve, reject) => {
            init?.signal?.addEventListener("abort", () => reject(init.signal?.reason))
          }),
      }),
    ).rejects.toThrow("Request timed out after 20ms")
  })
})

describe("parseCodexCatalog", () => {
  test("extracts model metadata from the Codex catalog", () => {
    const models = parseCodexCatalog({
      models: [
        {
          slug: "gpt-6.2-astra",
          display_name: "GPT-6.2 Astra",
          context_window: 272000,
          max_tokens: 128000,
          input_modalities: ["text", "image", "audio"],
          thinking_supported: true,
          supported_reasoning_levels: [
            { effort: "low", description: "Low" },
            { effort: "medium" },
            { effort: "high" },
            { effort: "unsupported" },
          ],
          default_reasoning_level: "medium",
          multi_agent_reasoning_effort: "xhigh",
          priority: 4,
        },
        { slug: "gpt-6.2-astra", display_name: "Duplicate" },
        { id: "fallback-id", max_context_window: 100000, max_output_tokens: 8000 },
        null,
      ],
    })

    expect([...models.keys()]).toEqual(["gpt-6.2-astra", "fallback-id"])
    expect(models.get("gpt-6.2-astra")).toEqual({
      id: "gpt-6.2-astra",
      name: "GPT-6.2 Astra",
      context: 272000,
      output: 128000,
      inputModalities: ["text", "image", "audio"],
      thinkingSupported: true,
      reasoningLevels: ["low", "medium", "high"],
      defaultReasoningLevel: "medium",
      multiAgentReasoningEffort: "xhigh",
      priority: 4,
    })
    expect(models.get("fallback-id")).toEqual({
      id: "fallback-id",
      context: 100000,
      output: 8000,
    })
  })

  test("rejects other response shapes", () => {
    expect(() => parseCodexCatalog({ data: [] })).toThrow("missing the models array")
    expect(() => parseCodexCatalog(null)).toThrow("missing the models array")
  })
})

describe("discoverCodexCatalog", () => {
  test("requests the catalog with client_version and auth", async () => {
    let url = ""
    let authorization = ""
    const models = await discoverCodexCatalog({
      baseURL: "http://cliproxy.test/v1",
      apiKey: "secret",
      clientVersion: "0.171.0",
      timeoutMs: 1_000,
      fetcher: async (input, init) => {
        url = String(input)
        authorization = new Headers(init?.headers).get("authorization") ?? ""
        return Response.json({ models: [{ slug: "gpt-5.5", context_window: 272000 }] })
      },
    })

    expect(url).toBe("http://cliproxy.test/v1/models?client_version=0.171.0")
    expect(authorization).toBe("Bearer secret")
    expect(models.get("gpt-5.5")).toEqual({ id: "gpt-5.5", context: 272000 })
  })

  test("keeps HTTP failures as CatalogRequestError", async () => {
    const error = await discoverCodexCatalog({
      baseURL: "http://cliproxy.test/v1",
      clientVersion: "cpa",
      timeoutMs: 1_000,
      fetcher: async () => new Response("nope", { status: 404 }),
    }).catch((cause) => cause)
    expect(error).toBeInstanceOf(CatalogRequestError)
    expect(error).toMatchObject({ status: 404 })
  })
})
