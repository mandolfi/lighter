import {
  AppState, CAR_FACTOR, CategoryId, DEVICES, GRID_FACTOR, GREEN_TARIFF_FACTOR,
  HEAT_FACTOR, Inputs, Triple, beefSavingKgYear, calculate, foodFactors,
  hotelFactorFor, placeForPostcode, zeroTriple,
} from "./model";

export interface CoachAction {
  id: string;
  category: CategoryId;
  /** i18n key suffix: act_<id>_title / _how / _deriv handled in component via templates */
  effect: Triple; // negative = saving
  effort: "easy" | "medium" | "hard";
  /** mutually exclusive group (travel alternatives count once) */
  altGroup?: string;
  enabler: { name: string; url: string };
  derivation: Record<string, number | string>;
  /** Habit question gating this action, if behavioural (see HABITS). */
  habitId?: string;
  apply: (s: AppState) => AppState;
}

export interface HabitDef { id: string; section: CategoryId }
/** "What do you already do?" — tri-state: done / todo / absent = not said. */
export const HABITS: HabitDef[] = [
  { id: "thermoLow", section: "home" },
  { id: "nightSetback", section: "home" },
  { id: "standbyOff", section: "home" },
  { id: "wash30eco", section: "home" },
  { id: "ledEverywhere", section: "home" },
  { id: "foodWasteLow", section: "food" },
  { id: "compostPfand", section: "waste" },
  { id: "repairUsed", section: "purchases" },
];
/** Every behavioural action -> habit question; the rest derive from scan inputs. */
export const ACTION_HABITS: Record<string, string> = {
  thermo: "thermoLow", night: "nightSetback", standby: "standbyOff",
  wash30: "wash30eco", led: "ledEverywhere", tgtg: "foodWasteLow",
  residualBag: "compostPfand", buyLess: "repairUsed", repair: "repairUsed",
};
/** Actions whose precondition derives directly from declared scan inputs. */
export const ACTION_DERIVED = [
  "beef", "carShift", "carShare", "hotel3", "freq", "flightTrain", "phonePlus",
];

const clone = (s: AppState): AppState => JSON.parse(JSON.stringify(s)) as AppState;
const neg = (eur: number, co2e: number, waste: number): Triple => ({
  eur: eur === 0 ? 0 : -eur, co2e: co2e === 0 ? 0 : -co2e, waste: waste === 0 ? 0 : -waste,
});

export interface SwapOption {
  id: string;
  km: number;
  costEur: number; // per person round trip, from-price / labelled assumption
  priceBasis: "from" | "assumption";
  munichOnly?: boolean;
}

export const SWAPS_MUNICH: SwapOption[] = [
  { id: "alps", km: 800, costEur: 40, priceBasis: "from", munichOnly: true },
  { id: "venice", km: 1200, costEur: 50, priceBasis: "from", munichOnly: true },
  { id: "rome", km: 2200, costEur: 110, priceBasis: "from", munichOnly: true },
];
export const SWAPS_GENERIC: SwapOption[] = [
  { id: "near800", km: 800, costEur: 60, priceBasis: "assumption" },
  { id: "near1600", km: 1600, costEur: 100, priceBasis: "assumption" },
  { id: "near2400", km: 2400, costEur: 140, priceBasis: "assumption" },
];

export function swapOptions(state: AppState): SwapOption[] {
  const place = placeForPostcode(state.country, state.inputs.postcode);
  return place?.city === "Munich" ? SWAPS_MUNICH : SWAPS_GENERIC;
}

