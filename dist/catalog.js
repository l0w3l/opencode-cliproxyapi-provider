export class CatalogRequestError extends Error {
    status;
    url;
    constructor(message, input = {}) {
        super(message);
        this.name = "CatalogRequestError";
        if (input.status !== undefined)
            this.status = input.status;
        if (input.url !== undefined)
            this.url = input.url;
    }
}
export function normalizeBaseURL(value) {
    const url = new URL(value);
    if (url.protocol !== "http:" && url.protocol !== "https:") {
        throw new Error(`CLIProxyAPI baseURL must use http or https: ${value}`);
    }
    url.hash = "";
    url.search = "";
    const pathname = url.pathname.replace(/\/+$/, "");
    url.pathname = pathname.endsWith("/v1") ? pathname : `${pathname}/v1`;
    return url.toString().replace(/\/$/, "");
}
export function parseCatalog(input) {
    if (!isRecord(input)) {
        throw new CatalogRequestError("CLIProxyAPI returned a non-object model catalog");
    }
    if (!Array.isArray(input.data)) {
        throw new CatalogRequestError("CLIProxyAPI model catalog is missing the data array");
    }
    const unique = new Map();
    for (const item of input.data) {
        if (!isRecord(item))
            continue;
        if (typeof item.id !== "string")
            continue;
        const id = item.id.trim();
        if (id === "" || unique.has(id))
            continue;
        unique.set(id, parseCatalogModel(item, id));
    }
    if (unique.size === 0) {
        throw new CatalogRequestError("CLIProxyAPI returned no usable models");
    }
    return [...unique.values()];
}
function parseCatalogModel(item, id) {
    const ownedBy = stringValue(item.owned_by);
    const name = stringValue(item.display_name) ?? stringValue(item.name);
    const family = stringValue(item.family);
    const type = stringValue(item.type);
    const limit = parseCatalogLimit(item);
    const inputModalities = parseInputModalities(item);
    const thinking = item.thinking;
    const thinkingRecord = isRecord(thinking) ? thinking : undefined;
    const thinkingSupported = booleanValue(item.thinking_supported) ??
        booleanValue(item.reasoning) ??
        booleanValue(thinking) ??
        (thinkingRecord ? true : undefined);
    const reasoningLevels = parseReasoningLevels(item.supported_reasoning_levels) ??
        (thinkingRecord ? parseReasoningLevels(thinkingRecord.levels) : undefined) ??
        parseReasoningLevels(item.reasoning_levels);
    const defaultReasoningLevel = stringValue(item.default_reasoning_level);
    const multiAgentReasoningEffort = stringValue(item.multi_agent_reasoning_effort);
    const toolCall = booleanValue(item.tool_call) ?? booleanValue(item.toolCall);
    const temperature = booleanValue(item.temperature);
    const released = parseReleased(item);
    const priority = finiteNumber(item.priority);
    return {
        id,
        ...(ownedBy ? { ownedBy } : {}),
        ...(name ? { name } : {}),
        ...(family ? { family } : {}),
        ...(type ? { type } : {}),
        ...(limit ? { limit } : {}),
        ...(inputModalities ? { inputModalities } : {}),
        ...(thinkingSupported !== undefined ? { thinkingSupported } : {}),
        ...(reasoningLevels !== undefined ? { reasoningLevels } : {}),
        ...(defaultReasoningLevel ? { defaultReasoningLevel } : {}),
        ...(multiAgentReasoningEffort ? { multiAgentReasoningEffort } : {}),
        ...(toolCall !== undefined ? { toolCall } : {}),
        ...(temperature !== undefined ? { temperature } : {}),
        ...(released !== undefined ? { released } : {}),
        ...(priority !== undefined ? { priority } : {}),
    };
}
function parseCatalogLimit(item) {
    const nested = isRecord(item.limit) ? item.limit : undefined;
    const context = positiveInt(item.max_context_length) ??
        positiveInt(item.context_length) ??
        positiveInt(item.max_context_window) ??
        positiveInt(item.context_window) ??
        positiveInt(nested?.context);
    const input = positiveInt(item.inputTokenLimit) ??
        positiveInt(item.input_token_limit) ??
        positiveInt(nested?.input);
    const output = positiveInt(item.max_completion_tokens) ??
        positiveInt(item.max_output_tokens) ??
        positiveInt(item.max_tokens) ??
        positiveInt(item.outputTokenLimit) ??
        positiveInt(item.output_token_limit) ??
        positiveInt(nested?.output);
    if (context === undefined && input === undefined && output === undefined)
        return undefined;
    return {
        ...(context !== undefined ? { context } : {}),
        ...(input !== undefined ? { input } : {}),
        ...(output !== undefined ? { output } : {}),
    };
}
function parseInputModalities(item) {
    const modalities = isRecord(item.modalities) ? item.modalities : undefined;
    return (parseModalityList(item.input_modalities) ??
        parseModalityList(item.inputModalities) ??
        parseModalityList(item.supportedInputModalities) ??
        parseModalityList(item.supported_input_modalities) ??
        parseModalityList(modalities?.input));
}
function parseModalityList(value) {
    if (!Array.isArray(value))
        return undefined;
    const result = [];
    for (const item of value) {
        if (typeof item !== "string")
            continue;
        const normalized = item.trim().toLowerCase();
        if (normalized === "" || result.includes(normalized))
            continue;
        result.push(normalized);
    }
    return result.length > 0 ? result : undefined;
}
function parseReasoningLevels(input) {
    if (!Array.isArray(input))
        return undefined;
    const result = [];
    for (const raw of input) {
        const effort = typeof raw === "string"
            ? raw.trim()
            : isRecord(raw)
                ? (stringValue(raw.effort) ?? stringValue(raw.level))
                : undefined;
        if (!effort)
            continue;
        const lower = effort.toLowerCase();
        if (lower === "default" || lower === "unsupported")
            continue;
        if (result.some((item) => item.toLowerCase() === lower))
            continue;
        result.push(effort);
    }
    return result;
}
function parseReleased(item) {
    const created = finiteNumber(item.created);
    if (created !== undefined && created > 0) {
        return Math.floor(created < 1e12 ? created * 1000 : created);
    }
    const createdAt = stringValue(item.created_at);
    if (createdAt) {
        const parsed = Date.parse(createdAt);
        if (Number.isFinite(parsed) && parsed > 0)
            return parsed;
    }
    return undefined;
}
export async function discoverModels(input) {
    const url = `${input.baseURL}/models`;
    const timeout = requestSignal(input.timeoutMs, input.signal);
    try {
        const response = await (input.fetcher ?? fetch)(url, {
            headers: requestHeaders(input.apiKey),
            signal: timeout.signal,
        });
        if (!response.ok)
            throw await responseError("model discovery", url, response);
        let payload;
        try {
            payload = await response.json();
        }
        catch (error) {
            throw new CatalogRequestError(`CLIProxyAPI model discovery returned invalid JSON: ${errorMessage(error)}`, { url });
        }
        return parseCatalog(payload);
    }
    catch (error) {
        if (error instanceof CatalogRequestError)
            throw error;
        throw new CatalogRequestError(`CLIProxyAPI model discovery request failed: ${errorMessage(error)}`, { url });
    }
    finally {
        timeout.dispose();
    }
}
export function parseCodexCatalog(input) {
    if (!isRecord(input) || !Array.isArray(input.models)) {
        throw new CatalogRequestError("CLIProxyAPI Codex model catalog is missing the models array");
    }
    const models = new Map();
    for (const raw of input.models) {
        if (!isRecord(raw))
            continue;
        const id = typeof raw.slug === "string" && raw.slug.trim() !== ""
            ? raw.slug.trim()
            : typeof raw.id === "string" && raw.id.trim() !== ""
                ? raw.id.trim()
                : undefined;
        if (!id || models.has(id))
            continue;
        const levels = parseReasoningLevels(raw.supported_reasoning_levels);
        const inputModalities = parseModalityList(raw.input_modalities);
        const displayName = stringValue(raw.display_name);
        const context = positiveInt(raw.context_window) ?? positiveInt(raw.max_context_window);
        const output = positiveInt(raw.max_tokens) ?? positiveInt(raw.max_output_tokens);
        const defaultReasoningLevel = stringValue(raw.default_reasoning_level);
        const multiAgentReasoningEffort = stringValue(raw.multi_agent_reasoning_effort);
        const priority = finiteNumber(raw.priority);
        models.set(id, {
            id,
            ...(displayName ? { name: displayName } : {}),
            ...(context !== undefined ? { context } : {}),
            ...(output !== undefined ? { output } : {}),
            ...(inputModalities ? { inputModalities } : {}),
            ...(typeof raw.thinking_supported === "boolean" ? { thinkingSupported: raw.thinking_supported } : {}),
            ...(levels !== undefined ? { reasoningLevels: levels } : {}),
            ...(defaultReasoningLevel ? { defaultReasoningLevel } : {}),
            ...(multiAgentReasoningEffort ? { multiAgentReasoningEffort } : {}),
            ...(priority !== undefined ? { priority } : {}),
        });
    }
    return models;
}
export async function discoverCodexCatalog(input) {
    const url = `${input.baseURL}/models?client_version=${encodeURIComponent(input.clientVersion)}`;
    const timeout = requestSignal(input.timeoutMs, input.signal);
    try {
        const response = await (input.fetcher ?? fetch)(url, {
            headers: requestHeaders(input.apiKey),
            signal: timeout.signal,
        });
        if (!response.ok)
            throw await responseError("model catalog", url, response);
        let payload;
        try {
            payload = await response.json();
        }
        catch (error) {
            throw new CatalogRequestError(`CLIProxyAPI model catalog returned invalid JSON: ${errorMessage(error)}`, { url });
        }
        return parseCodexCatalog(payload);
    }
    catch (error) {
        if (error instanceof CatalogRequestError)
            throw error;
        throw new CatalogRequestError(`CLIProxyAPI model catalog request failed: ${errorMessage(error)}`, { url });
    }
    finally {
        timeout.dispose();
    }
}
export function requestHeaders(apiKey) {
    const headers = new Headers({ Accept: "application/json" });
    if (apiKey)
        headers.set("Authorization", `Bearer ${apiKey}`);
    return headers;
}
export function requestSignal(timeoutMs, outer) {
    const controller = new AbortController();
    const timer = setTimeout(() => {
        controller.abort(new DOMException(`Request timed out after ${timeoutMs}ms`, "TimeoutError"));
    }, timeoutMs);
    const onAbort = () => controller.abort(outer?.reason);
    if (outer) {
        if (outer.aborted)
            controller.abort(outer.reason);
        else
            outer.addEventListener("abort", onAbort, { once: true });
    }
    return {
        signal: controller.signal,
        dispose() {
            clearTimeout(timer);
            outer?.removeEventListener("abort", onAbort);
        },
    };
}
async function responseError(kind, url, response) {
    let detail = "";
    try {
        detail = (await response.text()).trim().slice(0, 300);
    }
    catch {
        // Ignore an unreadable error body.
    }
    return new CatalogRequestError(`CLIProxyAPI ${kind} failed with HTTP ${response.status}${detail ? `: ${detail}` : ""}`, { status: response.status, url });
}
export function errorMessage(error) {
    return error instanceof Error ? error.message : String(error);
}
function positiveInt(value) {
    return typeof value === "number" && Number.isFinite(value) && value > 0 ? Math.floor(value) : undefined;
}
function finiteNumber(value) {
    return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}
function booleanValue(value) {
    return typeof value === "boolean" ? value : undefined;
}
function stringValue(value) {
    return typeof value === "string" && value.trim() !== "" ? value.trim() : undefined;
}
function isRecord(value) {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}
//# sourceMappingURL=catalog.js.map