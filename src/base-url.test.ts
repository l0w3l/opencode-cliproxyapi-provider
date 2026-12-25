import { describe, expect, test } from "vitest"
import {
  CONNECT_BASE_URL_FIELD,
  credentialBaseURL,
  normalizeOptionalBaseURL,
  resolveBaseURL,
} from "./base-url.js"
import { DEFAULT_BASE_URL, readOptions } from "./options.js"

describe("resolveBaseURL", () => {
  test("defaults to a local URL and shows the connect field", () => {
    expect(resolveBaseURL({ options: readOptions(undefined) })).toEqual({
      baseURL: DEFAULT_BASE_URL,
      ownBaseURL: DEFAULT_BASE_URL,
      showBaseURLField: true,
    })
    expect(CONNECT_BASE_URL_FIELD.key).toBe("baseURL")
    expect(CONNECT_BASE_URL_FIELD.default).toBe(DEFAULT_BASE_URL)
  })

  test("prefers plugin option and environment URLs and hides the connect field", () => {
    expect(
      resolveBaseURL({
        options: readOptions({ baseURL: "http://option.test:8317/" }),
        envBaseURL: "http://env.test:8317",
      }),
    ).toEqual({
      baseURL: "http://option.test:8317/v1",
      ownBaseURL: "http://option.test:8317/v1",
      showBaseURLField: false,
    })
    expect(
      resolveBaseURL({
        options: readOptions(undefined),
        envBaseURL: "https://env.test:8317",
      }),
    ).toEqual({
      baseURL: "https://env.test:8317/v1",
      ownBaseURL: "https://env.test:8317/v1",
      showBaseURLField: false,
    })
  })

  test("uses the URL stored with the active connection", () => {
    expect(
      resolveBaseURL({
        options: readOptions(undefined),
        credentialBaseURL: "http://credential.test:8317",
        providerBaseURL: DEFAULT_BASE_URL,
        writtenBaseURL: DEFAULT_BASE_URL,
      }),
    ).toEqual({
      baseURL: "http://credential.test:8317/v1",
      ownBaseURL: "http://credential.test:8317/v1",
      showBaseURLField: true,
    })
  })

  test("lets explicit provider config override the connection URL and hides the connect field", () => {
    expect(
      resolveBaseURL({
        options: readOptions(undefined),
        credentialBaseURL: "http://credential.test:8317",
        providerBaseURL: "http://config.test:8317",
        writtenBaseURL: "http://credential.test:8317/v1",
      }),
    ).toEqual({
      baseURL: "http://config.test:8317/v1",
      ownBaseURL: "http://credential.test:8317/v1",
      configuredBaseURL: "http://config.test:8317/v1",
      showBaseURLField: false,
    })
  })

  test("does not treat the plugin's own last written URL as explicit provider config", () => {
    expect(
      resolveBaseURL({
        options: readOptions(undefined),
        providerBaseURL: "http://old.test:8317/v1",
        writtenBaseURL: "http://old.test:8317/v1",
      }),
    ).toEqual({
      baseURL: DEFAULT_BASE_URL,
      ownBaseURL: DEFAULT_BASE_URL,
      showBaseURLField: true,
    })
  })

  test("keeps an explicit provider config after the connection is removed", () => {
    expect(
      resolveBaseURL({
        options: readOptions(undefined),
        providerBaseURL: "http://config.test:8317/v1",
        writtenBaseURL: "http://old.test:8317/v1",
      }),
    ).toEqual({
      baseURL: "http://config.test:8317/v1",
      ownBaseURL: DEFAULT_BASE_URL,
      configuredBaseURL: "http://config.test:8317/v1",
      showBaseURLField: false,
    })
  })

  test("ignores invalid URLs", () => {
    expect(
      resolveBaseURL({
        options: readOptions({ baseURL: "ftp://option.test" }),
        envBaseURL: "not a url",
        credentialBaseURL: "file:///tmp/proxy",
      }),
    ).toEqual({
      baseURL: DEFAULT_BASE_URL,
      ownBaseURL: DEFAULT_BASE_URL,
      showBaseURLField: true,
    })
  })
})

describe("credentialBaseURL", () => {
  test("reads and normalizes baseURL from credential metadata", () => {
    expect(credentialBaseURL({ baseURL: "https://proxy.test:8317" })).toBe("https://proxy.test:8317/v1")
    expect(credentialBaseURL({ baseURL: " https://proxy.test/custom/ " })).toBe(
      "https://proxy.test/custom/v1",
    )
    expect(credentialBaseURL({ baseURL: 42 })).toBeUndefined()
    expect(credentialBaseURL({ baseURL: "ftp://proxy.test" })).toBeUndefined()
    expect(credentialBaseURL(undefined)).toBeUndefined()
  })
})

describe("normalizeOptionalBaseURL", () => {
  test("normalizes valid values and ignores invalid ones", () => {
    expect(normalizeOptionalBaseURL("http://127.0.0.1:8317")).toBe(DEFAULT_BASE_URL)
    expect(normalizeOptionalBaseURL(" http://127.0.0.1:8317/v1 ")).toBe(DEFAULT_BASE_URL)
    expect(normalizeOptionalBaseURL("http://localhost:8317")).toBe("http://localhost:8317/v1")
    expect(normalizeOptionalBaseURL("")).toBeUndefined()
    expect(normalizeOptionalBaseURL("mailto:test@example.com")).toBeUndefined()
  })
})
