import { describe, expect, it } from "vitest";
import { FACTORS, anchorsFor, calculate, defaultState, referenceCalc } from "@/lib/model";
import { deviceContributors, sumContributors } from "@/lib/helper";
import { ALREADY_DONE_KEYS, buildActions, simulatedByCategory } from "@/lib/actions";
import { buildChartRows, compositionShares } from "@/lib/chart";
import {
  addMonths, checkinDates, createPromise, migratePromise, modifyPromise,
  promiseDeadline, promiseTarget, promiseVerdict, recordCheckin,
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

describe("promise: baseline frozen, goal, check-ins, 12-month verdict", () => {
  const setup = () => {
    const s = defaultState();
    const calc = calculate(s.country, s.inputs, s.devices);
    const acts = buildActions(s).slice(0, 2).map((a) => ({
      id: a.id, category: a.category, effect: a.effect,
    }));
    const promise = createPromise("2027-01-15", acts, calc.total, calc.byCategory);
    return { s, calc, promise };
  };

  it("deadline is 12 months after declaration, check-ins at +3/+6/+9/+12", () => {
    const { promise } = setup();
    expect(promise.deadline).toBe("2028-01-15");
    expect(checkinDates(promise)).toEqual([
      "2027-04-15", "2027-07-15", "2027-10-15", "2028-01-15",
    ]);
  });

  it("declared 29 Dec 2026 -> deadline 29 Dec 2027, not 31 Dec 2026", () => {
    const { calc } = setup();
    const p = createPromise("2026-12-29", [], calc.total, calc.byCategory);
    expect(p.deadline).toBe("2027-12-29");
    expect(checkinDates(p)).toEqual([
      "2027-03-29", "2027-06-29", "2027-09-29", "2027-12-29",
    ]);
    expect(promiseVerdict(p, calc.total, "2026-12-31").due).toBe(false);
    expect(promiseVerdict(p, calc.total, "2027-12-28").due).toBe(false);
    expect(promiseVerdict(p, calc.total, "2027-12-29").due).toBe(true);
  });

  it("leap day and month-end starts clamp to the last valid day", () => {
    expect(promiseDeadline("2028-02-29")).toBe("2029-02-28");
    expect(addMonths("2028-02-29", 3)).toBe("2028-05-29");
    expect(addMonths("2027-01-31", 3)).toBe("2027-04-30");
    expect(addMonths("2026-12-29", 12)).toBe("2027-12-29");
  });

  it("migrates an old 31-Dec promise to start + 12 months, losing nothing", () => {
    const { calc, promise } = setup();
    const old = {
      ...promise,
      createdAt: "2026-12-29",
      deadline: "2026-12-31",
      checkins: {
        "2026-12-31": { [promise.actions[0].id]: "done" as const },
        "2027-03-29": { [promise.actions[1].id]: "partial" as const },
      },
    };
    const migrated = migratePromise(old);
    expect(migrated.deadline).toBe("2027-12-29");
    expect(migrated.baselineTotal).toEqual(old.baselineTotal);
    expect(migrated.baselineByCategory).toEqual(old.baselineByCategory);
    expect(migrated.actions.map((a) => a.id)).toEqual(old.actions.map((a) => a.id));
    expect(migrated.actions.map((a) => a.effect.co2e)).toEqual(old.actions.map((a) => a.effect.co2e));
    expect(migrated.history).toEqual(old.history);
    expect(migrated.checkins["2027-12-29"][promise.actions[0].id]).toBe("done");
    expect(migrated.checkins["2027-03-29"][promise.actions[1].id]).toBe("partial");
    expect(migrated.checkins["2026-12-31"]).toBeUndefined();
    expect(migratePromise(migrated)).toEqual(migrated);
    void calc;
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
    expect(promiseVerdict(p, current, "2027-12-31").due).toBe(false);
    const end = promiseVerdict(p, current, "2028-01-15");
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

describe("why helpers: localised, derivation matches model, read-only", () => {
  it("helper, anchor and factor texts exist in en/it/de", () => {
    const cats = ["home", "food", "mobility", "travel", "waste", "devices", "purchases", "work"];
    for (const lang of ["en", "it", "de"] as const) {
      expect(STRINGS[lang].whyBtn).toBeTruthy();
      for (const cat of cats) {
        expect(STRINGS[lang][`help_${cat}_idea`], `${lang}/${cat} idea`).toBeTruthy();
        expect(STRINGS[lang][`help_${cat}_levers`], `${lang}/${cat} levers`).toBeTruthy();
      }
      for (const key of ["anchorMunich", "anchorGermanyCo2", "anchorGermanyWaste", "anchorLombardy", "anchorItalyGap"]) {
        expect(STRINGS[lang][key], `${lang}/${key}`).toBeTruthy();
      }
      for (const f of FACTORS) {
        const base = `factor_${f.id.replaceAll("-", "_")}`;
        for (const suffix of ["title", "value", "source", "perimeter"]) {
          expect(STRINGS[lang][`${base}_${suffix}`], `${lang}/${base}_${suffix}`).toBeTruthy();
        }
      }
    }
    expect(STRINGS.it.whyBtn).toBe("Perché?");
    expect(STRINGS.de.whyBtn).toBe("Warum?");
    expect(STRINGS.it.anchorGermanyCo2).toContain("Germania");
    expect(STRINGS.it.anchorGermanyWaste).toContain("Rifiuti domestici Germania");
    expect(STRINGS.it.help_devices_idea).toContain("Consumo poca corrente");
    expect(STRINGS.it.help_devices_idea).toContain("770");
    for (const cat of cats) {
      expect(STRINGS.it[`help_${cat}_idea`]).not.toBe(STRINGS.en[`help_${cat}_idea`]);
      expect(STRINGS.de[`help_${cat}_idea`]).not.toBe(STRINGS.en[`help_${cat}_idea`]);
    }
    expect(anchorsFor("DE", "80331")).toEqual(["anchorMunich", "anchorGermanyCo2", "anchorGermanyWaste"]);
  });

  it("device contributors sum to the devices category, biggest first", () => {
    const s = defaultState();
    s.devices.phone.replaceYears = 5;
    const calc = calculate(s.country, s.inputs, s.devices);
    const list = deviceContributors(s);
    const sum = sumContributors(list);
    expect(sum.co2e).toBeCloseTo(calc.byCategory.devices.co2e, 6);
    expect(sum.waste).toBeCloseTo(calc.byCategory.devices.waste, 6);
    expect(sum.eur).toBeCloseTo(calc.byCategory.devices.eur, 6);
    expect(list[0].id).toBe("tv");
    expect(list[0].co2e).toBeCloseTo(770 / 9, 6);
    const phone = list.find((c) => c.id === "phone")!;
    expect(phone.co2e).toBeCloseTo((57 * phone.count) / 5, 6);
    const sorted = [...list].sort((a, b) => b.co2e - a.co2e);
    expect(list.map((c) => c.id)).toEqual(sorted.map((c) => c.id));
  });

  it("reading helper facts does not modify scan, scenario or promise", () => {
    const s = defaultState();
    s.scenarioSelected = ["thermo"];
    const before = JSON.stringify(s);
    deviceContributors(s);
    anchorsFor(s.country, "80331");
    expect(JSON.stringify(s)).toBe(before);
  });
});
