import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { buildActions, planSums } from "@/lib/actions";
import {
  addFreeCompensation, commitScenario, compensationTotals,
  includedCompensationLines, promiseView, scenarioActionIds,
} from "@/lib/flow";
import { calculate, defaultState, plasticStreamKgYear } from "@/lib/model";
import { sanitise } from "@/components/ImpactApp";
import { STRINGS } from "@/lib/i18n";

/**
 * Marco 2026-12-29: "ma i kg di immondizia? dopo il report non si vedono
 * più." Cause: waste totals were labelled bare "kg", charts hid waste
 * behind the CO2e selector, Other levers chart was CO2e-only and the
 * plastic amount defaulted to an arbitrary 50 kg. Waste must stay visible
 * in every step after Report, next to CO2e, never behind a tab.
 */
const marcoLike = () => {
  const s = defaultState();
  s.inputs.people = 4;
  s.inputs.bagsResidual = 1; s.inputs.kgBagResidual = 6;
  s.inputs.bagsPlastic = 1; s.inputs.kgBagPlastic = 2;
  s.habits = { compostPfand: "todo", repairUsed: "todo", foodWasteLow: "todo" };
  return s;
};
const calc = (s: ReturnType<typeof marcoLike>) => calculate(s.country, s.inputs, s.devices);

describe("waste register visible through the whole journey", () => {
  it("plastic stream derives from declared bags, not an arbitrary default", () => {
    const s = marcoLike();
    expect(plasticStreamKgYear(s.inputs)).toBe(1 * 2 * 52);
    s.inputs.bagsPlastic = 0.5; s.inputs.kgBagPlastic = 3;
    expect(plasticStreamKgYear(s.inputs)).toBe(78);
  });

  it("waste actions exist with preconditions and move the waste total", () => {
    const s = marcoLike();
    const acts = buildActions(s);
    const residual = acts.find((a) => a.id === "residualBag")!;
    const plastic = acts.find((a) => a.id === "plasticBag")!;
    const buyLess = acts.find((a) => a.id === "buyLess")!;
    expect(residual.effect.waste).toBeCloseTo(-0.5 * 6 * 52, 9);
    expect(plastic.effect.waste).toBeCloseTo(-0.5 * 2 * 52, 9);
    expect(buyLess.effect.waste).toBeLessThan(0);
    // Toggle each: scenario waste moves by exactly the card effect.
    for (const a of [residual, plastic, buyLess]) {
      expect(planSums(s, [a.id]).waste).toBeCloseTo(a.effect.waste, 6);
    }
    // Already done habit removes both bag moves (no fake saving).
    const done = marcoLike(); done.habits.compostPfand = "done";
    const ids = buildActions(done).map((a) => a.id);
    expect(ids).not.toContain("residualBag");
    expect(ids).not.toContain("plasticBag");
    // No plastic bags declared -> no plastic move.
    const none = marcoLike(); none.inputs.bagsPlastic = 0;
    expect(buildActions(none).map((a) => a.id)).not.toContain("plasticBag");
  });

  it("device moves declare their e-waste delta (was: kg not modelled)", () => {
    const s = marcoLike();
    s.devices.phone = { owned: true, count: 2, ageYears: 2, replaceYears: 3 };
    const phone = buildActions(s).find((a) => a.id === "phonePlus")!;
    expect(phone.effect.waste).toBeLessThan(0);
    expect(planSums(s, ["phonePlus"]).waste).toBeCloseTo(phone.effect.waste, 6);
  });

  it("promise = scenario also in kg waste", () => {
    const s = marcoLike();
    s.scenarioSelected = ["residualBag", "plasticBag", "buyLess"];
    const committed = commitScenario(s, "2026-12-29");
    const now = calc(committed);
    const sums = planSums(committed, scenarioActionIds(committed));
    const view = promiseView(committed);
    expect(sums.waste).toBeLessThan(0);
    expect(view.total.waste).toBeCloseTo(now.total.waste + sums.waste, 9);
    expect(view.total.co2e).toBeCloseTo(now.total.co2e + sums.co2e, 9);
  });

  it("plastic compensation never reduces generated waste", () => {
    const s0 = marcoLike();
    const before = calc(s0).total;
    const s = addFreeCompensation(s0,
      { register: "plastic", providerId: "cleanhub", quantity: 104, source: "plastic" },
      "2026-12-29");
    expect(compensationTotals(includedCompensationLines(s)).plasticKg).toBe(104);
    expect(calc(s).total).toEqual(before);
  });

  it("old saves migrate: waste inputs and promise baseline waste intact", () => {
    const s = marcoLike();
    const old = JSON.parse(JSON.stringify(s));
    delete old.trainTrips;
    const restored = sanitise({ schema: 1, data: old })!;
    expect(restored.inputs.bagsPlastic).toBe(1);
    expect(calc(restored).total.waste).toBeCloseTo(calc(s).total.waste, 9);
  });

  it("UI: dual summary, waste register section, explicit labels wired", () => {
    const src = readFileSync("components/ImpactApp.tsx", "utf8");
    expect(src).toContain('data-testid="dual-summary"');
    expect(src).toContain('data-testid="sticky-dual"');
    expect(src).toContain('data-testid="waste-register"');
    expect(src).toContain("plasticStreamKgYear(state.inputs)");
    expect(src).toContain('T("regWaste")');
    // No bare-kg waste totals left in promise/sticky/verdict lines.
    expect(src).not.toContain('Math.abs(scenarioSums.waste))} kg{');
    expect(src).not.toContain('promiseVerdictNow.promised.waste)} kg<');
    for (const key of ["wasteRegisterTitle", "wasteRegisterSub", "wasteEnablingTitle", "act_plasticBag"]) {
      for (const lang of ["en", "it", "de"] as const) {
        expect(STRINGS[lang][key], `${lang}/${key}`).toBeTruthy();
      }
    }
    expect(STRINGS.it.wasteRegisterTitle).toContain("rifiuti");
    expect(STRINGS.it.scanChangedBanner).toContain("{baseWaste}");
    expect(STRINGS.it.verdictScanChanged).toContain("{nowWaste}");
  });
});
