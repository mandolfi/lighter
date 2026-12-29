/**
 * Core calculation model — pure functions, unit-tested.
 *
 * Rules carried over from the approved prototype (user feedback):
 * - Two separate ledgers: kg CO₂e / kg waste. No single score, no money register.
 * - CO₂ is a component of CO₂e, never added on top. Flight non-CO₂ separate.
 * - Everything is household total unless a label says otherwise:
 *   train/bus = passenger-km summed over members; car = vehicle-km once.
 * - Travels asked as trips × people, km only as editable assumption.
 * - Waste asked as bags/week × kg per bag.
 * - Purchases generate future waste kg; bags are what leaves the house now.
 *   The two are never double-counted.
 * - Local central food factors (ifeu/UBA DE, ADEME Agribalyse proxy IT),
 *   never a silent global worst-case mean.
 * - Contributions (compensation) live in a separate account, never
 *   subtracted from the footprint.
 * - No invented numbers: every factor carries source + perimeter below;
 *   prototype assumptions are labelled as such in the UI.
 */

import type { PromiseState } from "./promise";

export type Lang = "en" | "it" | "de";
export type Country = "DE" | "IT";
export type Level = "essential" | "medium" | "comfort" | "luxus";

export const LEVEL_FACTOR: Record<Level, number> = {
  essential: 0.65,
  medium: 1,
  comfort: 1.45,
  luxus: 2.1,
};

export type CategoryId =
  | "home"
  | "food"
  | "mobility"
  | "travel"
  | "waste"
  | "purchases"
  | "pets"
  | "devices"
  | "work";

export interface Triple {
  co2e: number; // kg / year
  waste: number; // kg / year
}

export const zeroTriple = (): Triple => ({ co2e: 0, waste: 0 });
export const addTriple = (a: Triple, b: Triple): Triple => ({
  co2e: a.co2e + b.co2e,
  waste: a.waste + b.waste,
});

export interface DeviceState {
  owned: boolean;
  count: number;
  ageYears: number;
  replaceYears: number;
}

export interface DeviceDef {
  id: string;
  /** Embodied manufacture/lifecycle CO₂e, kg — ADEME Base Empreinte / Impact CO₂. */
  embodiedKg: number;
  embodiedRange?: string;
  weightKg: number;
  defaultReplaceYears: number;
}

export const DEVICES: DeviceDef[] = [
  { id: "phone", embodiedKg: 57, weightKg: 0.2, defaultReplaceYears: 3 },
  { id: "tablet", embodiedKg: 62, weightKg: 0.5, defaultReplaceYears: 5 },
  { id: "laptop", embodiedKg: 151, weightKg: 2, defaultReplaceYears: 6 },
  { id: "tv", embodiedKg: 770, weightKg: 15, defaultReplaceYears: 9 },
  { id: "fridge", embodiedKg: 200, weightKg: 60, defaultReplaceYears: 15 },
  { id: "washer", embodiedKg: 262, embodiedRange: "250–275", weightKg: 65, defaultReplaceYears: 12 },
  { id: "dishwasher", embodiedKg: 205, embodiedRange: "190–220", weightKg: 45, defaultReplaceYears: 12 },
  { id: "dryer", embodiedKg: 245, embodiedRange: "230–260", weightKg: 50, defaultReplaceYears: 12 },
  { id: "oven", embodiedKg: 160, weightKg: 45, defaultReplaceYears: 15 },
  { id: "vacuum", embodiedKg: 40, weightKg: 6, defaultReplaceYears: 10 },
  { id: "console", embodiedKg: 70, weightKg: 4, defaultReplaceYears: 7 },
];

