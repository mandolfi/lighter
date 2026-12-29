import { describe, expect, it } from "vitest";
import { HOW, STRINGS, SWAP_HOW, howSteps } from "@/lib/i18n";
import { buildActions, swapOptions } from "@/lib/actions";
import { defaultState } from "@/lib/model";

describe("coach how-to steps are localized", () => {
  it("every action id in HOW has steps in en/it/de, IT/DE differ from EN", () => {
    const ids = Object.keys(HOW.en);
    expect(ids.length).toBeGreaterThan(0);
    for (const id of ids) {
      for (const lang of ["en", "it", "de"] as const) {
        expect(HOW[lang][id], `${lang}/${id}`).toBeDefined();
        expect(HOW[lang][id].length).toBe(HOW.en[id].length);
        expect(HOW[lang][id].every((step) => step.trim().length > 0)).toBe(true);
      }
      expect(HOW.it[id]).not.toEqual(HOW.en[id]);
      expect(HOW.de[id]).not.toEqual(HOW.en[id]);
    }
    expect(Object.keys(HOW.it).sort()).toEqual(ids.sort());
    expect(Object.keys(HOW.de).sort()).toEqual(ids.sort());
  });

  it("swap steps exist in all languages and differ from EN", () => {
    for (const lang of ["en", "it", "de"] as const) {
      expect(SWAP_HOW[lang].length).toBe(SWAP_HOW.en.length);
      expect(SWAP_HOW[lang].every((step) => step.trim().length > 0)).toBe(true);
    }
    expect(SWAP_HOW.it).not.toEqual(SWAP_HOW.en);
    expect(SWAP_HOW.de).not.toEqual(SWAP_HOW.en);
  });

  it("every coach action the app can build resolves to steps in each language", () => {
    const s = defaultState();
    s.inputs.postcode = "80331";
    s.inputs.tripsIntercontinental = 1;
    const ids = new Set([
      ...buildActions(s).map((a) => a.id),
      ...swapOptions(s).map((o) => `swap-${o.id}`),
    ]);
    expect(ids.size).toBeGreaterThan(0);
    for (const id of ids) {
      for (const lang of ["en", "it", "de"] as const) {
        expect(howSteps(lang, id).length, `${lang}/${id}`).toBeGreaterThan(0);
      }
    }
  });

  it("previously hardcoded labels exist in it/de and differ from en", () => {
    for (const key of ["standbyLabel", "washCycles", "oldBulbs", "unitPerYear", "unitPerWeek", "unitPerMonth"]) {
      expect(STRINGS.it[key], `it/${key}`).toBeTruthy();
      expect(STRINGS.de[key], `de/${key}`).toBeTruthy();
      expect(STRINGS.it[key]).not.toBe(STRINGS.en[key]);
      expect(STRINGS.de[key]).not.toBe(STRINGS.en[key]);
    }
  });
});

describe("i18n completeness: no raw keys rendered in en/it/de", () => {
  it("en/it/de dictionaries have exactly the same keys", () => {
    const en = Object.keys(STRINGS.en).sort();
    expect(Object.keys(STRINGS.it).sort()).toEqual(en);
    expect(Object.keys(STRINGS.de).sort()).toEqual(en);
    for (const lang of ["en", "it", "de"] as const) {
      for (const key of en) {
        expect(STRINGS[lang][key]?.trim().length, `${lang}/${key}`).toBeGreaterThan(0);
      }
    }
  });

  it("every literal T(\"...\") key used in components exists in all languages", async () => {
    const { readFileSync } = await import("node:fs");
    const files = ["components/ImpactApp.tsx", "components/Landing.tsx"];
    const keys = new Set<string>();
    for (const f of files) {
      const src = readFileSync(f, "utf8");
      for (const m of src.matchAll(/\bT\("([A-Za-z0-9_]+)"\)/g)) keys.add(m[1]);
      for (const m of src.matchAll(/\bt\(lang, "([A-Za-z0-9_]+)"/g)) keys.add(m[1]);
    }
    expect(keys.size).toBeGreaterThan(50);
    for (const key of keys) {
      for (const lang of ["en", "it", "de"] as const) {
        expect(STRINGS[lang][key], `${lang}/${key}`).toBeTruthy();
      }
    }
  });

  it("dynamic key families resolve: tabs, levels, kinds, actions, devices, swaps", () => {
    const dynamic = [
      ...["Scan", "Report", "Whatif", "Levers", "Promise", "Checkpoints", "Sources"].map((x) => `tab${x}`),
      ...["Essential", "Medium", "Comfort", "Luxus"].map((x) => `level${x}`),
      ...["Advice", "Reduce", "Compensate"].map((x) => `kind${x}`),
      ...["Easy", "Medium", "Hard"].map((x) => `effort${x}`),
      "act_thermo", "act_beef", "act_tgtg", "act_repair", "swap_alps", "swap_near800",
      "device_phone", "device_dishwasher", "compNote_atmosfair", "compNote_cleanhub",
      "planTitle", "addToPromise", "tryScenario", "alreadyPhone",
      "doIt", "compensateIt", "compensateSub", "nextWhatif", "nextLevers",
      "nextPromise", "nextCheckpoints", "leversTitle", "reviewTitle",
      "checkpointsTitle", "installApp", "how4t", "how5t", "how6t",
    ];
    for (const key of dynamic) {
      for (const lang of ["en", "it", "de"] as const) {
        expect(STRINGS[lang][key], `${lang}/${key}`).toBeTruthy();
      }
    }
    // Step names exactly as agreed (2026-12-29).
    expect(STRINGS.en.tabReport).toBe("Report");
    expect(STRINGS.it.tabReport).toBe("Report");
    expect(STRINGS.de.tabReport).toBe("Bericht");
    expect(STRINGS.en.tabLevers).toBe("Other levers");
    expect(STRINGS.it.tabLevers).toBe("Altre leve");
    expect(STRINGS.de.tabLevers).toBe("Andere Hebel");
    expect(STRINGS.en.tabPromise).toBe("Your promise");
    expect(STRINGS.it.tabPromise).toBe("La tua promessa");
    expect(STRINGS.de.tabPromise).toBe("Dein Versprechen");
    expect(STRINGS.en.tabCheckpoints).toBe("Your checkpoints");
    expect(STRINGS.it.tabCheckpoints).toBe("I tuoi checkpoint");
    expect(STRINGS.de.tabCheckpoints).toBe("Deine Checkpoints");
    expect(STRINGS.it.compensateIt).toBe("Compensalo");
    expect(STRINGS.it.compensateSub).toContain("Non puoi ridurlo?");
    for (const lang of ["en", "it", "de"] as const) {
      expect(STRINGS[lang].cantDo).toBe(STRINGS[lang].compensateIt);
    }
  });
});
