import { normalizeBaseURL } from "./catalog.js"
import type { PluginOptions } from "./options.js"
import { DEFAULT_BASE_URL, stringOption } from "./options.js"

export const CONNECT_BASE_URL_FIELD = {
  type: "string",
  key: "baseURL",
  title: "CLIProxyAPI URL",
  description: "URL of the CLIProxyAPI server. The default works for a local instance.",
  placeholder: DEFAULT_BASE_URL,
  default: DEFAULT_BASE_URL,
  pattern: "^https?://\\S+$",
  required: false,
} as const

export type BaseURLResolution = {
  /** URL used for discovery and API requests. */
  readonly baseURL: string
  /** URL the plugin writes into provider settings before user config overlays it. */
  readonly ownBaseURL: string
  /** Base URL explicitly configured through `providers.<id>.settings.baseURL`. */
  readonly configuredBaseURL?: string
  /** Whether `/connect` should ask for the server URL. */
  readonly showBaseURLField: boolean
}

export function resolveBaseURL(input: {
  readonly options: PluginOptions
  readonly envBaseURL?: string
  readonly credentialBaseURL?: string
  readonly providerBaseURL?: string
  readonly writtenBaseURL?: string
}): BaseURLResolution {
  const optionBaseURL = normalizeOptionalBaseURL(input.options.baseURL)
  const envBaseURL = normalizeOptionalBaseURL(input.envBaseURL)
  const connectionBaseURL = normalizeOptionalBaseURL(input.credentialBaseURL)
  const ownBaseURL = optionBaseURL ?? envBaseURL ?? connectionBaseURL ?? DEFAULT_BASE_URL

  const providerBaseURL = normalizeOptionalBaseURL(input.providerBaseURL)
  const writtenBaseURL = normalizeOptionalBaseURL(input.writtenBaseURL)
  const configuredBaseURL =
    providerBaseURL !== undefined && providerBaseURL !== writtenBaseURL ? providerBaseURL : undefined

  return {
    baseURL: configuredBaseURL ?? ownBaseURL,
    ownBaseURL,
    ...(configuredBaseURL ? { configuredBaseURL } : {}),
    showBaseURLField: configuredBaseURL === undefined && optionBaseURL === undefined && envBaseURL === undefined,
  }
}

export function credentialBaseURL(metadata: unknown): string | undefined {
  if (!isRecord(metadata)) return undefined
  return normalizeOptionalBaseURL(stringOption(metadata.baseURL))
}

export function normalizeOptionalBaseURL(value: string | undefined): string | undefined {
  const candidate = stringOption(value)
  if (!candidate) return undefined
  try {
    return normalizeBaseURL(candidate)
  } catch {
    return undefined
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}
