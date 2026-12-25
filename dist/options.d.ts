export declare const DEFAULT_BASE_URL = "http://127.0.0.1:8317/v1";
export declare const DEFAULT_PROVIDER_ID = "cliproxyapi";
export declare const DEFAULT_PROVIDER_NAME = "CLIProxyAPI";
export declare const DEFAULT_DISCOVERY_TIMEOUT_MS = 10000;
export declare const DEFAULT_REFRESH_INTERVAL_MS = 300000;
export declare const DEFAULT_RETRY_INTERVAL_MS = 30000;
export declare const DEFAULT_CODEX_CLIENT_VERSION = "0.171.0";
export type PluginProtocol = "chat" | "responses";
export type PluginOptions = {
    readonly baseURL?: string;
    readonly apiKey?: string;
    readonly providerID: string;
    readonly providerName: string;
    readonly protocol: PluginProtocol;
    readonly anthropicRouting: boolean;
    readonly modelMetadataURL?: string;
    readonly modelCost: boolean;
    readonly managementApiKey?: string;
    readonly managementBaseURL?: string;
    readonly codexCatalog: boolean;
    readonly codexClientVersion: string;
    readonly discoveryTimeoutMs: number;
    readonly refreshIntervalMs: number;
    readonly retryIntervalMs: number;
};
export declare function readOptions(input: unknown): PluginOptions;
export declare function stringOption(value: unknown): string | undefined;
//# sourceMappingURL=options.d.ts.map