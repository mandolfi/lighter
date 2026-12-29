/**
 * Pure data for the comparison chart used in Results, What if… and Promise.
 * One ledger at a time (CO₂e / kg waste); categories ordered by excess
 * of the first ("now") series vs the reference series.
 */
import type { CategoryId, Triple } from "./model";

export type Register = "co2e" | "waste";

export interface ChartSeries {
  id: string;
  byCategory: Record<CategoryId, Triple>;
  total: Triple;
}

export interface ChartRow {
  category: CategoryId;
  /** value per series id, in the selected register */
  values: Record<string, number>;
  /** bar width % of the row max, per series id */
  widths: Record<string, number>;
  /** first series vs reference, % (null when reference is 0) */
  deltaVsRefPct: number | null;
  /** second series vs first, % — scenario/promise effect (null when n/a) */
  deltaSecondVsFirstPct: number | null;
  /** second series vs reference, % */
  deltaSecondVsRefPct: number | null;
  touched: boolean;
  /** false when this register is not modelled for the category */
  modelled: boolean;
}

/** Registers a category does not model — shown as "not modelled", never 0. */
export const NOT_MODELLED: Partial<Record<CategoryId, Register[]>> = {
  home: ["waste"], food: ["waste"], mobility: ["waste"],
  travel: ["waste"], waste: ["co2e"],
  purchases: ["co2e"], pets: ["co2e"], devices: [],
};

export const CHART_CATEGORIES: CategoryId[] = [
  "home", "food", "mobility", "travel", "waste", "purchases", "pets", "devices",
];

const pct = (v: number, base: number): number | null =>
  base > 0 ? ((v - base) / base) * 100 : null;

export function buildChartRows(
  series: ChartSeries[],
  register: Register,
  referenceId = "ref",
  focusId?: string,
): ChartRow[] {
  const first = series[0];
  const second = focusId
    ? series.find((x) => x.id === focusId)
    : series.length > 2 ? series[1] : undefined;
  const ref = series.find((s) => s.id === referenceId);
  const rows = CHART_CATEGORIES.map((category) => {
    const values: Record<string, number> = {};
    for (const s of series) values[s.id] = Math.max(0, s.byCategory[category]?.[register] ?? 0);
    const max = Math.max(1, ...Object.values(values));
    const widths: Record<string, number> = {};
    for (const s of series) widths[s.id] = (values[s.id] / max) * 100;
    const firstVal = first ? values[first.id] : 0;
    const secondVal = second ? values[second.id] : 0;
    const refVal = ref ? values[ref.id] : 0;
    return {
      category,
      values,
      widths,
      deltaVsRefPct: ref ? pct(firstVal, refVal) : null,
      deltaSecondVsFirstPct: second ? pct(secondVal, firstVal) : null,
      deltaSecondVsRefPct: second && ref ? pct(secondVal, refVal) : null,
      touched: second ? Math.abs(secondVal - firstVal) > 0.5 : false,
      modelled: !(NOT_MODELLED[category] ?? []).includes(register),
    };
  });
  // Order by excess of "now" vs reference; categories with no reference
  // value fall back to absolute size so they never hide at the bottom.
  return rows.sort((a, b) => {
    const score = (r: ChartRow) =>
      r.deltaVsRefPct ?? (first && r.values[first.id] > 0 ? 1000 + r.values[first.id] : -1000);
    return score(b) - score(a);
  });
}

export interface StackedBar {
  seriesId: string;
  /** modelled total in the selected register (sum of segments) */
  total: number;
  /** bar length as % of the longest bar — absolute scale, not 100% */
  barWidthPct: number;
  segments: Array<{
    category: CategoryId; value: number;
    /** segment width inside its own bar, % */
    widthPct: number;
    /** share of its own total, % (secondary) */
    sharePct: number;
  }>;
  /** categories excluded because this register is not modelled for them */
  excluded: CategoryId[];
}

/**
 * Absolute stacked bars: same category split as the old 100% composition,
 * but bar length is proportional to the real total in the register
 * (e.g. reference 13.438 kg CO₂e is visibly longer than now 7.282 kg).
 * Non-modelled categories are excluded and named, never fake 0 segments.
 */
