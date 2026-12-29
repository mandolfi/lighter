import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { defaultState } from "@/lib/model";
import {
  addFreeCompensation, compensationTotals, freeCompensationFor,
  includedCompensationLines, pruneInvalidDraft, removeFreeCompensation,
} from "@/lib/flow";
import { plasticCoverage } from "@/lib/chart";
import { STRINGS } from "@/lib/i18n";

const TODAY = "2026-12-29";
const plasticBank = { register: "plastic" as const, providerId: "plasticbank", quantity: 52, source: "plastic" };

describe("compensation add feedback state (Marco: Plastic Bank 52 kg, nothing changed)", () => {
  it("adding Plastic Bank 52 kg creates exactly one visible line", () => {
    const s = addFreeCompensation(defaultState(), plasticBank, TODAY);
    const line = freeCompensationFor(s, "plasticbank");
    expect(line?.kg).toBe(52);
    expect(line?.providerName).toBe("Plastic Bank");
    expect(compensationTotals(includedCompensationLines(s)).plasticKg).toBe(52);
  });

  it("double tap never duplicates; changed quantity updates the same line", () => {
    let s = addFreeCompensation(defaultState(), plasticBank, TODAY);
    s = addFreeCompensation(s, plasticBank, TODAY);
    expect(s.freeCompensations).toHaveLength(1);
    expect(compensationTotals(includedCompensationLines(s)).plasticKg).toBe(52);
    s = addFreeCompensation(s, { ...plasticBank, quantity: 104 }, TODAY);
    expect(s.freeCompensations).toHaveLength(1);
    expect(freeCompensationFor(s, "plasticbank")?.kg).toBe(104);
  });

  it("remove clears the line and totals; re-add restores it (undo path)", () => {
    let s = addFreeCompensation(defaultState(), plasticBank, TODAY);
    const id = freeCompensationFor(s, "plasticbank")!.freeId!;
    s = removeFreeCompensation(s, id, TODAY);
    expect(freeCompensationFor(s, "plasticbank")).toBeUndefined();
    expect(compensationTotals(includedCompensationLines(s)).plasticKg).toBe(0);
    s = addFreeCompensation(s, plasticBank, TODAY);
    expect(freeCompensationFor(s, "plasticbank")?.kg).toBe(52);
  });

  it("old saves with silent duplicates are deduped to one line per provider", () => {
    const s0 = defaultState();
    s0.freeCompensations = [
      { id: "a", ...plasticBank },
      { id: "b", ...plasticBank },
      { id: "c", register: "trees", providerId: "treedom", quantity: 50, source: "trees" },
    ];
    const s = pruneInvalidDraft(s0);
    expect(s.freeCompensations).toHaveLength(2);
    expect(compensationTotals(includedCompensationLines(s)).plasticKg).toBe(52);
  });

  it("every register gets the same upsert state (CO2e, plastic, trees)", () => {
    let s = defaultState();
    s = addFreeCompensation(s, { register: "co2e", providerId: "atmosfair", quantity: 612, source: "custom" }, TODAY);
    s = addFreeCompensation(s, plasticBank, TODAY);
    s = addFreeCompensation(s, { register: "trees", providerId: "treedom", quantity: 50, source: "trees" }, TODAY);
    const totals = compensationTotals(includedCompensationLines(s));
    expect(totals.co2eKg).toBe(612);
    expect(totals.plasticKg).toBe(52);
    expect(totals.trees).toBe(50);
  });
});

describe("plastic coverage chart arithmetic", () => {
  it("52 kg funded visibly moves coverage and uncovered residue", () => {
    const before = plasticCoverage(104, 0);
    expect(before.coveragePct).toBe(0);
    expect(before.uncoveredKg).toBe(104);
    const after = plasticCoverage(104, 52);
    expect(after.coveragePct).toBe(50);
    expect(after.uncoveredKg).toBe(52);
    expect(after.appliedKg).toBe(52);
    // Produced kilos never shrink: coverage improves, generation unchanged.
    expect(after.producedKg).toBe(104);
  });

  it("funding beyond your stream clamps residue at 0 and declares excess", () => {
    const cov = plasticCoverage(52, 104);
    expect(cov.uncoveredKg).toBe(0);
    expect(cov.excessKg).toBe(52);
    expect(cov.coveragePct).toBe(200);
  });
});

describe("feedback UI wiring", () => {
  const ui = readFileSync("components/ImpactApp.tsx", "utf8");
  it("card state, toast, summary and waste chart are wired", () => {
    for (const needle of [
      "data-comp-added", "comp-added-badge", "comp-toast", "contributions-summary",
      "waste-chart", "plastic-coverage-bar", "plastic-coverage-caption",
      "promise-contributions", "checkpoint-contributions",
      "compRemoveFromPromise", "compUpdateQty", "undoCompFeedback",
    ]) expect(ui, needle).toContain(needle);
  });
  it("feedback strings exist in EN/IT/DE", () => {
    for (const lang of ["en", "it", "de"] as const) {
      for (const key of [
        "compInPromise", "compRemoveFromPromise", "compUpdateQty", "compQtyChanged",
        "compAddedToast", "compUpdatedToast", "compRemovedToast",
        "compToastSeparate_plastic", "seePromise", "undo",
        "contributionsSummaryTitle", "wasteChartTitle", "plasticCoverageLabel",
      ]) expect(STRINGS[lang][key], `${lang}.${key}`).toBeTruthy();
    }
  });
});
