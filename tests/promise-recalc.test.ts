import { describe, expect, it } from "vitest";
import { marginalEffects, planSums, simulatedByCategory } from "@/lib/actions";
import {
  commitScenario, committedActionIds, promiseView, redeclareBaseline, scenarioActionIds,
} from "@/lib/flow";
import { calculate, defaultState } from "@/lib/model";
import { createPromise, promiseVerdict } from "@/lib/promise";

/**
 * Marco 2026-12-29: Promise showed Baseline 7,262 / Now 4,772 / Promise
 * 4,718 while What if… with the same 2 moves showed scenario 2,228.
 * Cause: promise totals were frozen baseline + frozen effects, while the
 * scan (and factors) had moved since declaration. Promise numbers must be
 * recalculated from current Now + committed moves, same engine as scenario;
 * the frozen baseline is dated history only.
 */
const marcoLike = () => {
  const s = defaultState();
  s.inputs.people = 4;
  s.inputs.travelPeople = 4;
  s.inputs.tripsNational = 0;
  s.inputs.tripsContinental = 2;
  s.inputs.kmContinental = 2400; // scan at declaration time
  s.inputs.modeContinental = "flight";
  s.inputs.tripsIntercontinental = 0;
  s.inputs.hotelNights = 6;
  s.inputs.beefKgWeek = 0.5;
  s.inputs.carsCount = 0;
  s.inputs.carKm = 0;
  return s;
};
const calc = (s: ReturnType<typeof marcoLike>) => calculate(s.country, s.inputs, s.devices);

describe("promise recalculated from current scan (Marco 2026-12-29)", () => {
  it("scan changed after declaration: promise = scenario, baseline history intact", () => {
    const s = marcoLike();
    const ids = ["swap-near800", "beef"];
    const marginals = marginalEffects(s, ids);
    const atDeclaration = calc(s);
    s.promise = createPromise("2026-12-01",
      ids.map((id) => ({
        id,
        category: id === "beef" ? "food" as const : "travel" as const,
        effect: marginals.get(id)!,
      })),
      atDeclaration.total, atDeclaration.byCategory);
    const baselineTotal = { ...s.promise.baselineTotal };
    const baselineTravel = s.promise.baselineByCategory.travel.co2e;

    // Scan moves after declaration (Marco: continental leg 2,400 -> 1,200 km).
    s.inputs.kmContinental = 1200;
    s.scenarioSelected = [...ids];
    const committed = commitScenario(s, "2026-12-29");

    const now = calc(committed);
    const scenarioSums = planSums(committed, scenarioActionIds(committed));
    const scenarioByCat = simulatedByCategory(committed, now.byCategory, scenarioActionIds(committed));
    const view = promiseView(committed);

    expect(committedActionIds(committed).sort()).toEqual([...ids].sort());
    // Invariant: committed moves = tried moves => promise totals = scenario.
    expect(view.total.co2e).toBeCloseTo(now.total.co2e + scenarioSums.co2e, 9);
    expect(view.total.waste).toBeCloseTo(now.total.waste + scenarioSums.waste, 9);
    expect(view.byCategory.travel.co2e).toBeCloseTo(scenarioByCat.travel.co2e, 9);
    expect(view.byCategory.food.co2e).toBeCloseTo(scenarioByCat.food.co2e, 9);
    // Promise travel must be below Now travel (bug: 2,853 > 2,584).
    expect(view.byCategory.travel.co2e).toBeLessThan(now.byCategory.travel.co2e);
    // Scan-changed detected; frozen baseline untouched (history only).
    expect(view.scanChanged).toBe(true);
    expect(view.baselineTotal).toEqual(baselineTotal);
    expect(committed.promise!.baselineTotal).toEqual(baselineTotal);
    expect(committed.promise!.baselineByCategory.travel.co2e).toBe(baselineTravel);
    expect(view.baselineDelta!.co2e).toBeCloseTo(now.total.co2e - baselineTotal.co2e, 9);
  });

  it("draft commit (no declaration yet): promise view = scenario view", () => {
    const s = marcoLike();
    s.inputs.kmContinental = 1200;
    s.scenarioSelected = ["swap-near800", "beef"];
    const committed = commitScenario(s, "2026-12-29");
    const now = calc(committed);
    const sums = planSums(committed, scenarioActionIds(committed));
    const view = promiseView(committed);
    expect(view.scanChanged).toBe(false);
    expect(view.total.co2e).toBeCloseTo(now.total.co2e + sums.co2e, 9);
    expect(view.byCategory.travel.co2e).toBeCloseTo(
      simulatedByCategory(committed, now.byCategory, scenarioActionIds(committed)).travel.co2e, 9);
  });

  it("redeclare baseline: explicit only, history kept, then scanChanged clears", () => {
    const s = marcoLike();
    const ids = ["swap-near800", "beef"];
    const marginals = marginalEffects(s, ids);
    const atDeclaration = calc(s);
    s.promise = createPromise("2026-12-01",
      ids.map((id) => ({
        id,
        category: id === "beef" ? "food" as const : "travel" as const,
        effect: marginals.get(id)!,
      })),
      atDeclaration.total, atDeclaration.byCategory);
    s.inputs.kmContinental = 1200;
    s.scenarioSelected = [...ids];
    const committed = commitScenario(s, "2026-12-29");
    expect(promiseView(committed).scanChanged).toBe(true);

    const next = redeclareBaseline(committed, "2026-12-29");
    const now = calc(next);
    expect(next.promise!.baselineTotal.co2e).toBeCloseTo(now.total.co2e, 9);
    expect(next.promise!.createdAt).toBe("2026-12-29");
    expect(next.promise!.deadline).toBe("2027-12-29");
    expect(next.promise!.history.some((h) => h.kind === "created")).toBe(true);
    expect(next.promise!.history.some((h) => h.kind === "baseline")).toBe(true);
    expect(promiseView(next).scanChanged).toBe(false);
    // Still recalculated: promise total unchanged by the re-declaration.
    expect(promiseView(next).total.co2e).toBeCloseTo(promiseView(committed).total.co2e, 9);
  });

  it("checkpoint verdict: promised on declared baseline, reduced vs current, labelled", () => {
    const s = marcoLike();
    const ids = ["swap-near800", "beef"];
    const marginals = marginalEffects(s, ids);
    const atDeclaration = calc(s);
    s.promise = createPromise("2026-12-01",
      ids.map((id) => ({
        id,
        category: id === "beef" ? "food" as const : "travel" as const,
        effect: marginals.get(id)!,
      })),
      atDeclaration.total, atDeclaration.byCategory);
    s.inputs.kmContinental = 1200;
    const now = calc(s);
    const verdict = promiseVerdict(s.promise, now.total, "2026-12-29");
    // Promised = snapshot effects at declaration; reduced = baseline - now.
    expect(verdict.promised.co2e).toBeCloseTo(
      Math.abs(marginals.get("swap-near800")!.co2e) + Math.abs(marginals.get("beef")!.co2e), 9);
    expect(verdict.actual.co2e).toBeCloseTo(atDeclaration.total.co2e - now.total.co2e, 9);
    expect(verdict.scanChanged).toBe(true);
    expect(verdict.baselineTotal.co2e).toBeCloseTo(atDeclaration.total.co2e, 9);
    expect(verdict.currentTotal.co2e).toBeCloseTo(now.total.co2e, 9);
  });
});