/** Source trip for a destination swap: the flight leg with most CO₂e. */
export interface TripLeg {
  kind: "national" | "continental" | "intercontinental";
  trips: number; km: number; cost: number; mode: Inputs["modeNational"];
}
export function tripLegs(i: Inputs): TripLeg[] {
  return [
    { kind: "national" as const, trips: i.tripsNational, km: i.kmNational, cost: i.costNationalEur, mode: i.modeNational },
    { kind: "continental" as const, trips: i.tripsContinental, km: i.kmContinental, cost: i.costContinentalEur, mode: i.modeContinental },
    { kind: "intercontinental" as const, trips: i.tripsIntercontinental, km: i.kmIntercontinental, cost: i.costIntercontinentalEur, mode: i.modeIntercontinental },
  ].filter((l) => l.trips > 0 && i.travelPeople > 0);
}
/** Largest flight leg (for flight→train and destination swap from a flight). */
export function swapSource(i: Inputs): TripLeg | null {
  const legs = tripLegs(i).filter((l) => l.mode === "flight");
  return legs.length ? legs.sort((a, b) => b.trips * b.km - a.trips * a.km)[0] : null;
}
/** Largest trip whatever the mode: frequency/swap still save after flight→train. */
export function largestTrip(i: Inputs): TripLeg | null {
  const legs = tripLegs(i);
  return legs.length ? legs.sort((a, b) => b.trips * b.km - a.trips * a.km)[0] : null;
}
const legFactor = (mode: TripLeg["mode"]) =>
  mode === "flight" ? FLIGHT_CO2E_PKM : mode === "train" ? TRAIN_PKM : mode === "bus" ? 0.10385 : 0.19;

const FLIGHT_CO2E_PKM = 0.15 * 1.7;
const TRAIN_PKM = 0.03546;

