import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { calculate, defaultState } from "@/lib/model";
import { buildActions } from "@/lib/actions";
import {
  STEPS, chooseCompensate, chooseDoIt, compensationLines, draftSummary,
  includedCompensationLines, migrateDraft, nextCheckpoint, setCompensationChoice,
  toPromiseCompensations, toggleTry,
} from "@/lib/flow";
import { checkinDates, createPromise } from "@/lib/promise";
import manifest from "@/app/manifest";

const TODAY = "2026-12-29";
const act = (s = defaultState(), id = "thermo") => buildActions(s).find((a) => a.id === id)!;

describe("6-step journey", () => {
  it("step order is Scan → Report → What if → Other levers → Promise → Checkpoints", () => {
    expect(STEPS).toEqual(["scan", "report", "whatif", "levers", "promise", "checkpoints"]);
  });

  it("I'll do it and Compensate it are exclusive and removable", () => {
    let s = defaultState();
    const a = act(s);
    s = chooseDoIt(s, a, TODAY);
    expect(s.planSelected).toContain("thermo");
    expect(s.cantDo.thermo).toBeUndefined();
    s = chooseCompensate(s, a, TODAY);
    expect(s.cantDo.thermo).toBe(true);
    expect(s.planSelected).not.toContain("thermo");
    expect(s.scenarioSelected).not.toContain("thermo");
    s = chooseDoIt(s, a, TODAY);
    expect(s.planSelected).toContain("thermo");
    expect(s.cantDo.thermo).toBeUndefined();
    s = chooseDoIt(s, a, TODAY); // toggle off
    expect(s.planSelected).not.toContain("thermo");
    s = chooseCompensate(s, a, TODAY);
    s = chooseCompensate(s, a, TODAY); // toggle off
    expect(s.cantDo.thermo).toBeUndefined();
  });

  it("trying a scenario is not a commitment and never touches the scan", () => {
    const s0 = defaultState();
    const inputs = JSON.stringify(s0.inputs);
    const s = toggleTry(s0, "thermo");
    expect(s.scenarioSelected).toContain("thermo");
    expect(s.planSelected).not.toContain("thermo");
    expect(JSON.stringify(s.inputs)).toBe(inputs);
    const s2 = chooseDoIt(s, act(s), TODAY);
    expect(JSON.stringify(s2.inputs)).toBe(inputs);
    const s3 = chooseCompensate(s2, act(s2), TODAY);
    expect(JSON.stringify(s3.inputs)).toBe(inputs);
  });

  it("compensation lines carry exact residual, verified unit price, separate account", () => {
    let s = defaultState();
    const a = act(s);
    s = chooseCompensate(s, a, TODAY);
    const lines = compensationLines(s);
    const co2 = lines.find((l) => l.register === "co2e")!;
    expect(co2.kg).toBeCloseTo(Math.abs(a.effect.co2e), 6);
    expect(co2.providerId).toBe("atmosfair");
    expect(co2.eurPerKg).toBe(0.03);
    expect(co2.costEur).toBeCloseTo(co2.kg * 0.03, 6);
    expect(co2.included).toBe(true);
    // Separate account: gross footprint unchanged by compensating.
    const gross = calculate(s.country, s.inputs, s.devices).total.co2e;
    const gross0 = calculate(defaultState().country, defaultState().inputs, defaultState().devices).total.co2e;
    expect(gross).toBe(gross0);
    // Exclude / re-include and provider switch.
    s = setCompensationChoice(s, co2.key, "ecologi", false, TODAY);
    expect(includedCompensationLines(s).find((l) => l.key === co2.key)).toBeUndefined();
    s = setCompensationChoice(s, co2.key, "ecologi", true, TODAY);
    const line2 = includedCompensationLines(s).find((l) => l.key === co2.key)!;
    expect(line2.providerId).toBe("ecologi");
    expect(line2.eurPerKg).toBe(0.0112);
  });

  it("declared promise snapshots compensations; editing in Other levers syncs + history", () => {
    let s = defaultState();
    s = chooseDoIt(s, act(s, "thermo"), TODAY);
    s = chooseCompensate(s, act(s, "beef"), TODAY);
    const calc = calculate(s.country, s.inputs, s.devices);
    s.promise = createPromise(
      TODAY,
      [{ id: "thermo", category: "home", effect: act(s).effect }],
      calc.total, calc.byCategory,
      toPromiseCompensations(includedCompensationLines(s)),
    );
    s.planSelected = [];
    expect(s.promise!.compensations?.length).toBeGreaterThan(0);
    const key = compensationLines(s)[0].key;
    const before = s.promise!.history.length;
    s = setCompensationChoice(s, key, compensationLines(s)[0].providerId, false, TODAY);
    expect(s.promise!.compensations?.find((c) => `${c.actionId}:${c.register}` === key)).toBeUndefined();
    expect(s.promise!.history.length).toBe(before + 1);
    expect(s.promise!.history.at(-1)?.kind).toBe("compensation");
  });

  it("draft summary counts do-it / compensate", () => {
    let s = defaultState();
    s = chooseDoIt(s, act(s, "thermo"), TODAY);
    s = chooseCompensate(s, act(s, "beef"), TODAY);
    const sum = draftSummary(s);
    expect(sum.doIt).toBe(1);
    expect(sum.compensate).toBe(1);
    expect(sum.compensationsIncluded).toBeGreaterThan(0);
  });

  it("quarterly checkpoints +3/+6/+9, final +12, next checkpoint", () => {
    const s = defaultState();
    const calc = calculate(s.country, s.inputs, s.devices);
    s.promise = createPromise(TODAY,
      [{ id: "thermo", category: "home", effect: act(s).effect }], calc.total, calc.byCategory);
    expect(checkinDates(s.promise)).toEqual([
      "2027-03-29", "2027-06-29", "2027-09-29", "2027-12-29",
    ]);
    expect(nextCheckpoint(s, "2027-01-15")).toBe("2027-03-29");
    expect(nextCheckpoint(s, "2027-04-01")).toBe("2027-06-29");
    expect(nextCheckpoint(s, "2028-01-01")).toBeNull();
  });

  it("old import migrates: scenario → draft, contributions → Other levers, promise kept", () => {
    const old = defaultState();
    // Simulate pre-flow export.
    old.flowVersion = 1;
    old.scenarioSelected = ["thermo"];
    old.planSelected = [];
    old.contributions = { beef: 322 };
    old.compensationChoices = {};
    const s = migrateDraft(old);
    expect(s.flowVersion).toBe(2);
    expect(s.planSelected).toContain("thermo");
    expect(s.cantDo.beef).toBe(true);
    expect(s.compensationChoices["beef:co2e"]).toEqual({ providerId: "atmosfair", included: true });
    expect(compensationLines(s).some((l) => l.actionId === "beef")).toBe(true);
    // Idempotent: a pure try in flow v2 is NOT promoted on reload.
    const v2 = toggleTry(s, "led");
    const again = migrateDraft(v2);
    expect(again.planSelected).not.toContain("led");
    // Declared promise survives migration untouched.
    const withPromise = defaultState();
    const calc = calculate(withPromise.country, withPromise.inputs, withPromise.devices);
    withPromise.flowVersion = 1;
    withPromise.promise = createPromise(TODAY,
      [{ id: "thermo", category: "home", effect: act(withPromise).effect }],
      calc.total, calc.byCategory);
    const migrated = migrateDraft(withPromise);
    expect(migrated.promise?.deadline).toBe("2027-12-29");
    expect(migrated.planSelected).toEqual([]);
  });
});

