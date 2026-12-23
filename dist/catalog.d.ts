export type CatalogLimit = {
    readonly context?: number;
    readonly input?: number;
    readonly output?: number;
};
export type CatalogModel = {
    readonly id: string;
    readonly ownedBy?: string;
    readonly name?: string;
    readonly family?: string;
    readonly type?: string;
    readonly limit?: CatalogLimit;
    readonly inputModalities?: readonly string[];
    readonly thinkingSupported?: boolean;
    readonly reasoningLevels?: readonly string[];
    readonly defaultReasoningLevel?: string;
    readonly multiAgentReasoningEffort?: string;
    readonly toolCall?: boolean;
    readonly temperature?: boolean;
    readonly released?: number;
    readonly priority?: number;
};
export type CodexModel = {
    readonly id: string;
    readonly name?: string;
    readonly context?: number;
    readonly output?: number;
    readonly inputModalities?: readonly string[];
    readonly thinkingSupported?: boolean;
    readonly reasoningLevels?: readonly string[];
    readonly defaultReasoningLevel?: string;
    readonly multiAgentReasoningEffort?: string;
    readonly priority?: number;
};
export declare class CatalogRequestError extends Error {
    readonly status?: number;
    readonly url?: string;
    constructor(message: string, input?: {
        status?: number;
        url?: string;
    });
}
export declare function normalizeBaseURL(value: string): string;
export declare function parseCatalog(input: unknown): CatalogModel[];
export declare function discoverModels(input: {
    readonly baseURL: string;
    readonly apiKey?: string;
    readonly timeoutMs: number;
    readonly signal?: AbortSignal;
    readonly fetcher?: typeof fetch;
}): Promise<CatalogModel[]>;
export declare function parseCodexCatalog(input: unknown): Map<string, CodexModel>;
export declare function discoverCodexCatalog(input: {
    readonly baseURL: string;
    readonly apiKey?: string;
    readonly clientVersion: string;
    readonly timeoutMs: number;
    readonly signal?: AbortSignal;
    readonly fetcher?: typeof fetch;
}): Promise<Map<string, CodexModel>>;
export declare function requestHeaders(apiKey?: string): HeadersInit;
export declare function requestSignal(timeoutMs: number, outer?: AbortSignal): {
    signal: AbortSignal;
    dispose(): void;
};
export declare function errorMessage(error: unknown): string;
//# sourceMappingURL=catalog.d.ts.map