import type { Model, Provider } from "@opencode/plugin";
export type ProviderRecordLike = {
    readonly provider: Provider.Info;
    readonly models: ReadonlyMap<string, Model.Info>;
};
export type KnownLookup = {
    readonly providerID?: string;
    readonly providerPackage?: string;
    readonly model?: Model.Info;
};
export type KnownGlobalEntry = {
    readonly providerID: string;
    readonly model: Model.Info;
};
/** Lookup over the catalog providers already registered in the provider editor (models.dev + built-ins). */
export declare class KnownCatalog {
    private readonly records;
    private readonly order;
    private readonly normalizedByProvider;
    private globalIndex;
    constructor(records: readonly ProviderRecordLike[]);
    lookup(ownedBy: string | undefined, modelID: string): KnownLookup;
    private findInProvider;
    private normalizedMap;
    private getGlobalIndex;
}
//# sourceMappingURL=known.d.ts.map