/** All numeric scan inputs. Household totals unless the field says per-person. */
export interface Inputs {
  people: number;
  postcode: string;
  // Home (household / year unless noted)
  electricityKwh: number;
  solarKwh: number;
  heatingKwh: number;
  heatingFuel: "gas" | "oil" | "heatpump" | "district" | "wood";
  greenTariff: boolean;
  // Food (kg / week, whole household)
  beefKgWeek: number;
  porkKgWeek: number;
  poultryKgWeek: number;
  cheeseKgWeek: number;
  milkLWeek: number;
  eggsWeek: number;
  breadKgWeek: number;
  legumesKgWeek: number;
  // Mobility (household / year)
  /** How many cars the household owns: 0, 1, 2 (= 2 or more). Asked first. */
  carsCount: number;
  carKm: number;
  /** Km/year of the second car, when carsCount >= 2. */
  secondCarKm: number;
  /** Occasional rental / car-sharing / taxi km per year (mainly 0-car homes). */
  rentalCarKm: number;
  /** Editable assumption: below this km/year, car sharing may beat owning. */
  carShareThresholdKm: number;
  carFuel: "petrol" | "diesel" | "electric" | "hybrid";
  transitTripKm: number; // round trip, per person
  transitDaysYear: number;
  transitPeople: number;
  // Travel (trips / year)
  tripsNational: number;
  tripsContinental: number;
  tripsIntercontinental: number;
  travelPeople: number;
  modeNational: TravelMode;
  modeContinental: TravelMode;
  modeIntercontinental: TravelMode;
  kmNational: number; // round-trip km per person, editable assumption
  kmContinental: number;
  kmIntercontinental: number;
  hotelNights: number;
  hotelStars: number;
  // Waste (bags / week × kg per bag, whole household)
  bagsResidual: number;
  kgBagResidual: number;
  bagsBio: number;
  kgBagBio: number;
  bagsGlass: number;
  kgBagGlass: number;
  bagsPlastic: number;
  kgBagPlastic: number;
  bagsPaper: number;
  kgBagPaper: number;
  bagsMetal: number;
  kgBagMetal: number;
  // Purchases (items / year, whole household)
  clothesItems: number;
  electronicsItems: number;
  furnitureItems: number;
  otherItems: number;
  /** Second home lives under Home & energy, behind a yes/no gate. */
  hasSecondHome: boolean;
  secondHomeKwh: number;
  // Pets — gate first: how many dogs / cats? Zero = no further fields.
  dogs: number;
  cats: number;
  /** Declared, editable assumption: food+litter kg per animal per year. */
  petKgPerDogYear: number;
  petKgPerCatYear: number;
  // Work/school separate account
  workCarKm: number;
  workFlights: number;
  // Coach helpers
  /** How many little lights / devices stay in standby overnight (countable). */
  standbyCount: number;
  /** Declared, editable assumption: watts per standby device. */
  standbyWattsEach: number;
  washCyclesWeek: number;
  /** Declared indoor temperature °C — thermostat action only above 20. */
  indoorTempC: number;
  /** Declared usual wash temperature °C — wash-at-30 action only above 30. */
  washTempC: number;
  /** Declared food thrown away kg/week — TGTG action only above 0. */
  foodWasteKgWeek: number;
  oldBulbs: number;
  tgtgBagsWeek: number;
  /** Scenario-only converted trip legs (see ExtraLeg). Empty in the scan. */
  extraLegs: ExtraLeg[];
  /** Scenario-only extra transit passenger-km (car km shifted to train/bus). */
  extraTransitPkm: number;
}

export type TravelMode = "flight" | "train" | "car" | "bus";

/** Extra simulated leg (scenario only): e.g. N flight trips converted to
 *  train while the rest of the leg stays in the air. Never a scan field. */
export interface ExtraLeg { trips: number; km: number; mode: TravelMode }

export interface FreeCompensation {
  id: string;
  register: "co2e" | "plastic" | "trees";
  providerId: string;
  /** kg CO2e, kg plastic, or number of trees, per register. */
  quantity: number;
  /** Preset origin label key: residual | travel | percent | custom | plastic | trees. */
  source: string;
}

export interface AppState {
  lang: Lang;
  country: Country;
  level: Level;
  inputs: Inputs;
  devices: Record<string, DeviceState>;
  /** fieldId -> "exact" | "range" | "unknown" */
  quality: Record<string, "exact" | "range" | "unknown">;
  ranges: Record<string, { min: number; max: number }>;
  touched: Record<string, boolean>;
  /** Draft actions for the promise (not yet declared). Never writes the scan. */
  planSelected: string[];
  /** What-if simulation selection. Simulation only: never writes the scan. */
  scenarioSelected: string[];
  /** Declared promise (goal), or null. Baseline frozen inside. */
  promise: PromiseState | null;
  /** Legacy: actions applied to the scan by older versions. Kept for import compat. */
  applied: string[];
  /** Actions marked "Compensate it" in What if… (exclusive with planSelected). */
  cantDo: Record<string, boolean>;
  /** Legacy: actionId -> kg CO₂e compensated. Migrated to compensationChoices. */
  contributions: Record<string, number>;
  /** `${actionId}:${register}` -> chosen compensation provider + include in promise. */
  compensationChoices: Record<string, { providerId: string; included: boolean }>;
  /** Free-choice compensations from Other levers (separate contributions account). */
  freeCompensations: FreeCompensation[];
  /** Journey state version: 2 = 6-step flow (draft chosen only in What if…). */
  flowVersion: number;
  /** Habit answers: habitId -> "done" | "todo"; absent = not said yet. */
  habits: Record<string, "done" | "todo">;
  checkin: Record<string, "done" | "partial" | "no">;
  checkNothing: boolean;
  horizonMonths: 1 | 3;
  swapChoice: string;
  swapKm: number | null;
  /** How many source-leg trips the train variants convert (shared stepper,
   *  same perimeter for both variants). null = all trips of the leg. */
  trainTrips: number | null;
}

export function defaultDevices(): Record<string, DeviceState> {
  const out: Record<string, DeviceState> = {};
  for (const d of DEVICES) {
    out[d.id] = {
      owned: ["phone", "laptop", "tv", "fridge", "washer", "dishwasher", "oven", "vacuum"].includes(d.id),
      count: d.id === "phone" ? 2 : 1,
      ageYears: 3,
      replaceYears: d.defaultReplaceYears,
    };
  }
  return out;
}