export function buildActions(state: AppState): CoachAction[] {
  const i = state.inputs;
  const out: CoachAction[] = [];
  const gridFactor = i.greenTariff ? GREEN_TARIFF_FACTOR : GRID_FACTOR[state.country];
  const heatFactor = HEAT_FACTOR[i.heatingFuel];
  const push = (a: CoachAction) => {
    const habitId = ACTION_HABITS[a.id];
    if (habitId && state.habits?.[habitId] === "done") return; // already done: no fake saving
    if (Math.abs(a.effect.eur) > 1 || Math.abs(a.effect.co2e) > 1 || Math.abs(a.effect.waste) > 1) {
      out.push(habitId ? { ...a, habitId } : a);
    }
  };

  /* Home — concrete, never abstract % scenarios */
  if (i.heatingKwh > 0 && (i.indoorTempC ?? 21) > 20) {
    const savedKwh = i.heatingKwh * 0.06; // ~6%/°C UBA/Verbraucherzentrale
    push({
      id: "thermo", category: "home", effort: "easy",
      effect: neg(savedKwh * i.heatingEurPerKwh, savedKwh * heatFactor, 0),
      enabler: { name: "Verbraucherzentrale Energieberatung", url: "https://www.verbraucherzentrale.de/wissen/energie" },
      derivation: { kwh: Math.round(savedKwh) },
      apply: (s) => { const n = clone(s); n.inputs.heatingKwh = Math.round(n.inputs.heatingKwh * 0.94); n.inputs.indoorTempC = Math.max(20, (n.inputs.indoorTempC ?? 21) - 1); return n; },
    });
  }
  if (i.heatingKwh > 0) {
    const nightKwh = i.heatingKwh * 0.94 * 0.05; // sequential on remainder, no double count
    push({
      id: "night", category: "home", effort: "easy",
      effect: neg(nightKwh * i.heatingEurPerKwh, nightKwh * heatFactor, 0),
      enabler: { name: "co2online HeizCheck", url: "https://www.co2online.de/" },
      derivation: { kwh: Math.round(nightKwh) },
      apply: (s) => { const n = clone(s); n.inputs.heatingKwh = Math.round(n.inputs.heatingKwh * 0.95); return n; },
    });
  }
  const netElec = Math.max(0, i.electricityKwh - i.solarKwh);
  if (netElec > 0 && i.standbyWatts > 5) {
    const kwh = Math.min(netElec, ((i.standbyWatts - 5) / 1000) * 16 * 365);
    push({
      id: "standby", category: "home", effort: "easy",
      effect: neg(kwh * i.electricityEurPerKwh, kwh * gridFactor, 0),
      enabler: { name: "Verbraucherzentrale — Standby", url: "https://www.verbraucherzentrale.de/wissen/energie" },
      derivation: { watts: i.standbyWatts, kwh: Math.round(kwh) },
      apply: (s) => { const n = clone(s); n.inputs.electricityKwh = Math.max(0, n.inputs.electricityKwh - Math.round(kwh)); n.inputs.standbyWatts = 5; return n; },
    });
  }
  if (netElec > 0 && i.washCyclesWeek > 0 && (i.washTempC ?? 60) > 30) {
    // 0.74 kWh/cycle is the 60°C→30°C delta (UBA/Bonn); scale by declared delta.
    const kwh = Math.min(netElec, 0.74 * ((i.washTempC ?? 60) - 30) / 30 * i.washCyclesWeek * 52);
    push({
      id: "wash30", category: "home", effort: "easy",
      effect: neg(kwh * i.electricityEurPerKwh, kwh * gridFactor, 0),
      enabler: { name: "UBA — Waschen", url: "https://www.umweltbundesamt.de/" },
      derivation: { cycles: i.washCyclesWeek, fromTemp: i.washTempC ?? 60, kwh: Math.round(kwh) },
      apply: (s) => { const n = clone(s); n.inputs.electricityKwh = Math.max(0, n.inputs.electricityKwh - Math.round(kwh)); n.inputs.washTempC = 30; return n; },
    });
  }
  if (netElec > 0 && i.oldBulbs > 0) {
    const kwh = Math.min(netElec, i.oldBulbs * 3 * 365 * 0.052);
    push({
      id: "led", category: "home", effort: "easy",
      effect: neg(kwh * i.electricityEurPerKwh, kwh * gridFactor, 0),
      enabler: { name: "Verbraucherzentrale — LED", url: "https://www.verbraucherzentrale.de/wissen/energie" },
      derivation: { bulbs: i.oldBulbs, kwh: Math.round(kwh) },
      apply: (s) => { const n = clone(s); n.inputs.electricityKwh = Math.max(0, n.inputs.electricityKwh - Math.round(kwh)); n.inputs.oldBulbs = 0; return n; },
    });
  }

  /* Food */
  if (i.beefKgWeek > 0) {
    const cut = Math.min(0.5, i.beefKgWeek);
    const f = foodFactors(state.country);
    push({
      id: "beef", category: "food", effort: "medium",
      effect: neg(0, beefSavingKgYear(state.country, cut), 0),
      enabler: { name: "Too Good To Go", url: "https://www.toogoodtogo.com/" },
      derivation: { cut, kgYear: Math.round(cut * 52), beefFactor: f.beef, legumeFactor: f.legumes },
      apply: (s) => { const n = clone(s); n.inputs.beefKgWeek = Math.max(0, n.inputs.beefKgWeek - cut); n.inputs.legumesKgWeek += cut; return n; },
    });
  }
  // Too Good To Go: only with declared food waste; bag capped by that waste.
  if ((i.foodWasteKgWeek ?? 0) > 0) {
    const bags = Math.min(1, i.foodWasteKgWeek);
    push({
      id: "tgtg", category: "food", effort: "easy",
      effect: neg(bags * 52 * (12 - 4), bags * 52 * 2.7, 0),
      enabler: { name: "Too Good To Go", url: "https://www.toogoodtogo.com/" },
      derivation: { bags, kgFood: bags * 52 },
      apply: (s) => { const n = clone(s); n.inputs.tgtgBagsWeek = bags; return n; },
    });
  }

  /* Mobility — car actions only with a declared car (no-car households). */
  const cars = i.carsCount ?? 1;
  const ownKm = cars > 0 ? i.carKm + (cars >= 2 ? (i.secondCarKm ?? 0) : 0) : 0;
  if (cars >= 1 && ownKm > 0) {
    const shift = Math.min(2000, ownKm);
    const carFactor = CAR_FACTOR[i.carFuel];
    push({
      id: "carShift", category: "mobility", effort: "medium",
      effect: neg(0, shift * (carFactor - TRAIN_PKM), 0),
      enabler: { name: state.country === "DE" ? "Deutschlandticket / DB" : "Trenitalia", url: state.country === "DE" ? "https://www.bahn.de/" : "https://www.trenitalia.com/" },
      derivation: { km: shift },
      apply: (s) => { const n = clone(s); n.inputs.carKm = Math.max(0, n.inputs.carKm - shift); return n; },
    });
  }

  if ((cars >= 2) || (cars === 1 && ownKm > 0 && ownKm < (i.carShareThresholdKm ?? 5000))) {
    const sharedKm = cars >= 2 ? (i.secondCarKm ?? 0) : ownKm;
    // € only from declared fixed costs vs editable tariff; CO2e not modelled
    // (same km driven; embodied car saving has no solid factor here).
    const fixedSaved = cars > 0 ? (i.carCostEurMonth * 12) / cars : 0;
    const tariff = i.carShareEurKm ?? 0;
    const eurSaving = tariff > 0 ? fixedSaved - sharedKm * tariff : 0;
    out.push({
      id: "carShare", category: "mobility", effort: "medium",
      effect: neg(eurSaving, 0, 0),
      enabler: state.country === "DE"
        ? { name: "MILES Carsharing", url: "https://miles-mobility.com/" }
        : { name: "Enjoy (Enilive)", url: "https://enjoy.eni.com/" },
      derivation: {
        cars, km: sharedKm, threshold: i.carShareThresholdKm ?? 5000,
        fixedSaved: Math.round(fixedSaved), tariff,
      },
      apply: (st) => {
        const n = clone(st);
        if ((n.inputs.carsCount ?? 1) >= 2) {
          n.inputs.rentalCarKm = (n.inputs.rentalCarKm ?? 0) + (n.inputs.secondCarKm ?? 0);
          n.inputs.secondCarKm = 0;
          n.inputs.carsCount = 1;
        } else {
          n.inputs.rentalCarKm = (n.inputs.rentalCarKm ?? 0) + n.inputs.carKm;
          n.inputs.carKm = 0;
          n.inputs.carsCount = 0;
        }
        return n;
      },
    });
  }

  /* Travel — swap / frequency / flight→train interact on the same trip:
     the scenario engine applies them sequentially and declares marginals. */
  const src = largestTrip(i);
  const flightSrc = swapSource(i);
  if (src) {
    for (const opt of swapOptions(state)) {
      const km = state.swapChoice === opt.id && state.swapKm != null ? state.swapKm : opt.km;
      const cost = state.swapChoice === opt.id && state.swapCostEur != null ? state.swapCostEur : opt.costEur;
      if (km >= src.km * 0.95) continue;
      const people = i.travelPeople;
      const co2Saving = src.mode === "car"
        ? src.km * 0.19 - people * km * TRAIN_PKM
        : people * (src.km * legFactor(src.mode) - km * TRAIN_PKM);
      const eurSaving = people * (src.cost - cost);
      push({
        id: `swap-${opt.id}`, category: "travel", effort: "medium", altGroup: "travelAlt",
        effect: neg(eurSaving, co2Saving, 0),
        enabler: { name: "ÖBB Nightjet / Interrail", url: "https://www.nightjet.com/" },
        derivation: { km, cost, srcKm: src.km, people, basis: opt.priceBasis },
        apply: (s) => {
          const n = clone(s);
          // Move one trip from source leg to a nearer train trip (national/continental bucket by km)
          if (src.kind === "intercontinental") n.inputs.tripsIntercontinental = Math.max(0, n.inputs.tripsIntercontinental - 1);
          if (src.kind === "continental") n.inputs.tripsContinental = Math.max(0, n.inputs.tripsContinental - 1);
          if (src.kind === "national") n.inputs.tripsNational = Math.max(0, n.inputs.tripsNational - 1);
          if (km <= 1000) { n.inputs.tripsNational += 1; n.inputs.modeNational = "train"; n.inputs.kmNational = km; n.inputs.costNationalEur = cost; }
          else { n.inputs.tripsContinental += 1; n.inputs.modeContinental = "train"; n.inputs.kmContinental = km; n.inputs.costContinentalEur = cost; }
          return n;
        },
      });
    }
    // Frequency: long trip every 2 years (any mode: still saves after flight→train)
    if (src.trips >= 1) {
      const co2Saving = src.mode === "car"
        ? 0.5 * src.km * 0.19
        : 0.5 * i.travelPeople * src.km * legFactor(src.mode);
      const eurSaving = 0.5 * i.travelPeople * src.cost;
      push({
        id: "freq", category: "travel", effort: "hard", altGroup: "travelAlt",
        effect: neg(eurSaving, co2Saving, 0),
        enabler: { name: "Interrail Global Pass", url: "https://www.interrail.eu/" },
        derivation: { people: i.travelPeople },
        apply: (s) => {
          const n = clone(s);
          if (src.kind === "intercontinental") n.inputs.tripsIntercontinental = Math.max(0, n.inputs.tripsIntercontinental - 0.5);
          if (src.kind === "continental") n.inputs.tripsContinental = Math.max(0, n.inputs.tripsContinental - 0.5);
          if (src.kind === "national") n.inputs.tripsNational = Math.max(0, n.inputs.tripsNational - 0.5);
          return n;
        },
      });
    }
    // Same destination, train instead of flight (continental/national only realistic)
    if (flightSrc && flightSrc.kind !== "intercontinental") {
      const src = flightSrc;
      const co2Saving = src.trips * i.travelPeople * src.km * (FLIGHT_CO2E_PKM - TRAIN_PKM);
      push({
        id: "flightTrain", category: "travel", effort: "medium", altGroup: "travelAlt",
        effect: neg(0, co2Saving, 0),
        enabler: { name: "DB / Omio", url: "https://www.omio.com/" },
        derivation: { km: src.km },
        apply: (s) => {
          const n = clone(s);
          if (src.kind === "continental") n.inputs.modeContinental = "train";
          if (src.kind === "national") n.inputs.modeNational = "train";
          return n;
        },
      });
    }
  }
  if (i.hotelStars > 3 && i.hotelNights > 0) {
    const eurSaving = i.hotelNights * (160 - 110);
    const co2Saving = i.hotelNights * (hotelFactorFor(state.country, i.hotelStars) - hotelFactorFor(state.country, 3));
    push({
      id: "hotel3", category: "travel", effort: "easy",
      effect: neg(eurSaving, co2Saving, 0),
      enabler: { name: "HomeExchange", url: "https://www.homeexchange.com/" },
      derivation: { nights: i.hotelNights, stars: i.hotelStars },
      apply: (s) => { const n = clone(s); n.inputs.hotelStars = 3; return n; },
    });
  }

  /* Waste */
  if (i.bagsResidual > 0) {
    const cut = Math.min(0.5, i.bagsResidual);
    push({
      id: "residualBag", category: "waste", effort: "medium",
      effect: neg(0, 0, cut * i.kgBagResidual * 52),
      enabler: { name: "Pfand / compost", url: "https://www.verbraucherzentrale.de/" },
      derivation: { cut, kgBag: i.kgBagResidual },
      apply: (s) => { const n = clone(s); n.inputs.bagsResidual = Math.max(0, n.inputs.bagsResidual - cut); return n; },
    });
  }

  /* Purchases: buy 10% fewer new things */
  const totalItems = i.clothesItems + i.electronicsItems + i.furnitureItems + i.otherItems;
  if (totalItems > 0 && i.purchasesEurMonth > 0) {
    const eurSaving = i.purchasesEurMonth * 12 * 0.1;
    const kgSaving = (i.clothesItems * 0.5 + i.electronicsItems * 5 + i.furnitureItems * 8 + i.otherItems * 0.5) * 0.1;
    push({
      id: "buyLess", category: "purchases", effort: "medium",
      effect: neg(eurSaving, 0, kgSaving),
      enabler: { name: state.country === "DE" ? "Kleinanzeigen / Vinted" : "Vinted", url: "https://www.vinted.com/" },
      derivation: { items: Math.round(totalItems * 0.1) },
      apply: (s) => {
        const n = clone(s);
        n.inputs.clothesItems = Math.round(n.inputs.clothesItems * 0.9);
        n.inputs.electronicsItems = Math.round(n.inputs.electronicsItems * 0.9);
        n.inputs.furnitureItems = Math.round(n.inputs.furnitureItems * 0.9);
        n.inputs.otherItems = Math.round(n.inputs.otherItems * 0.9);
        n.inputs.purchasesEurMonth = Math.round(n.inputs.purchasesEurMonth * 0.9);
        return n;
      },
    });
  }

  /* Devices */
  const phone = state.devices["phone"];
  const phoneDef = DEVICES.find((d) => d.id === "phone")!;
  if (phone?.owned && phone.replaceYears < 5) {
    const before = (phoneDef.embodiedKg * phone.count) / phone.replaceYears;
    const after = (phoneDef.embodiedKg * phone.count) / (phone.replaceYears + 1);
    const eurBefore = (phone.priceEur * phone.count) / phone.replaceYears;
    const eurAfter = (phone.priceEur * phone.count) / (phone.replaceYears + 1);
    push({
      id: "phonePlus", category: "devices", effort: "easy",
      effect: neg(eurBefore - eurAfter, before - after, 0),
      enabler: { name: "iFixit / Repair Café", url: "https://www.ifixit.com/" },
      derivation: { from: phone.replaceYears, to: phone.replaceYears + 1, count: phone.count },
      apply: (s) => { const n = clone(s); n.devices["phone"].replaceYears += 1; return n; },
    });
  }
  const nearReplacement = DEVICES.filter((d) => {
    const s = state.devices[d.id];
    return s?.owned && s.ageYears >= s.replaceYears - 2 && d.id !== "phone";
  }).sort((a, b) => b.embodiedKg - a.embodiedKg)[0];
  if (nearReplacement) {
    const s = state.devices[nearReplacement.id];
    const saving = nearReplacement.embodiedKg / s.replaceYears - nearReplacement.embodiedKg / (s.replaceYears + 3);
    push({
      id: "repair", category: "devices", effort: "medium",
      effect: neg(0, saving * s.count, 0),
      enabler: { name: "Repair Café / iFixit", url: "https://www.repaircafe.org/" },
      derivation: { device: nearReplacement.id, age: s.ageYears },
      apply: (st) => { const n = clone(st); n.devices[nearReplacement.id].replaceYears += 3; return n; },
    });
  }

  return out;
}

