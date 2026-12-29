/**
 * The 6-step journey: Scan → Report → What if… → Other levers →
 * Your promise (final review only) → Your checkpoints (quarterly).
 *
 * Choosing actions happens ONLY in What if…: "I'll do it" (draft promise)
 * or "Compensate it" (residual handled in Other levers). The promise step
 * never edits choices; it reviews and declares. Scan = reality, never
 * written here. Compensations live in a separate account, never subtracted.
 */
import type { AppState, CategoryId, FreeCompensation, Triple } from "./model";
import { calculate } from "./model";
import {
  COMP_PROVIDERS, CoachAction, buildActions, compensationCostKg, compensationCostUsd,
  isTrainVariantId, marginalEffects, planSums, simulatedByCategory,
} from "./actions";
import {
  PromiseActionSnapshot, PromiseCompensation, baselineChanged, checkinDates,
  modifyPromise, redeclarePromise, updatePromiseAction,
} from "./promise";

export type Step = "scan" | "report" | "whatif" | "levers" | "promise" | "checkpoints";
export const STEPS: Step[] = ["scan", "report", "whatif", "levers", "promise", "checkpoints"];

const clone = (s: AppState): AppState => JSON.parse(JSON.stringify(s)) as AppState;

export type CompRegister = "co2e" | "waste" | "plastic" | "trees";
export const compKey = (actionId: string, register: CompRegister) => `${actionId}:${register}`;

export interface CompensationLine {
  key: string;
  actionId: string;
  register: CompRegister;
  kg: number;
  providerId: string;
  included: boolean;
  eurPerKg: number | null;
  costEur: number | null;
  costUsd: number | null;
  source?: string; // free-compensation preset origin
  freeId?: string; // set for free-choice lines (removable)
  url: string;
  providerName: string;
}

const providerRegister = (register: CompRegister) => (register === "waste" ? "plastic" : register);
const defaultProvider = (register: CompRegister) =>
  COMP_PROVIDERS.find((p) => p.register === providerRegister(register) && p.eurPerKg != null)
  ?? COMP_PROVIDERS.find((p) => p.register === providerRegister(register))!;

/** Promise snapshot for an action, recording the train stepper N when relevant. */
export function snapshotFor(action: CoachAction, effect: { co2e: number; waste: number }): PromiseActionSnapshot {
  const snap: PromiseActionSnapshot = { id: action.id, category: action.category, effect: { ...effect } };
  if (isTrainVariantId(action.id) && typeof action.derivation.trips === "number") {
    snap.trips = action.derivation.trips;
  }
  return snap;
}

/** Shared train stepper: N trips converted by BOTH variants (null = all).
 *  Clamped to 1..source trips here and again when the scan changes. */
export function setTrainTrips(state: AppState, n: number | null): AppState {
  const s = clone(state);
  if (n == null || !Number.isFinite(n)) { s.trainTrips = null; return s; }
  const train = buildActions(s).find((a) => isTrainVariantId(a.id));
  const max = typeof train?.derivation.maxTrips === "number" ? train.derivation.maxTrips : null;
  s.trainTrips = Math.max(1, Math.min(Math.floor(n), max ?? Math.floor(n)));
  return s;
}

/** Residual lines for every action marked "Compensate it", exact kg per register. */
export function compensationLines(state: AppState): CompensationLine[] {
  const lines: CompensationLine[] = [];
  // Residuals are sequential marginals: two can't-do moves on the same trip
  // never compensate the same kilos twice.
  const marginals = marginalEffects(state,
    buildActions(state).filter((a) => state.cantDo[a.id]).map((a) => a.id));
  for (const a of buildActions(state)) {
    if (!state.cantDo[a.id]) continue;
    const eff = marginals.get(a.id) ?? a.effect;
    const residuals: Array<[CompRegister, number]> = [
      ["co2e", Math.abs(eff.co2e)],
      ["waste", Math.abs(eff.waste)],
    ];
    for (const [register, kg] of residuals) {
      if (kg <= 1) continue;
      const key = compKey(a.id, register);
      const choice = state.compensationChoices?.[key];
      const provider = COMP_PROVIDERS.find(
        (p) => p.id === choice?.providerId && p.register === providerRegister(register),
      ) ?? defaultProvider(register);
      lines.push({
        key, actionId: a.id, register, kg,
        providerId: provider.id,
        included: choice ? choice.included : true,
        eurPerKg: provider.eurPerKg,
        costEur: compensationCostKg(provider, kg),
        costUsd: compensationCostUsd(provider, kg),
        url: provider.url,
        providerName: provider.name,
      });
    }
  }
  return lines;
}

