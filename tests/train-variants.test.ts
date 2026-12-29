import { describe, expect, it } from "vitest";
import {
  buildActions, leaveOneOutMarginal, marginalEffects, planSums, simulatedByCategory, simulatedState,
} from "@/lib/actions";
import { commitScenario, pruneInvalidDraft, scenarioActionIds, setTrainTrips, toggleTry } from "@/lib/flow";
import { calculate, defaultState } from "@/lib/model";
import { createPromise } from "@/lib/promise";
import { sanitise } from "@/components/ImpactApp";

/**
 * Marco 2026-12-29: same-destination train converted BOTH his flight trips
 * (−2,108) while nearer-destination moved only ONE (−1,111), so picking the
 * nearer variant looked like generating more CO2. Both variants now share
 * one perimeter: N trips of the same leg, default all, shared stepper.
 * Profile: 2 continental flight trips × 4 people × 1,200 km round trip.
 */
const marco = () => {
  const s = defaultState();
  s.inputs.people = 4;
  s.inputs.travelPeople = 4;
  s.inputs.tripsNational = 0;
  s.inputs.tripsContinental = 2;
  s.inputs.kmContinental = 1200;
  s.inputs.modeContinental = "flight";
  s.inputs.tripsIntercontinental = 0;
  s.inputs.hotelNights = 0;
  return s;
};
const base = (s: ReturnType<typeof marco>) => calculate(s.country, s.inputs, s.devices).total.co2e;
const scenarioCo2e = (s: ReturnType<typeof marco>) =>
  base(s) + planSums(s, scenarioActionIds(s)).co2e;

