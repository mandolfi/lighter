import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { STRINGS } from "@/lib/i18n";

/**
 * Reported 2026-12-29: "dove sta la plastica?" — the waste & plastic
 * register sat buried under the 35-card lever list. Other levers must open
 * with anchor chips and a plastic box that jump straight to the plastic
 * providers, no blind scrolling.
 */
describe("plastic findable from the top of Other levers", () => {
  const ui = readFileSync("components/ImpactApp.tsx", "utf8");

  it("nav chips + plastic box render before the lever list", () => {
    const nav = ui.indexOf('data-testid="lever-nav"');
    const box = ui.indexOf('data-testid="plastic-box"');
    const list = ui.indexOf('id="levers-enabling"');
    expect(nav).toBeGreaterThan(-1);
    expect(box).toBeGreaterThan(nav);
    expect(list).toBeGreaterThan(box);
    for (const target of ["levers-compensa", "levers-plastic", "levers-trees", "levers-enabling", "levers-advice"]) {
      expect(ui).toContain(`"${target}"`);
      expect(ui).toContain(`id="${target}"`);
    }
    expect(ui).toContain('data-go-plastic="1"');
    expect(ui).toContain("plasticStreamKg");
  });

  it("labels exist in EN/IT/DE, plastic box names the providers", () => {
    for (const lang of ["en", "it", "de"] as const) {
      for (const k of ["navCompCo2", "navPlastic", "navTrees", "plasticBoxTitle", "plasticBoxSub", "goPlasticLevers"]) {
        expect(STRINGS[lang][k], `${lang}.${k}`).toBeTruthy();
      }
      expect(STRINGS[lang].plasticBoxSub).toContain("CleanHub");
      expect(STRINGS[lang].plasticBoxSub).toContain("{waste}");
      expect(STRINGS[lang].plasticBoxSub).toContain("{plastic}");
    }
  });
});
