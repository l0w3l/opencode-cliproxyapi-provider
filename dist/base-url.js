import { normalizeBaseURL } from "./catalog.js";
import { DEFAULT_BASE_URL, stringOption } from "./options.js";
export const CONNECT_BASE_URL_FIELD = {
    type: "string",
    key: "baseURL",
    title: "CLIProxyAPI URL",
    description: "URL of the CLIProxyAPI server. The default works for a local instance.",
    placeholder: DEFAULT_BASE_URL,
    default: DEFAULT_BASE_URL,
    pattern: "^https?://\\S+$",
    required: false,
};
export function resolveBaseURL(input) {
    const optionBaseURL = normalizeOptionalBaseURL(input.options.baseURL);
    const envBaseURL = normalizeOptionalBaseURL(input.envBaseURL);
    const connectionBaseURL = normalizeOptionalBaseURL(input.credentialBaseURL);
    const ownBaseURL = optionBaseURL ?? envBaseURL ?? connectionBaseURL ?? DEFAULT_BASE_URL;
    const providerBaseURL = normalizeOptionalBaseURL(input.providerBaseURL);
    const writtenBaseURL = normalizeOptionalBaseURL(input.writtenBaseURL);
    const configuredBaseURL = providerBaseURL !== undefined && providerBaseURL !== writtenBaseURL ? providerBaseURL : undefined;
    return {
        baseURL: configuredBaseURL ?? ownBaseURL,
        ownBaseURL,
        ...(configuredBaseURL ? { configuredBaseURL } : {}),
        showBaseURLField: configuredBaseURL === undefined && optionBaseURL === undefined && envBaseURL === undefined,
    };
}
export function credentialBaseURL(metadata) {
    if (!isRecord(metadata))
        return undefined;
    return normalizeOptionalBaseURL(stringOption(metadata.baseURL));
}
export function normalizeOptionalBaseURL(value) {
    const candidate = stringOption(value);
    if (!candidate)
        return undefined;
    try {
        return normalizeBaseURL(candidate);
    }
    catch {
        return undefined;
    }
}
function isRecord(value) {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}
//# sourceMappingURL=base-url.js.map