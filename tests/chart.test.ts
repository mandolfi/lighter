import { describe, expect, it } from "vitest";
import { absoluteStacked, type ChartSeries } from "@/lib/chart";
import type { CategoryId, Triple } from "@/lib/model";

const cats: CategoryId[] = ["home", "food", "mobility", "travel", "waste", "purchases", "devices", "work"];
const mk = (co2: Partial<Record<CategoryId, number>>): Record<CategoryId, Triple> =>
  Object.fromEntries(cats.map((c) => [c, { eur: 0, co2e: co2[c] ?? 0, waste: 0 }])) as Record<CategoryId, Triple>;

// Marco's screenshot numbers: now 7.282 kg CO2e, reference 13.438 kg.
const now: ChartSeries = {
  id: "you", total: { eur: 0, co2e: 7282, waste: 0 },
  byCategory: mk({ home: 112, food: 1244, mobility: 588, travel: 5058, devices: 274, waste: 999, purchases: 999 }),
};
const ref: ChartSeries = {
  id: "ref", total: { eur: 0, co2e: 13438, waste: 0 },
  byCategory: mk({ home: 4266, food: 2200, mobility: 2858, travel: 3653, devices: 216, waste: 999, purchases: 999 }),
};

describe("absolute stacked total chart", () => {
  it("bar length is proportional to the real total, not 100%", () => {
    const [a, b] = absoluteStacked([now, ref], "co2e");
    expect(b.barWidthPct).toBeCloseTo(100);
    expect(a.barWidthPct).toBeCloseTo((7276 / 13193) * 100, 0);
    expect(a.barWidthPct).toBeLessThan(b.barWidthPct - 40);
  });

  it("segments sum to the modelled total; non-modelled categories excluded and named", () => {
    const [a] = absoluteStacked([now, ref], "co2e");
    const sum = a.segments.reduce((acc, x) => acc + x.value, 0);
    expect(sum).toBe(a.total);
    expect(a.excluded).toEqual(expect.arrayContaining(["waste", "purchases"]));
    expect(a.segments.some((x) => x.category === "waste" || x.category === "purchases")).toBe(false);
    // segment widths inside the bar sum to 100% of that bar
    expect(a.segments.reduce((acc, x) => acc + x.widthPct, 0)).toBeCloseTo(100, 5);
    // travel segment is the biggest chunk of now, in absolute kg
    const travel = a.segments.find((x) => x.category === "travel")!;
    expect(travel.value).toBe(5058);
    expect(travel.sharePct).toBeGreaterThan(65);
  });

  it("scenario bar shrinks by the saved kilos", () => {
    const scenario: ChartSeries = {
      id: "scenario", total: { eur: 0, co2e: 3067, waste: 0 },
      byCategory: mk({ home: 112, food: 1244, mobility: 588, travel: 843, devices: 274 }),
    };
    const [a, sc] = absoluteStacked([now, scenario, ref], "co2e");
    expect(sc.total).toBe(3061);
    expect(sc.barWidthPct).toBeLessThan(a.barWidthPct / 2);
  });

  it("eur register models only home; spend categories excluded, named", () => {
    const [a] = absoluteStacked([now], "eur");
    expect(a.excluded).toEqual(["food", "mobility", "travel", "waste", "purchases", "pets", "devices"]);
  });
});