/** Already-done acknowledgements — never re-sell what the user already does. */
export function alreadyDone(state: AppState): string[] {
  const i = state.inputs;
  const out: string[] = [];
  if (i.hotelNights > 0 && i.hotelStars <= 3) out.push("hotel3");
  if (i.hotelNights === 0) out.push("noHotel");
  if (!swapSource(i)) out.push("alreadyTrain");
  if (i.beefKgWeek === 0) out.push("beef0");
  if ((i.carsCount ?? 1) === 0) out.push("car0");
  const phone = state.devices["phone"];
  if (phone?.owned && phone.replaceYears >= 5) out.push("phone5");
  if (i.heatingKwh > 0 && (i.indoorTempC ?? 21) <= 20) out.push("thermo20");
  if (i.washCyclesWeek > 0 && (i.washTempC ?? 60) <= 30) out.push("wash30done");
  if (i.oldBulbs === 0) out.push("ledDone");
  if (i.standbyWatts <= 5) out.push("standbyDone");
  for (const h of HABITS) if (state.habits?.[h.id] === "done") out.push(`habit:${h.id}`);
  return out;
}

export function actionScore(a: CoachAction, ref: Triple): number {
  return (
    Math.abs(a.effect.co2e) / Math.max(1, ref.co2e) +
    Math.abs(a.effect.eur) / Math.max(1, ref.eur) +
    Math.abs(a.effect.waste) / Math.max(1, ref.waste)
  );
}

