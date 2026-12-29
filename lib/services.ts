/**
 * Complete public lever catalogue, linked only — nothing is contacted,
 * booked or donated inside the app. Descriptions live in i18n
 * (`svc_<id>_desc`, `svc_<id>_for`) in EN/IT/DE. Cost is shown only where
 * a unit price was verified; otherwise the cost line says price on site
 * or is omitted, never invented.
 *
 * Audit 2026-12-29 vs SPECIFICA-E-RICERCA.md §6: every lever from the spec
 * is listed for both countries (country in the description), grouped by
 * role in Other levers. Nothing is hidden behind a collapsed catalogue.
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

export function servicesFor(_country: Country): ServiceDef[] {
  return [
    /* ---- Ti aiuta a farle / Helps you do them ---- */
    { id: "tgtg", name: "Too Good To Go", url: "https://www.toogoodtogo.com/", role: "reduce", category: "food" },
    { id: "olio", name: "Olio", url: "https://olioapp.com/", role: "reduce", category: "food" },
    { id: "foodsharing", name: "foodsharing", url: "https://foodsharing.de/", role: "reduce", category: "food" },
    { id: "transit", name: "DB — Deutsche Bahn", url: "https://www.bahn.de/", role: "reduce", category: "mobility" },
    { id: "deutschlandticket", name: "Deutschlandticket", url: "https://www.bahn.de/angebot/regio/deutschland-ticket", role: "reduce", category: "mobility", costKey: "priceOnSite" },
    { id: "trenitalia", name: "Trenitalia", url: "https://www.trenitalia.com/", role: "reduce", category: "mobility" },
    { id: "miles", name: "MILES — car sharing (DE)", url: "https://miles-mobility.com/", role: "reduce", category: "mobility", costKey: "priceOnSite" },
    { id: "enjoy", name: "Enjoy — car sharing (IT)", url: "https://enjoy.eni.com/en/station-based/muoversi_con_enjoy", role: "reduce", category: "mobility", costKey: "priceOnSite" },
    { id: "nightjet", name: "ÖBB Nightjet", url: "https://www.nightjet.com/", role: "reduce", category: "travel" },
    { id: "interrail", name: "Interrail", url: "https://www.interrail.eu/", role: "reduce", category: "travel" },
    { id: "omio", name: "Omio", url: "https://www.omio.com/", role: "reduce", category: "travel" },
    { id: "homeexchange", name: "HomeExchange", url: "https://www.homeexchange.com/", role: "reduce", category: "travel" },
    { id: "vinted", name: "Vinted", url: "https://www.vinted.com/", role: "reduce", category: "purchases" },
    { id: "kleinanzeigen", name: "Kleinanzeigen", url: "https://www.kleinanzeigen.de/", role: "reduce", category: "purchases" },
    { id: "repaircafe", name: "Repair Café", url: "https://www.repaircafe.org/", role: "reduce", category: "devices" },
    { id: "ifixit", name: "iFixit", url: "https://www.ifixit.com/", role: "reduce", category: "devices" },

    /* ---- Compensa / Compensate (separate contributions account) ---- */
    { id: "atmosfair", name: "atmosfair", url: "https://www.atmosfair.de/en/", role: "compensate", category: "travel", costKey: "compNote_atmosfair" },
    { id: "ecologi", name: "Ecologi", url: "https://docs.ecologi.com/", role: "compensate", category: "travel", costKey: "compNote_ecologi" },
    { id: "myclimate", name: "myclimate", url: "https://www.myclimate.org/", role: "compensate", category: "travel", costKey: "compNote_myclimate" },
    { id: "treedom", name: "Treedom", url: "https://www.treedom.net/it/plant-a-tree?scientificSpecies=88", role: "compensate", category: "travel", costKey: "compNote_treedom" },
    { id: "plantplanet", name: "Plant-for-the-Planet", url: "https://www.plant-for-the-planet.org/faq/", role: "compensate", category: "travel", costKey: "priceOnSite" },
    { id: "onetree", name: "One Tree Planted", url: "https://onetreeplanted.org/reforestation", role: "compensate", category: "travel", costKey: "priceOnSite" },
    { id: "eden", name: "Eden: People+Planet", url: "https://eden-plus.org/projects/", role: "compensate", category: "travel", costKey: "priceOnSite" },
    { id: "cleanhub", name: "CleanHub", url: "https://www.cleanhub.com/start-today", role: "compensate", category: "waste", costKey: "compNote_cleanhub" },
    { id: "oceancleanup", name: "The Ocean Cleanup", url: "https://theoceancleanup.com/donate/", role: "compensate", category: "waste", costKey: "priceOnSite" },
    { id: "plasticbank", name: "Plastic Bank", url: "https://plasticbank.com/faq", role: "compensate", category: "waste", costKey: "priceOnSite" },
    { id: "repurpose", name: "rePurpose Global", url: "https://repurpose.global/", role: "compensate", category: "waste", costKey: "priceOnSite" },

    /* ---- Consulenza / Advice ---- */
    { id: "energyAdvice", name: "Verbraucherzentrale — Energieberatung (DE)", url: "https://www.verbraucherzentrale.de/wissen/energie", role: "advice", category: "home" },
    { id: "co2online", name: "co2online (DE)", url: "https://www.co2online.de/", role: "advice", category: "home" },
    { id: "kfw", name: "KfW (DE)", url: "https://www.kfw.de/inlandsfoerderung/Privatpersonen/Bestandsimmobilie/", role: "advice", category: "home", costKey: "priceOnSite" },
    { id: "bafa", name: "BAFA (DE)", url: "https://www.bafa.de/DE/Energie/Effiziente_Gebaeude/effiziente_gebaeude_node.html", role: "advice", category: "home", costKey: "priceOnSite" },
    { id: "enea", name: "ENEA (IT)", url: "https://www.enea.it/", role: "advice", category: "home" },
    { id: "gse", name: "GSE (IT)", url: "https://www.gse.it/servizi-per-te/efficienza-energetica", role: "advice", category: "home", costKey: "priceOnSite" },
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