/** Free-choice compensation lines from Other levers — always available, no
 *  "Compensate it" marking required. Separate account, never subtracted. */
export function freeCompensationLines(state: AppState): CompensationLine[] {
  return (state.freeCompensations ?? [])
    .filter((f) => f.quantity > 0)
    .map((f) => {
      const provider = COMP_PROVIDERS.find((p) => p.id === f.providerId)
        ?? defaultProvider(f.register);
      return {
        key: `free:${f.id}`, actionId: `free:${f.source}`, register: f.register,
        kg: f.quantity, providerId: provider.id, included: true,
        eurPerKg: provider.eurPerKg,
        costEur: compensationCostKg(provider, f.quantity),
        costUsd: compensationCostUsd(provider, f.quantity),
        url: provider.url, providerName: provider.name,
        source: f.source, freeId: f.id,
      };
    });
}

export const includedCompensationLines = (state: AppState): CompensationLine[] => [
  ...compensationLines(state).filter((l) => l.included),
  ...freeCompensationLines(state),
];

/** Quantity presets from the user's own numbers (kg CO2e/year). Pure, tested. */
export function compensationPresets(
  totalCo2e: number, residualCo2e: number, travelCo2e: number,
): Array<{ id: string; kg: number }> {
  const r = (n: number) => Math.max(0, Math.round(n));
  return [
    { id: "residual", kg: r(residualCo2e) },
    { id: "travel", kg: r(travelCo2e) },
    { id: "pct10", kg: r(totalCo2e * 0.1) },
    { id: "pct25", kg: r(totalCo2e * 0.25) },
    { id: "pct50", kg: r(totalCo2e * 0.5) },
    { id: "pct100", kg: r(totalCo2e) },
  ];
}

/**
 * Add (or update) a free compensation. One line per provider: re-tapping
 * "Add" never duplicates, and adding again with a changed quantity updates
 * the existing line in place. Bug 2026-12-29: every tap appended a silent
 * duplicate while the card looked unchanged ("user experience ZERO").
 */
export function addFreeCompensation(
  state: AppState, free: Omit<FreeCompensation, "id">, today: string,
): AppState {
  const s = clone(state);
  if (!s.freeCompensations) s.freeCompensations = [];
  if (free.quantity > 0 && COMP_PROVIDERS.some((p) => p.id === free.providerId)) {
    const existing = s.freeCompensations.find((f) => f.providerId === free.providerId);
    s.freeCompensations = existing
      ? s.freeCompensations.map((f) => (f.id === existing.id ? { ...f, ...free } : f))
      : [...s.freeCompensations,
        { ...free, id: `${free.providerId}-${s.freeCompensations.length}-${Math.round(free.quantity)}` }];
  }
  syncPromiseCompensations(s, today);
  return s;
}

/** The added line for a provider card, if any (drives the card state). */
export function freeCompensationFor(
  state: AppState, providerId: string,
): CompensationLine | undefined {
  return freeCompensationLines(state).find((l) => l.providerId === providerId);
}

export function removeFreeCompensation(state: AppState, freeId: string, today: string): AppState {
  const s = clone(state);
  s.freeCompensations = (s.freeCompensations ?? []).filter((f) => f.id !== freeId);
  syncPromiseCompensations(s, today);
  return s;
}

