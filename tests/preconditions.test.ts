import { describe, expect, it } from "vitest";
import { alreadyDone, buildActions } from "@/lib/actions";
import { AppState, defaultState, presetInputs } from "@/lib/model";
import { howSteps } from "@/lib/i18n";

const ids = (s: AppState) => buildActions(s).map((a) => a.id);
const act = (s: AppState, id: string) => buildActions(s).find((a) => a.id === id);
const set = (s: AppState, patch: Record<string, number>) => Object.assign(s.inputs, patch);

describe("action preconditions — never re-sell what the scan already says", () => {
  it("preset does not assume 4-star hotels (user screenshot: −300 €/−39 kg from preset)", () => {
    expect(presetInputs("DE").hotelStars).toBeLessThanOrEqual(3);
    expect(presetInputs("IT").hotelStars).toBeLessThanOrEqual(3);
    expect(ids(defaultState())).not.toContain("hotel3");
  });

  it("hotel downgrade: only stars > 3 with nights; 2/3 stars or 0 nights absent", () => {
    const s = defaultState();
    for (const stars of [0, 2, 3]) {
      set(s, { hotelStars: stars, hotelNights: 6 });
      expect(ids(s)).not.toContain("hotel3");
    }
    set(s, { hotelStars: 4, hotelNights: 0 });
    expect(ids(s)).not.toContain("hotel3");
    set(s, { hotelStars: 4, hotelNights: 6 });
    expect(act(s, "hotel3")!.effect).toMatchObject({ eur: -300, co2e: -39 });
    expect(alreadyDone(s)).not.toContain("hotel3");
    set(s, { hotelStars: 3, hotelNights: 6 });
    expect(alreadyDone(s)).toContain("hotel3");
  });

  it("hotel 5 stars: delta uses 5-star factor, not the 4-star one", () => {
    const s = defaultState();
    set(s, { hotelStars: 5, hotelNights: 6 });
    // DE factors 26.1 (5★) − 10.8 (3★) = 15.3 kg/night
    expect(act(s, "hotel3")!.effect.co2e).toBeCloseTo(-6 * 15.3, 5);
    expect(act(s, "hotel3")!.derivation.stars).toBe(5);
  });

  it("hotel Italy: € only, no CO2e pill; steps text matches country", () => {
    const s = defaultState();
    s.country = "IT";
    s.inputs = presetInputs("IT");
    set(s, { hotelStars: 4, hotelNights: 6 });
    expect(act(s, "hotel3")!.effect.co2e).toBe(0);
    expect(act(s, "hotel3")!.effect.eur).toBeLessThan(0);
    for (const lang of ["en", "it", "de"] as const) {
      const de = howSteps(lang, "hotel3", "DE").join(" ");
      const it = howSteps(lang, "hotel3", "IT").join(" ");
      expect(de).not.toMatch(/Italy|Italia|Italien/);
      expect(it).toMatch(/Italy|Italia|Italien/);
    }
  });

  it("home: thermo needs heating + indoor temp above 20; night setback needs heating", () => {
    const s = defaultState();
    set(s, { heatingKwh: 0 });
    expect(ids(s)).not.toContain("thermo");
    expect(ids(s)).not.toContain("night");
    set(s, { heatingKwh: 11000, indoorTempC: 19 });
    expect(ids(s)).not.toContain("thermo");
    set(s, { indoorTempC: 22 });
    expect(ids(s)).toContain("thermo");
  });

  it("standby: only above the 5 W residual, saving proportional to the excess", () => {
    const s = defaultState();
    set(s, { standbyCount: 1, standbyWattsEach: 5 });
    expect(ids(s)).not.toContain("standby");
    set(s, { standbyCount: 5, standbyWattsEach: 5 }); // 5 lights x 5 W = 25 W derived
    const kwh = ((25 - 5) / 1000) * 16 * 365;
    expect(act(s, "standby")!.effect.co2e).toBeCloseTo(-kwh * 0.353, 3);
    set(s, { electricityKwh: 0, solarKwh: 0 });
    expect(ids(s)).not.toContain("standby");
  });

  it("wash30: only if wash temperature above 30, proportional to cycles and delta", () => {
    const s = defaultState();
    set(s, { washCyclesWeek: 4, washTempC: 30 });
    expect(ids(s)).not.toContain("wash30");
    set(s, { washTempC: 60 });
    const at60 = Math.abs(act(s, "wash30")!.effect.co2e);
    set(s, { washTempC: 40 });
    const at40 = Math.abs(act(s, "wash30")!.effect.co2e);
    expect(at40).toBeGreaterThan(0);
    expect(at40).toBeLessThan(at60);
    set(s, { washCyclesWeek: 0, washTempC: 60 });
    expect(ids(s)).not.toContain("wash30");
  });

  it("led: only with old bulbs declared", () => {
    const s = defaultState();
    set(s, { oldBulbs: 0 });
    expect(ids(s)).not.toContain("led");
    set(s, { oldBulbs: 2 });
    expect(ids(s)).toContain("led");
  });

  it("food: beef only if beef > 0; TGTG only if food waste declared > 0", () => {
    const s = defaultState();
    set(s, { beefKgWeek: 0, foodWasteKgWeek: 0, tgtgBagsWeek: 0 });
    expect(ids(s)).not.toContain("beef");
    expect(ids(s)).not.toContain("tgtg");
    set(s, { beefKgWeek: 0.5, foodWasteKgWeek: 1 });
    expect(ids(s)).toContain("beef");
    expect(ids(s)).toContain("tgtg");
    // partial waste -> partial bag, never a full invented bag
    set(s, { foodWasteKgWeek: 0.5 });
    const half = Math.abs(act(s, "tgtg")!.effect.co2e);
    set(s, { foodWasteKgWeek: 1 });
    expect(Math.abs(act(s, "tgtg")!.effect.co2e)).toBeCloseTo(half * 2, 3);
  });

  it("mobility/travel: car shift and flight actions need the declared km/flights", () => {
    const s = defaultState();
    set(s, {
      carKm: 0, tripsNational: 0, tripsContinental: 0, tripsIntercontinental: 0,
    });
    for (const id of ["carShift", "freq", "flightTrain"]) expect(ids(s)).not.toContain(id);
    expect(ids(s).some((id) => id.startsWith("swap-"))).toBe(false);
    set(s, { carKm: 5000 });
    expect(ids(s)).toContain("carShift");
    // train trips are not flight actions
    s.inputs.modeContinental = "train";
    set(s, { tripsContinental: 2 });
    expect(ids(s)).not.toContain("flightTrain");
  });

  it("waste/purchases/devices: need the declared bags, items, device and interval", () => {
    const s = defaultState();
    set(s, { bagsResidual: 0 });
    expect(ids(s)).not.toContain("residualBag");
    set(s, {
      bagsResidual: 1, clothesItems: 0, electronicsItems: 0,
      furnitureItems: 0, otherItems: 0,
    });
    expect(ids(s)).toContain("residualBag");
    expect(ids(s)).not.toContain("buyLess");
    s.devices.phone.owned = false;
    expect(ids(s)).not.toContain("phonePlus");
    s.devices.phone.owned = true;
    s.devices.phone.replaceYears = 5;
    expect(ids(s)).not.toContain("phonePlus");
    s.devices.phone.replaceYears = 3;
    expect(ids(s)).toContain("phonePlus");
    for (const d of Object.values(s.devices)) d.owned = false;
    expect(ids(s)).not.toContain("repair");
  });

  it("green tariff: electricity actions use the green factor, not the grid factor", () => {
    const s = defaultState();
    set(s, { oldBulbs: 4 });
    const grid = Math.abs(act(s, "led")!.effect.co2e);
    s.inputs.greenTariff = true;
    const green = Math.abs(act(s, "led")!.effect.co2e);
    expect(green).toBeLessThan(grid / 3);
  });
});

