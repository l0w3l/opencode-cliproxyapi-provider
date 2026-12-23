import { Model } from "@opencode/plugin";
import type { CatalogModel, CodexModel } from "./catalog.js";
import type { KnownCatalog } from "./known.js";
import { type RawModelCatalog } from "./metadata.js";
import type { PluginProtocol } from "./options.js";
export declare const PACKAGE_OPENAI_CHAT = "@opencode/ai/providers/openai-compatible";
export declare const PACKAGE_OPENAI_RESPONSES = "@opencode/ai/providers/openai-compatible/responses";
export declare const PACKAGE_ANTHROPIC = "@opencode/ai/providers/anthropic-compatible";
export declare const PACKAGE_IMAGES = "@opencode/ai/providers/openai-compatible/images";
export declare const PACKAGE_SPEECH = "@opencode/ai/providers/openai-compatible/speech";
export declare const PACKAGE_TRANSCRIPTIONS = "@opencode/ai/providers/openai-compatible/transcriptions";
export declare const PACKAGE_EMBEDDINGS = "@opencode/ai/providers/openai-compatible/embeddings";
export type BuildModelsInput = {
    readonly providerID: string;
    readonly protocol: PluginProtocol;
    readonly anthropicRouting: boolean;
    readonly catalog: readonly CatalogModel[];
    readonly codexCatalog?: ReadonlyMap<string, CodexModel>;
    readonly rawMetadata?: RawModelCatalog;
    readonly knownCatalog?: KnownCatalog;
    readonly modelCost?: boolean;
};
export declare function basePackage(protocol: PluginProtocol): string;
export declare function buildModels(input: BuildModelsInput): Model.Info[];
export declare function displayName(modelID: string): string;
//# sourceMappingURL=models.d.ts.map