/** Totals of the separate contributions account (EUR and USD kept apart). */
export function compensationTotals(lines: CompensationLine[]): { eur: number; usd: number; co2eKg: number; plasticKg: number; trees: number } {
  return {
    eur: lines.reduce((a, l) => a + (l.costEur ?? 0), 0),
    usd: lines.reduce((a, l) => a + (l.costUsd ?? 0), 0),
    co2eKg: lines.filter((l) => l.register === "co2e").reduce((a, l) => a + l.kg, 0),
    plasticKg: lines.filter((l) => l.register === "plastic" || l.register === "waste").reduce((a, l) => a + l.kg, 0),
    trees: lines.filter((l) => l.register === "trees").reduce((a, l) => a + l.kg, 0),
  };
}

export function toPromiseCompensations(lines: CompensationLine[]): PromiseCompensation[] {
  return lines.map((l) => ({
    actionId: l.actionId, providerId: l.providerId, register: l.register,
    kg: l.kg, eurPerKg: l.eurPerKg, costEur: l.costEur, costUsd: l.costUsd,
    source: l.source,
  }));
}

/** Keep a declared promise's compensation snapshot in sync with Other levers. */
function syncPromiseCompensations(s: AppState, today: string): void {
  if (!s.promise) return;
  const next = toPromiseCompensations(includedCompensationLines(s));
  if (JSON.stringify(next) !== JSON.stringify(s.promise.compensations ?? [])) {
    s.promise = {
      ...s.promise,
      compensations: next,
      history: [...s.promise.history, { at: today, kind: "compensation", detail: next.map((c) => c.actionId).join(",") }],
    };
  }
}

const isChosen = (s: AppState, id: string) =>
  s.promise ? s.promise.actions.some((x) => x.id === id) : s.planSelected.includes(id);

/** "I'll do it": toggle draft/declared promise membership. Exclusive with Compensate it. */
export function chooseDoIt(state: AppState, action: CoachAction, today: string): AppState {
  const s = clone(state);
  const chosen = isChosen(s, action.id);
  delete s.cantDo[action.id];
  if (s.promise) {
    s.promise = chosen
      ? modifyPromise(s.promise, today, undefined, action.id)
      : modifyPromise(s.promise, today, snapshotFor(action,
          marginalEffects(s, [...s.promise.actions.map((x) => x.id), action.id]).get(action.id) ?? action.effect));
  } else {
    s.planSelected = chosen
      ? s.planSelected.filter((x) => x !== action.id)
      : [...s.planSelected, action.id];
  }
  s.scenarioSelected = chosen
    ? s.scenarioSelected.filter((x) => x !== action.id)
    : [...new Set([...s.scenarioSelected, action.id])];
  syncPromiseCompensations(s, today);
  return s;
}

/** "Compensate it": toggle residual-to-compensate. Exclusive with I'll do it. */
export function chooseCompensate(state: AppState, action: CoachAction, today: string): AppState {
  const s = clone(state);
  if (s.cantDo[action.id]) {
    delete s.cantDo[action.id];
  } else {
    s.cantDo[action.id] = true;
    s.planSelected = s.planSelected.filter((x) => x !== action.id);
    s.scenarioSelected = s.scenarioSelected.filter((x) => x !== action.id);
    if (s.promise?.actions.some((x) => x.id === action.id)) {
      s.promise = modifyPromise(s.promise, today, undefined, action.id);
    }
    // Default: include every residual line with the verified-price provider.
    for (const register of ["co2e", "waste"] as CompRegister[]) {
      const kg = Math.abs(register === "co2e" ? action.effect.co2e : action.effect.waste);
      if (kg > 1 && !s.compensationChoices[compKey(action.id, register)]) {
        s.compensationChoices[compKey(action.id, register)] = {
          providerId: defaultProvider(register).id, included: true,
        };
      }
    }
  }
  syncPromiseCompensations(s, today);
  return s;
}