describe("train variants share one perimeter (Marco 2026-12-29)", () => {
  it("standalone N=2 (default all): same −2,108, nearer 800 km −2,221, per-trip declared", () => {
    const s = marco();
    const same = buildActions(s).find((a) => a.id === "flightTrain")!;
    const near = buildActions(s).find((a) => a.id === "swap-near800")!;
    // per trip: 4 × 1,200 × (0.255 − 0.03546) = 1,053.8
    expect(same.effect.co2e).toBeCloseTo(-2 * 4 * 1200 * (0.15 * 1.7 - 0.03546), 5);
    expect(Math.round(Math.abs(same.effect.co2e))).toBe(2108);
    // per trip: 4 × (1,200×0.255 − 800×0.03546) = 1,110.5
    expect(near.effect.co2e).toBeCloseTo(-2 * 4 * (1200 * 0.255 - 800 * 0.03546), 5);
    expect(Math.round(Math.abs(near.effect.co2e))).toBe(2221);
    expect(same.derivation).toMatchObject({ trips: 2, maxTrips: 2, perTrip: 1054, people: 4, srcKm: 1200 });
    expect(near.derivation).toMatchObject({ trips: 2, maxTrips: 2, perTrip: 1111, people: 4, srcKm: 1200, km: 800 });
    // Nearer destination wins per trip and in total — no more fake increase.
    expect(Math.abs(near.effect.co2e)).toBeGreaterThan(Math.abs(same.effect.co2e));
  });

  it("stepper N=1: both variants halve together (−1,054 / −1,111), clamped 1..trips", () => {
    const s = setTrainTrips(marco(), 1);
    const same = buildActions(s).find((a) => a.id === "flightTrain")!;
    const near = buildActions(s).find((a) => a.id === "swap-near800")!;
    expect(Math.round(Math.abs(same.effect.co2e))).toBe(1054);
    expect(Math.round(Math.abs(near.effect.co2e))).toBe(1111);
    expect(same.derivation.trips).toBe(1);
    expect(near.derivation.trips).toBe(1);
    expect(setTrainTrips(marco(), 99).trainTrips).toBe(2);
    expect(setTrainTrips(marco(), 0).trainTrips).toBe(1);
    expect(setTrainTrips(marco(), null).trainTrips).toBeNull();
  });

  it("toggle sequence: both out → first in → second replaces (lower) → out restores", () => {
    let s = marco();
    const t0 = scenarioCo2e(s);
    s = toggleTry(s, "flightTrain");
    expect(scenarioCo2e(s)).toBeCloseTo(t0 - 2107.58, 1);
    s = toggleTry(s, "swap-near800");
    expect(scenarioActionIds(s)).toEqual(["swap-near800"]);
    expect(scenarioCo2e(s)).toBeCloseTo(t0 - 2221.06, 1);
    expect(scenarioCo2e(s)).toBeLessThan(t0 - 2107.58);
    s = toggleTry(s, "swap-near800");
    expect(scenarioCo2e(s)).toBeCloseTo(t0, 5);
  });

  it("frequency canonical: freq first on the pool, conversion on the rest, both variants", () => {
    const s = marco();
    // freq standalone: halve one flight trip = −0.5 × 4 × 1,200 × 0.255 = −612
    const mSame = marginalEffects(s, ["freq", "flightTrain"]);
    expect(mSame.get("freq")!.co2e).toBeCloseTo(-612, 5);
    // remaining pool 1.5 trips × 1,053.8 = −1,580.7
    expect(mSame.get("flightTrain")!.co2e).toBeCloseTo(-1.5 * 4 * 1200 * (0.255 - 0.03546), 5);
    const mNear = marginalEffects(s, ["freq", "swap-near800"]);
    expect(mNear.get("freq")!.co2e).toBeCloseTo(-612, 5);
    expect(mNear.get("swap-near800")!.co2e).toBeCloseTo(-1.5 * 4 * (1200 * 0.255 - 800 * 0.03546), 5);
    // Toggle order never changes the total or the marginals.
    expect(planSums(s, ["flightTrain", "freq"]).co2e).toBeCloseTo(planSums(s, ["freq", "flightTrain"]).co2e, 9);
    expect(marginalEffects(s, ["flightTrain", "freq"]).get("flightTrain")!.co2e)
      .toBeCloseTo(mSame.get("flightTrain")!.co2e, 9);
    expect(planSums(s, ["swap-near800", "freq"]).co2e).toBeCloseTo(planSums(s, ["freq", "swap-near800"]).co2e, 9);
    // Card marginal (leave-one-out) = exact toggle delta for BOTH moves:
    // train −1,581; frequency −85 (612 alone, but conversion then covers
    // the half trip frequency would have removed: 2,193 − 2,108 = 85).
    expect(leaveOneOutMarginal(s, ["freq", "flightTrain"], "flightTrain").co2e)
      .toBeCloseTo(mSame.get("flightTrain")!.co2e, 9);
    expect(leaveOneOutMarginal(s, ["freq", "flightTrain"], "freq").co2e)
      .toBeCloseTo(-85.104, 2);
    expect(leaveOneOutMarginal(s, ["freq", "swap-near800"], "freq").co2e)
      .toBeCloseTo(-56.736, 2);
    // Train marginal = exact delta of toggling it in the current scenario.
    const withFreq = { ...marco(), scenarioSelected: ["freq", "flightTrain"] };
    const off = toggleTry(withFreq, "flightTrain");
    expect(scenarioCo2e(off) - scenarioCo2e(withFreq))
      .toBeCloseTo(Math.abs(mSame.get("flightTrain")!.co2e), 5);
  });

  it("scenario total = final state recalculated; marginals sum to it (travel combos + sample)", () => {
    for (const n of [1, 2]) {
      for (const ids of [
        ["flightTrain"], ["swap-near800"], ["freq"],
        ["freq", "flightTrain"], ["freq", "swap-near800"],
        ["flightTrain", "freq", "thermo", "beef"],
      ]) {
        const s = setTrainTrips(marco(), n);
        const fin = calculate(s.country, simulatedState(s, ids).inputs, simulatedState(s, ids).devices);
        const sums = planSums(s, ids);
        expect(base(s) + sums.co2e, `${n}/${ids}`).toBeCloseTo(fin.total.co2e, 9);
        const marginals = marginalEffects(s, ids);
        expect(ids.reduce((a, id) => a + marginals.get(id)!.co2e, 0), `${n}/${ids}`)
          .toBeCloseTo(sums.co2e, 9);
        const byCat = simulatedByCategory(s, calculate(s.country, s.inputs, s.devices).byCategory, ids);
        expect(byCat.travel.co2e, `${n}/${ids}`).toBeCloseTo(fin.byCategory.travel.co2e, 9);
      }
    }
    // Sample across categories incl. tgtg/carShift/buyLess apply-recalc paths.
    const s = marco();
    s.inputs.foodWasteKgWeek = 1;
    const ids = ["thermo", "night", "standby", "beef", "tgtg", "carShift",
      "residualBag", "buyLess", "phonePlus", "freq", "swap-near800"];
    const finState = simulatedState(s, ids);
    const fin = calculate(s.country, finState.inputs, finState.devices);
    const sums = planSums(s, ids);
    expect(base(s) + sums.co2e).toBeCloseTo(fin.total.co2e, 9);
    const marginals = marginalEffects(s, ids);
    expect(ids.reduce((a, id) => a + marginals.get(id)!.co2e, 0)).toBeCloseTo(sums.co2e, 9);
    expect(ids.reduce((a, id) => a + marginals.get(id)!.waste, 0)).toBeCloseTo(sums.waste, 9);
    for (const id of ids) expect(Math.abs(marginals.get(id)!.co2e) + Math.abs(marginals.get(id)!.waste), id).toBeGreaterThan(0);
  });

  it("N persists in draft + declared promise snapshot; re-commit updates it", () => {
    let s = setTrainTrips(marco(), 1);
    s.scenarioSelected = ["swap-near800"];
    s = commitScenario(s, "2026-12-29");
    expect(s.planSelected).toEqual(["swap-near800"]);
    expect(s.trainTrips).toBe(1);
    // Declared promise records trips; changing stepper + re-commit updates.
    const calc = calculate(s.country, s.inputs, s.devices);
    s.promise = createPromise("2026-12-29",
      [{ id: "swap-near800", category: "travel", effect: { co2e: -1110.53, waste: 0 }, trips: 1 }],
      calc.total, calc.byCategory);
    s = setTrainTrips(s, 2);
    s.scenarioSelected = ["swap-near800"];
    s = commitScenario(s, "2026-12-30");
    const snap = s.promise!.actions.find((a) => a.id === "swap-near800")!;
    expect(snap.trips).toBe(2);
    expect(snap.effect.co2e).toBeCloseTo(-2221.06, 1);
    expect(s.promise!.history.at(-1)).toMatchObject({ kind: "modified", detail: "swap-near800:2" });
  });

  it("old save without trainTrips defaults to all trips; scan shrink clamps N", () => {
    const old = marco() as unknown as Record<string, unknown>;
    delete old.trainTrips;
    const restored = sanitise({ schema: 1, data: old })!;
    expect(restored.trainTrips).toBeNull();
    const same = buildActions(restored).find((a) => a.id === "flightTrain")!;
    expect(Math.round(Math.abs(same.effect.co2e))).toBe(2108);
    const shrunk = setTrainTrips(marco(), 2);
    shrunk.inputs.tripsContinental = 1;
    expect(pruneInvalidDraft(shrunk).trainTrips).toBe(1);
    const grown = setTrainTrips(marco(), 2);
    grown.inputs.tripsContinental = 3;
    expect(buildActions(grown).find((a) => a.id === "flightTrain")!.derivation.maxTrips).toBe(3);
  });
});
