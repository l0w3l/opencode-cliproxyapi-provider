import type { PluginOptions } from "./options.js";
export declare const CONNECT_BASE_URL_FIELD: {
    readonly type: "string";
    readonly key: "baseURL";
    readonly title: "CLIProxyAPI URL";
    readonly description: "URL of the CLIProxyAPI server. The default works for a local instance.";
    readonly placeholder: "http://127.0.0.1:8317/v1";
    readonly default: "http://127.0.0.1:8317/v1";
    readonly pattern: "^https?://\\S+$";
    readonly required: false;
};
export type BaseURLResolution = {
    /** URL used for discovery and API requests. */
    readonly baseURL: string;
    /** URL the plugin writes into provider settings before user config overlays it. */
    readonly ownBaseURL: string;
    /** Base URL explicitly configured through `providers.<id>.settings.baseURL`. */
    readonly configuredBaseURL?: string;
    /** Whether `/connect` should ask for the server URL. */
    readonly showBaseURLField: boolean;
};
export declare function resolveBaseURL(input: {
    readonly options: PluginOptions;
    readonly envBaseURL?: string;
    readonly credentialBaseURL?: string;
    readonly providerBaseURL?: string;
    readonly writtenBaseURL?: string;
}): BaseURLResolution;
export declare function credentialBaseURL(metadata: unknown): string | undefined;
export declare function normalizeOptionalBaseURL(value: string | undefined): string | undefined;
//# sourceMappingURL=base-url.d.ts.map