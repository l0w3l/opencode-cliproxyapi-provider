export const DEFAULT_BASE_URL = "http://127.0.0.1:8317/v1";
export const DEFAULT_PROVIDER_ID = "cliproxyapi";
export const DEFAULT_PROVIDER_NAME = "CLIProxyAPI";
export const DEFAULT_DISCOVERY_TIMEOUT_MS = 10_000;
export const DEFAULT_REFRESH_INTERVAL_MS = 300_000;
export const DEFAULT_RETRY_INTERVAL_MS = 30_000;
export const DEFAULT_CODEX_CLIENT_VERSION = "0.171.0";
export function readOptions(input) {
    const raw = isRecord(input) ? input : {};
    const explicitURL = stringOption(raw.baseURL);
    const explicitKey = stringOption(raw.apiKey);
    const providerID = stringOption(raw.providerID) ?? DEFAULT_PROVIDER_ID;
    const providerName = stringOption(raw.providerName) ?? DEFAULT_PROVIDER_NAME;
    const modelMetadataURL = raw.modelMetadataURL === false ? undefined : stringOption(raw.modelMetadataURL);
    const managementApiKey = stringOption(raw.managementApiKey);
    const managementBaseURL = stringOption(raw.managementBaseURL);
    const codexDisabled = raw.codexCatalog === false || raw.codexClientVersion === false;
    return {
        ...(explicitURL ? { baseURL: explicitURL } : {}),
        ...(explicitKey ? { apiKey: explicitKey } : {}),
        providerID,
        providerName,
        protocol: raw.protocol === "responses" ? "responses" : "chat",
        anthropicRouting: raw.anthropicRouting !== false,
        ...(modelMetadataURL ? { modelMetadataURL } : {}),
        modelCost: raw.modelCost === true,
        ...(managementApiKey ? { managementApiKey } : {}),
        ...(managementBaseURL ? { managementBaseURL } : {}),
        codexCatalog: !codexDisabled,
        codexClientVersion: stringOption(raw.codexClientVersion) ?? DEFAULT_CODEX_CLIENT_VERSION,
        discoveryTimeoutMs: numberOption(raw.discoveryTimeoutMs, DEFAULT_DISCOVERY_TIMEOUT_MS),
        refreshIntervalMs: numberOption(raw.refreshIntervalMs, DEFAULT_REFRESH_INTERVAL_MS),
        retryIntervalMs: numberOption(raw.retryIntervalMs, DEFAULT_RETRY_INTERVAL_MS),
    };
}
export function stringOption(value) {
    return typeof value === "string" && value.trim() !== "" ? value.trim() : undefined;
}
function numberOption(value, fallback) {
    return typeof value === "number" && Number.isFinite(value) && value > 0
        ? Math.max(1, Math.floor(value))
        : fallback;
}
function isRecord(value) {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}
//# sourceMappingURL=options.js.map