describe("cars: count first, then km (no-car household)", () => {
  it("0 cars: no car-shift, no car-sharing reduction, acknowledgement present", () => {
    const s = defaultState();
    set(s, { carsCount: 0, carKm: 11000 });
    expect(ids(s)).not.toContain("carShift");
    expect(ids(s)).not.toContain("carShare");
    expect(alreadyDone(s)).toContain("car0");
  });
  it("1 car, high km: car-shift yes, car-sharing ownership swap no", () => {
    const s = defaultState();
    set(s, { carsCount: 1, carKm: 11000, secondCarKm: 0 });
    expect(ids(s)).toContain("carShift");
    expect(ids(s)).not.toContain("carShare");
  });
  it("1 car, low km below declared threshold: car-sharing yes", () => {
    const s = defaultState();
    set(s, { carsCount: 1, carKm: 3000, carShareThresholdKm: 5000 });
    expect(ids(s)).toContain("carShare");
    set(s, { carShareThresholdKm: 2000 });
    expect(ids(s)).not.toContain("carShare");
  });
  it("2 cars: give up second car via car sharing", () => {
    const s = defaultState();
    set(s, { carsCount: 2, carKm: 9000, secondCarKm: 2500 });
    expect(ids(s)).toContain("carShare");
    expect(act(s, "carShare")!.derivation.cars).toBe(2);
  });
  it("migration inference: km 0 -> 0 cars, km > 0 -> 1 car, never a second", async () => {
    const { inferCarsCount } = await import("@/lib/model");
    expect(inferCarsCount(0)).toBe(0);
    expect(inferCarsCount(11000)).toBe(1);
  });
  it("draft cleanup: invalid draft actions removed, declared promise untouched", async () => {
    const { pruneInvalidDraft } = await import("@/lib/flow");
    const { createPromise } = await import("@/lib/promise");
    const s = defaultState();
    set(s, { hotelStars: 3, hotelNights: 6, carsCount: 0, carKm: 0 });
    s.planSelected = ["hotel3", "carShift", "thermo"];
    s.scenarioSelected = ["hotel3", "thermo"];
    s.cantDo = { hotel3: true };
    s.compensationChoices = { "hotel3:co2e": { providerId: "atmosfair", included: true } };
    s.promise = createPromise("2026-12-29",
      [{ id: "hotel3", category: "travel", effect: { eur: -300, co2e: -39, waste: 0 } }],
      { eur: 1000, co2e: 1000, waste: 100 }, {} as never, []);
    const out = pruneInvalidDraft(s);
    expect(out.planSelected).toEqual(["thermo"]);
    expect(out.scenarioSelected).toEqual(["thermo"]);
    expect(out.cantDo.hotel3).toBeUndefined();
    expect(out.compensationChoices["hotel3:co2e"]).toBeUndefined();
    expect(out.promise!.actions.map((a) => a.id)).toEqual(["hotel3"]);
  });
});

