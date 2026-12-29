/**
 * "Your promise" — a goal the household declares, separate from reality.
 *
 * Three states, never mixed:
 * - Scan = reality (inputs). Only the user edits it.
 * - What if… = simulation. Never writes to the scan.
 * - Promise = commitment. The baseline frozen at declaration is dated
 *   history only: promise totals in review/charts are ALWAYS recalculated
 *   from the current scan + committed moves (same engine as What if…,
 *   see promiseView in flow.ts). Bug 2026-12-29: frozen baseline + frozen
 *   effects made Promise 4,718 vs Now 4,772 while the same moves in the
 *   scenario gave 2,228 — numbers looked random. Quarterly check-ins ask
 *   what really changed; the verdict compares promised (declared baseline)
 *   with reduced (baseline - current scan), both labelled.
 */
import type { CategoryId, Triple } from "./model";
import { zeroTriple } from "./model";

export type CheckinStatus = "done" | "partial" | "no";

export interface PromiseActionSnapshot {
  id: string;
  category: CategoryId;
  /** Effect at declaration time (negative = saving), frozen with the promise. */
  effect: Triple;
  /** Train variants only: how many source-leg trips were converted (shared
   *  stepper N at commit time). Absent on older snapshots. */
  trips?: number;
}

export interface PromiseHistoryEntry {
  at: string; // ISO date
  kind: "created" | "added" | "removed" | "checkin" | "compensation" | "modified" | "baseline";
  detail: string; // action id or quarter key
}

/** Compensation chosen in Other levers, frozen into the promise (separate account). */
export interface PromiseCompensation {
  actionId: string;
  providerId: string;
  register: "co2e" | "waste" | "plastic" | "trees";
  source?: string; // free-compensation preset origin, when not an action residual
  costUsd?: number | null;
  kg: number;
  eurPerKg: number | null; // verified unit price, null = price on site
  costEur: number | null;
}

export interface PromiseState {
  createdAt: string; // ISO date
  deadline: string; // ISO date, 12 months after declaration
  actions: PromiseActionSnapshot[];
  /** Compensations included at declaration (separate account, never subtracted). */
  compensations?: PromiseCompensation[];
  baselineTotal: Triple;
  baselineByCategory: Record<CategoryId, Triple>;
  /** quarterKey (ISO date of check-in) -> actionId -> status */
  checkins: Record<string, Record<string, CheckinStatus>>;
  history: PromiseHistoryEntry[];
}

