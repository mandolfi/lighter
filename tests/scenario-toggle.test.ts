import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync } from "fs";
import { calculate, defaultState, FACTORS } from "@/lib/model";
import { marginalEffects, planSums } from "@/lib/actions";
import { migrateDraft, scenarioActionIds, toggleTry } from "@/lib/flow";
import { STRINGS, HOW, SWAP_HOW } from "@/lib/i18n";

/**
 * Regression 2026-12-29: Marco toggled moves in What if… and the sticky
 * total never moved, because the UI unioned scenario+draft+promise.
 * The scenario is exactly scenarioSelected; every toggle must move the
 * total by exactly the declared marginal.
 */
describe("scenario toggle moves the total (Marco 2026-12-29)", () => {
  const marcoLike = () => {
    const s = defaultState();
    s.inputs.people = 4; s.inputs.travelPeople = 4; // 1 continental flight, 2,400 km
    // Train move committed in draft + promise, other moves tried.
    s.planSelected = ["flightTrain"];
    s.scenarioSelected = ["flightTrain", "thermo", "beef", "residualBag"];
    return s;
  };
  const scenarioTotal = (s: ReturnType<typeof marcoLike>) => {
    const base = calculate(s.country, s.inputs, s.devices).total;
    const sums = planSums(s, scenarioActionIds(s));
    return { co2e: base.co2e + sums.co2e, waste: base.waste + sums.waste, sums };
  };

  it("train standalone derivation: 1 x 4 people x 2,400 km x (0.255 - 0.03546) = 2,108", () => {
    const s = marcoLike();
    const eff = marginalEffects(s, ["flightTrain"]).get("flightTrain")!;
    expect(Math.abs(eff.co2e)).toBeCloseTo(1 * 4 * 2400 * (0.15 * 1.7 - 0.03546), 5);
    expect(Math.round(Math.abs(eff.co2e))).toBe(2108);
  });

  it("toggling a committed move OFF moves the total by its marginal, ON restores it", () => {
    const s = marcoLike();
    const withTrain = scenarioTotal(s);
    const marginal = marginalEffects(s, scenarioActionIds(s)).get("flightTrain")!;
    const off = toggleTry(s, "flightTrain");
    expect(scenarioActionIds(off)).not.toContain("flightTrain");
    // Draft/promise membership must NOT force it back into the scenario.
    expect(off.planSelected).toContain("flightTrain");
    const withoutTrain = scenarioTotal(off);
    expect(withoutTrain.co2e - withTrain.co2e).toBeCloseTo(Math.abs(marginal.co2e), 5);
    expect(withoutTrain.co2e).toBeGreaterThan(withTrain.co2e);
    const backOn = toggleTry(off, "flightTrain");
    expect(scenarioTotal(backOn).co2e).toBeCloseTo(withTrain.co2e, 5);
    // Reload/migration must not resurrect a toggled-off move.
    const reloaded = migrateDraft(JSON.parse(JSON.stringify(off)));
    expect(scenarioActionIds(reloaded)).not.toContain("flightTrain");
    expect(scenarioTotal(reloaded).co2e).toBeCloseTo(withoutTrain.co2e, 5);
  });

  it("3 toggles in 3 categories each move the total by the declared marginal", () => {
    let s = marcoLike();
    for (const id of ["flightTrain", "thermo", "beef"] as const) {
      const before = scenarioTotal(s);
      const marginal = marginalEffects(s, scenarioActionIds(s)).get(id)!;
      s = toggleTry(s, id);
      const after = scenarioTotal(s);
      expect(after.co2e - before.co2e, id).toBeCloseTo(Math.abs(marginal.co2e), 5);
      expect(after.co2e, id).not.toBeCloseTo(before.co2e, 5);
    }
    // Waste register toggle moves waste, not CO2e.
    const before = scenarioTotal(s);
    const marginal = marginalEffects(s, scenarioActionIds(s)).get("residualBag")!;
    s = toggleTry(s, "residualBag");
    const after = scenarioTotal(s);
    expect(after.waste - before.waste).toBeCloseTo(Math.abs(marginal.waste), 5);
    expect(after.co2e).toBeCloseTo(before.co2e, 5);
  });

  it("scenario total = Adesso - sum of declared marginals, exactly", () => {
    const s = marcoLike();
    const base = calculate(s.country, s.inputs, s.devices).total;
    const marginals = marginalEffects(s, scenarioActionIds(s));
    const sum = [...marginals.values()].reduce((a, e) => a + e.co2e, 0);
    expect(scenarioTotal(s).co2e).toBeCloseTo(base.co2e + sum, 6);
  });
});

describe("no euro register in user strings (provider prices excepted)", () => {
  const providerKey = /comp|Comp|provider|Provider|priceOnSite|unitPrice|estCost/;
  it("EN/IT/DE strings + how-steps: no €/euro/wallet/money/savings outside compensation", () => {
    for (const lang of ["en", "it", "de"] as const) {
      for (const [k, v] of Object.entries(STRINGS[lang])) {
        if (providerKey.test(k) || k.startsWith("factor_compensation")) continue;
        expect(v, `${lang}.${k}`).not.toMatch(/€|\beuro\b|wallet|\bmoney\b|savings|portafoglio|Geldbeutel/i);
      }
      for (const [k, steps] of Object.entries(HOW[lang]))
        expect(steps.join(" "), `${lang}.how.${k}`).not.toMatch(/€|wallet|\bmoney\b/i);
      expect(SWAP_HOW[lang].join(" ")).not.toMatch(/€|wallet|\bmoney\b/i);
    }
  });
  it("landing/app/layout/manifest carry no euro copy", () => {
    for (const f of ["components/Landing.tsx", "app/layout.tsx", "app/manifest.ts", "lib/config.ts"]) {
      const src = readFileSync(f, "utf8");
      expect(src, f).not.toMatch(/€|euros|wallet/i);
    }
    const ui = readFileSync("components/ImpactApp.tsx", "utf8");
    // € in the app component only inside provider compensation rendering.
    for (const line of ui.split("\n").filter((l) => l.includes("€")))
      expect(line).toMatch(/eurPerKg|comp|provider|0\.80/);
  });
});

describe("factor provenance completeness", () => {
  it("every FACTORS entry has value/source/perimeter/url and i18n in 3 languages", () => {
    for (const f of FACTORS) {
      expect(f.value.length, f.id).toBeGreaterThan(10);
      expect(f.source.length, f.id).toBeGreaterThan(5);
      expect(f.perimeter.length, f.id).toBeGreaterThan(10);
      expect(f.url, f.id).toMatch(/^https:\/\//);
      const key = `factor_${f.id.replaceAll("-", "_")}`;
      for (const lang of ["en", "it", "de"] as const)
        for (const part of ["title", "value", "source", "perimeter"])
          expect(STRINGS[lang][`${key}_${part}`], `${lang}.${key}_${part}`).toBeTruthy();
    }
    expect(FACTORS.map((f) => f.id)).toContain("assumptions");
    expect(FACTORS.map((f) => f.id)).toContain("reference-profile");
    expect(FACTORS.map((f) => f.id)).toContain("action-rules");
  });
  it("no source file hardcodes a personal name", () => {
    const files = ["lib", "components", "app"].flatMap((d) =>
      readdirSync(d, { recursive: true }).map((f) => `${d}/${f}`))
      .filter((f) => /\.(ts|tsx)$/.test(f));
    for (const f of files) {
      const src = readFileSync(f, "utf8");
      expect(src, f).not.toMatch(/@[a-z]+\.(com|de|it)\b.*(gmail|icloud)/i);
    }
  });
});
