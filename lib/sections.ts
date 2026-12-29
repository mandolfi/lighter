/**
 * Scan section completion ("touched" checkmarks + n/10 progress).
 *
 * Reported 2026-12-29: "i tuoi apparecchi non riesco mai a spuntarlo" — the
 * devices section had an empty field list and its checklist patches never
 * recorded `touched`, so the checkmark could never appear. Every section
 * must be completable by a real interaction or an explicit "as is"
 * confirmation, and a pre-existing save whose values already differ from
 * the preset counts as touched without re-touching anything.
 */
import { HABITS } from "./actions";
import { AppState, DEVICES, defaultDevices, presetInputs } from "./model";

export const SECTION_IDS = [
  "family", "home", "food", "mobility", "travel",
  "waste", "devices", "purchases", "pets", "work",
] as const;
export type SectionId = (typeof SECTION_IDS)[number];

/** Every scan field that belongs to a section (pseudo-fields included:
 *  country/level for family, "devices" for the appliance checklist). */
export const SECTION_FIELDS: Record<SectionId, string[]> = {
  family: ["country", "postcode", "people", "level"],
  home: [
    "electricityKwh", "solarKwh", "greenTariff", "heatingFuel", "heatingKwh",
    "hasSecondHome", "secondHomeKwh", "indoorTempC", "standbyCount",
    "standbyWattsEach", "washCyclesWeek", "washTempC", "oldBulbs",
  ],
  food: [
    "beefKgWeek", "porkKgWeek", "poultryKgWeek", "cheeseKgWeek",
    "milkLWeek", "eggsWeek", "breadKgWeek", "legumesKgWeek",
    "foodWasteKgWeek",
  ],
  mobility: [
    "carsCount", "carFuel", "carKm", "secondCarKm", "rentalCarKm",
    "carShareThresholdKm", "transitTripKm", "transitDaysYear", "transitPeople",
  ],
  travel: [
    "travelPeople", "tripsNational", "modeNational", "kmNational",
    "tripsContinental", "modeContinental", "kmContinental",
    "tripsIntercontinental", "modeIntercontinental", "kmIntercontinental",
    "hotelNights",
  ],
  waste: [
    "bagsResidual", "kgBagResidual", "bagsBio", "kgBagBio",
    "bagsGlass", "kgBagGlass", "bagsPlastic", "kgBagPlastic",
    "bagsPaper", "kgBagPaper", "bagsMetal", "kgBagMetal",
  ],
  devices: ["devices"],
  purchases: ["clothesItems", "electronicsItems", "furnitureItems", "otherItems"],
  pets: ["dogs", "cats", "petKgPerDogYear", "petKgPerCatYear"],
  work: ["workCarKm", "workFlights"],
};

/** True when the appliance inventory differs from the shipped preset
 *  (owned set, counts, ages or replacement intervals). */
export function devicesCustomised(state: AppState): boolean {
  const base = defaultDevices();
  return DEVICES.some((d) => {
    const cur = state.devices[d.id];
    const def = base[d.id];
    if (!cur) return true;
    return cur.owned !== def.owned || cur.count !== def.count
      || cur.ageYears !== def.ageYears || cur.replaceYears !== def.replaceYears;
  });
}

export function sectionTouched(state: AppState, id: SectionId): boolean {
  if (state.touched?.[id]) return true; // explicit "fine as it is" confirmation
  if (SECTION_FIELDS[id].some((f) => state.touched?.[f])) return true;
  if (HABITS.some((h) => h.section === id && state.habits?.[h.id])) return true;
  if (id === "devices" && devicesCustomised(state)) return true;
  return false;
}

export function touchedCount(state: AppState): number {
  return SECTION_IDS.filter((id) => sectionTouched(state, id)).length;
}

/**
 * Migration/derivation for existing saves: values that already differ from
 * the country preset were clearly entered by the user, so mark them touched
 * instead of demanding a re-touch. Never un-marks anything.
 */
export function deriveTouched(state: AppState): AppState {
  const touched = { ...(state.touched ?? {}) };
  const preset = presetInputs(state.country) as unknown as Record<string, unknown>;
  const inputs = state.inputs as unknown as Record<string, unknown>;
  for (const fields of Object.values(SECTION_FIELDS)) {
    for (const f of fields) {
      if (f in preset && inputs[f] !== preset[f]) touched[f] = true;
    }
  }
  if (state.level !== "medium") touched.level = true;
  if (devicesCustomised(state)) touched.devices = true;
  for (const f of Object.keys(state.quality ?? {})) touched[f] = true;
  state.touched = touched;
  return state;
}