/** Mark for compensation WITHOUT toggling off an already-marked move.
 *  UI navigation uses this: tapping "Compensate it" on a marked card goes
 *  to Other levers; unmarking happens there, never by trapping the user. */
export function markCompensate(state: AppState, action: CoachAction, today: string): AppState {
  return state.cantDo[action.id] ? clone(state) : chooseCompensate(state, action, today);
}

/** Unmark a "Compensate it" move from Other levers. */
export function unmarkCompensate(state: AppState, actionId: string, today: string): AppState {
  const s = clone(state);
  delete s.cantDo[actionId];
  syncPromiseCompensations(s, today);
  return s;
}

/** Exact residual focus for one marked move (sequential marginals). */
export function compensationFocus(state: AppState, actionId: string): {
  actionId: string; kgCo2e: number; kgWaste: number;
} {
  const lines = compensationLines(state).filter((l) => l.actionId === actionId);
  return {
    actionId,
    kgCo2e: lines.find((l) => l.register === "co2e")?.kg ?? 0,
    kgWaste: lines.find((l) => l.register === "waste")?.kg ?? 0,
  };
}

/**
 * The scenario is EXACTLY the moves currently tried in What if… — committed
 * (draft/declared promise) moves are NOT force-included. Bug 2026-12-29:
 * the UI unioned scenario+plan+promise, so toggling a committed train move
 * off changed nothing on the chart. Toggling must always move the totals;
 * "in your promise" is a badge, and re-committing applies the diff.
 */
export function scenarioActionIds(state: AppState): string[] {
  const valid = new Set(buildActions(state).map((a) => a.id));
  return [...new Set(state.scenarioSelected)].filter((id) => valid.has(id) && !state.cantDo[id]);
}

/** Try/remove a pure simulation move (never a commitment, never the scan). */
export function toggleTry(state: AppState, actionId: string): AppState {
  const s = clone(state);
  if (s.scenarioSelected.includes(actionId)) {
    s.scenarioSelected = s.scenarioSelected.filter((x) => x !== actionId);
  } else {
    // Train variants are one card, exclusive choice: same destination by
    // train XOR nearer destination by train (never both, never double).
    const isTrainVariant = actionId === "flightTrain" || actionId.startsWith("swap-");
    const base = isTrainVariant
      ? s.scenarioSelected.filter((x) => x !== "flightTrain" && !x.startsWith("swap-"))
      : s.scenarioSelected;
    s.scenarioSelected = [...base, actionId];
  }
  return s;
}

/**
 * Final commit: every tried action enters the draft promise in one block
 * ("I'll do it — all of it"). Before this it is pure simulation. With a
 * declared promise, the diff is recorded in its history, never rewritten.
 */
export function commitScenario(state: AppState, today: string): AppState {
  const s = clone(state);
  const valid = new Set(buildActions(s).map((a) => a.id));
  const tried = [...new Set(s.scenarioSelected)].filter((id) => valid.has(id) && !s.cantDo[id]);
  if (s.promise) {
    const current = s.promise.actions.map((a) => a.id);
    for (const id of current) {
      if (!tried.includes(id)) s.promise = modifyPromise(s.promise, today, undefined, id);
    }
    const marginals = marginalEffects(s, tried);
    for (const id of tried) {
      const a = buildActions(s).find((x) => x.id === id)!;
      const snap = snapshotFor(a, marginals.get(id) ?? a.effect);
      if (!current.includes(id)) {
        s.promise = modifyPromise(s.promise, today, snap);
      } else {
        const existing = s.promise.actions.find((x) => x.id === id)!;
        if (existing.trips !== snap.trips
          || Math.abs(existing.effect.co2e - snap.effect.co2e) > 0.5
          || Math.abs(existing.effect.waste - snap.effect.waste) > 0.5) {
          s.promise = updatePromiseAction(s.promise, today, snap);
        }
      }
    }
  } else {
    s.planSelected = tried;
  }
  syncPromiseCompensations(s, today);
  return s;
}