/**
 * Top Pareto moves: max 3, can't-do excluded, travel alternatives count
 * once (best of group), work account excluded.
 */
export function topMoves(state: AppState, ref: Triple, count = 3): CoachAction[] {
  const all = buildActions(state)
    .filter((a) => !state.cantDo[a.id] && !state.applied.includes(a.id))
    .sort((a, b) => actionScore(b, ref) - actionScore(a, ref));
  const picked: CoachAction[] = [];
  const usedGroups = new Set<string>();
  for (const a of all) {
    if (a.altGroup) {
      if (usedGroups.has(a.altGroup)) continue;
      usedGroups.add(a.altGroup);
    }
    picked.push(a);
    if (picked.length >= count) break;
  }
  return picked;
}

export function otherMoves(state: AppState, ref: Triple): CoachAction[] {
  const top = new Set(topMoves(state, ref).map((a) => a.id));
  return buildActions(state)
    .filter((a) => !top.has(a.id))
    .sort((a, b) => actionScore(b, ref) - actionScore(a, ref))
    .slice(0, 6);
}

/**
 * Sequential scenario engine: actions apply in the order the user tried
 * them, each rebuilt on the state left by the previous ones. The marginal
 * effect of an action can therefore be smaller than standalone (same trip
 * already taken by train, heating already lowered) — declared in the UI,
 * never a silent zero. No altGroup skipping: stacking always moves totals
 * by the true marginal, or the action no longer exists (marginal zero).
 */
