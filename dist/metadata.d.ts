export type RawReasoningOption = {
    readonly type: "effort";
    readonly values: readonly string[];
} | {
    readonly type: "toggle";
} | {
    readonly type: "budget_tokens";
    readonly min?: number;
    readonly max?: number;
};
export type RawModelStatus = "alpha" | "beta" | "deprecated" | "active";
export type RawModelCost = {
    readonly tier?: {
        readonly type: "context";
        readonly size: number;
    };
    readonly input: number;
    readonly output: number;
    readonly cacheRead?: number;
    readonly cacheWrite?: number;
};
export type RawModelMetadata = {
    readonly id?: string;
    readonly name?: string;
    readonly family?: string;
    readonly npm?: string;
    readonly attachment?: boolean;
    readonly reasoning?: boolean;
    readonly reasoningOptions?: readonly RawReasoningOption[];
    readonly toolCall?: boolean;
    readonly temperature?: boolean;
    readonly inputModalities?: readonly string[];
    readonly limit?: {
        readonly context?: number;
        readonly input?: number;
        readonly output?: number;
    };
    readonly released?: number;
    readonly type?: string;
    readonly cost?: readonly RawModelCost[];
    readonly status?: RawModelStatus;
};
export type RawProviderMetadata = {
    readonly id: string;
    readonly npm?: string;
    readonly models: ReadonlyMap<string, RawModelMetadata>;
    readonly normalized: ReadonlyMap<string, RawModelMetadata>;
};
export type RawModelCatalog = {
    readonly providers: ReadonlyMap<string, RawProviderMetadata>;
    readonly global: ReadonlyMap<string, readonly RawGlobalEntry[]>;
};
export type RawGlobalEntry = {
    readonly providerID: string;
    readonly model: RawModelMetadata;
};
export type RawLookup = {
    readonly providerID?: string;
    readonly providerNpm?: string;
    readonly model?: RawModelMetadata;
};
declare const PRESET_PROVIDERS: Set<string>;
export declare function orderedProviderCandidates(ownedBy: string | undefined, modelID: string): string[];
export declare function modelLookupCandidates(modelID: string): string[];
export declare function normalizedKeys(modelID: string): string[];
export declare function parseRawModelCatalog(input: unknown): RawModelCatalog;
export declare function findRawModel(catalog: RawModelCatalog, ownedBy: string | undefined, modelID: string): RawLookup;
export declare function fetchRawModelCatalog(input: {
    readonly url: string;
    readonly timeoutMs: number;
    readonly signal?: AbortSignal;
    readonly fetcher?: typeof fetch;
}): Promise<RawModelCatalog>;
export declare function parseRawModel(input: unknown, fallbackID: string): RawModelMetadata | undefined;
export declare function isAnthropicNpm(npm: string | undefined): boolean;
export { PRESET_PROVIDERS };
//# sourceMappingURL=metadata.d.ts.map