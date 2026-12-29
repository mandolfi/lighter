import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { calculate, defaultState } from "@/lib/model";
import { COMP_PROVIDERS, buildActions } from "@/lib/actions";
import {
  addFreeCompensation, compensationFocus, compensationLines, compensationTotals,
  includedCompensationLines, markCompensate, unmarkCompensate,
} from "@/lib/flow";
import { compensationResidual } from "@/lib/chart";
import { servicesFor } from "@/lib/services";
import { STRINGS, t } from "@/lib/i18n";

const TODAY = "2026-12-29";

describe("Compensate it navigation logic", () => {
  it("marks once, focus is the exact 612 kg residual, re-tap never unmarks", () => {
    const s0 = defaultState();
    s0.inputs.tripsNational = 0;
    s0.inputs.tripsContinental = 2;
    s0.inputs.tripsIntercontinental = 0;
    s0.inputs.kmContinental = 1200;
    s0.inputs.travelPeople = 4;
    const freq = buildActions(s0).find((a) => a.id === "freq")!;
    expect(Math.abs(freq.effect.co2e)).toBeCloseTo(612, 6);

    const marked = markCompensate(s0, freq, TODAY);
    expect(marked.cantDo.freq).toBe(true);
    expect(compensationFocus(marked, "freq").kgCo2e).toBeCloseTo(612, 6);
    expect(compensationLines(marked).find((l) => l.actionId === "freq")?.kg)
      .toBeCloseTo(612, 6);

    // Tapping Compensate on an already-marked card navigates: still marked.
    const again = markCompensate(marked, freq, TODAY);
    expect(again.cantDo.freq).toBe(true);
    expect(compensationFocus(again, "freq").kgCo2e).toBeCloseTo(612, 6);

    // Unmarking is explicit, from Other levers.
    const unmarked = unmarkCompensate(again, "freq", TODAY);
    expect(unmarked.cantDo.freq).toBeUndefined();
    expect(compensationLines(unmarked)).toEqual([]);
  });

  it("free compensation stays available with nothing marked", () => {
    const s = addFreeCompensation(defaultState(),
      { register: "co2e", providerId: "atmosfair", quantity: 612, source: "custom" }, TODAY);
    expect(compensationTotals(includedCompensationLines(s)).co2eKg).toBe(612);
  });
});

describe("residual after compensation bar", () => {
  it("scenario 2228, compensated 612 -> residual 1616, footprint untouched", () => {
    const r = compensationResidual(2228, 612);
    expect(r.residualKg).toBe(1616);
    expect(r.appliedKg).toBe(612);
    expect(r.excessKg).toBe(0);
    expect(r.scenarioKg).toBe(2228);
  });

  it("clamps at 0 and declares the excess", () => {
    const r = compensationResidual(2228, 3000);
    expect(r.residualKg).toBe(0);
    expect(r.appliedKg).toBe(2228);
    expect(r.excessKg).toBe(772);
  });

  it("plastic and trees never enter the CO2e compensated total", () => {
    let s = defaultState();
    s = addFreeCompensation(s,
      { register: "plastic", providerId: "cleanhub", quantity: 50, source: "plastic" }, TODAY);
    s = addFreeCompensation(s,
      { register: "trees", providerId: "treedom", quantity: 50, source: "trees" }, TODAY);
    const totals = compensationTotals(includedCompensationLines(s));
    expect(totals.co2eKg).toBe(0);
    expect(totals.plasticKg).toBe(50);
    expect(totals.trees).toBe(50);
    const before = calculate(defaultState().country, defaultState().inputs, defaultState().devices).total;
    expect(calculate(s.country, s.inputs, s.devices).total).toEqual(before);
  });
});

describe("complete lever catalogue (spec audit 2026-12-29)", () => {
  const expected = [
    // Helps you do them
    "tgtg", "olio", "foodsharing", "transit", "deutschlandticket", "trenitalia",
    "miles", "enjoy", "nightjet", "interrail", "omio", "homeexchange",
    "vinted", "kleinanzeigen", "repaircafe", "ifixit",
    // Compensate
    "atmosfair", "ecologi", "myclimate", "treedom", "plantplanet", "onetree",
    "eden", "cleanhub", "oceancleanup", "plasticbank", "repurpose",
    // Advice
    "energyAdvice", "co2online", "kfw", "bafa", "enea", "gse",
  ];

  it("every spec lever is present for both countries, grouped by role", () => {
    for (const country of ["DE", "IT"] as const) {
      const list = servicesFor(country);
      expect(list.map((x) => x.id).sort()).toEqual([...expected].sort());
      expect(list.filter((x) => x.role === "reduce")).toHaveLength(16);
      expect(list.filter((x) => x.role === "compensate")).toHaveLength(11);
      expect(list.filter((x) => x.role === "advice")).toHaveLength(6);
      for (const sv of list) expect(sv.url).toMatch(/^https:\/\//);
    }
  });

  it("Treedom and restored providers: trees/plastic registers, price on site", () => {
    const byId = Object.fromEntries(COMP_PROVIDERS.map((x) => [x.id, x]));
    expect(byId.treedom.register).toBe("trees");
    expect(byId.treedom.eurPerKg).toBeNull();
    expect(byId.treedom.url).toContain("treedom.net");
    for (const id of ["plantplanet", "onetree", "eden"]) {
      expect(byId[id].register).toBe("trees");
      expect(byId[id].eurPerKg).toBeNull();
    }
    for (const id of ["oceancleanup", "plasticbank", "repurpose"]) {
      expect(byId[id].register).toBe("plastic");
      expect(byId[id].eurPerKg).toBeNull();
    }
    // Visible cards = reduce + advice + all compensation providers.
    const visible = servicesFor("DE").filter((x) => x.role !== "compensate").length
      + COMP_PROVIDERS.length;
    expect(visible).toBe(35);
  });

  it("every provider and service has EN/IT/DE description and price note", () => {
    for (const pr of COMP_PROVIDERS) {
      for (const lang of ["en", "it", "de"] as const) {
        expect(STRINGS[lang][`compDesc_${pr.id}`], `${lang}/compDesc_${pr.id}`).toBeTruthy();
        expect(STRINGS[lang][`compNote_${pr.id}`], `${lang}/compNote_${pr.id}`).toBeTruthy();
        expect(t(lang, `compDesc_${pr.id}`)).not.toBe(`compDesc_${pr.id}`);
      }
    }
    for (const key of ["leversCount", "compFocus", "backWhatif", "unmarkComp",
      "seriesResidual", "compensatedLabel", "residualExcess"]) {
      for (const lang of ["en", "it", "de"] as const) {
        expect(STRINGS[lang][key], `${lang}/${key}`).toBeTruthy();
      }
    }
    expect(STRINGS.it.compFocus).toContain("Stai compensando");
    expect(STRINGS.it.seriesResidual).toBe("Residuo dopo compensazione");
  });

  it("UI: no collapsed catalogue, direct navigation + residual bar wired", () => {
    const src = readFileSync("components/ImpactApp.tsx", "utf8");
    expect(src).not.toContain('T("allServices")');
    expect(src).toContain('id="levers-compensa"');
    expect(src).toContain('data-testid="levers-chart"');
    expect(src).toContain('data-testid="residual-bar"');
    expect(src).toContain("goCompensate(a)");
    expect(src).toContain("markCompensate(state, a, today)");
    expect(src).toContain("compensationFocus(next, a.id)");
    expect(src).toContain("unmarkCompensate");
  });
});