/** Ordinary household preset for 3 people, Medium level. Scaled for reference. */
export function presetInputs(country: Country): Inputs {
  const de = country === "DE";
  return {
    people: 3,
    postcode: "",
    electricityKwh: de ? 2800 : 2400,
    solarKwh: 0,
    heatingKwh: de ? 11000 : 9000,
    heatingFuel: "gas",
    greenTariff: false,
    beefKgWeek: de ? 1.2 : 0.9,
    porkKgWeek: 0.6,
    poultryKgWeek: 0.7,
    cheeseKgWeek: 0.5,
    milkLWeek: 4,
    eggsWeek: 10,
    breadKgWeek: 2.5,
    legumesKgWeek: 0.5,
    carsCount: 1,
    carKm: de ? 11000 : 9000,
    secondCarKm: 0,
    rentalCarKm: 0,
    carShareThresholdKm: 5000,
    carFuel: "petrol",
    transitTripKm: 10,
    transitDaysYear: 100,
    transitPeople: 2,
    tripsNational: 2,
    tripsContinental: 1,
    tripsIntercontinental: 0,
    travelPeople: 3,
    modeNational: "train",
    modeContinental: "flight",
    modeIntercontinental: "flight",
    kmNational: 800,
    kmContinental: 2400,
    kmIntercontinental: 13000,
    hotelNights: 6,
    hotelStars: 3,
    bagsResidual: 1,
    kgBagResidual: de ? 6 : 5,
    bagsBio: 1,
    kgBagBio: 5,
    bagsGlass: 0.5,
    kgBagGlass: de ? 8 : 7,
    bagsPlastic: 1,
    kgBagPlastic: 2,
    bagsPaper: 1,
    kgBagPaper: 4,
    bagsMetal: 0.25,
    kgBagMetal: 1.5,
    clothesItems: 114,
    electronicsItems: 12,
    furnitureItems: 13,
    otherItems: 48,
    hasSecondHome: false,
    secondHomeKwh: 0,
    dogs: 0,
    cats: 0,
    petKgPerDogYear: 120,
    petKgPerCatYear: 75,
    workCarKm: 3000,
    workFlights: 0,
    standbyCount: 8,
    standbyWattsEach: 3,
    washCyclesWeek: 4,
    oldBulbs: 4,
    tgtgBagsWeek: 0,
    indoorTempC: 21,
    washTempC: 60,
    foodWasteKgWeek: 0,
    extraLegs: [],
    extraTransitPkm: 0,
  };
}

export function defaultState(): AppState {
  return {
    lang: "en",
    country: "DE",
    level: "medium",
    inputs: presetInputs("DE"),
    devices: defaultDevices(),
    quality: {},
    ranges: {},
    touched: {},
    planSelected: [],
    scenarioSelected: [],
    promise: null,
    applied: [],
    cantDo: {},
    contributions: {},
    compensationChoices: {},
    freeCompensations: [],
    flowVersion: 2,
    habits: {},
    checkin: {},
    checkNothing: false,
    horizonMonths: 3,
    swapChoice: "alps",
    swapKm: null,
    trainTrips: null,
  };
}

/* ------------------------------------------------------------------ */
/* Factors — source + perimeter recorded for the Sources tab.          */
/* ------------------------------------------------------------------ */

export interface FactorNote {
  id: string;
  value: string;
  source: string;
  perimeter: string;
  url: string;
}