describe("PWA installability", () => {
  it("manifest: standalone, start /app, 192/512/maskable icons, shortcuts", () => {
    const m = manifest();
    expect(m.name).toContain("Lighter");
    expect(m.short_name).toBe("Lighter");
    expect(m.start_url).toBe("/app");
    expect(m.display).toBe("standalone");
    expect(m.theme_color).toBe("#123524");
    const sizes = (m.icons ?? []).map((i) => `${i.sizes}:${i.purpose}`);
    expect(sizes).toContain("192x192:any");
    expect(sizes).toContain("512x512:any");
    expect(sizes).toContain("512x512:maskable");
    expect((m.shortcuts ?? []).map((x) => x.url)).toEqual([
      "/app?step=scan", "/app?step=report", "/app?step=promise",
    ]);
  });

  it("service worker is network-first for navigations and never touches storage data", () => {
    const sw = readFileSync("public/sw.js", "utf8");
    expect(sw).toContain("network first");
    expect(sw).not.toContain("localStorage");
    expect(sw).toContain("/_next/static/");
    expect(sw).toContain("url.origin !== self.location.origin");
  });

  it("favicon svg is the green leaf-L, no brown", () => {
    const svg = readFileSync("public/icon.svg", "utf8");
    expect(svg).toContain("#123524");
    expect(svg).toContain("#a3e635");
    expect(svg.toLowerCase()).not.toContain("#c1502e");
  });
});