export function absoluteStacked(series: ChartSeries[], register: Register): StackedBar[] {
  const bars = series.map((s) => {
    const excluded = CHART_CATEGORIES.filter((c) => (NOT_MODELLED[c] ?? []).includes(register));
    const modelled = CHART_CATEGORIES.filter((c) => !excluded.includes(c));
    const values = modelled.map((category) => ({
      category, value: Math.max(0, s.byCategory[category]?.[register] ?? 0),
    }));
    const total = values.reduce((acc, x) => acc + x.value, 0);
    return {
      seriesId: s.id, total, barWidthPct: 0, excluded,
      segments: values.filter((x) => x.value > 0).map((x) => ({
        category: x.category, value: x.value,
        widthPct: total > 0 ? (x.value / total) * 100 : 0,
        sharePct: total > 0 ? (x.value / total) * 100 : 0,
      })),
    };
  });
  const max = Math.max(1, ...bars.map((b) => b.total));
  for (const b of bars) b.barWidthPct = (b.total / max) * 100;
  return bars;
}

/** 100% composition shares per series, for the stacked composition bars. */
export function compositionShares(
  series: ChartSeries[],
  register: Register,
): Array<{ seriesId: string; shares: Array<{ category: CategoryId; pct: number; value: number }> }> {
  return series.map((s) => {
    const total = CHART_CATEGORIES.reduce(
      (acc, c) => acc + Math.max(0, s.byCategory[c]?.[register] ?? 0), 0,
    );
    return {
      seriesId: s.id,
      shares: CHART_CATEGORIES.map((category) => ({
        category,
        pct: total > 0 ? (Math.max(0, s.byCategory[category]?.[register] ?? 0) / total) * 100 : 0,
        value: Math.max(0, s.byCategory[category]?.[register] ?? 0),
      })).filter((x) => x.pct > 0.05),
    };
  });
}

export interface CompensationResidual {
  scenarioKg: number;
  compensatedKg: number;
  /** compensated portion that fits inside the scenario bar */
  appliedKg: number;
  /** uncompensated residue, clamped at 0 — footprint itself is unchanged */
  residualKg: number;
  /** compensation beyond the scenario total, declared separately */
  excessKg: number;
}

export interface PlasticCoverage {
  producedKg: number;
  fundedKg: number;
  /** funded portion that fits inside the produced-plastic bar */
  appliedKg: number;
  /** produced plastic not covered by funded collection, clamped at 0 */
  uncoveredKg: number;
  /** funded beyond your own plastic stream, declared separately */
  excessKg: number;
  /** coverage % of your plastic stream (can exceed 100, declared) */
  coveragePct: number;
}

/**
 * Plastic coverage bar: plastic you produce (from your bags) vs collection
 * you fund elsewhere (contributions account). Funding collection improves
 * COVERAGE / uncovered residue — it never reduces the kilos you generate.
 */
export function plasticCoverage(producedKg: number, fundedKg: number): PlasticCoverage {
  const produced = Math.max(0, producedKg);
  const funded = Math.max(0, fundedKg);
  const applied = Math.min(produced, funded);
  return {
    producedKg: produced,
    fundedKg: funded,
    appliedKg: applied,
    uncoveredKg: Math.max(0, produced - funded),
    excessKg: Math.max(0, funded - produced),
    coveragePct: produced > 0 ? (funded / produced) * 100 : 0,
  };
}

/** Residual after ADDED CO2e compensations. Pure arithmetic for the
 *  contributions account: it never reduces the footprint/scenario itself. */
export function compensationResidual(scenarioKg: number, compensatedKg: number): CompensationResidual {
  const scenario = Math.max(0, scenarioKg);
  const compensated = Math.max(0, compensatedKg);
  const applied = Math.min(scenario, compensated);
  return {
    scenarioKg: scenario,
    compensatedKg: compensated,
    appliedKg: applied,
    residualKg: Math.max(0, scenario - compensated),
    excessKg: Math.max(0, compensated - scenario),
  };
}