export const FACTORS: FactorNote[] = [
  {
    id: "food-de",
    value: "Beef 13.6 (11–30+), pork 4.6, poultry 5.5, cheese 5.7, milk 1.4, eggs 3.0, bread 0.6, lentils 1.2 kg CO₂e/kg",
    source: "ifeu 2020 for UBA (German market, 2019)",
    perimeter: "To supermarket checkout, incl. land-use-change share. Local central values, not global means.",
    url: "https://www.umweltbundesamt.de/en/node/105304",
  },
  {
    id: "food-it",
    value: "Beef 28.0, pork 6.7, poultry 4.6, cheese 6.3, legumes 0.58 kg CO₂e/kg",
    source: "ADEME Agribalyse 3.2 (France, declared proxy for Italy)",
    perimeter: "LCA to plate/shelf per Agribalyse; French production mix, labelled proxy.",
    url: "https://agribalyse.ademe.fr/",
  },
  {
    id: "electricity",
    value: "DE 0.353 kg CO₂/kWh (UBA 2024 direct), IT 0.1926 kg CO₂/kWh (ISPRA 2024 consumption); green tariff 0.05 = declared assumption (lifecycle renewables)",
    source: "UBA Strommix 2024; ISPRA Rapporto 430/2026 (2024 data)",
    perimeter: "Direct CO₂ of consumption mix, no upstream chain. Autoproduced solar counts at 0 in use; panel embodied not modelled (declared).",
    url: "https://www.isprambiente.gov.it/it/pubblicazioni/rapporti/le-emissioni-di-co2-nel-settore-elettrico-nazionale-e-regionale",
  },
  {
    id: "heating",
    value: "Gas 0.201, oil 0.266 kg CO₂/kWh (EBeV 2030 standard values); heat pump 0.11 and district 0.18 = declared assumptions (COP≈3.5 / network average)",
    source: "EBeV 2030 / UBA; heat-pump and district values labelled assumptions",
    perimeter: "Wood/pellets excluded: no solid single factor in scope, declared gap.",
    url: "https://www.umweltbundesamt.de/en/node/39192",
  },
  {
    id: "transport",
    value: "Train 0.03546, bus 0.10385 kg CO₂e/passenger-km (DESNZ 2025, UK factors declared as proxy); car petrol 0.19, diesel 0.17, hybrid 0.12, electric 0.06 kg/vehicle-km (UBA TREMOD averages)",
    source: "UK DESNZ GHG Conversion Factors 2025 (rail/bus); UBA TREMOD (car)",
    perimeter: "Car counted once per vehicle-km regardless of occupants; train/bus per passenger-km. Transit mix uses the rail factor — declared.",
    url: "https://www.umweltbundesamt.de/en/node/105304",
  },
  {
    id: "flights",
    value: "Flight ≈0.15 kg CO₂/pkm + non-CO₂ effects shown separately (factor ≈1.7 total)",
    source: "ICAO methodology + atmosfair non-CO₂ documentation",
    perimeter: "Distance bands atmosfair <800 / 800–3,800 / >3,800 km per leg. CO₂ stays a component of CO₂e.",
    url: "https://www.atmosfair.de/wp-content/uploads/flight-emissionscalculator-documentation-calculationmethodology.pdf",
  },
  {
    id: "hotel",
    value: "DE 13.2, IT 14.3 kg CO₂e/room-night (country medians); no solid star split published, so stars do not move the number",
    source: "DESNZ hotel factors from Cornell Hotel Sustainability Benchmarking Index",
    perimeter: "Per occupied room-night, hotel energy use; wide spread between hotels, median only.",
    url: "https://greenview.sg/wp-content/uploads/2025/06/CHSB2025-Sample-Hotel-Benchmark-Report-051925.pdf",
  },
  {
    id: "devices",
    value: "Phone 57, tablet 62, laptop 151, TV 770, fridge ≈200, washer 262, dishwasher 205, dryer 245 kg CO₂e embodied",
    source: "ADEME Base Empreinte / Impact CO₂; UBA/Öko-Institut lifetimes",
    perimeter: "Manufacture/lifecycle embodied, amortised over replacement interval. Use electricity stays in the home bill — never double-counted.",
    url: "https://impactco2.fr/",
  },
  {
    id: "purchases-ref",
    value: "Clothes preset 114 items/yr for 3 people = 38/person at 0.5 kg/item ≈ 19 kg textiles/person (EEA 2022 EU average bought).",
    source: "EEA 2022 (textiles bought per person, EU); item counts for electronics/furniture/other are declared presets",
    perimeter: "Items × declared kg/item (clothes 0.5, electronics 5, furniture 8, other 0.5 kg — assumptions) = future waste. Embodied CO2e of generic goods: no solid factor, declared gap.",
    url: "https://www.destatis.de/DE/Themen/Gesellschaft-Umwelt/Einkommen-Konsum-Lebensbedingungen/Konsumausgaben-Lebenshaltungskosten/Tabellen/privater-konsum-haushaltsgroesse-lwr.html",
  },
  {
    id: "waste-anchors",
    value: "DE 433 kg/person 2023 (Destatis); IT regional kg (ISPRA Catasto Rifiuti 2025)",
    source: "Destatis; ISPRA",
    perimeter: "Household waste collected; shown as contextual anchor, not as your reference profile.",
    url: "https://www.catasto-rifiuti.isprambiente.it/index.php?pg=costiregione",
  },
  {
    id: "munich-anchor",
    value: "Munich 4.9 t CO₂e/inhabitant 2022 territorial (BISKO); Germany 9.8 t/person consumption footprint (BMUKN/UBA)",
    source: "Stadt München THG-Monitoring; BMUKN/UBA",
    perimeter: "Territorial ≠ consumption: never compare 1:1 with this app's footprint. Labelled in UI.",
    url: "https://www.bundesumweltministerium.de/media/kohlenstoffdioxid-fussabdruck-pro-kopf-in-deutschland",
  },
  {
    id: "tgtg",
    value: "1 Surprise Bag ≈1 kg food, 2.7 kg CO₂e avoided (provider LCA)",
    source: "Too Good To Go impact calculation, Mérieux Nutrisciences|Blonk 2024",
    perimeter: "Only if the bag replaces shopping you would otherwise do. Caveat shown on the card.",
    url: "https://www.toogoodtogo.com/en-gb/about-us/our-impact-calculation",
  },
  {
    id: "assumptions",
    value: "Editable assumptions, labelled next to each number: standby 3 W/device, pet food+litter 120 kg/dog and 75 kg/cat per year, round-trip km 800/2,400/13,000, kg per waste bag, kg per purchased item, car-sharing threshold 5,000 km",
    source: "No solid statistic — declared assumptions, editable in the scan",
    perimeter: "These move only the category they sit in; changing them changes the total transparently via the derivation shown.",
    url: "https://www.umweltbundesamt.de/en/node/105304",
  },
  {
    id: "reference-profile",
    value: "Modelled household, not an official statistic: per-person quantities scale with people, shared ones (heating, electricity, bags) with sqrt(people/3), one car at preset km, fixed trip counts; level factors 0.65/1/1.45/2.1 on discretionary items",
    source: "App model — composition shown next to every chart",
    perimeter: "Compare with the official anchors separately; never present the reference as a statistic.",
    url: "https://www.bundesumweltministerium.de/media/kohlenstoffdioxid-fussabdruck-pro-kopf-in-deutschland",
  },
  {
    id: "action-rules",
    value: "Thermostat −1°C ≈ −6% heating (UBA/Verbraucherzentrale rule of thumb); night setback −5% of remainder (assumption); wash 60→30°C saves 0.74 kWh/cycle (UBA); LED replaces ~52 W for 3 h/day (assumption); beef cut capped at 0.5 kg/week, car shift capped at 2,000 km, buy 10% fewer items — caps are declared choices, not statistics",
    source: "UBA / Verbraucherzentrale rules of thumb; caps labelled as choices",
    perimeter: "Sequential marginals: stacking never double-counts the same kWh, km or trip.",
    url: "https://www.verbraucherzentrale.de/wissen/energie",
  },
  {
    id: "compensation-prices",
    value: "atmosfair €30/t CO₂; Ecologi avoidance €11.20/t, removals €190.50/t, tree €0.80; CleanHub $0.50/lb plastic",
    source: "Provider public pages, verified 2026-12-29",
    perimeter: "Estimate until provider checkout. Contributions never subtracted from footprint.",
    url: "https://www.atmosfair.de/en/",
  },
];

