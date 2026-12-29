import {
  AppState, CAR_FACTOR, CategoryId, DEVICES, GRID_FACTOR, GREEN_TARIFF_FACTOR,
  HEAT_FACTOR, Inputs, Triple, beefSavingKgYear, calculate, foodFactors,
  hotelFactorFor, placeForPostcode, standbyWatts, zeroTriple,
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
  residualBag: "compostPfand", plasticBag: "compostPfand", buyLess: "repairUsed", repair: "repairUsed",
};
/** Actions whose precondition derives directly from declared scan inputs. */
export const ACTION_DERIVED = [
  "beef", "carShift", "carShare", "hotel3", "freq", "flightTrain", "phonePlus",
];

const clone = (s: AppState): AppState => JSON.parse(JSON.stringify(s)) as AppState;
const neg = (co2e: number, waste: number): Triple => ({
  co2e: co2e === 0 ? 0 : -co2e, waste: waste === 0 ? 0 : -waste,
});

export interface SwapOption {
  id: string;
  km: number;
  munichOnly?: boolean;
}

export const SWAPS_MUNICH: SwapOption[] = [
  { id: "alps", km: 800, munichOnly: true },
  { id: "venice", km: 1200, munichOnly: true },
  { id: "rome", km: 2200, munichOnly: true },
];
export const SWAPS_GENERIC: SwapOption[] = [
  { id: "near800", km: 800 },
  { id: "near1600", km: 1600 },
  { id: "near2400", km: 2400 },
];

export function swapOptions(state: AppState): SwapOption[] {
  const place = placeForPostcode(state.country, state.inputs.postcode);
  return place?.city === "Munich" ? SWAPS_MUNICH : SWAPS_GENERIC;
}

/** Source trip for a destination swap: the flight leg with most CO₂e. */
export interface TripLeg {
  kind: "national" | "continental" | "intercontinental" | "extra";
  trips: number; km: number; mode: Inputs["modeNational"];
  /** Index into inputs.extraLegs when kind === "extra". */
  index?: number;
}
export function tripLegs(i: Inputs): TripLeg[] {
  return [
    { kind: "national" as const, trips: i.tripsNational, km: i.kmNational, mode: i.modeNational },
    { kind: "continental" as const, trips: i.tripsContinental, km: i.kmContinental, mode: i.modeContinental },
    { kind: "intercontinental" as const, trips: i.tripsIntercontinental, km: i.kmIntercontinental, mode: i.modeIntercontinental },
    ...(i.extraLegs ?? []).map((l, index) => ({
      kind: "extra" as const, trips: l.trips, km: l.km, mode: l.mode, index,
    })),
  ].filter((l) => l.trips > 0 && i.travelPeople > 0);
}

/** Remove `amount` trips from a leg inside a cloned state (never below 0). */
function decrementLeg(n: AppState, leg: TripLeg, amount: number): void {
  const take = Math.min(amount, leg.trips);
  if (leg.kind === "national") n.inputs.tripsNational = Math.max(0, n.inputs.tripsNational - take);
  else if (leg.kind === "continental") n.inputs.tripsContinental = Math.max(0, n.inputs.tripsContinental - take);
  else if (leg.kind === "intercontinental") n.inputs.tripsIntercontinental = Math.max(0, n.inputs.tripsIntercontinental - take);
  else if (leg.index != null && n.inputs.extraLegs?.[leg.index]) {
    n.inputs.extraLegs[leg.index].trips = Math.max(0, n.inputs.extraLegs[leg.index].trips - take);
  }
}
/** Add a simulated train leg (converted trips), merging identical legs. */
function addTrainLeg(n: AppState, trips: number, km: number): void {
  if (!Array.isArray(n.inputs.extraLegs)) n.inputs.extraLegs = [];
  const found = n.inputs.extraLegs.find((l) => l.mode === "train" && l.km === km);
  if (found) found.trips += trips;
  else n.inputs.extraLegs.push({ trips, km, mode: "train" });
}
/**
 * Shared perimeter of the two train variants: N trips of the source leg,
 * default all of them, stepper-clamped to 1..trips. After the frequency
 * move shrinks the pool, N clamps to the trips that remain — identically
 * for same-destination and nearer-destination.
 */