import {
  addFreeCompensation, compensationPresets, compensationTotals,
  freeCompensationLines, removeFreeCompensation,
} from "@/lib/flow";
import { COMP_PROVIDERS } from "@/lib/actions";

describe("Other levers free compensation (always available)", () => {
  it("works with no actions and nothing marked Compensate it", () => {
    const s0 = defaultState();
    expect(s0.planSelected).toEqual([]);
    expect(Object.keys(s0.cantDo)).toEqual([]);
    const presets = compensationPresets(7282, 5701, 5058);
    expect(presets.find((p) => p.id === "residual")!.kg).toBe(5701);
    expect(presets.find((p) => p.id === "travel")!.kg).toBe(5058);
    expect(presets.find((p) => p.id === "pct25")!.kg).toBe(1821); // 7282*0.25 rounded
    expect(presets.find((p) => p.id === "pct100")!.kg).toBe(7282);
    const s = addFreeCompensation(s0,
      { register: "co2e", providerId: "atmosfair", quantity: 5701, source: "residual" }, TODAY);
    const lines = includedCompensationLines(s);
    expect(lines).toHaveLength(1);
    expect(lines[0].costEur).toBeCloseTo(5701 * 0.03, 6); // quantity x verified unit price
    expect(toPromiseCompensations(lines)[0].source).toBe("residual");
  });

  it("plastic USD and trees EUR are separate registers; totals keep currencies apart", () => {
    let s = defaultState();
    s = addFreeCompensation(s, { register: "plastic", providerId: "cleanhub", quantity: 50, source: "plastic" }, TODAY);
    s = addFreeCompensation(s, { register: "trees", providerId: "ecologiTrees", quantity: 50, source: "trees" }, TODAY);
    s = addFreeCompensation(s, { register: "co2e", providerId: "ecologiRemovals", quantity: 1000, source: "custom" }, TODAY);
    const totals = compensationTotals(includedCompensationLines(s));
    expect(totals.usd).toBeCloseTo(50 * 2.20462 * 0.5, 6);
    expect(totals.eur).toBeCloseTo(50 * 0.8 + 1000 * 0.1905, 6);
    expect(totals.plasticKg).toBe(50);
    expect(totals.trees).toBe(50);
    expect(totals.co2eKg).toBe(1000);
    const free = freeCompensationLines(s);
    s = removeFreeCompensation(s, free[0].freeId!, TODAY);
    expect(freeCompensationLines(s)).toHaveLength(2);
  });

  it("compensations never change the footprint or the promise projection", () => {
    const s0 = defaultState();
    const before = calculate(s0.country, s0.inputs, s0.devices).total;
    const s = addFreeCompensation(s0,
      { register: "co2e", providerId: "ecologi", quantity: 5000, source: "pct100" }, TODAY);
    expect(calculate(s.country, s.inputs, s.devices).total).toEqual(before);
    expect(s.inputs).toEqual(s0.inputs);
    expect(s.promise).toBeNull();
  });

  it("provider prices are the re-verified 2026-12-29 unit prices", () => {
    const byId = Object.fromEntries(COMP_PROVIDERS.map((p) => [p.id, p]));
    expect(byId.atmosfair.eurPerKg).toBe(0.03);
    expect(byId.ecologi.eurPerKg).toBe(0.0112);
    expect(byId.ecologiRemovals.eurPerKg).toBe(0.1905);
    expect(byId.ecologiTrees.eurPerKg).toBe(0.8);
    expect(byId.cleanhub.usdPerLb).toBe(0.5);
    expect(byId.myclimate.eurPerKg).toBeNull();
    for (const p of COMP_PROVIDERS) expect(p.verified).toBe("2026-12-29");
  });

  it("migration keeps free compensations and drops invalid ones", () => {
    const s = defaultState();
    s.freeCompensations = [
      { id: "a", register: "co2e", providerId: "atmosfair", quantity: 100, source: "custom" },
      { id: "b", register: "co2e", providerId: "nope", quantity: 100, source: "custom" },
    ];
    const m = migrateDraft(s);
    expect(m.freeCompensations.map((f) => f.id)).toEqual(["a"]);
    const legacy = defaultState();
    delete (legacy as Partial<typeof legacy>).freeCompensations;
    expect(migrateDraft(legacy).freeCompensations).toEqual([]);
  });
});