const FOOD_DE = { beef: 13.6, pork: 4.6, poultry: 5.5, cheese: 5.7, milk: 1.4, eggs: 3.0, bread: 0.6, legumes: 1.2 };
const FOOD_IT = { beef: 28.0, pork: 6.7, poultry: 4.6, cheese: 6.3, milk: 1.4, eggs: 3.0, bread: 0.6, legumes: 0.58 };
export const foodFactors = (c: Country) => (c === "DE" ? FOOD_DE : FOOD_IT);

/** Beef→legumes saving for a weekly kg reduction. DE 0.5 kg/wk → −322 kg/yr. */
export function beefSavingKgYear(country: Country, kgWeekReduction: number): number {
  const f = foodFactors(country);
  return kgWeekReduction * 52 * (f.beef - f.legumes);
}

/** Plastic stream kg/year from the declared bags (bags/week x kg/bag x 52). */
export function plasticStreamKgYear(i: Inputs): number {
  return wasteBagKgYear(i.bagsPlastic, i.kgBagPlastic);
}
export function wasteBagKgYear(bagsWeek: number, kgPerBag: number): number {
  return bagsWeek * kgPerBag * 52;
}

/** Passenger-km for a trip type: trips × people × round-trip km. */
export function travelPkm(trips: number, people: number, kmRoundTrip: number): number {
  return trips * people * kmRoundTrip;
}

export function deviceAmortised(def: DeviceDef, s: DeviceState): Triple & { replacementsYear: number } {
  if (!s.owned || s.count <= 0 || s.replaceYears <= 0)
    return { ...zeroTriple(), replacementsYear: 0 };
  const perYear = s.count / s.replaceYears;
  return {
    co2e: (def.embodiedKg * s.count) / s.replaceYears,
    waste: (def.weightKg * s.count) / s.replaceYears,
    replacementsYear: perYear,
  };
}

/** Derived standby watts from countable devices × declared W each. */
export const standbyWatts = (i: Inputs): number =>
  Math.max(0, i.standbyCount ?? 0) * Math.max(0, i.standbyWattsEach ?? 3);
/** Pet food+litter kg/year from counts × declared kg per animal. */
export const petsKgYear = (i: Inputs): number =>
  Math.max(0, i.dogs ?? 0) * Math.max(0, i.petKgPerDogYear ?? 120) +
  Math.max(0, i.cats ?? 0) * Math.max(0, i.petKgPerCatYear ?? 75);

export const MODE_FACTOR: Record<TravelMode, number> = {
  flight: 0.15 * 1.7, // CO₂e incl. non-CO₂; CO₂ part tracked separately below
  train: 0.03546,
  bus: 0.10385,
  car: 0.19, // per vehicle-km; divided by people in travel calc
};
export const FLIGHT_CO2_PER_PKM = 0.15;

export interface CalcResult {
  byCategory: Record<CategoryId, Triple>;
  total: Triple; // household, excl. work account
  work: Triple;
  co2Only: number; // kg CO₂ component of total CO₂e (flights + fossil home/mobility approx.)
  flightNonCo2: number;
  futureWasteKg: number; // purchases + devices, distinct from bags
  bagsWasteKg: number;
}

export const ITEM_KG = { clothes: 0.5, electronics: 5, furniture: 8, other: 0.5 };
export const GRID_FACTOR: Record<Country, number> = { DE: 0.353, IT: 0.1926 };
export const GREEN_TARIFF_FACTOR = 0.05;
export const HEAT_FACTOR: Record<Inputs["heatingFuel"], number> = {
  gas: 0.201, oil: 0.266, heatpump: 0.11, district: 0.18, wood: 0,
};
export const CAR_FACTOR: Record<Inputs["carFuel"], number> = {
  petrol: 0.19, diesel: 0.17, hybrid: 0.12, electric: 0.06,
};
export const TRANSIT_FACTOR = 0.03546; // kg CO2e per passenger-km (train/bus mix in model)
/** DESNZ country median per room-night (Cornell CHSB). No solid star split
 *  is published for DE/IT, so stars do not move the factor — declared. */
export const hotelFactorFor = (country: Country, _stars?: number): number =>
  country === "DE" ? 13.2 : 14.3;