export function effectiveTrainTrips(state: AppState, src: TripLeg): number {
  const wanted = state.trainTrips == null ? src.trips : state.trainTrips;
  return Math.max(0, Math.min(wanted, src.trips));
}
export const isTrainVariantId = (id: string) => id === "flightTrain" || id.startsWith("swap-");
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
    if (Math.abs(a.effect.co2e) > 1 || Math.abs(a.effect.waste) > 1) {
      out.push(habitId ? { ...a, habitId } : a);
    }
  };

  /* Home — concrete, never abstract % scenarios */
  if (i.heatingKwh > 0 && (i.indoorTempC ?? 21) > 20) {
    const savedKwh = i.heatingKwh * 0.06; // ~6%/°C UBA/Verbraucherzentrale
    push({
      id: "thermo", category: "home", effort: "easy",
      effect: neg(savedKwh * heatFactor, 0),
      enabler: { name: "Verbraucherzentrale Energieberatung", url: "https://www.verbraucherzentrale.de/wissen/energie" },
      derivation: { kwh: Math.round(savedKwh) },
      apply: (s) => { const n = clone(s); n.inputs.heatingKwh = n.inputs.heatingKwh * 0.94; n.inputs.indoorTempC = Math.max(20, (n.inputs.indoorTempC ?? 21) - 1); return n; },
    });
  }
  if (i.heatingKwh > 0) {
    const nightKwh = i.heatingKwh * 0.94 * 0.05; // sequential on remainder, no double count
    push({
      id: "night", category: "home", effort: "easy",
      effect: neg(nightKwh * heatFactor, 0),
      enabler: { name: "co2online HeizCheck", url: "https://www.co2online.de/" },
      derivation: { kwh: Math.round(nightKwh) },
      apply: (s) => { const n = clone(s); n.inputs.heatingKwh = n.inputs.heatingKwh * 0.95; return n; },
    });
  }
  const netElec = Math.max(0, i.electricityKwh - i.solarKwh);
  const sbWatts = standbyWatts(i);
  if (netElec > 0 && sbWatts > 5) {
    const kwh = Math.min(netElec, ((sbWatts - 5) / 1000) * 16 * 365);
    push({
      id: "standby", category: "home", effort: "easy",
      effect: neg(kwh * gridFactor, 0),
      enabler: { name: "Verbraucherzentrale — Standby", url: "https://www.verbraucherzentrale.de/wissen/energie" },
      derivation: { watts: Math.round(sbWatts), count: i.standbyCount, kwh: Math.round(kwh) },
      apply: (s) => { const n = clone(s); n.inputs.electricityKwh = Math.max(0, n.inputs.electricityKwh - kwh); n.inputs.standbyCount = Math.min(n.inputs.standbyCount, 2); return n; },
    });
  }
  if (netElec > 0 && i.washCyclesWeek > 0 && (i.washTempC ?? 60) > 30) {
    // 0.74 kWh/cycle is the 60°C→30°C delta (UBA/Bonn); scale by declared delta.
    const kwh = Math.min(netElec, 0.74 * ((i.washTempC ?? 60) - 30) / 30 * i.washCyclesWeek * 52);
    push({
      id: "wash30", category: "home", effort: "easy",
      effect: neg(kwh * gridFactor, 0),
      enabler: { name: "UBA — Waschen", url: "https://www.umweltbundesamt.de/" },
      derivation: { cycles: i.washCyclesWeek, fromTemp: i.washTempC ?? 60, kwh: Math.round(kwh) },
      apply: (s) => { const n = clone(s); n.inputs.electricityKwh = Math.max(0, n.inputs.electricityKwh - kwh); n.inputs.washTempC = 30; return n; },
    });
  }
  if (netElec > 0 && i.oldBulbs > 0) {
    const kwh = Math.min(netElec, i.oldBulbs * 3 * 365 * 0.052);
    push({
      id: "led", category: "home", effort: "easy",
      effect: neg(kwh * gridFactor, 0),
      enabler: { name: "Verbraucherzentrale — LED", url: "https://www.verbraucherzentrale.de/wissen/energie" },
      derivation: { bulbs: i.oldBulbs, kwh: Math.round(kwh) },
      apply: (s) => { const n = clone(s); n.inputs.electricityKwh = Math.max(0, n.inputs.electricityKwh - kwh); n.inputs.oldBulbs = 0; return n; },
    });
  }

  /* Food */
  if (i.beefKgWeek > 0) {
    const cut = Math.min(0.5, i.beefKgWeek);
    const f = foodFactors(state.country);
    push({
      id: "beef", category: "food", effort: "medium",
      effect: neg(beefSavingKgYear(state.country, cut), 0),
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
      effect: neg(bags * 52 * 2.7, 0),
      enabler: { name: "Too Good To Go", url: "https://www.toogoodtogo.com/" },
      derivation: { bags, kgFood: bags * 52 },
      apply: (s) => { const n = clone(s); n.inputs.tgtgBagsWeek = Math.max(n.inputs.tgtgBagsWeek ?? 0, bags); return n; },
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
      effect: neg(shift * (carFactor - TRAIN_PKM), 0),
      enabler: { name: state.country === "DE" ? "Deutschlandticket / DB" : "Trenitalia", url: state.country === "DE" ? "https://www.bahn.de/" : "https://www.trenitalia.com/" },
      derivation: { km: shift },
      apply: (s) => {
        const n = clone(s);
        let left = shift;
        const fromMain = Math.min(left, n.inputs.carKm);
        n.inputs.carKm -= fromMain; left -= fromMain;
        if (left > 0 && (n.inputs.carsCount ?? 1) >= 2) {
          n.inputs.secondCarKm = Math.max(0, (n.inputs.secondCarKm ?? 0) - left);
        }
        n.inputs.extraTransitPkm = (n.inputs.extraTransitPkm ?? 0) + shift;
        return n;
      },
    });
  }

  if ((cars >= 2) || (cars === 1 && ownKm > 0 && ownKm < (i.carShareThresholdKm ?? 5000))) {
    const sharedKm = cars >= 2 ? (i.secondCarKm ?? 0) : ownKm;
    // CO2e not modelled (same km driven; embodied saving of one car less
    // has no solid factor here) — qualitative move, declared as such.
    out.push({
      id: "carShare", category: "mobility", effort: "medium",
      effect: neg(0, 0),
      enabler: state.country === "DE"
        ? { name: "MILES Carsharing", url: "https://miles-mobility.com/" }
        : { name: "Enjoy (Enilive)", url: "https://enjoy.eni.com/" },
      derivation: {
        cars, km: sharedKm, threshold: i.carShareThresholdKm ?? 5000,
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

  /* Travel — both train variants share ONE perimeter: N trips of the same
     source leg (default all, shared stepper in the card). Frequency and
     conversion act on the same pool in a fixed canonical order (frequency
     first, then conversion of the trips that remain — see marginalEffects),
     identically for both variants. */
  const flightSrc = swapSource(i);
  const src = flightSrc ?? largestTrip(i);
  if (src) {
    const people = i.travelPeople;
    const nTrips = effectiveTrainTrips(state, src);
    // Nearer destination by train: N trips move to a nearer train leg.
    for (const opt of swapOptions(state)) {
      const km = state.swapChoice === opt.id && state.swapKm != null ? state.swapKm : opt.km;
      if (km >= src.km * 0.95) continue;
      const perTrip = src.mode === "car"
        ? src.km * 0.19 - people * km * TRAIN_PKM
        : people * (src.km * legFactor(src.mode) - km * TRAIN_PKM);
      if (perTrip <= 0) continue;
      push({
        id: `swap-${opt.id}`, category: "travel", effort: "medium", altGroup: "travelAlt",
        effect: neg(nTrips * perTrip, 0),
        enabler: { name: "ÖBB Nightjet / Interrail", url: "https://www.nightjet.com/" },
        derivation: { km, srcKm: src.km, people, trips: nTrips, maxTrips: src.trips, perTrip: Math.round(perTrip) },
        apply: (st) => {
          const n = clone(st);
          const leg = (flightSrc ? swapSource(n.inputs) : largestTrip(n.inputs)) ?? src;
          const take = effectiveTrainTrips(n, leg);
          decrementLeg(n, leg, take);
          addTrainLeg(n, take, km);
          return n;
        },
      });
    }
    // Frequency: long trip every 2 years — halves the largest leg by half a
    // trip. Canonical order puts it BEFORE conversion (see marginalEffects).
    const freqSrc = largestTrip(i);
    if (freqSrc && freqSrc.trips >= 1) {
      const co2Saving = freqSrc.mode === "car"
        ? 0.5 * freqSrc.km * 0.19
        : 0.5 * people * freqSrc.km * legFactor(freqSrc.mode);
      push({
        id: "freq", category: "travel", effort: "hard", altGroup: "travelAlt",
        effect: neg(co2Saving, 0),
        enabler: { name: "Interrail Global Pass", url: "https://www.interrail.eu/" },
        derivation: { people, srcKm: freqSrc.km },
        apply: (st) => {
          const n = clone(st);
          const leg = largestTrip(n.inputs) ?? freqSrc;
          decrementLeg(n, leg, 0.5);
          return n;
        },
      });
    }
    // Same destination, train instead of flight — same N trips, same leg
    // (continental/national only: intercontinental by train is not realistic).
    if (flightSrc && flightSrc.kind !== "intercontinental" && flightSrc.kind !== "extra") {
      const perTrip = people * flightSrc.km * (FLIGHT_CO2E_PKM - TRAIN_PKM);
      push({
        id: "flightTrain", category: "travel", effort: "medium", altGroup: "travelAlt",
        effect: neg(nTrips * perTrip, 0),
        enabler: { name: "DB / Omio", url: "https://www.omio.com/" },
        derivation: { km: flightSrc.km, srcKm: flightSrc.km, people, trips: nTrips, maxTrips: flightSrc.trips, perTrip: Math.round(perTrip) },
        apply: (st) => {
          const n = clone(st);
          const leg = swapSource(n.inputs) ?? flightSrc;
          const take = effectiveTrainTrips(n, leg);
          decrementLeg(n, leg, take);
          addTrainLeg(n, take, leg.km);
          return n;
        },
      });
    }
  }
  if (i.hotelStars > 3 && i.hotelNights > 0) {
    const co2Saving = i.hotelNights * (hotelFactorFor(state.country, i.hotelStars) - hotelFactorFor(state.country, 3));
    push({
      id: "hotel3", category: "travel", effort: "easy",
      effect: neg(co2Saving, 0),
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
      effect: neg(0, cut * i.kgBagResidual * 52),
      enabler: { name: "Pfand / compost", url: "https://www.verbraucherzentrale.de/" },
      derivation: { cut, kgBag: i.kgBagResidual },
      apply: (s) => { const n = clone(s); n.inputs.bagsResidual = Math.max(0, n.inputs.bagsResidual - cut); return n; },
    });
  }

  if (i.bagsPlastic > 0) {
    const cut = Math.min(0.5, i.bagsPlastic);
    push({
      id: "plasticBag", category: "waste", effort: "medium",
      effect: neg(0, cut * i.kgBagPlastic * 52),
      enabler: { name: "Pfand / refill", url: "https://www.verbraucherzentrale.de/" },
      derivation: { cut, kgBag: i.kgBagPlastic },
      apply: (s) => { const n = clone(s); n.inputs.bagsPlastic = Math.max(0, n.inputs.bagsPlastic - cut); return n; },
    });
  }

  /* Purchases: buy 10% fewer new things */
  const totalItems = i.clothesItems + i.electronicsItems + i.furnitureItems + i.otherItems;
  if (totalItems > 0) {
    const kgSaving = (i.clothesItems * 0.5 + i.electronicsItems * 5 + i.furnitureItems * 8 + i.otherItems * 0.5) * 0.1;
    push({
      id: "buyLess", category: "purchases", effort: "medium",
      effect: neg(0, kgSaving),
      enabler: { name: state.country === "DE" ? "Kleinanzeigen / Vinted" : "Vinted", url: "https://www.vinted.com/" },
      derivation: { items: Math.round(totalItems * 0.1) },
      apply: (s) => {
        const n = clone(s);
        n.inputs.clothesItems *= 0.9;
        n.inputs.electronicsItems *= 0.9;
        n.inputs.furnitureItems *= 0.9;
        n.inputs.otherItems *= 0.9;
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
    // E-waste amortised the same way: weight / years kept.
    const ewaste = (phoneDef.weightKg * phone.count) / phone.replaceYears
      - (phoneDef.weightKg * phone.count) / (phone.replaceYears + 1);
    push({
      id: "phonePlus", category: "devices", effort: "easy",
      effect: neg(before - after, ewaste),
      enabler: { name: "iFixit / Repair Café", url: "https://www.ifixit.com/" },
      derivation: { from: phone.replaceYears, to: phone.replaceYears + 1, count: phone.count },
      apply: (s) => { const n = clone(s); const y = n.devices["phone"].replaceYears;
        // Fewer replacements = fewer electronics bought: keep the generic
        // purchases allocation from silently refilling the gap.
        n.inputs.electronicsItems = Math.max(0, n.inputs.electronicsItems
          - phone.count * (1 / y - 1 / (y + 1)));
        n.devices["phone"].replaceYears += 1; return n; },
    });
  }
  const nearReplacement = DEVICES.filter((d) => {
    const s = state.devices[d.id];
    return s?.owned && s.ageYears >= s.replaceYears - 2 && d.id !== "phone";
  }).sort((a, b) => b.embodiedKg - a.embodiedKg)[0];
  if (nearReplacement) {
    const s = state.devices[nearReplacement.id];
    const saving = nearReplacement.embodiedKg / s.replaceYears - nearReplacement.embodiedKg / (s.replaceYears + 3);
    const ewaste = (nearReplacement.weightKg / s.replaceYears
      - nearReplacement.weightKg / (s.replaceYears + 3)) * s.count;
    push({
      id: "repair", category: "devices", effort: "medium",
      effect: neg(saving * s.count, ewaste),
      enabler: { name: "Repair Café / iFixit", url: "https://www.repaircafe.org/" },
      derivation: { device: nearReplacement.id, age: s.ageYears },
      apply: (st) => { const n = clone(st); const y = n.devices[nearReplacement.id].replaceYears;
        n.inputs.electronicsItems = Math.max(0, n.inputs.electronicsItems
          - s.count * (1 / y - 1 / (y + 3)));
        n.devices[nearReplacement.id].replaceYears += 3; return n; },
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
  if (standbyWatts(i) <= 5) out.push("standbyDone");
  for (const h of HABITS) if (state.habits?.[h.id] === "done") out.push(`habit:${h.id}`);
  return out;
}

export function actionScore(a: CoachAction, ref: Triple): number {
  return (
    Math.abs(a.effect.co2e) / Math.max(1, ref.co2e) +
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
 * Canonical scenario order — fixed, independent of toggle order, so the
 * same set of moves always gives the same total. Travel pool rule, declared
 * in the train card: frequency first (halve the largest leg), then train
 * conversion of the trips that remain (N clamped to the remaining pool),
 * identically for both variants. Conversion is last on its pool, so its
 * marginal is exactly the delta of toggling it in the current scenario.
 */
const CANONICAL_ORDER = [
  "thermo", "night", "standby", "wash30", "led",
  "beef", "tgtg", "carShift", "carShare",
  "freq", "flightTrain", "hotel3",
  "residualBag", "plasticBag", "buyLess", "phonePlus", "repair",
];
const canonicalRank = (id: string): number => {
  if (id.startsWith("swap-")) return CANONICAL_ORDER.indexOf("flightTrain");
  const r = CANONICAL_ORDER.indexOf(id);
  return r === -1 ? CANONICAL_ORDER.length : r;
};
/** Selected ids in canonical order; destination swaps are alternatives for
 *  the same trips — only the last one selected counts, earlier ones are
 *  superseded with a declared zero marginal. */
export function canonicalIds(selectedIds: string[]): string[] {
  const ids = [...new Set(selectedIds)];
  const lastSwap = [...ids].reverse().find((id) => id.startsWith("swap-"));
  return ids
    .filter((id) => !id.startsWith("swap-") || id === lastSwap)
    .sort((a, b) => canonicalRank(a) - canonicalRank(b));
}

const calcOf = (s: AppState) => calculate(s.country, s.inputs, s.devices);

/**
 * Apply the selected moves (canonical order) to a copy of the scan.
 * The scenario total is ALWAYS this final state recalculated with the
 * model — never a sum of card effects. Scan itself is never written.
 */
export function simulatedState(state: AppState, selectedIds: string[]): AppState {
  let cur = clone(state);
  for (const id of canonicalIds(selectedIds)) {
    const a = buildActions(cur).find((x) => x.id === id);
    if (a) cur = a.apply(cur);
  }
  return cur;
}

/**
 * Sequential marginals in canonical order, each one the recalculated delta
 * of its step. They telescope: sum of marginals = final recalculated total
 * − baseline, exactly. A superseded swap or a move that no longer exists
 * after earlier steps gets a declared zero, never a silent contribution.
 */
export function marginalEffects(
  state: AppState, selectedIds: string[],
): Map<string, Triple> {
  const out = new Map<string, Triple>();
  const ids = [...new Set(selectedIds)];
  const active = new Set(canonicalIds(ids));
  for (const id of ids) if (!active.has(id)) out.set(id, zeroTriple());
  let cur = clone(state);
  let curTotal = calcOf(cur).total;
  for (const id of canonicalIds(ids)) {
    const a = buildActions(cur).find((x) => x.id === id);
    if (!a) { out.set(id, zeroTriple()); continue; }
    cur = a.apply(cur);
    const nextTotal = calcOf(cur).total;
    out.set(id, {
      co2e: nextTotal.co2e - curTotal.co2e,
      waste: nextTotal.waste - curTotal.waste,
    });
    curTotal = nextTotal;
  }
  return out;
}

/**
 * Leave-one-out marginal for the card: exactly how much the scenario total
 * moves when this move is toggled in the current scenario (final-state
 * recalculation with and without it). Distinct from the sequential
 * marginals above, which attribute the total step by step in canonical
 * order and sum to it (promise snapshots use those).
 */
export function leaveOneOutMarginal(
  state: AppState, selectedIds: string[], actionId: string,
): Triple {
  const withIt = planSums(state, selectedIds);
  const without = planSums(state, selectedIds.filter((id) => id !== actionId));
  return { co2e: withIt.co2e - without.co2e, waste: withIt.waste - without.waste };
}

/** Scenario delta vs baseline, from the final recalculated state. */
export function planSums(state: AppState, selectedIds: string[]): Triple {
  const base = calcOf(state).total;
  const fin = calcOf(simulatedState(state, selectedIds)).total;
  return { co2e: fin.co2e - base.co2e, waste: fin.waste - base.waste };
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
  // Restored 2026-12-29 (spec §6): price varies by species/project or is a
  // donation/brand programme — eurPerKg null = price on site, never invented.
  // Treedom primary page checked 2026-12-29: single trees listed per species
  // (e.g. mango/caoba/cannella at different prices), so no single unit price.
  { id: "treedom", name: "Treedom", register: "trees", eurPerKg: null, verified: "2026-12-29", url: "https://www.treedom.net/it/plant-a-tree?scientificSpecies=88", note: "Price per species/project on site" },
  { id: "plantplanet", name: "Plant-for-the-Planet", register: "trees", eurPerKg: null, verified: "2026-12-29", url: "https://www.plant-for-the-planet.org/faq/", note: "Donation / price on site" },
  { id: "onetree", name: "One Tree Planted", register: "trees", eurPerKg: null, verified: "2026-12-29", url: "https://onetreeplanted.org/reforestation", note: "Price on site" },
  { id: "eden", name: "Eden: People+Planet", register: "trees", eurPerKg: null, verified: "2026-12-29", url: "https://eden-plus.org/projects/", note: "Price on site" },
  { id: "oceancleanup", name: "The Ocean Cleanup", register: "plastic", eurPerKg: null, verified: "2026-12-29", url: "https://theoceancleanup.com/donate/", note: "Donation, not a plastic credit — price on site" },
  { id: "plasticbank", name: "Plastic Bank", register: "plastic", eurPerKg: null, verified: "2026-12-29", url: "https://plasticbank.com/faq", note: "Price on site" },
  { id: "repurpose", name: "rePurpose Global", register: "plastic", eurPerKg: null, verified: "2026-12-29", url: "https://repurpose.global/", note: "Price on site" },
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

/** Per-category delta of the scenario: final recalculated categories − baseline. */
export function sumsByCategory(
  state: AppState, selectedIds: string[],
): Record<CategoryId, Triple> {
  const base = calcOf(state).byCategory;
  const fin = calcOf(simulatedState(state, selectedIds)).byCategory;
  const out = {} as Record<CategoryId, Triple>;
  for (const cat of Object.keys(base) as CategoryId[]) {
    out[cat] = {
      co2e: fin[cat].co2e - base[cat].co2e,
      waste: fin[cat].waste - base[cat].waste,
    };
  }
  return out;
}

/** Category triples of the scenario: the final simulated state recalculated
 *  with the model (base kept in the signature for call-site clarity; with no
 *  moves selected the recalculation equals it). Scan untouched. */
export function simulatedByCategory(
  state: AppState, base: Record<CategoryId, Triple>, selectedIds: string[],
): Record<CategoryId, Triple> {
  void base;
  return calcOf(simulatedState(state, selectedIds)).byCategory;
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
