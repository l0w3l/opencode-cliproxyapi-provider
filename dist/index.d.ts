import { Plugin } from "@opencode/plugin";
export declare const CLIProxyAPIPlugin: Plugin.Plugin;
export default CLIProxyAPIPlugin;
export { CatalogRequestError, discoverCodexCatalog, discoverModels, normalizeBaseURL, parseCatalog, parseCodexCatalog, } from "./catalog.js";
export type { CatalogLimit, CatalogModel, CodexModel } from "./catalog.js";
export { parseRawModelCatalog, parseRawModel, findRawModel } from "./metadata.js";
export type { RawModelCatalog, RawModelCost, RawModelMetadata, RawModelStatus, } from "./metadata.js";
export { buildModels, displayName } from "./models.js";
export type { BuildModelsInput } from "./models.js";
export { buildManagementSidebarData, deriveManagementBaseURL, fetchManagementSnapshot, formatManagementDetails, formatManagementError, formatManagementOverview, formatManagementSidebarLines, formatManagementSnapshot, managementSnapshotHasDueReset, ManagementRequestError, maskEmail, renderManagementSidebarLines, } from "./management.js";
export type { ManagementAccount, ManagementAccountState, ManagementFetchInput, ManagementPool, ManagementPoolWindow, ManagementQuotaMetric, ManagementQuotaWindow, ManagementSidebarData, ManagementSidebarLine, ManagementSidebarPool, ManagementSidebarTone, ManagementSidebarWindow, ManagementSnapshot, } from "./management.js";
export { readOptions } from "./options.js";
export type { PluginOptions, PluginProtocol } from "./options.js";
//# sourceMappingURL=index.d.ts.map