import { describe, expect, it } from "vitest";
import { calculate, defaultState, referenceCalc } from "@/lib/model";
import { ALREADY_DONE_KEYS, buildActions, simulatedByCategory } from "@/lib/actions";
import { buildChartRows, compositionShares } from "@/lib/chart";
import {
  checkinDates, createPromise, modifyPromise, promiseTarget,
  promiseVerdict, recordCheckin,
} from "@/lib/promise";
import { servicesFor, sortServicesByExcess } from "@/lib/services";
import { STRINGS, t } from "@/lib/i18n";

describe("scenario & promise never touch the scan (reality)", () => {
  it("simulating actions leaves inputs, devices and totals unchanged", () => {
    const s = defaultState();
    s.inputs.postcode = "80331";
    s.inputs.tripsIntercontinental = 1;
    const before = JSON.stringify({ inputs: s.inputs, devices: s.devices });
    const calc = calculate(s.country, s.inputs, s.devices);
    const ids = buildActions(s).slice(0, 4).map((a) => a.id);
    const sim = simulatedByCategory(s, calc.byCategory, ids);
    expect(JSON.stringify({ inputs: s.inputs, devices: s.devices })).toBe(before);
    expect(calculate(s.country, s.inputs, s.devices).total).toEqual(calc.total);
    // ...while the simulation itself really moves at least one category.
    const moved = Object.keys(sim).some(
      (c) => sim[c as keyof typeof sim].co2e !== calc.byCategory[c as keyof typeof calc.byCategory].co2e,
    );
    expect(moved).toBe(true);
  });

  it("selecting scenario/promise draft ids does not change scan totals", () => {
    const s = defaultState();
    const before = calculate(s.country, s.inputs, s.devices).total;
    s.scenarioSelected = buildActions(s).slice(0, 3).map((a) => a.id);
    s.planSelected = buildActions(s).slice(0, 2).map((a) => a.id);
    expect(calculate(s.country, s.inputs, s.devices).total).toEqual(before);
  });
});

describe("promise: baseline frozen, goal, check-ins, year-end verdict", () => {
  const setup = () => {
    const s = defaultState();
    const calc = calculate(s.country, s.inputs, s.devices);
    const acts = buildActions(s).slice(0, 2).map((a) => ({
      id: a.id, category: a.category, effect: a.effect,
    }));
    const promise = createPromise("2027-01-15", acts, calc.total, calc.byCategory);
    return { s, calc, promise };
  };

  it("deadline is 31 Dec of the promise year, check-ins quarterly", () => {
    const { promise } = setup();
    expect(promise.deadline).toBe("2027-12-31");
    expect(checkinDates(promise)).toEqual([
      "2027-04-15", "2027-07-15", "2027-10-15", "2027-12-31",
    ]);
  });

  it("baseline stays frozen when the scan later changes", () => {
    const { s, calc, promise } = setup();
    s.inputs.beefKgWeek = 0;
    s.inputs.carKm = 0;
    const later = calculate(s.country, s.inputs, s.devices);
    expect(later.total.co2e).toBeLessThan(calc.total.co2e);
    expect(promise.baselineTotal).toEqual(calc.total);
  });

  it("target is absolute + % of baseline, derived from promised actions", () => {
    const { promise } = setup();
    const target = promiseTarget(promise);
    const expectedCo2 = promise.actions.reduce(
      (acc, a) => acc + Math.abs(Math.min(0, a.effect.co2e)), 0);
    expect(target.absolute.co2e).toBeCloseTo(expectedCo2, 5);
    expect(target.pct.co2e).toBeCloseTo(
      (expectedCo2 / promise.baselineTotal.co2e) * 100, 5);
  });

  it("modifying the promise records history and never moves the baseline", () => {
    const { promise } = setup();
    const first = promise.actions[0];
    const changed = modifyPromise(promise, "2027-05-01", undefined, first.id);
    expect(changed.baselineTotal).toEqual(promise.baselineTotal);
    expect(changed.actions.some((a) => a.id === first.id)).toBe(false);
    expect(changed.history.at(-1)).toEqual(
      { at: "2027-05-01", kind: "removed", detail: first.id });
  });

  it("check-ins record status; verdict compares scan vs frozen baseline", () => {
    const { calc, promise } = setup();
    const q = checkinDates(promise)[0];
    let p = recordCheckin(promise, q, promise.actions[0].id, "done", q);
    p = recordCheckin(p, q, promise.actions[1].id, "no", q);
    const current = { ...calc.total, co2e: calc.total.co2e - 100 };
    const mid = promiseVerdict(p, current, "2027-06-01");
    expect(mid.due).toBe(false);
    expect(mid.actual.co2e).toBeCloseTo(100, 5);
    const end = promiseVerdict(p, current, "2028-01-02");
    expect(end.due).toBe(true);
    expect(end.actions[0].status).toBe("done");
    expect(end.actions[1].status).toBe("no");
    expect(end.keptPct.co2e).toBeCloseTo((100 / end.promised.co2e) * 100, 5);
  });
});