/** Add calendar months to an ISO date, clamping the day (29 Feb + 12 months -> 28 Feb). */
export function addMonths(isoDate: string, months: number): string {
  const [year, month, day] = isoDate.split("-").map(Number);
  const target = new Date(Date.UTC(year, month - 1 + months, 1));
  const lastDay = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  const clamped = Math.min(day, lastDay);
  const mm = String(target.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(clamped).padStart(2, "0");
  return `${target.getUTCFullYear()}-${mm}-${dd}`;
}

/** A declared promise lasts 12 months from its start date. */
export function promiseDeadline(createdAt: string): string {
  return addMonths(createdAt, 12);
}

/** Quarterly check-ins at +3/+6/+9 months and final verification at +12 months. */
export function checkinDates(p: PromiseState): string[] {
  return [3, 6, 9, 12].map((months) => addMonths(p.createdAt, months));
}

/**
 * Migrate a promise saved under the old rule (deadline 31 Dec of the start
 * year) to start + 12 months. Baseline, actions and history are untouched;
 * a check-in recorded on the old deadline moves to the new final date.
 */
export function migratePromise(p: PromiseState): PromiseState {
  const deadline = promiseDeadline(p.createdAt);
  if (p.deadline === deadline) return p;
  const next: PromiseState = JSON.parse(JSON.stringify(p)) as PromiseState;
  const oldFinal = next.checkins[p.deadline];
  if (oldFinal) {
    next.checkins[deadline] = { ...oldFinal, ...(next.checkins[deadline] ?? {}) };
    delete next.checkins[p.deadline];
  }
  next.deadline = deadline;
  return next;
}

export function createPromise(
  createdAt: string,
  actions: PromiseActionSnapshot[],
  baselineTotal: Triple,
  baselineByCategory: Record<CategoryId, Triple>,
  compensations: PromiseCompensation[] = [],
): PromiseState {
  return {
    createdAt,
    deadline: promiseDeadline(createdAt),
    actions: actions.map((a) => ({ ...a, effect: { ...a.effect } })),
    compensations: compensations.map((c) => ({ ...c })),
    baselineTotal: { ...baselineTotal },
    baselineByCategory: JSON.parse(JSON.stringify(baselineByCategory)) as Record<CategoryId, Triple>,
    checkins: {},
    history: [{ at: createdAt, kind: "created", detail: actions.map((a) => a.id).join(",") }],
  };
}

/** Declared target at declaration: snapshot effects summed, % of the
 *  declared baseline. Historical reference for checkpoints — review totals
 *  are recalculated from the current scan instead (promiseView). */
export function promiseTarget(p: PromiseState): { absolute: Triple; pct: Triple } {
  const absolute = zeroTriple();
  for (const a of p.actions) {
    absolute.co2e += Math.abs(Math.min(0, a.effect.co2e));
    absolute.waste += Math.abs(Math.min(0, a.effect.waste));
  }
  const pctOf = (v: number, base: number) => (base > 0 ? (v / base) * 100 : 0);
  return {
    absolute,
    pct: {
      co2e: pctOf(absolute.co2e, p.baselineTotal.co2e),
      waste: pctOf(absolute.waste, p.baselineTotal.waste),
    },
  };
}

/**
 * Has the scan (or the factors) moved since declaration? Compares the
 * frozen baseline with the current scan totals/categories. When true the
 * UI says so plainly and offers an explicit re-declaration; the baseline
 * itself never moves silently.
 */
export function baselineChanged(
  p: PromiseState, currentTotal: Triple,
  currentByCategory?: Record<CategoryId, Triple>,
): boolean {
  if (Math.abs(p.baselineTotal.co2e - currentTotal.co2e) > 0.5) return true;
  if (Math.abs(p.baselineTotal.waste - currentTotal.waste) > 0.5) return true;
  if (currentByCategory) {
    for (const cat of Object.keys(currentByCategory) as CategoryId[]) {
      const base = p.baselineByCategory[cat];
      if (!base) continue;
      if (Math.abs(base.co2e - currentByCategory[cat].co2e) > 0.5) return true;
      if (Math.abs(base.waste - currentByCategory[cat].waste) > 0.5) return true;
    }
  }
  return false;
}

/**
 * Explicit re-declaration ("Update the baseline to now"): the baseline
 * becomes the current scan, action snapshots are refreshed to their
 * current marginals, the 12 months restart, history is kept (including
 * the old baseline in the entry detail). Never called silently.
 */
export function redeclarePromise(
  p: PromiseState, at: string,
  baselineTotal: Triple, baselineByCategory: Record<CategoryId, Triple>,
  actions: PromiseActionSnapshot[],
): PromiseState {
  const next: PromiseState = JSON.parse(JSON.stringify(p)) as PromiseState;
  const detail = `${Math.round(p.baselineTotal.co2e)}->${Math.round(baselineTotal.co2e)}`;
  next.createdAt = at;
  next.deadline = promiseDeadline(at);
  next.baselineTotal = { ...baselineTotal };
  next.baselineByCategory = JSON.parse(JSON.stringify(baselineByCategory)) as Record<CategoryId, Triple>;
  next.actions = actions.map((a) => ({ ...a, effect: { ...a.effect } }));
  next.checkins = {};
  next.history = [...next.history, { at, kind: "baseline", detail }];
  return next;
}

/** Add/remove an action after declaration; baseline never moves, history records it. */
export function modifyPromise(p: PromiseState, at: string, add?: PromiseActionSnapshot, removeId?: string): PromiseState {
  const next: PromiseState = JSON.parse(JSON.stringify(p)) as PromiseState;
  if (add && !next.actions.some((a) => a.id === add.id)) {
    next.actions.push({ ...add, effect: { ...add.effect } });
    next.history.push({ at, kind: "added", detail: add.id });
  }
  if (removeId && next.actions.some((a) => a.id === removeId)) {
    next.actions = next.actions.filter((a) => a.id !== removeId);
    next.history.push({ at, kind: "removed", detail: removeId });
  }
  return next;
}

/** Update a committed action's snapshot (e.g. train stepper N changed and
 *  re-committed): baseline never moves, history records the change. */
export function updatePromiseAction(p: PromiseState, at: string, snap: PromiseActionSnapshot): PromiseState {
  const next: PromiseState = JSON.parse(JSON.stringify(p)) as PromiseState;
  const idx = next.actions.findIndex((a) => a.id === snap.id);
  if (idx === -1) return modifyPromise(p, at, snap);
  next.actions[idx] = { ...snap, effect: { ...snap.effect } };
  next.history.push({ at, kind: "modified", detail: snap.trips != null ? `${snap.id}:${snap.trips}` : snap.id });
  return next;
}

export function recordCheckin(
  p: PromiseState, quarterKey: string, actionId: string, status: CheckinStatus, at: string,
): PromiseState {
  const next: PromiseState = JSON.parse(JSON.stringify(p)) as PromiseState;
  next.checkins[quarterKey] = { ...(next.checkins[quarterKey] ?? {}), [actionId]: status };
  next.history.push({ at, kind: "checkin", detail: `${quarterKey}:${actionId}:${status}` });
  return next;
}

export interface PromiseVerdict {
  due: boolean;
  promised: Triple; // absolute reduction promised (positive)
  actual: Triple; // baseline - current scan (positive = reduced)
  keptPct: Triple; // actual / promised, % (0 when nothing promised in that ledger)
  /** Scan/factors moved since declaration: promised and actual sit on
   *  different bases and the UI must say so, never mix them silently. */
  scanChanged: boolean;
  baselineTotal: Triple; // frozen at declaration (history)
  currentTotal: Triple; // current scan
  actions: Array<{ id: string; status: CheckinStatus | "unknown" }>;
}

/** Final 12-month (or progress) verdict: current reality vs frozen baseline. */
export function promiseVerdict(p: PromiseState, currentTotal: Triple, today: string): PromiseVerdict {
  const { absolute } = promiseTarget(p);
  const actual: Triple = {
    co2e: p.baselineTotal.co2e - currentTotal.co2e,
    waste: p.baselineTotal.waste - currentTotal.waste,
  };
  const kept = (a: number, promised: number) => (promised > 0 ? (a / promised) * 100 : 0);
  const quarters = checkinDates(p);
  const lastQuarter = quarters[quarters.length - 1];
  return {
    due: today >= promiseDeadline(p.createdAt),
    scanChanged: baselineChanged(p, currentTotal),
    baselineTotal: { ...p.baselineTotal },
    currentTotal: { ...currentTotal },
    promised: absolute,
    actual,
    keptPct: {
      co2e: kept(actual.co2e, absolute.co2e),
      waste: kept(actual.waste, absolute.waste),
    },
    actions: p.actions.map((a) => {
      // Latest recorded status across quarters wins.
      let status: CheckinStatus | "unknown" = "unknown";
      for (const q of quarters) {
        const s = p.checkins[q]?.[a.id];
        if (s) status = s;
      }
      void lastQuarter;
      return { id: a.id, status };
    }),
  };
}