export function marginalEffects(
  state: AppState, selectedIds: string[],
): Map<string, Triple> {
  const out = new Map<string, Triple>();
  let cur = clone(state);
  const ids = [...new Set(selectedIds)];
  // Destination swaps are alternative destinations for the same trip:
  // only the last one tried counts, earlier ones are superseded (declared).
  const lastSwap = [...ids].reverse().find((id) => id.startsWith("swap-"));
  for (const id of ids) {
    if (id.startsWith("swap-") && id !== lastSwap) { out.set(id, zeroTriple()); continue; }
    const a = buildActions(cur).find((x) => x.id === id);
    if (!a) { out.set(id, zeroTriple()); continue; }
    out.set(id, a.effect);
    cur = a.apply(cur);
  }
  return out;
}

/** Sum of sequential marginal effects — stacking never double-counts. */
export function planSums(state: AppState, selectedIds: string[]): Triple {
  let sum = zeroTriple();
  for (const eff of marginalEffects(state, selectedIds).values()) {
    sum = { eur: sum.eur + eff.eur, co2e: sum.co2e + eff.co2e, waste: sum.waste + eff.waste };
  }
  return sum;
}

/** Compensation providers, unit prices re-verified on primary pages 2026-12-29. */
export interface CompProvider {
  id: string;
  name: string;
  register: "co2e" | "waste" | "plastic" | "trees";
  /** EUR per kg (co2e/plastic) or per tree; null = price on site / USD, never invented. */
  eurPerKg: number | null;
  usdPerLb?: number; // CleanHub plastic, priced in USD per pound
  minNote?: string; // i18n key for minimum, when one exists
  verified: string; // ISO date the unit price was checked on the provider page
  url: string;
  note: string;
}