describe("comparison chart data", () => {
  it("rows ordered by excess vs reference, deltas and touched flags correct", () => {
    const s = defaultState();
    s.inputs.tripsIntercontinental = 2;
    s.inputs.travelPeople = 3;
    const calc = calculate(s.country, s.inputs, s.devices);
    const ref = referenceCalc(s.country, s.inputs.people, s.level);
    const scenario = simulatedByCategory(s, calc.byCategory, ["freq"]);
    const rows = buildChartRows([
      { id: "you", byCategory: calc.byCategory, total: calc.total },
      { id: "scenario", byCategory: scenario, total: calc.total },
      { id: "ref", byCategory: ref.byCategory, total: ref.total },
    ], "co2e");
    const deltas = rows.map((r) => r.deltaVsRefPct ?? -Infinity);
    expect([...deltas].sort((a, b) => b - a)).toEqual(deltas);
    const travel = rows.find((r) => r.category === "travel")!;
    expect(travel.touched).toBe(true);
    expect(travel.deltaSecondVsFirstPct).toBeLessThan(0);
    expect(travel.values.scenario).toBeLessThan(travel.values.you);
    const home = rows.find((r) => r.category === "home")!;
    expect(home.touched).toBe(false);
  });

  it("composition shares sum to ~100% per series", () => {
    const s = defaultState();
    const calc = calculate(s.country, s.inputs, s.devices);
    const ref = referenceCalc(s.country, 3, "medium");
    for (const register of ["eur", "co2e", "waste"] as const) {
      const comp = compositionShares([
        { id: "you", byCategory: calc.byCategory, total: calc.total },
        { id: "ref", byCategory: ref.byCategory, total: ref.total },
      ], register);
      for (const c of comp) {
        const sum = c.shares.reduce((a, x) => a + x.pct, 0);
        expect(sum).toBeGreaterThan(99);
        expect(sum).toBeLessThan(101);
      }
    }
  });
});

describe("services: explained, localised, excess categories first", () => {
  it("every service has desc + for in en/it/de, never a raw key", () => {
    for (const country of ["DE", "IT"] as const) {
      for (const sv of servicesFor(country)) {
        for (const lang of ["en", "it", "de"] as const) {
          for (const suffix of ["desc", "for"]) {
            const key = `svc_${sv.id}_${suffix}`;
            expect(STRINGS[lang][key], `${lang}/${key}`).toBeTruthy();
            expect(t(lang, key)).not.toBe(key);
          }
        }
        expect(STRINGS.it[`svc_${sv.id}_desc`]).not.toBe(STRINGS.en[`svc_${sv.id}_desc`]);
        expect(STRINGS.de[`svc_${sv.id}_desc`]).not.toBe(STRINGS.en[`svc_${sv.id}_desc`]);
      }
    }
  });

  it("sorts excess categories first", () => {
    const sorted = sortServicesByExcess(servicesFor("DE"), { travel: 3, home: 0.5 });
    expect(sorted[0].category).toBe("travel");
    expect(sorted.at(-1)!.category).not.toBe("travel");
  });

  it("already-done acknowledgements resolve to real strings in all languages", () => {
    for (const key of Object.values(ALREADY_DONE_KEYS)) {
      for (const lang of ["en", "it", "de"] as const) {
        expect(t(lang, key), `${lang}/${key}`).not.toBe(key);
        expect(t(lang, key).length).toBeGreaterThan(5);
      }
    }
  });
});
