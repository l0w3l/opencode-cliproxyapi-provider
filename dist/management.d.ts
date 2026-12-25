export type ManagementAccountState = "ok" | "limited" | "cooldown" | "needs_auth" | "disabled" | "error";
export type ManagementQuotaMetric = {
    readonly key: string;
    readonly label: string;
    readonly value: number;
    readonly unit?: string;
    readonly format?: string;
    readonly currency?: string;
};
export type ManagementQuotaWindow = {
    readonly group?: string;
    readonly window?: string;
    readonly label: string;
    readonly remainingFraction: number;
    readonly resetAt?: number;
    readonly description?: string;
};
export type ManagementAccount = {
    readonly id: string;
    readonly name: string;
    readonly provider: string;
    readonly email?: string;
    readonly plan?: string;
    readonly state: ManagementAccountState;
    readonly status?: string;
    readonly statusMessage?: string;
    readonly disabled: boolean;
    readonly unavailable: boolean;
    readonly requiresSignIn: boolean;
    readonly renewalState?: string;
    readonly recoveryStage?: string;
    readonly nextRetryAt?: number;
    readonly lastRefreshAt?: number;
    readonly windows: readonly ManagementQuotaWindow[];
    readonly summary: readonly ManagementQuotaMetric[];
    readonly quotaAvailable: boolean;
    readonly quotaError?: string;
    readonly quotaObservedAt?: number;
};
export type ManagementPoolWindow = {
    readonly group?: string;
    readonly window?: string;
    readonly label: string;
    readonly remainingFraction: number;
    readonly accounts: number;
    readonly resetAt?: number;
    readonly fullResetAt?: number;
};
export type ManagementPool = {
    readonly provider: string;
    readonly total: number;
    readonly active: number;
    readonly states: Readonly<Partial<Record<ManagementAccountState, number>>>;
    readonly windows: readonly ManagementPoolWindow[];
    readonly summary: readonly ManagementQuotaMetric[];
};
export type ManagementSnapshot = {
    readonly managementBaseURL: string;
    readonly apiVersion: "v8" | "v0";
    readonly fetchedAt: number;
    readonly observedAt?: number;
    readonly accounts: readonly ManagementAccount[];
    readonly pools: readonly ManagementPool[];
};
export type ManagementSidebarTone = "muted" | "base" | "warning" | "error";
export type ManagementSidebarLine = {
    readonly text: string;
    readonly tone: ManagementSidebarTone;
};
export type ManagementSidebarWindow = {
    readonly label: string;
    readonly remainingFraction: number;
    readonly resetAt?: number;
};
export type ManagementSidebarPool = {
    readonly provider: string;
    readonly active: number;
    readonly total: number;
    readonly stateDetails?: string;
    readonly windows: readonly ManagementSidebarWindow[];
    readonly summary: readonly ManagementQuotaMetric[];
};
export type ManagementSidebarData = {
    readonly fetchedAt: number;
    readonly pools: readonly ManagementSidebarPool[];
};
export type ManagementFetchInput = {
    /** CLIProxyAPI server root, with or without /v1, /v8/management or /v0/management. */
    readonly managementBaseURL: string;
    readonly apiKey: string;
    readonly timeoutMs: number;
    readonly signal?: AbortSignal;
    readonly fetcher?: typeof fetch;
    readonly now?: () => number;
};
export declare class ManagementRequestError extends Error {
    readonly status?: number;
    readonly url?: string;
    constructor(message: string, input?: {
        readonly status?: number;
        readonly url?: string;
    });
}
export declare function deriveManagementBaseURL(baseURL: string, override?: string): string;
export declare function fetchManagementSnapshot(input: ManagementFetchInput): Promise<ManagementSnapshot>;
export declare function formatManagementSnapshot(snapshot: ManagementSnapshot, options?: {
    readonly now?: number;
}): string;
export declare function formatManagementOverview(snapshot: ManagementSnapshot, options?: {
    readonly now?: number;
}): string;
export declare function formatManagementDetails(snapshot: ManagementSnapshot, options?: {
    readonly now?: number;
}): string;
export declare function buildManagementSidebarData(snapshot: ManagementSnapshot): ManagementSidebarData;
export declare function renderManagementSidebarLines(data: ManagementSidebarData, options?: {
    readonly now?: number;
}): ManagementSidebarLine[];
export declare function formatManagementSidebarLines(snapshot: ManagementSnapshot, options?: {
    readonly now?: number;
}): ManagementSidebarLine[];
export declare function managementSnapshotHasDueReset(snapshot: ManagementSnapshot, now?: number): boolean;
export declare function formatManagementError(error: unknown): string;
export declare function maskEmail(value: string): string;
//# sourceMappingURL=management.d.ts.map