import { describe, expect, it } from "vitest";
import { buildActions, marginalEffects, planSums } from "@/lib/actions";
import { toggleTry } from "@/lib/flow";
import { calculate, defaultState, referenceCalc, referenceInputs } from "@/lib/model";

/**
 * Marco 2026-12-29 09:32: "Se riduco i viaggi o faccio qualsiasi altra
 * azione, lo scenario rimane sempre lo stesso" + reference plausibility.
 */
describe("scenario stacking (sequential marginals)", () => {
  const marcoLike = () => {
    const s = defaultState();
    s.inputs.people = 4;
    s.inputs.travelPeople = 4;
    s.inputs.carsCount = 0;
    s.inputs.carKm = 0;
    s.inputs.hotelStars = 3;
    s.inputs.postcode = "80331";
    return s; // 1 continental flight 2,400 km x4, 2 national train trips
  };

  it("flight→train + halve frequency + home + food stack: every toggle moves the total", () => {
    const s = marcoLike();
    const ids = ["flightTrain", "freq", "thermo", "beef"];
    const marginals = marginalEffects(s, ids);
    for (const id of ids) {
      expect(Math.abs(marginals.get(id)!.co2e), id).toBeGreaterThan(1);
    }
    const total = planSums(s, ids);
    const sumMarginals = ids.reduce((acc, id) => acc + marginals.get(id)!.co2e, 0);
    expect(total.co2e).toBeCloseTo(sumMarginals, 5);
    // strictly more than flight→train alone (the old altGroup bug froze it)
    expect(total.co2e).toBeLessThan(planSums(s, ["flightTrain"]).co2e - 100);
  });

  it("canonical order: frequency first on the pool, conversion on the rest (toggle order irrelevant)", () => {
    const s = marcoLike(); // 1 continental flight 2,400 km x4
    const alone = buildActions(s).find((a) => a.id === "freq")!;
    const m = marginalEffects(s, ["flightTrain", "freq"]);
    // freq first: halve the flight trip = standalone −0.5 × 4 × 2,400 × 0.255
    expect(m.get("freq")!.co2e).toBeCloseTo(alone.effect.co2e, 5);
    expect(m.get("freq")!.co2e).toBeCloseTo(-0.5 * 4 * 2400 * 0.255, 0);
    // conversion then applies to the remaining 0.5 trip, declared smaller
    const trainAlone = buildActions(s).find((a) => a.id === "flightTrain")!;
    expect(m.get("flightTrain")!.co2e).toBeCloseTo(trainAlone.effect.co2e / 2, 5);
    expect(planSums(s, ["freq", "flightTrain"]).co2e)
      .toBeCloseTo(planSums(s, ["flightTrain", "freq"]).co2e, 9);
  });

  it("destination swap after flight→train still saves; swaps replace each other", () => {
    const s = marcoLike();
    s.inputs.tripsIntercontinental = 1;
    const swaps = buildActions(s).filter((a) => a.id.startsWith("swap-")).map((a) => a.id);
    expect(swaps.length).toBeGreaterThan(1);
    // two swaps tried: only the last counts, the other marginal is declared zero
    const m = marginalEffects(s, [swaps[0], swaps[1]]);
    expect(m.get(swaps[0])!.co2e).toBe(0);
    expect(m.get(swaps[1])!.co2e).toBeLessThan(0);
    // UI toggle replaces the previous swap instead of stacking destinations
    let st = toggleTry(s, swaps[0]);
    st = toggleTry(st, swaps[1]);
    expect(st.scenarioSelected).toEqual([swaps[1]]);
    // swap + frequency stack
    const both = planSums(s, [swaps[0], "freq"]);
    expect(both.co2e).toBeLessThan(planSums(s, [swaps[0]]).co2e - 10);
  });

  it("3+ actions across categories: total = sum of marginals, no silent zero", () => {
    const s = marcoLike();
    s.inputs.foodWasteKgWeek = 1;
    const ids = ["thermo", "night", "standby", "beef", "tgtg", "residualBag", "buyLess", "phonePlus"];
    const marginals = marginalEffects(s, ids);
    const total = planSums(s, ids);
    expect(total.co2e).toBeCloseTo(ids.reduce((a, id) => a + marginals.get(id)!.co2e, 0), 5);
    expect(total.waste).toBeLessThan(0);
    // night after thermo is smaller than standalone night (sequential heating)
    const nightAlone = buildActions(s).find((a) => a.id === "night")!;
    expect(Math.abs(marginals.get("night")!.co2e)).toBeLessThan(Math.abs(nightAlone.effect.co2e));
  });
});

describe("reference profile derivation (no linear per-person scaling)", () => {
  it("DE 4 people medium: shared inputs grow sublinearly, one car, fixed trips", () => {
    const ref = referenceInputs("DE", 4, "medium");
    expect(ref.electricityKwh).toBe(Math.round(2800 * Math.sqrt(4 / 3)));
    expect(ref.heatingKwh).toBe(Math.round(11000 * Math.sqrt(4 / 3)));
    expect(ref.carKm).toBe(11000); // not 14,667
    expect(ref.tripsContinental).toBe(1); // not 1.33
    expect(ref.hotelNights).toBe(6); // not 8
    expect(ref.travelPeople).toBe(4);
    expect(ref.beefKgWeek).toBeCloseTo(1.2 * 4 / 3, 5); // food is per-person
  });

  it("Marco-like reference numbers are documented and plausible vs anchors", () => {
    const ref = referenceCalc("DE", 4, "medium");
    // Home: 3,233 kWh grid x0.353 + 12,702 kWh gas x0.201 ≈ 3,694 kg
    expect(ref.byCategory.home.co2e).toBeGreaterThan(3400);
    expect(ref.byCategory.home.co2e).toBeLessThan(4000);
    // Mobility: 11,000 km petrol + transit ≈ 2,161 kg
    expect(ref.byCategory.mobility.co2e).toBeGreaterThan(2000);
    expect(ref.byCategory.mobility.co2e).toBeLessThan(2300);
    // Total on app perimeter ~10.5 t household (2.6 t/person): below UBA
    // 9.8 t/person wider perimeter, declared not comparable 1:1.
    expect(ref.total.co2e).toBeGreaterThan(9000);
    expect(ref.total.co2e).toBeLessThan(12000);
    // Exact derivation (hotel country median 13.2): total 11,268 kg.
    expect(ref.total.co2e).toBeCloseTo(11268, 0);
    expect(ref.byCategory.travel.co2e).toBeCloseTo(2754, 0);
    // Waste incl. future purchases ~1.6 t vs Destatis 433 kg/person household waste
    expect(ref.total.waste).toBeGreaterThan(1300);
    expect(ref.total.waste).toBeLessThan(1900);
  });

  it("his side: green tariff + low heating explains ~112 kg home, factors applied", () => {
    const s = defaultState();
    s.inputs.greenTariff = true;
    s.inputs.electricityKwh = 2000;
    s.inputs.heatingKwh = 0;
    const calc = calculate("DE", s.inputs, s.devices);
    expect(calc.byCategory.home.co2e).toBeCloseTo(2000 * 0.05, 5);
  });
});