export function setCompensationChoice(
  state: AppState, key: string, providerId: string, included: boolean, today: string,
): AppState {
  const s = clone(state);
  s.compensationChoices[key] = { providerId, included };
  // Legacy kg map kept roughly in sync for older exports reading it.
  const [actionId, register] = key.split(":");
  if (register === "co2e") {
    const line = compensationLines(s).find((l) => l.key === key);
    if (included && line) s.contributions[actionId] = line.kg;
    else delete s.contributions[actionId];
  }
  syncPromiseCompensations(s, today);
  return s;
}

export interface DraftSummary { doIt: number; compensate: number; compensationsIncluded: number }
export function draftSummary(state: AppState): DraftSummary {
  const valid = new Set(buildActions(state).map((a) => a.id));
  return {
    doIt: state.promise
      ? state.promise.actions.length
      : state.planSelected.filter((id) => valid.has(id)).length,
    compensate: Object.keys(state.cantDo).filter((id) => state.cantDo[id] && valid.has(id)).length,
    compensationsIncluded: includedCompensationLines(state).length,
  };
}

/**
 * Remove draft/scenario/compensation choices whose action no longer exists
 * after a scan change (e.g. hotel now 3 stars, car sold). A declared promise
 * is history and is never rewritten here.
 */
export function pruneInvalidDraft(state: AppState): AppState {
  const s = clone(state);
  const valid = new Set(buildActions(s).map((a) => a.id));
  s.planSelected = s.planSelected.filter((id) => valid.has(id));
  s.scenarioSelected = s.scenarioSelected.filter((id) => valid.has(id));
  for (const id of Object.keys(s.cantDo)) if (!valid.has(id)) delete s.cantDo[id];
  for (const key of Object.keys(s.compensationChoices ?? {})) {
    if (!valid.has(key.split(":")[0])) delete s.compensationChoices[key];
  }
  // One line per provider; older saves may hold silent duplicates from
  // repeated taps — keep the last one, drop the rest.
  const byProvider = new Map<string, FreeCompensation>();
  for (const f of s.freeCompensations ?? []) {
    if (f.quantity > 0 && COMP_PROVIDERS.some((p) => p.id === f.providerId)) {
      byProvider.set(f.providerId, f);
    }
  }
  s.freeCompensations = [...byProvider.values()];
  // Train stepper N: invalid -> all trips; scan shrank the leg -> clamp.
  if (s.trainTrips != null && (!Number.isFinite(s.trainTrips) || s.trainTrips < 1)) s.trainTrips = null;
  if (s.trainTrips != null) {
    const train = buildActions(s).find((a) => isTrainVariantId(a.id));
    const max = typeof train?.derivation.maxTrips === "number" ? train.derivation.maxTrips : null;
    if (max != null) s.trainTrips = Math.max(1, Math.min(Math.floor(s.trainTrips), Math.floor(max) || 1));
  }
  return s;
}

/**
 * Migrate pre-flow state (flowVersion < 2) once, losing nothing:
 * active scenario → draft "I'll do it", legacy contributions → compensation
 * choices in Other levers, declared promise untouched (review + checkpoints).
 */
export function migrateDraft(state: AppState): AppState {
  const s = clone(state);
  if (!s.compensationChoices) s.compensationChoices = {};
  if (!Array.isArray(s.freeCompensations)) s.freeCompensations = [];
  if ((s.flowVersion ?? 1) >= 2) return pruneInvalidDraft(s);
  s.scenarioSelected = [...new Set([...s.scenarioSelected, ...s.planSelected])];
  const valid = new Set(buildActions(s).map((a) => a.id));
  if (!s.promise) {
    s.planSelected = [...new Set([
      ...s.planSelected,
      ...s.scenarioSelected.filter((id) => valid.has(id) && !s.cantDo[id]),
    ])];
  }
  for (const [actionId, kg] of Object.entries(s.contributions ?? {})) {
    if (kg > 0) {
      s.cantDo[actionId] = true;
      s.planSelected = s.planSelected.filter((x) => x !== actionId);
      s.scenarioSelected = s.scenarioSelected.filter((x) => x !== actionId);
      const key = compKey(actionId, "co2e");
      if (!s.compensationChoices[key]) {
        s.compensationChoices[key] = { providerId: defaultProvider("co2e").id, included: true };
      }
    }
  }
  s.flowVersion = 2;
  return pruneInvalidDraft(s);
}