export function calculate(country: Country, i: Inputs, devices: Record<string, DeviceState>): CalcResult {
  const f = foodFactors(country);
  const by: Record<CategoryId, Triple> = {
    home: zeroTriple(), food: zeroTriple(), mobility: zeroTriple(), travel: zeroTriple(),
    waste: zeroTriple(), purchases: zeroTriple(), pets: zeroTriple(), devices: zeroTriple(), work: zeroTriple(),
  };

  // Home
  const gridKwh = Math.max(0, i.electricityKwh - i.solarKwh);
  const gridFactor = i.greenTariff ? GREEN_TARIFF_FACTOR : GRID_FACTOR[country];
  const heatFactor = HEAT_FACTOR[i.heatingFuel];
  const secondKwh = i.hasSecondHome ? Math.max(0, i.secondHomeKwh) : 0;
  by.home = {
    co2e: gridKwh * gridFactor + i.heatingKwh * heatFactor + secondKwh * gridFactor,
    waste: 0,
  };

  // Food: physical factors only.
  const foodCo2 =
    52 *
    (i.beefKgWeek * f.beef + i.porkKgWeek * f.pork + i.poultryKgWeek * f.poultry +
      i.cheeseKgWeek * f.cheese + i.milkLWeek * f.milk + (i.eggsWeek * 0.06) * f.eggs +
      i.breadKgWeek * f.bread + i.legumesKgWeek * f.legumes);
  // Too Good To Go bags already in use avoid food CO2e (provider LCA
  // 2.7 kg/bag); scan preset is 0, the scenario action sets it.
  by.food = { co2e: Math.max(0, foodCo2 - (i.tgtgBagsWeek ?? 0) * 52 * 2.7), waste: 0 };

  // Mobility: car vehicle-km once; transit passenger-km summed.
  const carFactor = CAR_FACTOR[i.carFuel];
  const transitPkm = i.transitTripKm * i.transitDaysYear * i.transitPeople;
  const ownCarKm = (i.carsCount ?? 1) > 0 ? i.carKm + ((i.carsCount ?? 1) >= 2 ? (i.secondCarKm ?? 0) : 0) : 0;
  by.mobility = {
    // Rental/sharing km at petrol factor 0.19 — declared assumption.
    co2e: ownCarKm * carFactor + (i.rentalCarKm ?? 0) * 0.19
      + (transitPkm + (i.extraTransitPkm ?? 0)) * TRANSIT_FACTOR,
    waste: 0,
  };

  // Travel
  let travelCo2e = 0;
  let flightNonCo2 = 0;
  let flightCo2 = 0;
  const legs: Array<[number, number, TravelMode]> = [
    [i.tripsNational, i.kmNational, i.modeNational],
    [i.tripsContinental, i.kmContinental, i.modeContinental],
    [i.tripsIntercontinental, i.kmIntercontinental, i.modeIntercontinental],
    ...(i.extraLegs ?? []).map((l): [number, number, TravelMode] => [l.trips, l.km, l.mode]),
  ];
  for (const [trips, km, mode] of legs) {
    const pkm = travelPkm(trips, i.travelPeople, km);
    if (mode === "car") {
      travelCo2e += trips * km * 0.19; // vehicle-km once
    } else {
      travelCo2e += pkm * MODE_FACTOR[mode];
    }
    if (mode === "flight") {
      flightCo2 += pkm * FLIGHT_CO2_PER_PKM;
      flightNonCo2 += pkm * FLIGHT_CO2_PER_PKM * 0.7;
    }
  }
  const hotelFactor = hotelFactorFor(country, i.hotelStars);
  travelCo2e += i.hotelNights * hotelFactor;
  by.travel = { co2e: travelCo2e, waste: 0 };

  // Waste bags: what leaves the house this year.
  const bagsKg =
    wasteBagKgYear(i.bagsResidual, i.kgBagResidual) + wasteBagKgYear(i.bagsBio, i.kgBagBio) +
    wasteBagKgYear(i.bagsGlass, i.kgBagGlass) + wasteBagKgYear(i.bagsPlastic, i.kgBagPlastic) +
    wasteBagKgYear(i.bagsPaper, i.kgBagPaper) + wasteBagKgYear(i.bagsMetal, i.kgBagMetal);
  by.waste = { co2e: 0, waste: bagsKg };

  // Devices first: inventory replaces generic electronics estimate.
  let deviceReplacements = 0;
  for (const def of DEVICES) {
    const s = devices[def.id];
    if (!s) continue;
    const a = deviceAmortised(def, s);
    by.devices = addTriple(by.devices, a);
    deviceReplacements += a.replacementsYear;
  }

  // Purchases: kg of goods that will become waste (future, distinct).
  const genericElectronics = Math.max(0, i.electronicsItems - deviceReplacements);
  const futureKg =
    i.clothesItems * ITEM_KG.clothes + genericElectronics * ITEM_KG.electronics +
    i.furnitureItems * ITEM_KG.furniture + i.otherItems * ITEM_KG.other;
  by.purchases = { co2e: 0, waste: futureKg }; // embodied CO2e not modelled, declared
  // Pets separate: waste kg derived; CO2e not modelled (no solid factor).
  by.pets = { co2e: 0, waste: petsKgYear(i) };

  // Work/school separate account — never in household total.
  by.work = {
    co2e: i.workCarKm * carFactor + i.workFlights * 2400 * MODE_FACTOR.flight,
    waste: 0,
  };

  const total = (Object.keys(by) as CategoryId[])
    .filter((c) => c !== "work")
    .reduce((acc, c) => addTriple(acc, by[c]), zeroTriple());

  const co2Only =
    flightCo2 + i.carKm * carFactor * 0.95 +
    (i.heatingFuel === "gas" || i.heatingFuel === "oil" ? i.heatingKwh * heatFactor : 0);

  return {
    byCategory: by,
    total,
    work: by.work,
    co2Only,
    flightNonCo2,
    futureWasteKg: futureKg + by.pets.waste + by.devices.waste,
    bagsWasteKg: bagsKg,
  };
}