export const COMP_PROVIDERS: CompProvider[] = [
  { id: "atmosfair", name: "atmosfair", register: "co2e", eurPerKg: 0.03, minNote: "compMin_atmosfair", verified: "2026-12-29", url: "https://www.atmosfair.de/en/faqs/on_co2_calculation/", note: "€30/t CO₂, Gold Standard" },
  { id: "ecologi", name: "Ecologi — carbon avoidance", register: "co2e", eurPerKg: 0.0112, minNote: "compMin_ecologi", verified: "2026-12-29", url: "https://docs.ecologi.com/", note: "€11.20/t avoidance" },
  { id: "ecologiRemovals", name: "Ecologi — carbon removals", register: "co2e", eurPerKg: 0.1905, minNote: "compMin_ecologi", verified: "2026-12-29", url: "https://docs.ecologi.com/", note: "€190.50/t removals" },
  { id: "myclimate", name: "myclimate", register: "co2e", eurPerKg: null, verified: "2026-12-29", url: "https://www.myclimate.org/", note: "Price on site" },
  { id: "cleanhub", name: "CleanHub", register: "plastic", eurPerKg: null, usdPerLb: 0.5, verified: "2026-12-29", url: "https://www.cleanhub.com/start-today", note: "$0.50/lb plastic — plastic register only" },
  { id: "ecologiTrees", name: "Ecologi — tree planting", register: "trees", eurPerKg: 0.8, minNote: "compMin_ecologi", verified: "2026-12-29", url: "https://docs.ecologi.com/", note: "€0.80/tree" },
];

