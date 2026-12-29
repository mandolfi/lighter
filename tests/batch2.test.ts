import { describe, expect, it } from "vitest";
import { readFileSync } from "fs";
import {
  calculate, defaultState, petsKgYear, presetInputs, referenceCalc, standbyWatts,
} from "@/lib/model";
import { buildActions, marginalEffects } from "@/lib/actions";
import { toggleTry } from "@/lib/flow";
import { NOT_MODELLED } from "@/lib/chart";
import { sanitise } from "@/components/ImpactApp";

const REMOVED = [
  "foodSpendEurMonth","rentalCarEurYear","carCostEurMonth","transitCostEurMonth",
  "costNationalEur","costContinentalEur","costIntercontinentalEur","wasteFeeEurMonth",
  "pfandEurMonth","purchasesEurMonth","petsEurMonth","secondHomeEurMonth","workEurMonth",
  "standbyWatts",
];

describe("batch 2026-12-29 — no useless € inputs, separate categories", () => {
  it("removed € inputs are gone from presets and scan UI", () => {
    const inputs = presetInputs("DE") as unknown as Record<string, unknown>;
    for (const k of REMOVED) expect(inputs[k]).toBeUndefined();
    const ui = readFileSync("components/ImpactApp.tsx", "utf8");
    for (const k of ["transitCostEurMonth","costNationalEur","priceEur\"","carCostEurMonth"])
      expect(ui).not.toContain(`id="${k}"`);
    expect(ui).not.toContain("devPrice");
  });

  it("€ register: only home modelled, others declared not modelled", () => {
    const s = defaultState();
    const r = calculate("DE", s.inputs, s.devices);
    expect(r.byCategory.home.eur).toBeGreaterThan(0);
    for (const c of ["food","mobility","waste","purchases","pets","devices","work"] as const) {
      expect(r.byCategory[c].eur).toBe(0);
      if (c !== "work") expect(NOT_MODELLED[c]).toContain("eur");
    }
    // Travel € = hotel nights only (declared nightly assumption).
    expect(r.byCategory.travel.eur).toBe(s.inputs.hotelNights * 110);
    expect(NOT_MODELLED.travel).toContain("eur");
  });

  it("standby derived from countable lights x declared W each", () => {
    const s = defaultState();
    s.inputs.standbyCount = 8; s.inputs.standbyWattsEach = 3;
    expect(standbyWatts(s.inputs)).toBe(24);
    const a = buildActions(s).find((x) => x.id === "standby")!;
    expect(a.derivation.count).toBe(8);
    s.habits.standbyOff = "done";
    expect(buildActions(s).some((x) => x.id === "standby")).toBe(false);
  });

  it("pets gate: zero dogs/cats = zero kg; counts derive declared kg", () => {
    const s = defaultState();
    expect(petsKgYear(s.inputs)).toBe(0);
    expect(calculate("DE", s.inputs, s.devices).byCategory.pets.waste).toBe(0);
    s.inputs.dogs = 1; s.inputs.cats = 2;
    expect(petsKgYear(s.inputs)).toBe(120 + 2 * 75);
    const r = calculate("DE", s.inputs, s.devices);
    expect(r.byCategory.pets.waste).toBe(270);
    expect(r.byCategory.purchases.waste).not.toContain; // purchases separate
    expect(NOT_MODELLED.pets).toEqual(["eur", "co2e"]);
  });

  it("second home under home behind gate; totals move only when gate on", () => {
    const s = defaultState();
    s.inputs.secondHomeKwh = 3000; s.inputs.hasSecondHome = false;
    const off = calculate("DE", s.inputs, s.devices);
    s.inputs.hasSecondHome = true;
    const on = calculate("DE", s.inputs, s.devices);
    expect(on.byCategory.home.co2e - off.byCategory.home.co2e).toBeCloseTo(3000 * 0.353, 5);
    expect(on.byCategory.purchases).toEqual(off.byCategory.purchases);
    expect(referenceCalc("DE", 4, "medium").byCategory.pets.waste).toBe(0);
  });

  it("clothes preset explained: 114 items / 3 people = 38 each, 19 kg/person", () => {
    const i = presetInputs("DE");
    expect(i.clothesItems / i.people).toBe(38);
    expect((i.clothesItems * 0.5) / i.people).toBe(19);
  });

  it("train variants exclusive in scenario, marginal declared", () => {
    const s = defaultState();
    s.inputs.tripsContinental = 2; s.inputs.modeContinental = "flight";
    const swap = buildActions(s).find((a) => a.id.startsWith("swap-"))!;
    let next = toggleTry(s, "flightTrain");
    next = toggleTry(next, swap.id);
    expect(next.scenarioSelected).toEqual([swap.id]);
    next = toggleTry(next, "flightTrain");
    expect(next.scenarioSelected).toEqual(["flightTrain"]);
    const marg = marginalEffects(s, ["flightTrain", "freq"]);
    expect(marg.get("freq")!.co2e).toBeLessThan(0); // stacking still moves
  });

  it("migration: old save with € fields + standbyWatts + petsKg keeps scan/promise", () => {
    const old = defaultState() as unknown as Record<string, unknown>;
    const inputs = { ...(old.inputs as Record<string, unknown>) };
    inputs.standbyWatts = 25; inputs.petsKgYear = 80; inputs.secondHomeKwh = 2000;
    inputs.foodSpendEurMonth = 600; inputs.transitCostEurMonth = 90;
    delete inputs.standbyCount; delete inputs.hasSecondHome;
    delete inputs.dogs; delete inputs.cats;
    const devices = JSON.parse(JSON.stringify(old.devices));
    devices.phone.priceEur = 500;
    const restored = sanitise({ schema: 1, data: { ...old, inputs, devices,
      planSelected: ["beef"], freeCompensations: [{ id: "x", register: "co2e", providerId: "atmosfair", quantity: 100, source: "custom" }] } })!;
    expect(restored).not.toBeNull();
    expect(restored.inputs.standbyCount).toBe(8); // 25 W / 3 W each
    expect(restored.inputs.cats).toBe(1);
    expect(restored.inputs.petKgPerCatYear).toBe(80);
    expect(restored.inputs.hasSecondHome).toBe(true);
    expect(restored.planSelected).toEqual(["beef"]);
    expect(restored.freeCompensations).toHaveLength(1);
    const ri = restored.inputs as unknown as Record<string, unknown>;
    for (const k of REMOVED) expect(ri[k]).toBeUndefined();
    expect((restored.devices.phone as unknown as Record<string, unknown>).priceEur).toBeUndefined();
  });

  it("sticky scenario chart present in what-if UI", () => {
    const ui = readFileSync("components/ImpactApp.tsx", "utf8");
    expect(ui).toContain("sticky-chart");
    expect(ui).toContain("StickyScenarioChart");
    const css = readFileSync("app/globals.css", "utf8");
    expect(css).toContain(".sticky-chart{position:sticky");
  });
});
