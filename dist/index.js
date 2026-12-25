import { Integration, Plugin } from "@opencode/plugin";
import { CONNECT_BASE_URL_FIELD, credentialBaseURL, resolveBaseURL } from "./base-url.js";
import { CatalogRequestError, discoverCodexCatalog, discoverModels, errorMessage, } from "./catalog.js";
import { KnownCatalog } from "./known.js";
import { buildManagementSidebarData, deriveManagementBaseURL, fetchManagementSnapshot, formatManagementDetails, formatManagementError, formatManagementOverview, formatManagementSnapshot, managementSnapshotHasDueReset, } from "./management.js";
import { fetchRawModelCatalog } from "./metadata.js";
import { basePackage, buildModels } from "./models.js";
import { readOptions, stringOption } from "./options.js";
import { CLIProxyApiRpc } from "./rpc.js";
const PLUGIN_ID = "opencode-cliproxyapi-provider";
const STARTUP_WAIT_MS = 2_500;
const CONFIG_SYNC_DEBOUNCE_MS = 150;
const RAW_METADATA_TTL_MS = 60 * 60 * 1000;
const MANAGEMENT_CACHE_TTL_MS = 30 * 60 * 1000;
const MANAGEMENT_BACKGROUND_MIN_INTERVAL_MS = 10 * 60 * 1000;
const MANAGEMENT_FORCE_MIN_INTERVAL_MS = 5 * 1000;
const EVENT_TYPES = [
    "config.updated",
    "integration.updated",
    "credential.updated",
    "credential.switched",
    "provider.updated",
];
export const CLIProxyAPIPlugin = Plugin.define({
    id: PLUGIN_ID,
    async setup(ctx) {
        const options = readOptions(ctx.options);
        const integrationID = options.providerID;
        const lifecycle = new AbortController();
        const initialBase = resolveBaseURL({
            options,
            envBaseURL: process.env.CLIPROXY_BASE_URL,
        });
        const initialKey = options.apiKey ?? stringOption(process.env.CLIPROXY_API_KEY);
        const state = {
            baseURL: initialBase.baseURL,
            ownBaseURL: initialBase.ownBaseURL,
            showBaseURLField: initialBase.showBaseURLField,
            ...(initialKey ? { apiKey: initialKey } : {}),
            ...(initialKey
                ? { apiKeySource: (options.apiKey ? "option" : "env") }
                : {}),
            providerID: options.providerID,
            providerName: options.providerName,
            protocol: options.protocol,
            anthropicRouting: options.anthropicRouting,
            catalog: [],
            codex: new Map(),
            rawMetadataFetchedAt: 0,
        };
        let stopped = false;
        let timer;
        let syncTimer;
        let lastLoggedCatalog = "";
        let lastCodexWarning = "";
        let lastMetadataWarning = "";
        let lastAppliedFingerprint;
        let lastManagementSnapshot;
        let lastManagementError;
        let lastManagementAttemptAt = 0;
        let managementInflight;
        let providerReloadTimer;
        let pendingProviderFingerprint;
        let lastOutcome = {
            ok: false,
            baseURL: state.baseURL,
            models: 0,
            at: 0,
        };
        const logWarn = (message) => console.warn(`[${PLUGIN_ID}] ${message}`);
        const logInfo = (message) => console.info(`[${PLUGIN_ID}] ${message}`);
        const unref = (handle) => {
            ;
            handle?.unref?.();
        };
        await ctx.integration.transform((editor) => {
            editor.update(integrationID, (integration) => {
                integration.name = state.providerName;
            });
            editor.method.update({
                integrationID,
                method: {
                    type: "key",
                    label: `${state.providerName} API key`,
                    ...(state.showBaseURLField ? { form: [{ ...CONNECT_BASE_URL_FIELD }] } : {}),
                },
            });
            editor.method.update({
                integrationID,
                method: { type: "env", names: ["CLIPROXY_API_KEY"] },
            });
        });
        try {
            await ctx.integration.reload();
        }
        catch {
            // The integration still appears after the next registry rebuild.
        }
        try {
            const resolved = await resolveEffectiveConfig();
            applyResolved(resolved);
        }
        catch {
            // Fall back to plugin options, environment variables, or the default URL.
        }
        await ctx.provider.transform((editor) => {
            const knownCatalog = new KnownCatalog(editor.list());
            const models = buildModels({
                providerID: state.providerID,
                protocol: state.protocol,
                anthropicRouting: state.anthropicRouting,
                catalog: state.catalog,
                codexCatalog: state.codex,
                rawMetadata: state.rawMetadata,
                knownCatalog,
                modelCost: options.modelCost,
            });
            const providerID = state.providerID;
            const ownBaseURL = state.ownBaseURL;
            state.writtenBaseURL = ownBaseURL;
            const injectAPIKey = state.apiKey !== undefined &&
                (state.apiKeySource === "option" || state.apiKeySource === "env");
            editor.update(providerID, (provider) => {
                const { apiKey: _existingKey, ...settings } = provider.settings ?? {};
                provider.name = state.providerName;
                provider.activation = "enabled";
                provider.package = basePackage(state.protocol);
                provider.integrationID = Integration.ID.make(integrationID);
                provider.settings = {
                    ...settings,
                    baseURL: ownBaseURL,
                    provider: providerID,
                    ...(injectAPIKey ? { apiKey: state.apiKey } : {}),
                };
            });
            editor.models.set(providerID, models);
        });
        await ctx.tool.transform((editor) => {
            editor.add({
                name: "cliproxyapi_refresh",
                description: "Refresh the list of models available through the configured CLIProxyAPI server.",
                input: { type: "object", properties: {}, additionalProperties: false },
                async execute() {
                    const outcome = await runRefresh("tool");
                    return { content: formatOutcome(outcome) };
                },
            });
            editor.add({
                name: "cliproxyapi_status",
                description: "Show the CLIProxyAPI provider status, discovered model count, and the last discovery error.",
                input: { type: "object", properties: {}, additionalProperties: false },
                async execute() {
                    return { content: formatStatus() };
                },
            });
            editor.add({
                name: "cliproxyapi_limits",
                description: "Show CLIProxyAPI OAuth account health and remaining quota limits from the Management API.",
                input: { type: "object", properties: {}, additionalProperties: false },
                async execute() {
                    const result = await loadManagement();
                    return {
                        content: "snapshot" in result
                            ? formatManagementSnapshot(result.snapshot)
                            : result.error,
                    };
                },
            });
        });
        await ctx.rpc.register(CLIProxyApiRpc, {
            limits: async (input) => {
                const result = await loadManagement(parseManagementLoadOptions(input));
                if (!("snapshot" in result)) {
                    return {
                        text: result.error,
                        sidebar: {
                            fetchedAt: 0,
                            pools: [],
                            ...(result.configured ? { error: "Limits unavailable" } : {}),
                        },
                    };
                }
                return {
                    text: formatManagementOverview(result.snapshot),
                    sidebar: buildManagementSidebarData(result.snapshot),
                };
            },
            accounts: async (input) => {
                const result = await loadManagement(parseManagementLoadOptions(input));
                return {
                    text: "snapshot" in result
                        ? formatManagementDetails(result.snapshot)
                        : result.error,
                };
            },
        });
        async function resolveActiveCredential() {
            try {
                const connection = await ctx.integration.connection.active(integrationID);
                if (!connection)
                    return {};
                const credential = await ctx.integration.connection.resolve(connection);
                const baseURL = credentialBaseURL(credential?.metadata);
                const withBaseURL = baseURL ? { baseURL } : {};
                if (credential?.type === "key" && credential.key.trim() !== "") {
                    return { key: credential.key.trim(), ...withBaseURL, connection };
                }
                if (credential?.type === "oauth" && credential.access.trim() !== "") {
                    return { key: credential.access.trim(), ...withBaseURL, connection };
                }
                return { ...withBaseURL, connection };
            }
            catch {
                return {};
            }
        }
        async function getProviderInfo() {
            try {
                const response = await ctx.provider.get({ providerID: state.providerID });
                return response.data;
            }
            catch {
                return undefined;
            }
        }
        async function resolveEffectiveConfig() {
            const info = await getProviderInfo();
            const providerBaseURL = typeof info?.settings?.baseURL === "string" ? info.settings.baseURL : undefined;
            const active = await resolveActiveCredential();
            const resolvedBase = resolveBaseURL({
                options,
                envBaseURL: process.env.CLIPROXY_BASE_URL,
                credentialBaseURL: active.baseURL,
                providerBaseURL,
                writtenBaseURL: state.writtenBaseURL,
            });
            let apiKey;
            let apiKeySource;
            if (options.apiKey) {
                apiKey = options.apiKey;
                apiKeySource = "option";
            }
            if (!apiKey && active.key) {
                apiKey = active.key;
                apiKeySource = "credential";
            }
            if (!apiKey) {
                const envKey = stringOption(process.env.CLIPROXY_API_KEY);
                if (envKey) {
                    apiKey = envKey;
                    apiKeySource = "env";
                }
            }
            if (!apiKey) {
                const configured = typeof info?.settings?.apiKey === "string" ? info.settings.apiKey : undefined;
                if (configured) {
                    const expanded = expandEnvTemplate(configured);
                    if (expanded) {
                        apiKey = expanded;
                        apiKeySource = "config";
                    }
                }
            }
            return {
                baseURL: resolvedBase.baseURL,
                ownBaseURL: resolvedBase.ownBaseURL,
                showBaseURLField: resolvedBase.showBaseURLField,
                apiKey,
                apiKeySource,
                connection: active.connection,
                info,
            };
        }
        function applyResolved(resolved) {
            const baseChanged = resolved.baseURL !== state.baseURL;
            const ownBaseChanged = resolved.ownBaseURL !== state.ownBaseURL;
            const formChanged = resolved.showBaseURLField !== state.showBaseURLField;
            const keyChanged = (resolved.apiKey ?? "") !== (state.apiKey ?? "") ||
                resolved.apiKeySource !== state.apiKeySource;
            state.baseURL = resolved.baseURL;
            state.ownBaseURL = resolved.ownBaseURL;
            state.showBaseURLField = resolved.showBaseURLField;
            state.apiKey = resolved.apiKey;
            state.apiKeySource = resolved.apiKeySource;
            if (baseChanged) {
                state.catalog = [];
                state.codex = new Map();
                state.lastSuccessAt = undefined;
                state.lastError = undefined;
                lastLoggedCatalog = "";
            }
            return {
                baseChanged,
                ownBaseChanged,
                formChanged,
                keyChanged,
                changed: baseChanged || ownBaseChanged || keyChanged,
            };
        }
        async function setConnectionStatus(connection, status) {
            if (!connection)
                return;
            try {
                await ctx.integration.connection.status({
                    integrationID,
                    connection,
                    status: status,
                });
            }
            catch {
                // Connection status is advisory; never fail discovery over it.
            }
        }
        async function safeProviderReload() {
            try {
                await ctx.provider.reload();
                return true;
            }
            catch (error) {
                logWarn(`Failed to reload providers: ${errorMessage(error)}`);
                return false;
            }
        }
        function scheduleProviderReloadRetry(fingerprint) {
            pendingProviderFingerprint = fingerprint;
            if (stopped || providerReloadTimer)
                return;
            providerReloadTimer = setTimeout(() => {
                providerReloadTimer = undefined;
                void retryPendingProviderReload();
            }, 3_000);
            unref(providerReloadTimer);
        }
        async function retryPendingProviderReload() {
            if (stopped || pendingProviderFingerprint === undefined)
                return;
            const fingerprint = pendingProviderFingerprint;
            if (await safeProviderReload()) {
                if (pendingProviderFingerprint === fingerprint)
                    pendingProviderFingerprint = undefined;
                lastAppliedFingerprint = fingerprint;
                return;
            }
            if (!stopped && pendingProviderFingerprint !== undefined) {
                scheduleProviderReloadRetry(pendingProviderFingerprint);
            }
        }
        async function applyProviderReload(fingerprint) {
            if (await safeProviderReload()) {
                pendingProviderFingerprint = undefined;
                lastAppliedFingerprint = fingerprint;
                return;
            }
            scheduleProviderReloadRetry(fingerprint);
        }
        async function safeIntegrationReload() {
            try {
                await ctx.integration.reload();
            }
            catch (error) {
                logWarn(`Failed to reload integrations: ${errorMessage(error)}`);
            }
        }
        async function doRefresh(reason) {
            const at = Date.now();
            state.lastAttemptAt = at;
            try {
                const resolved = await resolveEffectiveConfig();
                const config = applyResolved(resolved);
                if (config.formChanged)
                    await safeIntegrationReload();
                const rawURL = options.modelMetadataURL;
                const rawDue = Boolean(rawURL && (!state.rawMetadata || at - state.rawMetadataFetchedAt > RAW_METADATA_TTL_MS));
                const [modelsResult, codexResult, rawResult] = await Promise.allSettled([
                    discoverModels({
                        baseURL: state.baseURL,
                        apiKey: state.apiKey,
                        timeoutMs: options.discoveryTimeoutMs,
                        signal: lifecycle.signal,
                    }),
                    options.codexCatalog
                        ? discoverCodexCatalog({
                            baseURL: state.baseURL,
                            apiKey: state.apiKey,
                            clientVersion: options.codexClientVersion,
                            timeoutMs: options.discoveryTimeoutMs,
                            signal: lifecycle.signal,
                        })
                        : Promise.resolve(new Map()),
                    rawDue && rawURL
                        ? fetchRawModelCatalog({
                            url: rawURL,
                            timeoutMs: options.discoveryTimeoutMs,
                            signal: lifecycle.signal,
                        })
                        : Promise.resolve(state.rawMetadata),
                ]);
                if (stopped) {
                    return { ok: false, baseURL: state.baseURL, models: state.catalog.length, at, error: "Stopped" };
                }
                let rawUpdated = false;
                if (rawDue) {
                    if (rawResult.status === "fulfilled") {
                        state.rawMetadata = rawResult.value;
                        state.rawMetadataFetchedAt = at;
                        rawUpdated = true;
                        lastMetadataWarning = "";
                    }
                    else {
                        const message = errorMessage(rawResult.reason);
                        if (message !== lastMetadataWarning) {
                            lastMetadataWarning = message;
                            logWarn(`Optional model metadata unavailable: ${message}`);
                        }
                    }
                }
                if (modelsResult.status === "rejected") {
                    const error = modelsResult.reason;
                    const message = errorMessage(error);
                    state.lastError = message;
                    if (message !== lastOutcome.error)
                        logWarn(message);
                    if (error instanceof CatalogRequestError &&
                        (error.status === 401 || error.status === 403) &&
                        resolved.connection) {
                        await setConnectionStatus(resolved.connection, {
                            status: "needs_auth",
                            message,
                        });
                    }
                    if (config.changed)
                        await safeProviderReload();
                    return { ok: false, baseURL: state.baseURL, models: state.catalog.length, at, error: message };
                }
                if (options.codexCatalog) {
                    if (codexResult.status === "fulfilled") {
                        state.codex = codexResult.value;
                        lastCodexWarning = "";
                    }
                    else {
                        const message = errorMessage(codexResult.reason);
                        if (message !== lastCodexWarning) {
                            lastCodexWarning = message;
                            logWarn(`Optional Codex model catalog unavailable: ${message}`);
                        }
                    }
                }
                state.catalog = modelsResult.value;
                state.lastError = undefined;
                state.lastSuccessAt = at;
                if (resolved.connection)
                    await setConnectionStatus(resolved.connection, undefined);
                const appliedFingerprint = JSON.stringify([
                    state.baseURL,
                    state.apiKey ?? "",
                    state.apiKeySource ?? "",
                    state.catalog,
                    [...state.codex.entries()],
                ]);
                if (rawUpdated || appliedFingerprint !== lastAppliedFingerprint) {
                    await applyProviderReload(appliedFingerprint);
                }
                const signature = `${state.baseURL}|${state.catalog.map((model) => model.id).join(",")}`;
                if (signature !== lastLoggedCatalog || reason !== "timer") {
                    lastLoggedCatalog = signature;
                    logInfo(`Discovered ${state.catalog.length} models from ${state.baseURL}`);
                }
                return { ok: true, baseURL: state.baseURL, models: state.catalog.length, at };
            }
            catch (error) {
                if (stopped) {
                    return { ok: false, baseURL: state.baseURL, models: state.catalog.length, at, error: "Stopped" };
                }
                const message = errorMessage(error);
                state.lastError = message;
                if (message !== lastOutcome.error)
                    logWarn(`Discovery failed: ${message}`);
                return { ok: false, baseURL: state.baseURL, models: state.catalog.length, at, error: message };
            }
        }
        let refreshQueue = Promise.resolve(lastOutcome);
        function enqueueRefresh(reason) {
            const run = () => doRefresh(reason);
            const next = refreshQueue.then(run, run);
            refreshQueue = next.catch(() => lastOutcome);
            return next;
        }
        function scheduleNext(ok) {
            if (stopped)
                return;
            if (timer)
                clearTimeout(timer);
            const delay = ok ? options.refreshIntervalMs : options.retryIntervalMs;
            timer = setTimeout(() => {
                timer = undefined;
                void runRefresh("timer");
            }, delay);
            unref(timer);
        }
        async function runRefresh(reason) {
            const outcome = await enqueueRefresh(reason);
            lastOutcome = outcome;
            if (!stopped)
                scheduleNext(outcome.ok);
            return outcome;
        }
        async function syncIfChanged() {
            if (stopped)
                return;
            try {
                const resolved = await resolveEffectiveConfig();
                if (resolved.showBaseURLField !== state.showBaseURLField) {
                    state.showBaseURLField = resolved.showBaseURLField;
                    await safeIntegrationReload();
                }
                if (resolved.baseURL !== state.baseURL ||
                    resolved.ownBaseURL !== state.ownBaseURL ||
                    (resolved.apiKey ?? "") !== (state.apiKey ?? "") ||
                    resolved.apiKeySource !== state.apiKeySource) {
                    await runRefresh("config");
                }
            }
            catch {
                // Ignore transient resolution failures; the next event or timer retries.
            }
        }
        function scheduleConfigSync() {
            if (stopped)
                return;
            if (syncTimer)
                clearTimeout(syncTimer);
            syncTimer = setTimeout(() => {
                syncTimer = undefined;
                void syncIfChanged();
            }, CONFIG_SYNC_DEBOUNCE_MS);
            unref(syncTimer);
        }
        function formatOutcome(outcome) {
            if (outcome.ok) {
                return `CLIProxyAPI discovered ${outcome.models} model${outcome.models === 1 ? "" : "s"} from ${outcome.baseURL}.`;
            }
            return `CLIProxyAPI refresh failed for ${outcome.baseURL}: ${outcome.error ?? "unknown error"}`;
        }
        function resolveManagementApiKey() {
            const configured = options.managementApiKey
                ? expandEnvTemplate(options.managementApiKey)
                : undefined;
            return (configured ??
                stringOption(process.env.CLIPROXY_MANAGEMENT_API_KEY) ??
                stringOption(process.env.CLIPROXY_MANAGEMENT_KEY));
        }
        function resolveManagementBase() {
            return deriveManagementBaseURL(state.baseURL, options.managementBaseURL);
        }
        function parseManagementLoadOptions(input) {
            if (typeof input !== "object" || input === null)
                return {};
            const record = input;
            if (record.refresh === true)
                return { force: true };
            if (record.background === true)
                return { background: true };
            return {};
        }
        async function loadManagement(loadOptions = {}) {
            const apiKey = resolveManagementApiKey();
            if (!apiKey) {
                return {
                    configured: false,
                    error: "CLIProxyAPI Management API is not configured. Set managementApiKey in plugin options or CLIPROXY_MANAGEMENT_API_KEY.",
                };
            }
            const now = Date.now();
            if (lastManagementSnapshot) {
                const snapshot = lastManagementSnapshot;
                const attemptAge = now - lastManagementAttemptAt;
                const dueReset = managementSnapshotHasDueReset(snapshot, now);
                if (loadOptions.force) {
                    if (attemptAge < MANAGEMENT_FORCE_MIN_INTERVAL_MS)
                        return { snapshot };
                }
                else if (loadOptions.background) {
                    if ((dueReset && attemptAge < MANAGEMENT_FORCE_MIN_INTERVAL_MS) ||
                        (!dueReset && attemptAge < MANAGEMENT_BACKGROUND_MIN_INTERVAL_MS)) {
                        return { snapshot };
                    }
                }
                else if (now - snapshot.fetchedAt < MANAGEMENT_CACHE_TTL_MS &&
                    !dueReset) {
                    return { snapshot };
                }
                else if (dueReset && attemptAge < MANAGEMENT_FORCE_MIN_INTERVAL_MS) {
                    return { snapshot };
                }
            }
            else if (lastManagementError) {
                const attemptAge = now - lastManagementAttemptAt;
                const minInterval = loadOptions.force
                    ? MANAGEMENT_FORCE_MIN_INTERVAL_MS
                    : loadOptions.background
                        ? MANAGEMENT_BACKGROUND_MIN_INTERVAL_MS
                        : MANAGEMENT_FORCE_MIN_INTERVAL_MS;
                if (attemptAge < minInterval) {
                    return { configured: true, error: lastManagementError };
                }
            }
            if (managementInflight)
                return managementInflight;
            let managementBaseURL;
            try {
                managementBaseURL = resolveManagementBase();
            }
            catch (error) {
                return { configured: true, error: formatManagementError(error) };
            }
            lastManagementAttemptAt = Date.now();
            const promise = (async () => {
                try {
                    const snapshot = await fetchManagementSnapshot({
                        managementBaseURL,
                        apiKey,
                        timeoutMs: options.discoveryTimeoutMs,
                        signal: lifecycle.signal,
                    });
                    lastManagementSnapshot = snapshot;
                    lastManagementError = undefined;
                    return { snapshot };
                }
                catch (error) {
                    const message = formatManagementError(error);
                    if (message !== lastManagementError)
                        logWarn(`Management API: ${message}`);
                    lastManagementError = message;
                    return { configured: true, error: message };
                }
            })();
            managementInflight = promise;
            try {
                return await promise;
            }
            finally {
                if (managementInflight === promise)
                    managementInflight = undefined;
            }
        }
        function formatStatus() {
            const keyState = state.apiKey ? "configured" : "not configured";
            const managementKey = resolveManagementApiKey();
            let managementState = "not configured";
            if (managementKey) {
                try {
                    managementState = `configured (${resolveManagementBase()})`;
                }
                catch {
                    managementState = "configured (invalid URL)";
                }
            }
            const lines = [
                `Provider: ${state.providerName} (${state.providerID})`,
                `Base URL: ${state.baseURL}`,
                `Protocol: ${state.protocol}${state.anthropicRouting ? " (Anthropic models via /v1/messages)" : ""}`,
                `API key: ${keyState}`,
                `Metadata: OpenCode models.dev catalog${options.modelMetadataURL ? ` + ${options.modelMetadataURL}` : ""}`,
                `Model cost: ${options.modelCost ? "enabled" : "disabled"}`,
                `Management API: ${managementState}`,
                `Codex catalog: ${options.codexCatalog ? `enabled (client_version=${options.codexClientVersion})` : "disabled"}`,
                `Discovered models: ${state.catalog.length}`,
                `Last successful refresh: ${state.lastSuccessAt ? new Date(state.lastSuccessAt).toISOString() : "never"}`,
                `Last attempt: ${state.lastAttemptAt ? new Date(state.lastAttemptAt).toISOString() : "never"}`,
                ...(lastManagementSnapshot
                    ? [
                        `Last limits refresh: ${new Date(lastManagementSnapshot.fetchedAt).toISOString()} (${lastManagementSnapshot.accounts.length} accounts)`,
                    ]
                    : []),
                ...(lastManagementError ? [`Last limits error: ${lastManagementError}`] : []),
                ...(state.lastError ? [`Last error: ${state.lastError}`] : []),
                ...(state.catalog.length > 0
                    ? [`Model IDs: ${state.catalog.map((model) => model.id).join(", ")}`]
                    : []),
            ];
            return lines.join("\n");
        }
        void (async () => {
            try {
                for await (const _event of ctx.event.subscribe({
                    types: [...EVENT_TYPES],
                    signal: lifecycle.signal,
                })) {
                    if (stopped)
                        break;
                    scheduleConfigSync();
                }
            }
            catch (error) {
                if (!stopped)
                    logWarn(`Event subscription stopped: ${errorMessage(error)}`);
            }
        })();
        const startup = runRefresh("startup");
        await Promise.race([
            startup,
            new Promise((resolve) => {
                const handle = setTimeout(resolve, STARTUP_WAIT_MS);
                unref(handle);
            }),
        ]);
        return () => {
            stopped = true;
            lifecycle.abort();
            if (timer)
                clearTimeout(timer);
            if (syncTimer)
                clearTimeout(syncTimer);
            if (providerReloadTimer)
                clearTimeout(providerReloadTimer);
            timer = undefined;
            syncTimer = undefined;
            providerReloadTimer = undefined;
            pendingProviderFingerprint = undefined;
        };
    },
});
export default CLIProxyAPIPlugin;
export { CatalogRequestError, discoverCodexCatalog, discoverModels, normalizeBaseURL, parseCatalog, parseCodexCatalog, } from "./catalog.js";
export { parseRawModelCatalog, parseRawModel, findRawModel } from "./metadata.js";
export { buildModels, displayName } from "./models.js";
export { buildManagementSidebarData, deriveManagementBaseURL, fetchManagementSnapshot, formatManagementDetails, formatManagementError, formatManagementOverview, formatManagementSidebarLines, formatManagementSnapshot, managementSnapshotHasDueReset, ManagementRequestError, maskEmail, renderManagementSidebarLines, } from "./management.js";
export { readOptions } from "./options.js";
function expandEnvTemplate(value) {
    const trimmed = value.trim();
    if (trimmed === "")
        return undefined;
    const match = /^\{env:([A-Za-z_][A-Za-z0-9_]*)\}$/.exec(trimmed);
    if (match?.[1])
        return stringOption(process.env[match[1]]);
    return trimmed;
}
//# sourceMappingURL=index.js.map