describe("habits tri-state: done / todo / not said", () => {
  it("habit done removes the action (wash30, standby — user screenshots)", () => {
    const s = defaultState();
    set(s, { foodWasteKgWeek: 1 });
    expect(ids(s)).toContain("wash30");
    s.habits = { wash30eco: "done", standbyOff: "done" };
    expect(ids(s)).not.toContain("wash30");
    expect(ids(s)).not.toContain("standby");
    expect(alreadyDone(s)).toContain("habit:wash30eco");
  });
  it("not said: action present carrying its habit question; todo: normal action", () => {
    const s = defaultState();
    expect(act(s, "wash30")!.habitId).toBe("wash30eco");
    s.habits = { wash30eco: "todo" };
    expect(ids(s)).toContain("wash30");
  });
  it("every action maps to a habit question or a derived scan precondition", async () => {
    const { ACTION_HABITS, ACTION_DERIVED, HABITS } = await import("@/lib/actions");
    const s = defaultState();
    set(s, { foodWasteKgWeek: 1, hotelStars: 4 });
    for (const a of buildActions(s)) {
      const base = a.id.startsWith("swap-") ? "swap" : a.id;
      expect(
        ACTION_HABITS[a.id] ?? (ACTION_DERIVED.includes(a.id) || base === "swap" ? "derived" : undefined),
        `action ${a.id} has no habit/derived precondition`,
      ).toBeTruthy();
    }
    for (const habitId of Object.values(ACTION_HABITS)) {
      expect(HABITS.some((h) => h.id === habitId)).toBe(true);
    }
  });
  it("marking habit done prunes draft action, promise history intact", async () => {
    const { pruneInvalidDraft } = await import("@/lib/flow");
    const s = defaultState();
    s.planSelected = ["wash30", "thermo"];
    s.habits = { wash30eco: "done" };
    expect(pruneInvalidDraft(s).planSelected).toEqual(["thermo"]);
  });
});

