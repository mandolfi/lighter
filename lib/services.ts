/**
 * Public services, linked only — nothing is contacted, booked or donated
 * inside the app. Descriptions live in i18n (`svc_<id>_desc`, `svc_<id>_for`)
 * in EN/IT/DE. Cost is shown only where a unit price was verified
 * (2026-12-28); otherwise the cost line is omitted, never invented.
 */
import type { CategoryId, Country } from "./model";

export type ServiceRole = "reduce" | "compensate" | "advice";

export interface ServiceDef {
  id: string;
  name: string;
  url: string;
  role: ServiceRole;
  category: CategoryId;
  /** i18n key with a verified cost note, when one exists. */
  costKey?: string;
}

export function servicesFor(country: Country): ServiceDef[] {
  const de = country === "DE";
  return [
    {
      id: "energyAdvice",
      name: de ? "Verbraucherzentrale — Energieberatung" : "ENEA",
      url: de ? "https://www.verbraucherzentrale.de/wissen/energie" : "https://www.enea.it/",
      role: "advice", category: "home",
    },
    { id: "co2online", name: "co2online", url: "https://www.co2online.de/", role: "advice", category: "home" },
    { id: "tgtg", name: "Too Good To Go", url: "https://www.toogoodtogo.com/", role: "reduce", category: "food" },
    { id: "olio", name: "Olio", url: "https://olioapp.com/", role: "reduce", category: "food" },
    {
      id: "transit",
      name: de ? "DB / Deutschlandticket" : "Trenitalia",
      url: de ? "https://www.bahn.de/" : "https://www.trenitalia.com/",
      role: "reduce", category: "mobility",
    },
    { id: "nightjet", name: "ÖBB Nightjet", url: "https://www.nightjet.com/", role: "reduce", category: "travel" },
    { id: "interrail", name: "Interrail", url: "https://www.interrail.eu/", role: "reduce", category: "travel" },
    { id: "omio", name: "Omio", url: "https://www.omio.com/", role: "reduce", category: "travel" },
    { id: "homeexchange", name: "HomeExchange", url: "https://www.homeexchange.com/", role: "reduce", category: "travel" },
    {
      id: "atmosfair", name: "atmosfair", url: "https://www.atmosfair.de/en/",
      role: "compensate", category: "travel", costKey: "compNote_atmosfair",
    },
    {
      id: "cleanhub", name: "CleanHub", url: "https://www.cleanhub.com/start-today",
      role: "compensate", category: "waste", costKey: "compNote_cleanhub",
    },
    {
      id: "ecologi", name: "Ecologi", url: "https://docs.ecologi.com/",
      role: "compensate", category: "travel", costKey: "compNote_ecologi",
    },
    {
      id: "myclimate", name: "myclimate", url: "https://www.myclimate.org/",
      role: "compensate", category: "travel", costKey: "compNote_myclimate",
    },
    { id: "vinted", name: "Vinted", url: "https://www.vinted.com/", role: "reduce", category: "purchases" },
    { id: "kleinanzeigen", name: "Kleinanzeigen", url: "https://www.kleinanzeigen.de/", role: "reduce", category: "purchases" },
    { id: "repaircafe", name: "Repair Café", url: "https://www.repaircafe.org/", role: "reduce", category: "devices" },
    { id: "ifixit", name: "iFixit", url: "https://www.ifixit.com/", role: "reduce", category: "devices" },
  ];
}

/**
 * Services for the household's excess categories first.
 * excessRatio: category -> yours/reference (worst ledger). Pure, tested.
 */
export function sortServicesByExcess(
  services: ServiceDef[],
  excessRatio: Partial<Record<CategoryId, number>>,
): ServiceDef[] {
  return [...services].sort(
    (a, b) => (excessRatio[b.category] ?? 0) - (excessRatio[a.category] ?? 0),
  );
}
