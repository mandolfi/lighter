/**
 * "Why?" helpers — derivation facts for the mini-lessons in Results.
 * Pure reads of scan inputs + model factors: opening a helper never
 * modifies scan, scenario or promise.
 */
import {
  AppState, DEVICES, Triple, deviceAmortised, zeroTriple, addTriple,
} from "./model";

export interface DeviceContributor {
  id: string;
  count: number;
  replaceYears: number;
  embodiedKg: number;
  weightKg: number;
  priceEur: number;
  /** Amortised per year: embodied / years kept. */
  eur: number;
  co2e: number;
  waste: number;
}

/** Owned appliances sorted by embodied CO2e per year, biggest first. */
export function deviceContributors(state: AppState): DeviceContributor[] {
  const out: DeviceContributor[] = [];
  for (const def of DEVICES) {
    const s = state.devices[def.id];
    if (!s?.owned || s.count <= 0 || s.replaceYears <= 0) continue;
    const a = deviceAmortised(def, s);
    out.push({
      id: def.id, count: s.count, replaceYears: s.replaceYears,
      embodiedKg: def.embodiedKg, weightKg: def.weightKg, priceEur: s.priceEur,
      eur: a.eur, co2e: a.co2e, waste: a.waste,
    });
  }
  return out.sort((x, y) => y.co2e - x.co2e);
}

export function sumContributors(list: DeviceContributor[]): Triple {
  return list.reduce<Triple>(
    (acc, c) => addTriple(acc, { eur: c.eur, co2e: c.co2e, waste: c.waste }),
    zeroTriple(),
  );
}