/**
 * Reference profile: ordinary preset for the country, scaled linearly by
 * people (preset = 3) × level factor. Declared prototype profile in UI,
 * NOT an official statistic. Official anchors shown separately.
 */
/**
 * Reference profile inputs — a modelled household, NOT an official statistic.
 * The old model scaled every input linearly per person (a 4-person family
 * heating 33% more, driving 14,667 km, taking 1.33 flights): implausible.
 * Now: per-person quantities (food, items) scale with people; shared
 * household quantities (electricity, heating, waste bags) scale with
 * sqrt(people/3) — economies of scale, declared assumption; one car at
 * preset km, trip counts fixed with everyone travelling, hotel nights fixed.
 * Level moves discretionary travel mildly, never heating linearly.
 * Anchor check (DE, 4 people, medium): home ~3.7 t CO2e household
 * (12,700 kWh gas + 3,200 kWh grid) vs UBA housing+electricity 2.5 t/person
 * on a wider perimeter (incl. construction); total ~10.5 t on this app's
 * perimeter vs UBA 9.8 t/person incl. public infrastructure and embodied
 * consumption this app does not model. Declared in the UI next to the chart.
 */
export function referenceInputs(country: Country, people: number, level: Level): Inputs {
  const base = presetInputs(country);
  const perPerson = people / 3;
  const shared = Math.sqrt(Math.max(people, 1) / 3);
  const lf = LEVEL_FACTOR[level];
  const homeLevel = level === "essential" ? 0.9 : level === "comfort" ? 1.1 : level === "luxus" ? 1.25 : 1;
  const scaled: Inputs = {
    ...base,
    people,
    travelPeople: people,
    transitPeople: Math.max(1, Math.round(people / 2)),
    electricityKwh: Math.round(base.electricityKwh * shared * homeLevel),
    heatingKwh: Math.round(base.heatingKwh * shared * homeLevel),
    beefKgWeek: base.beefKgWeek * perPerson,
    porkKgWeek: base.porkKgWeek * perPerson,
    poultryKgWeek: base.poultryKgWeek * perPerson,
    cheeseKgWeek: base.cheeseKgWeek * perPerson,
    milkLWeek: base.milkLWeek * perPerson,
    eggsWeek: Math.round(base.eggsWeek * perPerson),
    breadKgWeek: base.breadKgWeek * perPerson,
    legumesKgWeek: base.legumesKgWeek * perPerson,
    carsCount: 1,
    carKm: Math.round(base.carKm * (0.75 + 0.25 * lf)),
    tripsNational: base.tripsNational,
    tripsContinental: base.tripsContinental,
    tripsIntercontinental: level === "luxus" ? 1 : base.tripsIntercontinental,
    hotelNights: Math.round(base.hotelNights * (level === "essential" ? 0.7 : level === "comfort" ? 1.4 : level === "luxus" ? 2 : 1)),
    bagsResidual: base.bagsResidual * shared,
    bagsBio: base.bagsBio * shared,
    bagsGlass: base.bagsGlass * shared,
    bagsPlastic: base.bagsPlastic * shared,
    bagsPaper: base.bagsPaper * shared,
    bagsMetal: base.bagsMetal * shared,
    clothesItems: Math.round(base.clothesItems * perPerson * lf),
    electronicsItems: Math.round(base.electronicsItems * perPerson * lf),
    furnitureItems: Math.round(base.furnitureItems * shared * lf),
    otherItems: Math.round(base.otherItems * perPerson * lf),
    hasSecondHome: false, secondHomeKwh: 0, dogs: 0, cats: 0,
    washCyclesWeek: Math.round(base.washCyclesWeek * shared),
  };
  return scaled;
}

export function referenceCalc(country: Country, people: number, level: Level): CalcResult {
  return calculate(country, referenceInputs(country, people, level), defaultDevices());
}

/* ------------------------------------------------------------------ */
/* Postcode → place (embedded prefix tables, no external API).         */
/* ------------------------------------------------------------------ */

const DE_PLACES: Array<[string, string, string]> = [
  ["80331", "Munich", "Oberbayern"],
  ["10115", "Berlin", "Berlin"], ["20354", "Hamburg", "Hamburg"],
  ["50667", "Cologne", "Nordrhein-Westfalen"], ["60311", "Frankfurt am Main", "Hessen"],
  ["70173", "Stuttgart", "Baden-Württemberg"], ["40213", "Düsseldorf", "Nordrhein-Westfalen"],
  ["04109", "Leipzig", "Sachsen"], ["01067", "Dresden", "Sachsen"],
  ["30159", "Hannover", "Niedersachsen"], ["90403", "Nuremberg", "Bayern"],
];
const IT_PLACES: Array<[string, string, string]> = [
  ["20121", "Milan", "Lombardy"], ["00186", "Rome", "Lazio"],
  ["10121", "Turin", "Piedmont"], ["40121", "Bologna", "Emilia-Romagna"],
  ["50122", "Florence", "Tuscany"], ["80121", "Naples", "Campania"],
  ["30121", "Venice", "Veneto"], ["16121", "Genoa", "Liguria"],
  ["90133", "Palermo", "Sicily"], ["70121", "Bari", "Apulia"],
];