/** Next quarterly checkpoint date (or final), null when all are past. */
export function nextCheckpoint(state: AppState, today: string): string | null {
  if (!state.promise) return null;
  return checkinDates(state.promise).find((d) => d >= today) ?? null;
}

/** Committed moves: declared promise actions, else the draft selection.
 *  Only moves that still exist on the current scan count in the engine. */
export function committedActionIds(state: AppState): string[] {
  const valid = new Set(buildActions(state).map((a) => a.id));
  const ids = state.promise
    ? state.promise.actions.map((a) => a.id)
    : state.planSelected;
  return [...new Set(ids)].filter((id) => valid.has(id) && !state.cantDo[id]);
}

export interface PromiseView {
  ids: string[];
  /** Recalculated delta of the committed moves on the CURRENT scan. */
  sums: Triple;
  /** Current scan + committed moves, final-state recalculation. */
  total: Triple;
  byCategory: Record<CategoryId, Triple>;
  /** Frozen baseline at declaration — dated history, never a calc base. */
  baselineTotal: Triple | null;
  baselineByCategory: Record<CategoryId, Triple> | null;
  /** Current scan minus frozen baseline (null without a declaration). */
  baselineDelta: Triple | null;
  /** Scan/factors moved since declaration. */
  scanChanged: boolean;
}

/**
 * THE promise numbers, everywhere (review, charts, levers residual):
 * current scan + committed moves through the exact scenario engine
 * (planSums / simulatedByCategory). Invariant: committed moves = tried
 * moves => promise total/categories = scenario total/categories.
 * Bug 2026-12-29: frozen baseline + frozen effects drifted from Now.
 */
export function promiseView(state: AppState): PromiseView {
  const calc = calculate(state.country, state.inputs, state.devices);
  const ids = committedActionIds(state);
  const sums = planSums(state, ids);
  const p = state.promise;
  return {
    ids,
    sums,
    total: {
      co2e: Math.max(0, calc.total.co2e + sums.co2e),
      waste: Math.max(0, calc.total.waste + sums.waste),
    },
    byCategory: simulatedByCategory(state, calc.byCategory, ids),
    baselineTotal: p ? { ...p.baselineTotal } : null,
    baselineByCategory: p
      ? JSON.parse(JSON.stringify(p.baselineByCategory)) as Record<CategoryId, Triple>
      : null,
    baselineDelta: p ? {
      co2e: calc.total.co2e - p.baselineTotal.co2e,
      waste: calc.total.waste - p.baselineTotal.waste,
    } : null,
    scanChanged: p ? baselineChanged(p, calc.total, calc.byCategory) : false,
  };
}

/**
 * Explicit "Update the baseline to now" (re-declaration): baseline becomes
 * the current scan, snapshots refresh to current marginals, 12 months
 * restart, history kept. The only way the baseline ever moves.
 */
export function redeclareBaseline(state: AppState, today: string): AppState {
  const s = clone(state);
  if (!s.promise) return s;
  const calc = calculate(s.country, s.inputs, s.devices);
  const ids = committedActionIds(s);
  const marginals = marginalEffects(s, ids);
  const acts = buildActions(s).filter((a) => ids.includes(a.id));
  s.promise = redeclarePromise(
    s.promise, today, calc.total, calc.byCategory,
    acts.map((a) => snapshotFor(a, marginals.get(a.id) ?? a.effect)),
  );
  syncPromiseCompensations(s, today);
  return s;
}
