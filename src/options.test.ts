import { describe, expect, test } from "vitest"
import {
  DEFAULT_BASE_URL,
  DEFAULT_CODEX_CLIENT_VERSION,
  DEFAULT_DISCOVERY_TIMEOUT_MS,
  DEFAULT_PROVIDER_ID,
  DEFAULT_PROVIDER_NAME,
  DEFAULT_REFRESH_INTERVAL_MS,
  DEFAULT_RETRY_INTERVAL_MS,
  readOptions,
} from "./options.js"

describe("readOptions", () => {
  test("applies defaults and ignores invalid values", () => {
    expect(readOptions(undefined)).toEqual({
      providerID: DEFAULT_PROVIDER_ID,
      providerName: DEFAULT_PROVIDER_NAME,
      protocol: "chat",
      anthropicRouting: true,
      modelCost: false,
      codexCatalog: true,
      codexClientVersion: DEFAULT_CODEX_CLIENT_VERSION,
      discoveryTimeoutMs: DEFAULT_DISCOVERY_TIMEOUT_MS,
      refreshIntervalMs: DEFAULT_REFRESH_INTERVAL_MS,
      retryIntervalMs: DEFAULT_RETRY_INTERVAL_MS,
    })
    expect(DEFAULT_BASE_URL).toBe("http://127.0.0.1:8317/v1")
    expect(readOptions({ discoveryTimeoutMs: -1, refreshIntervalMs: "fast" }).discoveryTimeoutMs).toBe(
      DEFAULT_DISCOVERY_TIMEOUT_MS,
    )
  })

  test("reads legacy and new options", () => {
    const options = readOptions({
      baseURL: " http://proxy.test:8317 ",
      apiKey: " key ",
      providerID: " my-proxy ",
      providerName: "My Proxy",
      protocol: "responses",
      anthropicRouting: false,
      modelMetadataURL: "https://metadata.test/api.json",
      modelCost: true,
      managementApiKey: " mgmt-secret ",
      managementBaseURL: " http://cliproxy.test:8317 ",
      codexCatalog: false,
      discoveryTimeoutMs: 2500.9,
      refreshIntervalMs: 1000,
      retryIntervalMs: 200,
    })
    expect(options).toMatchObject({
      baseURL: "http://proxy.test:8317",
      apiKey: "key",
      providerID: "my-proxy",
      providerName: "My Proxy",
      protocol: "responses",
      anthropicRouting: false,
      modelMetadataURL: "https://metadata.test/api.json",
      modelCost: true,
      managementApiKey: "mgmt-secret",
      managementBaseURL: "http://cliproxy.test:8317",
      codexCatalog: false,
      discoveryTimeoutMs: 2500,
      refreshIntervalMs: 1000,
      retryIntervalMs: 200,
    })
  })

  test("allows disabling metadata enrichment with false", () => {
    expect(readOptions({ modelMetadataURL: false }).modelMetadataURL).toBeUndefined()
    expect(readOptions({ codexClientVersion: false }).codexCatalog).toBe(false)
    expect(readOptions({ protocol: "other" }).protocol).toBe("chat")
    expect(readOptions({ modelCost: "yes" }).modelCost).toBe(false)
  })
})