describe("Already-light profile: nothing already done is re-sold", () => {
  it("hotel 3 stars, no car, wash 30 eco, LED everywhere, standby off", () => {
    const s = defaultState();
    set(s, { hotelStars: 3, hotelNights: 6, carsCount: 0, carKm: 0 });
    s.habits = { wash30eco: "done", ledEverywhere: "done", standbyOff: "done" };
    const list = ids(s);
    for (const id of ["hotel3", "carShift", "carShare", "wash30", "led", "standby"]) {
      expect(list).not.toContain(id);
    }
    const done = alreadyDone(s);
    expect(done).toContain("hotel3");
    expect(done).toContain("car0");
    expect(done).toContain("habit:ledEverywhere");
  });
});

describe("scenario model: try per action, commit all at the end", () => {
  it("toggle try does not commit; commit-all moves tried set to draft", async () => {
    const { toggleTry, commitScenario } = await import("@/lib/flow");
    let s = defaultState();
    s = toggleTry(s, "thermo");
    s = toggleTry(s, "led");
    expect(s.scenarioSelected).toEqual(["thermo", "led"]);
    expect(s.planSelected).toEqual([]);
    s = commitScenario(s, "2026-12-29");
    expect(s.planSelected).toEqual(["thermo", "led"]);
    // post-commit change: draft unchanged until re-commit
    s = toggleTry(s, "led");
    expect(s.planSelected).toEqual(["thermo", "led"]);
    s = commitScenario(s, "2026-12-29");
    expect(s.planSelected).toEqual(["thermo"]);
  });
  it("compensate is exclusive with try and excluded from commit", async () => {
    const { toggleTry, commitScenario, chooseCompensate } = await import("@/lib/flow");
    const { buildActions } = await import("@/lib/actions");
    let s = defaultState();
    s = toggleTry(s, "thermo");
    const thermo = buildActions(s).find((a) => a.id === "thermo")!;
    s = chooseCompensate(s, thermo, "2026-12-29");
    expect(s.scenarioSelected).not.toContain("thermo");
    s = commitScenario(s, "2026-12-29");
    expect(s.planSelected).not.toContain("thermo");
    expect(s.cantDo.thermo).toBe(true);
  });
  it("summary totals equal sum of tried actions, no double count", async () => {
    const { planSums, buildActions } = await import("@/lib/actions");
    const s = defaultState();
    const swaps = buildActions(s).filter((a) => a.altGroup === "travelAlt").map((a) => a.id);
    const sums = planSums(s, ["thermo", "led", ...swaps]);
    const { marginalEffects } = await import("@/lib/actions");
    const marginals = marginalEffects(s, ["thermo", "led", ...swaps]);
    const expected = ["thermo", "led", ...swaps]
      .reduce((acc, id) => acc + marginals.get(id)!.co2e, 0);
    expect(sums.co2e).toBeCloseTo(expected, 5);
    // stacking actually moves beyond the first travel move alone
    const lastSwap = swaps.filter((x) => x.startsWith("swap-")).pop()!;
    expect(sums.co2e).toBeLessThan(planSums(s, ["thermo", "led", lastSwap]).co2e);
  });
});