const PLACE_NAMES: Record<string, Record<Lang, string>> = {
  Munich: { en: "Munich", it: "Monaco di Baviera", de: "München" },
  Berlin: { en: "Berlin", it: "Berlino", de: "Berlin" },
  Hamburg: { en: "Hamburg", it: "Amburgo", de: "Hamburg" },
  Cologne: { en: "Cologne", it: "Colonia", de: "Köln" },
  "Frankfurt am Main": { en: "Frankfurt am Main", it: "Francoforte sul Meno", de: "Frankfurt am Main" },
  Stuttgart: { en: "Stuttgart", it: "Stoccarda", de: "Stuttgart" },
  "Düsseldorf": { en: "Düsseldorf", it: "Düsseldorf", de: "Düsseldorf" },
  Leipzig: { en: "Leipzig", it: "Lipsia", de: "Leipzig" },
  Dresden: { en: "Dresden", it: "Dresda", de: "Dresden" },
  Hannover: { en: "Hannover", it: "Hannover", de: "Hannover" },
  Nuremberg: { en: "Nuremberg", it: "Norimberga", de: "Nürnberg" },
  Oberbayern: { en: "Upper Bavaria", it: "Alta Baviera", de: "Oberbayern" },
  "Nordrhein-Westfalen": { en: "North Rhine-Westphalia", it: "Renania Settentrionale-Vestfalia", de: "Nordrhein-Westfalen" },
  Hessen: { en: "Hesse", it: "Assia", de: "Hessen" },
  "Baden-Württemberg": { en: "Baden-Württemberg", it: "Baden-Württemberg", de: "Baden-Württemberg" },
  Sachsen: { en: "Saxony", it: "Sassonia", de: "Sachsen" },
  Niedersachsen: { en: "Lower Saxony", it: "Bassa Sassonia", de: "Niedersachsen" },
  Bayern: { en: "Bavaria", it: "Baviera", de: "Bayern" },
  Milan: { en: "Milan", it: "Milano", de: "Mailand" },
  Rome: { en: "Rome", it: "Roma", de: "Rom" },
  Turin: { en: "Turin", it: "Torino", de: "Turin" },
  Bologna: { en: "Bologna", it: "Bologna", de: "Bologna" },
  Florence: { en: "Florence", it: "Firenze", de: "Florenz" },
  Naples: { en: "Naples", it: "Napoli", de: "Neapel" },
  Venice: { en: "Venice", it: "Venezia", de: "Venedig" },
  Genoa: { en: "Genoa", it: "Genova", de: "Genua" },
  Palermo: { en: "Palermo", it: "Palermo", de: "Palermo" },
  Bari: { en: "Bari", it: "Bari", de: "Bari" },
  Lombardy: { en: "Lombardy", it: "Lombardia", de: "Lombardei" },
  Lazio: { en: "Lazio", it: "Lazio", de: "Latium" },
  Piedmont: { en: "Piedmont", it: "Piemonte", de: "Piemont" },
  "Emilia-Romagna": { en: "Emilia-Romagna", it: "Emilia-Romagna", de: "Emilia-Romagna" },
  Tuscany: { en: "Tuscany", it: "Toscana", de: "Toskana" },
  Campania: { en: "Campania", it: "Campania", de: "Kampanien" },
  Veneto: { en: "Veneto", it: "Veneto", de: "Venetien" },
  Liguria: { en: "Liguria", it: "Liguria", de: "Ligurien" },
  Sicily: { en: "Sicily", it: "Sicilia", de: "Sizilien" },
  Apulia: { en: "Apulia", it: "Puglia", de: "Apulien" },
};
const placeName = (name: string, lang: Lang) => PLACE_NAMES[name]?.[lang] ?? name;

export function placeForPostcode(
  country: Country, postcode: string, lang: Lang = "en",
): { city: string; region: string } | null {
  const pc = postcode.trim();
  if (!pc) return null;
  const table = country === "DE" ? DE_PLACES : IT_PLACES;
  const exact = table.find(([p]) => p === pc);
  if (exact) return { city: placeName(exact[1], lang), region: placeName(exact[2], lang) };
  // Region-only fallback by prefix, never invent a city.
  const prefix = table.find(([p]) => p.slice(0, 2) === pc.slice(0, 2));
  return prefix ? { city: "", region: placeName(prefix[2], lang) } : null;
}

/**
 * Official contextual anchors (perimeter-labelled in UI).
 * Returns i18n keys — the UI renders them in the chosen language.
 */
export function anchorsFor(country: Country, postcode: string): string[] {
  const pc = postcode.trim();
  const out: string[] = [];
  if (country === "DE") {
    if (pc === "80331") out.push("anchorMunich");
    out.push("anchorGermanyCo2", "anchorGermanyWaste");
  } else {
    if (pc.startsWith("20")) out.push("anchorLombardy");
    out.push("anchorItalyGap");
  }
  return out;
}

/** Migration for saves from before the car-count question: never invent a 2nd car. */
export const inferCarsCount = (carKm: number): number => (carKm > 0 ? 1 : 0);
