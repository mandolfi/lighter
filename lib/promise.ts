/**
 * "Your promise" — a goal the household declares, separate from reality.
 *
 * Three states, never mixed:
 * - Scan = reality (inputs). Only the user edits it.
 * - What if… = simulation. Never writes to the scan.
 * - Promise = commitment. Baseline frozen at declaration; quarterly
 *   check-ins ask what really changed; at year end the current scan is
 *   compared with the frozen baseline. The app never rewrites the scan.
 */
import type { CategoryId, Triple } from "./model";
import { zeroTriple } from "./model";

export type CheckinStatus = "done" | "partial" | "no";

export interface PromiseActionSnapshot {
  id: string;
  category: CategoryId;
  /** Effect at declaration time (negative = saving), frozen with the promise. */
  effect: Triple;
}

export interface PromiseHistoryEntry {
  at: string; // ISO date
  kind: "created" | "added" | "removed" | "checkin";
  detail: string; // action id or quarter key
}

export interface PromiseState {
  createdAt: string; // ISO date
  deadline: string; // ISO date, 31 Dec of the promise year
  actions: PromiseActionSnapshot[];
  baselineTotal: Triple;
  baselineByCategory: Record<CategoryId, Triple>;
  /** quarterKey (ISO date of check-in) -> actionId -> status */
  checkins: Record<string, Record<string, CheckinStatus>>;
  history: PromiseHistoryEntry[];
}

const iso = (d: Date) => d.toISOString().slice(0, 10);

export function promiseDeadline(createdAt: string): string {
  const year = new Date(createdAt + "T12:00:00").getFullYear();
  return `${year}-12-31`;
}

/** Quarterly check-in dates: +3/+6/+9 months from creation, then deadline. */
export function checkinDates(p: PromiseState): string[] {
  const start = new Date(p.createdAt + "T12:00:00");
  const out: string[] = [];
  for (const months of [3, 6, 9]) {
    const d = new Date(start);
    d.setMonth(d.getMonth() + months);
    const s = iso(d);
    if (s < p.deadline) out.push(s);
  }
  out.push(p.deadline);
  return out;
}

export function createPromise(
  createdAt: string,
  actions: PromiseActionSnapshot[],
  baselineTotal: Triple,
  baselineByCategory: Record<CategoryId, Triple>,
): PromiseState {
  return {
    createdAt,
    deadline: promiseDeadline(createdAt),
    actions: actions.map((a) => ({ ...a, effect: { ...a.effect } })),
    baselineTotal: { ...baselineTotal },
    baselineByCategory: JSON.parse(JSON.stringify(baselineByCategory)) as Record<CategoryId, Triple>,
    checkins: {},
    history: [{ at: createdAt, kind: "created", detail: actions.map((a) => a.id).join(",") }],
  };
}

/** Declared target: absolute reduction (positive) + % of baseline, per ledger. */
export function promiseTarget(p: PromiseState): { absolute: Triple; pct: Triple } {
  const absolute = zeroTriple();
  for (const a of p.actions) {
    absolute.eur += Math.abs(Math.min(0, a.effect.eur));
    absolute.co2e += Math.abs(Math.min(0, a.effect.co2e));
    absolute.waste += Math.abs(Math.min(0, a.effect.waste));
  }
  const pctOf = (v: number, base: number) => (base > 0 ? (v / base) * 100 : 0);
  return {
    absolute,
    pct: {
      eur: pctOf(absolute.eur, p.baselineTotal.eur),
      co2e: pctOf(absolute.co2e, p.baselineTotal.co2e),
      waste: pctOf(absolute.waste, p.baselineTotal.waste),
    },
  };
}

/** Projected totals if the promise is kept: baseline + frozen effects, floored at 0 per ledger. */
export function promiseProjectedTotal(p: PromiseState): Triple {
  const t = { ...p.baselineTotal };
  for (const a of p.actions) {
    t.eur += a.effect.eur;
    t.co2e += a.effect.co2e;
    t.waste += a.effect.waste;
  }
  return { eur: Math.max(0, t.eur), co2e: Math.max(0, t.co2e), waste: Math.max(0, t.waste) };
}

export function promiseProjectedByCategory(p: PromiseState): Record<CategoryId, Triple> {
  const out = JSON.parse(JSON.stringify(p.baselineByCategory)) as Record<CategoryId, Triple>;
  for (const a of p.actions) {
    const c = out[a.category];
    if (!c) continue;
    c.eur = Math.max(0, c.eur + a.effect.eur);
    c.co2e = Math.max(0, c.co2e + a.effect.co2e);
    c.waste = Math.max(0, c.waste + a.effect.waste);
  }
  return out;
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
  actions: Array<{ id: string; status: CheckinStatus | "unknown" }>;
}

/** Year-end (or progress) verdict: current reality vs frozen baseline. */
export function promiseVerdict(p: PromiseState, currentTotal: Triple, today: string): PromiseVerdict {
  const { absolute } = promiseTarget(p);
  const actual: Triple = {
    eur: p.baselineTotal.eur - currentTotal.eur,
    co2e: p.baselineTotal.co2e - currentTotal.co2e,
    waste: p.baselineTotal.waste - currentTotal.waste,
  };
  const kept = (a: number, promised: number) => (promised > 0 ? (a / promised) * 100 : 0);
  const quarters = checkinDates(p);
  const lastQuarter = quarters[quarters.length - 1];
  return {
    due: today >= p.deadline,
    promised: absolute,
    actual,
    keptPct: {
      eur: kept(actual.eur, absolute.eur),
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