export function compensationCostKg(provider: CompProvider, kg: number): number | null {
  return provider.eurPerKg == null ? null : kg * provider.eurPerKg;
}

/** USD cost for lb-priced plastic (1 kg = 2.20462 lb); null when not USD-priced. */
export function compensationCostUsd(provider: CompProvider, kgPlastic: number): number | null {
  return provider.usdPerLb == null ? null : kgPlastic * 2.20462 * provider.usdPerLb;
}

/** Sanity helper used by tests: applying top moves never makes totals negative-absurd. */
export function applyAction(state: AppState, actionId: string): AppState {
  const a = buildActions(state).find((x) => x.id === actionId);
  if (!a) return state;
  const next = a.apply(state);
  next.applied = [...new Set([...next.applied, actionId])];
  return next;
}

export function totalsAfter(state: AppState): Triple {
  return calculate(state.country, state.inputs, state.devices).total;
}

/** Sequential marginal effects summed per category. Pure: inputs untouched. */
export function sumsByCategory(
  state: AppState, selectedIds: string[],
): Record<CategoryId, Triple> {
  const cats = new Map(buildActions(state).map((a) => [a.id, a.category]));
  const out = {} as Record<CategoryId, Triple>;
  for (const [id, eff] of marginalEffects(state, selectedIds)) {
    const cat = cats.get(id);
    if (!cat) continue;
    const cur = out[cat] ?? zeroTriple();
    out[cat] = { eur: cur.eur + eff.eur, co2e: cur.co2e + eff.co2e, waste: cur.waste + eff.waste };
  }
  return out;
}

/** Category triples after simulating selected actions on top of a base calc. Scan untouched. */
export function simulatedByCategory(
  state: AppState, base: Record<CategoryId, Triple>, selectedIds: string[],
): Record<CategoryId, Triple> {
  const sums = sumsByCategory(state, selectedIds);
  const out = JSON.parse(JSON.stringify(base)) as Record<CategoryId, Triple>;
  for (const [cat, eff] of Object.entries(sums) as Array<[CategoryId, Triple]>) {
    const c = out[cat];
    if (!c) continue;
    c.eur = Math.max(0, c.eur + eff.eur);
    c.co2e = Math.max(0, c.co2e + eff.co2e);
    c.waste = Math.max(0, c.waste + eff.waste);
  }
  return out;
}

/** Explicit i18n keys for already-done acknowledgements (no string munging). */
export const ALREADY_DONE_KEYS: Record<string, string> = {
  hotel3: "alreadyHotel",
  noHotel: "alreadyNoHotel",
  alreadyTrain: "alreadyTrain",
  beef0: "alreadyBeef",
  car0: "alreadyCar",
  phone5: "alreadyPhone",
  thermo20: "alreadyThermo",
  wash30done: "alreadyWash",
  ledDone: "alreadyLed",
  standbyDone: "alreadyStandby",
};
