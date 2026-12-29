import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { sanitise } from "@/components/ImpactApp";
import { defaultState } from "@/lib/model";
import {
  SECTION_FIELDS, SECTION_IDS, deriveTouched, devicesCustomised,
  sectionTouched, touchedCount,
} from "@/lib/sections";

/**
 * Reported 2026-12-29: "i tuoi apparecchi non riesco mai a spuntarlo" — every
 * scan section showed ✓ except Your appliances (252 kg CO2e / 26 kg waste,
 * empty circle). Cause: devices had an empty field list in SECTION_FIELDS
 * and its checklist patches never recorded `touched`.
 */
describe("scan section checkmarks", () => {
  it("fresh preset: nothing touched, 0/10", () => {
    const s = defaultState();
    expect(touchedCount(s)).toBe(0);
    for (const id of SECTION_IDS) expect(sectionTouched(s, id)).toBe(false);
  });

  it("every section is completable: one real field (or confirm) ticks it", () => {
    for (const id of SECTION_IDS) {
      expect(SECTION_FIELDS[id].length).toBeGreaterThan(0);
      const byField = defaultState();
      byField.touched[SECTION_FIELDS[id][0]] = true;
      expect(sectionTouched(byField, id)).toBe(true);
      const byConfirm = defaultState();
      byConfirm.touched[id] = true; // "fine as it is" button
      expect(sectionTouched(byConfirm, id)).toBe(true);
    }
  });

  it("devices: any inventory change ticks the section", () => {
    const owned = defaultState();
    owned.devices.tablet.owned = true;
    expect(devicesCustomised(owned)).toBe(true);
    expect(sectionTouched(owned, "devices")).toBe(true);

    const count = defaultState();
    count.devices.phone.count = 4;
    expect(sectionTouched(count, "devices")).toBe(true);

    const age = defaultState();
    age.devices.tv.ageYears = 6;
    expect(sectionTouched(age, "devices")).toBe(true);

    const replace = defaultState();
    replace.devices.phone.replaceYears = 5;
    expect(sectionTouched(replace, "devices")).toBe(true);

    const none = defaultState();
    for (const d of Object.values(none.devices)) d.owned = false;
    expect(sectionTouched(none, "devices")).toBe(true);
  });

  it("pre-existing customised save (reported case) ticks without re-touching", () => {
    const s = defaultState();
    s.inputs.people = 4;
    s.devices.phone.count = 4;
    s.devices.phone.replaceYears = 5;
    s.devices.tablet.owned = true;
    s.touched = {}; // old save: devices interaction never recorded
    const restored = sanitise({ schema: 1, data: JSON.parse(JSON.stringify(s)) })!;
    expect(restored).not.toBeNull();
    expect(sectionTouched(restored, "devices")).toBe(true);
    expect(sectionTouched(restored, "family")).toBe(true); // people 4 ≠ preset
    expect(touchedCount(restored)).toBeGreaterThanOrEqual(2);
    // Export/import round-trip keeps the checkmark.
    const again = sanitise({ schema: 1, data: JSON.parse(JSON.stringify(restored)) })!;
    expect(sectionTouched(again, "devices")).toBe(true);
  });

  it("deriveTouched marks preset-differing inputs, never un-marks", () => {
    const s = defaultState();
    s.inputs.bagsPlastic = 0.5;
    s.inputs.modeContinental = "train";
    s.touched.home = true;
    deriveTouched(s);
    expect(sectionTouched(s, "waste")).toBe(true);
    expect(sectionTouched(s, "travel")).toBe(true);
    expect(sectionTouched(s, "home")).toBe(true);
    expect(sectionTouched(s, "food")).toBe(false);
  });

  it("habit answers tick their section and the progress count", () => {
    const s = defaultState();
    s.habits = { compostPfand: "todo" };
    expect(sectionTouched(s, "waste")).toBe(true);
    expect(touchedCount(s)).toBe(1);
  });

  it("UI wiring: devices patches record touched, headers label kg waste", () => {
    const ui = readFileSync("components/ImpactApp.tsx", "utf8");
    expect(ui).toContain("s.touched.devices = true");
    expect(ui).toContain("st.touched.devices = true");
    expect(ui).toContain("data-confirm-section");
    expect(ui).toContain('nmCell(T("regWaste"))');
    expect(ui).not.toContain('nmCell("kg")');
    expect(ui).not.toContain('cell(mine.waste, benchmark.waste, "kg")');
  });
});
