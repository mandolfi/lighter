import { describe, expect, it } from "vitest";
import {
  DEVICES, beefSavingKgYear, calculate, defaultDevices, defaultState,
  deviceAmortised, placeForPostcode, presetInputs, referenceCalc,
  travelPkm, wasteBagKgYear,
} from "@/lib/model";
import { alreadyDone, applyAction, buildActions, planSums, topMoves } from "@/lib/actions";

describe("core calculations (regression cases)", () => {
  it("beef DE: 0.5 kg/week → −322 kg CO₂e/year, not −2,561", () => {
    expect(Math.round(beefSavingKgYear("DE", 0.5))).toBe(322);
  });

  it("beef IT uses ADEME proxy, higher than DE central", () => {
    expect(beefSavingKgYear("IT", 0.5)).toBeGreaterThan(beefSavingKgYear("DE", 0.5));
  });

  it("waste bag: 1 bag/week × 5 kg = 260 kg/year", () => {
    expect(wasteBagKgYear(1, 5)).toBe(260);
  });

  it("travel scales × people: 2 continental × 3 people × 2,400 km", () => {
    expect(travelPkm(2, 3, 2400)).toBe(14400);
    expect(travelPkm(2, 4, 2400)).toBe(19200);
  });

  it("device amortisation: phone 57 kg over 3 years, 2 phones", () => {
    const def = DEVICES.find((d) => d.id === "phone")!;
    const a = deviceAmortised(def, { owned: true, count: 2, ageYears: 1, replaceYears: 3 });
    expect(a.co2e).toBeCloseTo(38);
    expect(a.waste).toBeCloseTo(0.2 * 2 / 3, 6);
  });

  it("purchases generate future waste kg, distinct from bags", () => {
    const s = defaultState();
    const r = calculate("DE", s.inputs, s.devices);
    expect(r.futureWasteKg).toBeGreaterThan(0);
    expect(r.bagsWasteKg).toBeGreaterThan(0);
    expect(r.total.waste).toBeCloseTo(r.bagsWasteKg + r.byCategory.purchases.waste + r.byCategory.devices.waste, 5);
  });

  it("work account never enters household total", () => {
    const s = defaultState();
    const before = calculate("DE", s.inputs, s.devices).total;
    s.inputs.workCarKm = 20000;
    s.inputs.workFlights = 4;
    const after = calculate("DE", s.inputs, s.devices);
    expect(after.total).toEqual(before);
    expect(after.work.co2e).toBeGreaterThan(0);
  });

  it("reference scales with people and level, purchases reference plausible", () => {
    const ref4 = referenceCalc("DE", 4, "medium");
    const ref4Essential = referenceCalc("DE", 4, "essential");
    expect(ref4.total.co2e).toBeGreaterThan(ref4Essential.total.co2e);
    // No money register anywhere; purchases CO2e not modelled, future kg are.
    expect(ref4.byCategory.purchases.co2e).toBe(0);
    expect(Object.keys(ref4.total).sort()).toEqual(["co2e", "waste"]);
    expect(ref4.byCategory.purchases.waste).toBeGreaterThan(100);
  });

  it("postcode: 80331 → Munich, 20121 → Milan, unknown → null", () => {
    expect(placeForPostcode("DE", "80331")?.city).toBe("Munich");
    expect(placeForPostcode("IT", "20121")?.city).toBe("Milan");
    expect(placeForPostcode("DE", "99999")).toBeNull();
    expect(placeForPostcode("DE", "")).toBeNull();
  });
});

describe("coach preconditions & plan", () => {
  it("hotel already 3 stars: no hotel action, acknowledgement present", () => {
    const s = defaultState();
    s.inputs.hotelStars = 3;
    s.inputs.hotelNights = 6;
    expect(buildActions(s).some((a) => a.id === "hotel3")).toBe(false);
    expect(alreadyDone(s)).toContain("hotel3");
    s.inputs.hotelStars = 4;
    // No solid star split: stars never create a saving.
    expect(buildActions(s).some((a) => a.id === "hotel3")).toBe(false);
  });

  it("zero beef / zero car suppress their actions", () => {
    const s = defaultState();
    s.inputs.beefKgWeek = 0;
    s.inputs.carKm = 0;
    const ids = buildActions(s).map((a) => a.id);
    expect(ids).not.toContain("beef");
    expect(ids).not.toContain("carShift");
  });

  it("destination swap from Munich beats beef and enters top-3", () => {
    const s = defaultState();
    s.level = "essential";
    s.inputs.people = 4;
    s.inputs.postcode = "80331";
    s.inputs.hotelStars = 3;
    s.inputs.tripsIntercontinental = 1;
    s.inputs.travelPeople = 4;
    s.inputs.beefKgWeek = 1;
    const ref = referenceCalc("DE", 4, "essential");
    const top = topMoves(s, ref.total);
    expect(top[0].id.startsWith("swap-")).toBe(true);
    expect(Math.abs(top[0].effect.co2e)).toBeGreaterThan(3000);
  });

  it("travel moves stack sequentially without double counting the same trip", () => {
    const s = defaultState();
    s.inputs.postcode = "80331";
    s.inputs.tripsIntercontinental = 1;
    s.inputs.travelPeople = 4;
    const swaps = buildActions(s).filter((a) => a.altGroup === "travelAlt");
    expect(swaps.length).toBeGreaterThan(1);
    const swapIds = swaps.filter((a) => a.id.startsWith("swap-")).map((a) => a.id);
    // alternative destinations: only the last swap counts
    expect(planSums(s, swapIds).co2e).toBe(planSums(s, [swapIds[swapIds.length - 1]]).co2e);
    // but swap + frequency stack (frequency saves on the swapped trip)
    expect(planSums(s, [swapIds[0], "freq"]).co2e)
      .toBeLessThan(planSums(s, [swapIds[0]]).co2e - 10);
  });

  it("can't-do leaves top-3 and promotes the next move", () => {
    const s = defaultState();
    s.inputs.postcode = "80331";
    s.inputs.tripsIntercontinental = 1;
    s.inputs.travelPeople = 4;
    const ref = referenceCalc("DE", 4, "medium");
    const before = topMoves(s, ref.total).map((a) => a.id);
    s.cantDo[before[0]] = true;
    const after = topMoves(s, ref.total).map((a) => a.id);
    expect(after).not.toContain(before[0]);
    expect(after.length).toBe(3);
  });

  it("applying beef action reduces beef and totals move once", () => {
    const s = defaultState();
    s.inputs.beefKgWeek = 1;
    const next = applyAction(s, "beef");
    expect(next.inputs.beefKgWeek).toBe(0.5);
    expect(next.applied).toContain("beef");
    const before = calculate("DE", s.inputs, s.devices).total.co2e;
    const after = calculate("DE", next.inputs, next.devices).total.co2e;
    expect(before - after).toBeCloseTo(beefSavingKgYear("DE", 0.5), 0);
  });

  it("preset inputs are ordinary, not personalised", () => {
    const de = presetInputs("DE");
    expect(de.people).toBe(3);
    expect(de.postcode).toBe("");
    expect(defaultDevices()["phone"].owned).toBe(true);
  });
});
