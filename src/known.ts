import type { Model, Provider } from "@opencode/plugin"
import {
  modelLookupCandidates,
  normalizedKeys,
  orderedProviderCandidates,
} from "./metadata.js"

export type ProviderRecordLike = {
  readonly provider: Provider.Info
  readonly models: ReadonlyMap<string, Model.Info>
}

export type KnownLookup = {
  readonly providerID?: string
  readonly providerPackage?: string
  readonly model?: Model.Info
}

export type KnownGlobalEntry = {
  readonly providerID: string
  readonly model: Model.Info
}

/** Lookup over the catalog providers already registered in the provider editor (models.dev + built-ins). */
export class KnownCatalog {
  private readonly records = new Map<string, ProviderRecordLike>()
  private readonly order: string[] = []
  private readonly normalizedByProvider = new Map<string, Map<string, Model.Info>>()
  private globalIndex: Map<string, KnownGlobalEntry[]> | undefined

  constructor(records: readonly ProviderRecordLike[]) {
    for (const record of records) {
      const id = String(record.provider.id)
      if (this.records.has(id)) continue
      this.records.set(id, record)
      this.order.push(id)
    }
  }

  lookup(ownedBy: string | undefined, modelID: string): KnownLookup {
    const candidates = orderedProviderCandidates(ownedBy, modelID)
    let fallback: KnownLookup = {}

    for (const providerID of candidates) {
      const record = this.records.get(providerID)
      if (!record) continue
      const providerPackage = record.provider.package || undefined
      if (!fallback.providerID) {
        fallback = {
          providerID,
          ...(providerPackage ? { providerPackage } : {}),
        }
      }
      const model = this.findInProvider(providerID, record, modelID)
      if (model) {
        return {
          providerID,
          ...(providerPackage ? { providerPackage } : {}),
          model,
        }
      }
    }

    const ranks = new Map(candidates.map((id, index) => [id, index]))
    const global = this.getGlobalIndex()
    for (const key of normalizedKeys(modelID)) {
      const entries = global.get(key)
      if (!entries?.length) continue
      const best = [...entries].sort(
        (a, b) =>
          (ranks.get(a.providerID) ?? Number.MAX_SAFE_INTEGER) -
          (ranks.get(b.providerID) ?? Number.MAX_SAFE_INTEGER),
      )[0]
      if (!best) continue
      const record = this.records.get(best.providerID)
      const providerPackage = record?.provider.package || undefined
      return {
        providerID: best.providerID,
        ...(providerPackage ? { providerPackage } : {}),
        model: best.model,
      }
    }

    return fallback
  }

  private findInProvider(
    providerID: string,
    record: ProviderRecordLike,
    modelID: string,
  ): Model.Info | undefined {
    for (const candidate of modelLookupCandidates(modelID)) {
      const exact = record.models.get(candidate)
      if (exact) return exact
    }
    const normalized = this.normalizedMap(providerID, record)
    for (const key of normalizedKeys(modelID)) {
      const found = normalized.get(key)
      if (found) return found
    }
    return undefined
  }

  private normalizedMap(providerID: string, record: ProviderRecordLike): Map<string, Model.Info> {
    const cached = this.normalizedByProvider.get(providerID)
    if (cached) return cached
    const map = new Map<string, Model.Info>()
    for (const [key, model] of record.models) {
      for (const normalized of normalizedKeys(key)) {
        if (!map.has(normalized)) map.set(normalized, model)
      }
      const modelID = String((model as { modelID?: unknown }).modelID ?? model.id)
      if (modelID !== key) {
        for (const normalized of normalizedKeys(modelID)) {
          if (!map.has(normalized)) map.set(normalized, model)
        }
      }
    }
    this.normalizedByProvider.set(providerID, map)
    return map
  }

  private getGlobalIndex(): Map<string, KnownGlobalEntry[]> {
    if (this.globalIndex) return this.globalIndex
    const index = new Map<string, KnownGlobalEntry[]>()
    for (const providerID of this.order) {
      const record = this.records.get(providerID)
      if (!record) continue
      for (const model of record.models.values()) {
        const keys = new Set<string>()
        for (const key of normalizedKeys(String(model.id))) keys.add(key)
        const modelID = String((model as { modelID?: unknown }).modelID ?? model.id)
        if (modelID !== String(model.id)) for (const key of normalizedKeys(modelID)) keys.add(key)
        for (const key of keys) {
          const list = index.get(key)
          if (!list) index.set(key, [{ providerID, model }])
          else if (!list.some((entry) => entry.providerID === providerID && entry.model === model)) {
            list.push({ providerID, model })
          }
        }
      }
    }
    this.globalIndex = index
    return index
  }
}
