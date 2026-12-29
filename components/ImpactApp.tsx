"use client";

import { createContext, useContext, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { APP_NAME, STORAGE_KEY } from "@/lib/config";
import { fmt, howSteps, t } from "@/lib/i18n";
import {
  AppState, CAR_FACTOR, CategoryId, Country, DEVICES, FACTORS, GRID_FACTOR,
  GREEN_TARIFF_FACTOR, HEAT_FACTOR, ITEM_KG, Inputs, Lang, Level, TRANSIT_FACTOR,
  Triple, anchorsFor, calculate, defaultState, foodFactors, hotelFactorFor, inferCarsCount,
  placeForPostcode, plasticStreamKgYear, presetInputs, referenceCalc, referenceInputs, travelPkm, wasteBagKgYear,
} from "@/lib/model";
import { deviceContributors } from "@/lib/helper";
import {
  ALREADY_DONE_KEYS, COMP_PROVIDERS, CoachAction, HABITS, actionScore, alreadyDone, buildActions,
  compensationCostKg, leaveOneOutMarginal, marginalEffects, planSums, simulatedByCategory, topMoves,
} from "@/lib/actions";
import {
  STEPS, Step, addFreeCompensation, commitScenario, compensationFocus, compensationLines,
  compensationPresets, compensationTotals, draftSummary, freeCompensationFor, freeCompensationLines,
  includedCompensationLines, markCompensate, migrateDraft, nextCheckpoint, promiseView, pruneInvalidDraft, redeclareBaseline,
  removeFreeCompensation, scenarioActionIds, setCompensationChoice, setTrainTrips, snapshotFor,
  toPromiseCompensations, toggleTry, unmarkCompensate,
} from "@/lib/flow";
import { InstallButton } from "./InstallButton";
import { LogoMark } from "./Logo";
import { ChartSeries, NOT_MODELLED, Register, absoluteStacked, buildChartRows, compensationResidual, plasticCoverage } from "@/lib/chart";
import {
  addMonths, checkinDates, createPromise, migratePromise, promiseDeadline,
  promiseTarget, promiseVerdict,
  recordCheckin,
} from "@/lib/promise";
import { ServiceDef, servicesFor } from "@/lib/services";
import { SECTION_IDS, SectionId, deriveTouched, sectionTouched, touchedCount } from "@/lib/sections";
import { LangSwitch } from "./Landing";

type Tab = Step | "sources";

/** Provider compensation cost only — the one money figure left in the app:
 *  what you would pay the provider, not an impact register. */
const fmtEur = (lang: Lang, v: number) =>
  new Intl.NumberFormat(lang === "de" ? "de-DE" : lang === "it" ? "it-IT" : "en-GB",
    { style: "currency", currency: "EUR", maximumFractionDigits: 0 }).format(v);


export function sanitise(parsed: unknown): AppState | null {
  try {
    const p = parsed as { schema?: number; data?: Record<string, unknown> };
    if (!p || p.schema !== 1 || !p.data) return null;
    const base = defaultState();
    const d = p.data as Partial<AppState> & { S?: Record<string, unknown>; L?: string };
    // Accept prototype export shape (data.S / data.L) best-effort mapping.
    if (d.S && !d.inputs) {
      const s = d.S as Record<string, number>;
      const inputs = { ...base.inputs };
      const map: Record<string, keyof Inputs> = {
        elec: "electricityKwh", pv: "solarKwh", heat: "heatingKwh",
        beef: "beefKgWeek", pork: "porkKgWeek", poultry: "poultryKgWeek",
        cheese: "cheeseKgWeek", milk: "milkLWeek", eggs: "eggsWeek",
        bread: "breadKgWeek", legumes: "legumesKgWeek",
        carKm: "carKm",
        hotelNights: "hotelNights", hotelStars: "hotelStars", people: "people",
      };
      for (const [k, target] of Object.entries(map)) {
        if (typeof s[k] === "number" && Number.isFinite(s[k])) {
          (inputs as unknown as Record<string, number>)[target] = s[k];
        }
      }
      return deriveTouched({ ...base, inputs, lang: (d.L === "de" || d.L === "en" ? d.L : "it") as Lang });
    }
    const merged: AppState = {
      ...base, ...d,
      inputs: { ...base.inputs, ...(d.inputs ?? {}) },
      devices: { ...base.devices, ...(d.devices ?? {}) },
    };
    // Saves from before the car-count question: infer, never invent a 2nd car.
    if (d.inputs && !("carsCount" in d.inputs)) {
      merged.inputs.carsCount = inferCarsCount(merged.inputs.carKm ?? 0);
    }
    // Legacy money-spend fields are dropped (they never helped CO2); scan,
    // promise and compensations are preserved untouched.
    const legacy = merged.inputs as unknown as Record<string, unknown>;
    if (typeof legacy.standbyWatts === "number" && !("standbyCount" in (d.inputs ?? {}))) {
      merged.inputs.standbyCount = Math.max(0, Math.round((legacy.standbyWatts as number) / 3));
    }
    if (typeof legacy.petsKgYear === "number" && (legacy.petsKgYear as number) > 0
      && !merged.inputs.dogs && !merged.inputs.cats) {
      merged.inputs.cats = 1;
      merged.inputs.petKgPerCatYear = legacy.petsKgYear as number;
    }
    if (merged.inputs.secondHomeKwh > 0 && !("hasSecondHome" in (d.inputs ?? {}))) {
      merged.inputs.hasSecondHome = true;
    }
    for (const k of ["foodSpendEurMonth","rentalCarEurYear","carCostEurMonth","transitCostEurMonth",
      "costNationalEur","costContinentalEur","costIntercontinentalEur","wasteFeeEurMonth",
      "pfandEurMonth","purchasesEurMonth","petsEurMonth","petsKgYear","secondHomeEurMonth",
      "workEurMonth","standbyWatts","electricityEurPerKwh","heatingEurPerKwh","carShareEurKm"]) delete legacy[k];
    delete (merged as unknown as Record<string, unknown>).swapCostEur;
    for (const dev of Object.values(merged.devices) as unknown as Array<Record<string, unknown>>) delete dev.priceEur;
    if (!["en", "it", "de"].includes(merged.lang)) merged.lang = "en";
    if (!["DE", "IT"].includes(merged.country)) merged.country = "DE";
    // Older exports have no scenario/promise: default them, never break import.
    if (!Array.isArray(merged.scenarioSelected)) merged.scenarioSelected = [];
    if (!Array.isArray(merged.planSelected)) merged.planSelected = [];
    if (!merged.compensationChoices || typeof merged.compensationChoices !== "object") merged.compensationChoices = {};
    if (!merged.cantDo || typeof merged.cantDo !== "object") merged.cantDo = {};
    if (!merged.contributions || typeof merged.contributions !== "object") merged.contributions = {};
    if (!merged.habits || typeof merged.habits !== "object") merged.habits = {};
    if (!Array.isArray(merged.freeCompensations)) merged.freeCompensations = [];
    // Train stepper N: absent/invalid in old saves = all trips (null).
    if (merged.trainTrips != null
      && (typeof merged.trainTrips !== "number" || !Number.isFinite(merged.trainTrips) || merged.trainTrips < 1)) {
      merged.trainTrips = null;
    }
    // Scenario-only legs never come from a scan; keep only well-formed ones.
    merged.inputs.extraLegs = Array.isArray(merged.inputs.extraLegs)
      ? merged.inputs.extraLegs.filter((l) => l && Number.isFinite(l.trips) && Number.isFinite(l.km)
        && ["flight", "train", "car", "bus"].includes(l.mode))
      : [];
    if (!Number.isFinite(merged.inputs.extraTransitPkm)) merged.inputs.extraTransitPkm = 0;
    const pr = merged.promise as { actions?: unknown; baselineTotal?: unknown; createdAt?: unknown; deadline?: unknown } | null;
    if (!pr || !Array.isArray(pr.actions) || !pr.baselineTotal
      || typeof pr.createdAt !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(pr.createdAt)
      || typeof pr.deadline !== "string") {
      merged.promise = null;
    } else {
      // Saved/imported promises from the old 31-Dec rule move to start + 12 months.
      merged.promise = merged.promise ? migratePromise(merged.promise) : null;
    }
    return deriveTouched(migrateDraft(merged));
  } catch { return null; }
}


interface CtxValue {
  state: AppState;
  lang: Lang;
  T: (k: string) => string;
  calc: ReturnType<typeof calculate>;
  benchmark: ReturnType<typeof referenceCalc>;
  refLabel: string;
  openQuality: string | null;
  setOpenQuality: (v: string | null) => void;
  openSections: Record<string, boolean>;
  setOpenSections: React.Dispatch<React.SetStateAction<Record<string, boolean>>>;
  register: Register;
  setRegister: (r: Register) => void;
  goTab: (t: Tab) => void;
  goCompensate: (a: CoachAction) => void;
  patch: (fn: (s: AppState) => AppState) => void;
  setInput: <K extends keyof Inputs>(key: K, value: Inputs[K]) => void;
  update: (next: AppState, save?: boolean) => void;
}
const Ctx = createContext<CtxValue | null>(null);

function tripleLine(lang: Lang, T: (k: string) => string, mine: Triple, benchmark: Triple, cat?: CategoryId) {
  const cell = (v: number, r: number, unit: string) => {
    const delta = r > 0 ? Math.round(((v - r) / r) * 100) : 0;
    const cls = delta > 5 ? "delta-up" : delta < -5 ? "delta-down" : "";
    const val = `${fmt(lang, v)} ${unit}`;
    const rv = `${fmt(lang, r)} ${unit}`;
    return (
      <span key={unit + val}>
        <b>{val}</b> <span className={cls}>{delta > 0 ? "+" : ""}{delta}%</span>
        <span className="muted"> ({T("ref")} {rv})</span>
      </span>
    );
  };
  const nm = (r: Register) => cat != null && (NOT_MODELLED[cat] ?? []).includes(r);
  const nmCell = (label: string) => <span><b>{label} — {T("notModelled")}</b></span>;
  return (
    <span className="triple-line">
      {T("yours")}: {nm("co2e") ? nmCell("kg CO₂e") : cell(mine.co2e, benchmark.co2e, "kg CO₂e")} · {nm("waste") ? nmCell(T("regWaste")) : cell(mine.waste, benchmark.waste, T("regWaste"))}
      <span className="muted"> {T("perYear")}</span>
    </span>
  );
};


/* ---------- field components ---------- */
function Field({ id, label, unit, step = 1, hint }: { id: keyof Inputs; label: string; unit: string; step?: number; hint?: string }) {
  const { state, T, openQuality, setOpenQuality, patch, setInput } = useContext(Ctx)!;
  const value = state.inputs[id] as number;
  const q = state.quality[id as string];
  const unknown = q === "unknown";
  return (
    <div className="field">
      <label htmlFor={`f-${id}`}>{label} <span className="unit">{unit}</span></label>
      <div className="stepper">
        <button type="button" className={`dots ${q && q !== "exact" ? "marked" : ""}`} aria-label="⋯"
          onClick={() => setOpenQuality(openQuality === id ? null : (id as string))}>⋯</button>
        <button type="button" aria-label="−" onClick={() => setInput(id, Math.max(0, +(value - step).toFixed(2)) as Inputs[typeof id])}>−</button>
        <input id={`f-${id}`} type="number" inputMode="decimal" value={value} style={unknown ? { opacity: 0.45 } : undefined}
          onChange={(e) => {
            const v = parseFloat(e.target.value);
            patch((s) => {
              (s.inputs as unknown as Record<string, number>)[id as string] = Number.isFinite(v) ? v : 0;
              s.touched[id as string] = true;
              if (s.quality[id as string] === "unknown") delete s.quality[id as string];
              return s;
            });
          }} />
        <button type="button" aria-label="+" onClick={() => setInput(id, +(value + step).toFixed(2) as Inputs[typeof id])}>+</button>
      </div>
      {hint && <div className="hint">{hint}</div>}
      {unknown && <div className="hint" role="status">⚠ {T("unknownFlag")}</div>}
      {openQuality === id && (
        <div className="quality-panel">
          {(["exact", "proposed", "range", "unknown"] as const).map((mode) => (
            <button key={mode} type="button" className={q === mode || (mode === "proposed" && !q) ? "on" : ""}
              onClick={() => patch((s) => {
                s.touched[id as string] = true;
                if (mode === "proposed") delete s.quality[id as string];
                else s.quality[id as string] = mode;
                return s;
              })}>
              {T(mode)}
            </button>
          ))}
          {q === "range" && (
            <span className="small">
              min <input type="number" style={{ width: 80 }} value={state.ranges[id as string]?.min ?? value}
                onChange={(e) => patch((s) => { s.ranges[id as string] = { min: parseFloat(e.target.value) || 0, max: s.ranges[id as string]?.max ?? value }; return s; })} />
              {" "}max <input type="number" style={{ width: 80 }} value={state.ranges[id as string]?.max ?? value}
                onChange={(e) => patch((s) => { s.ranges[id as string] = { min: s.ranges[id as string]?.min ?? value, max: parseFloat(e.target.value) || 0 }; return s; })} />
            </span>
          )}
        </div>
      )}
    </div>
  );
};

function Select({ id, label, options }: { id: keyof Inputs; label: string; options: Array<[string, string]> }) {
  const { state, setInput } = useContext(Ctx)!;
  return (
  <div className="field">
    <label htmlFor={`f-${id}`}>{label}</label>
    <div className="stepper">
      <select id={`f-${id}`} value={state.inputs[id] as string}
        onChange={(e) => setInput(id, e.target.value as Inputs[typeof id])}>
        {options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
      </select>
    </div>
  </div>
);
}


/* ---------- scan section icons (layout only; scan content untouched) ---------- */
const CAT_COLOR: Record<CategoryId, string> = {
  home: "#1b7a43", food: "#7fb069", mobility: "#2a9d8f", travel: "#e9c46a",
  waste: "#606c38", purchases: "#bc6c25", pets: "#9d4edd", devices: "#457b9d", work: "#888888",
};
const SECTION_ICON: Record<string, React.ReactNode> = {
  family: <><circle cx="9" cy="8" r="3.2"/><path d="M3.5 19c.6-3 2.8-4.5 5.5-4.5S13.9 16 14.5 19"/><circle cx="17" cy="9" r="2.6"/><path d="M16.5 14.6c2.3.2 3.8 1.6 4.2 4"/></>,
  home: <><path d="M4 11 12 4l8 7"/><path d="M6.5 9.5V20h11V9.5"/><path d="M10 20v-5h4v5"/></>,
  food: <><path d="M12 8c1-2.4 3-3.6 5-3.4-.2 2.2-1.6 4-4 4.2"/><path d="M12 9c-1.2-1.4-3.4-1.8-5-.6C5.2 9.8 5.4 13 7 16c1.2 2.4 2.6 4 4 4 1 0 1.2-.5 2-.5s1 .5 2 .5c1.4 0 2.8-1.6 4-4 1.6-3 1.8-6.2 0-7.6-1.6-1.2-3.8-.8-5 .6z"/></>,
  mobility: <><path d="M4 16l1.6-5.2A2 2 0 0 1 7.5 9.4h9a2 2 0 0 1 1.9 1.4L20 16"/><path d="M3.5 16h17v3.5h-2.6"/><path d="M3.5 19.5h2.6"/><circle cx="7.5" cy="18" r="1.8"/><circle cx="16.5" cy="18" r="1.8"/><path d="M9.3 18h5.4"/></>,
  travel: <><path d="M3 12.5 21 4l-5.5 16-3.4-6.4L6 15.5l-1.2 3.4-1.6-.4.9-3.2z"/><path d="M12.1 13.6 21 4"/></>,
  waste: <><path d="M5 7h14"/><path d="M9 7V4.5h6V7"/><path d="M6.5 7l1 13h9l1-13"/><path d="M10 11v5M14 11v5"/></>,
  devices: <><rect x="7" y="3" width="10" height="18" rx="2"/><path d="M11 17.8h2"/></>,
  purchases: <><path d="M5.5 8h13l-1.2 12H6.7z"/><path d="M9 10.5V6.5a3 3 0 0 1 6 0v4"/></>,
  pets: <><circle cx="6" cy="10" r="1.9"/><circle cx="10.2" cy="6.4" r="2"/><circle cx="14.6" cy="6.4" r="2"/><circle cx="18.4" cy="10.4" r="1.8"/><path d="M12.2 11.5c2.9 0 5.3 2.3 5.3 4.8 0 1.8-1.4 2.9-3.1 2.9-1 0-1.4-.4-2.2-.4s-1.2.4-2.2.4c-1.7 0-3.1-1.1-3.1-2.9 0-2.5 2.4-4.8 5.3-4.8z"/></>,
  work: <><rect x="3.5" y="8" width="17" height="11.5" rx="2"/><path d="M9 8V6a3 3 0 0 1 3-3 3 3 0 0 1 3 3v2"/><path d="M3.5 13h17"/></>,
};
function SectionIcon({ id, cat }: { id: string; cat?: CategoryId }) {
  const color = cat ? CAT_COLOR[cat] : "#1b7a43";
  return (
    <span className="sec-icon" style={{ background: `${color}22`, color }} aria-hidden="true">
      <svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor"
        strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">{SECTION_ICON[id]}</svg>
    </span>
  );
}

function Section({ id, title, cat, children }: { id: string; title: string; cat?: CategoryId; children: React.ReactNode }) {
  const ctx = useContext(Ctx)!;
  const { T, lang, calc, benchmark, refLabel, openSections, setOpenSections, state } = ctx;
  const touchedHere = sectionTouched(state, id as SectionId);
  const color = cat ? CAT_COLOR[cat] : "#1b7a43";
  return (
  <details className="section-card" data-section={id} data-touched={touchedHere ? "1" : "0"} open={!!openSections[id]}
    style={{ ["--sec" as string]: color }}
    onToggle={(e) => setOpenSections((o) => ({ ...o, [id]: (e.target as HTMLDetailsElement).open }))}>
    <summary>
      <div className="sec-head">
        <SectionIcon id={id} cat={cat} />
        <div className="sec-titles"><h3>{title}</h3>
          {cat && tripleLine(lang, T, calc.byCategory[cat], benchmark.byCategory[cat], cat)}
        </div>
        <span className={`sec-dot ${touchedHere ? "done" : ""}`} aria-hidden="true">{touchedHere ? "✓" : ""}</span>
        <span className="sec-chevron" aria-hidden="true">
          <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round"><path d="M6 9.5 12 15.5 18 9.5"/></svg>
        </span>
      </div>
      {cat && <div className="small muted sec-ref">{T("refContext")}: {refLabel}</div>}
    </summary>
    <div className="sec-body">{children}
      {!touchedHere && (
        <div className="row" style={{ marginTop: 10 }}>
          <button type="button" className="btn small ghost" data-confirm-section={id}
            onClick={() => ctx.patch((st) => { st.touched[id] = true; return st; })}>
            {T("confirmAsIs")}
          </button>
        </div>
      )}
    </div>
  </details>
);
}


/* ---------- "Why?" mini-lesson per category (read-only) ---------- */
function WhyHelper({ cat }: { cat: CategoryId }) {
  const { state, T, lang, calc, benchmark } = useContext(Ctx)!;
  const [open, setOpen] = useState(false);
  const i = state.inputs;
  const fill = (key: string, vals: Record<string, string | number>) =>
    Object.entries(vals).reduce((txt, [k, v]) => txt.replaceAll(`{${k}}`, String(v)), T(key));
  const n = (v: number, d = 0) => fmt(lang, v, d);
  const f3 = (v: number) => fmt(lang, v, 3);

  let numbers: React.ReactNode = null;
  if (cat === "home") {
    const grid = Math.max(0, i.electricityKwh - i.solarKwh);
    const gridFactor = i.greenTariff ? GREEN_TARIFF_FACTOR : GRID_FACTOR[state.country];
    numbers = <>
      <p>{fill("help_home_numbers", { grid: n(grid), gridFactor: f3(gridFactor), heat: n(i.heatingKwh), heatFactor: f3(HEAT_FACTOR[i.heatingFuel]), co2: n(calc.byCategory.home.co2e), solar: n(i.solarKwh) })}</p>
      {i.heatingFuel === "wood" && <p>{T("help_home_wood")}</p>}
    </>;
  } else if (cat === "food") {
    const f = foodFactors(state.country);
    const items: Array<[string, number, number]> = [
      ["beef", i.beefKgWeek * 52, f.beef], ["pork", i.porkKgWeek * 52, f.pork],
      ["poultry", i.poultryKgWeek * 52, f.poultry], ["cheese", i.cheeseKgWeek * 52, f.cheese],
      ["milk", i.milkLWeek * 52, f.milk], ["eggs", i.eggsWeek * 0.06 * 52, f.eggs],
      ["bread", i.breadKgWeek * 52, f.bread], ["legumes", i.legumesKgWeek * 52, f.legumes],
    ];
    const [itemKey, kg, factor] = items.sort((a, b) => b[1] * b[2] - a[1] * a[2])[0];
    numbers = <>
      <p>{fill("help_food_numbers", { item: T(itemKey), kg: n(kg), factor: n(factor, 2), co2: n(kg * factor), total: n(calc.byCategory.food.co2e) })}</p>
      <p>{T(state.country === "DE" ? "help_food_range_de" : "help_food_range_it")}</p>
    </>;
  } else if (cat === "mobility") {
    const pkm = i.transitTripKm * i.transitDaysYear * i.transitPeople;
    numbers = <p>{fill("help_mobility_numbers", {
      carKm: n(i.carKm), carFactor: f3(CAR_FACTOR[i.carFuel]), carCo2: n(i.carKm * CAR_FACTOR[i.carFuel]),
      pkm: n(pkm), transitFactor: f3(TRANSIT_FACTOR), transitCo2: n(pkm * TRANSIT_FACTOR),
    })}</p>;
  } else if (cat === "travel") {
    const pkm = travelPkm(i.tripsNational, i.travelPeople, i.kmNational)
      + travelPkm(i.tripsContinental, i.travelPeople, i.kmContinental)
      + travelPkm(i.tripsIntercontinental, i.travelPeople, i.kmIntercontinental);
    const hotelFactor = hotelFactorFor(state.country, i.hotelStars);
    numbers = <p>{fill("help_travel_numbers", {
      pkm: n(pkm), nights: n(i.hotelNights), hotelFactor: n(hotelFactor, 1),
      hotelCo2: n(i.hotelNights * hotelFactor), nonCo2: n(calc.flightNonCo2),
      total: n(calc.byCategory.travel.co2e),
    })}</p>;
  } else if (cat === "waste") {
    const streams: Array<[string, number, number]> = [
      ["streamResidual", i.bagsResidual, i.kgBagResidual], ["streamBio", i.bagsBio, i.kgBagBio],
      ["streamGlass", i.bagsGlass, i.kgBagGlass], ["streamPlastic", i.bagsPlastic, i.kgBagPlastic],
      ["streamPaper", i.bagsPaper, i.kgBagPaper], ["streamMetal", i.bagsMetal, i.kgBagMetal],
    ];
    const [streamKey, bags, kg] = streams.sort((a, b) => wasteBagKgYear(b[1], b[2]) - wasteBagKgYear(a[1], a[2]))[0];
    numbers = <p>{fill("help_waste_numbers", {
      stream: T(streamKey), bags: n(bags, 1), kg: n(kg, 1),
      yr: n(wasteBagKgYear(bags, kg)), total: n(calc.byCategory.waste.waste),
    })}</p>;
  } else if (cat === "devices") {
    const contributors = deviceContributors(state);
    const phone = contributors.find((c) => c.id === "phone");
    numbers = <>
      <p>{T("help_devices_numbers")}</p>
      <ul className="why-list">
        {contributors.slice(0, 3).map((c) => (
          <li key={c.id}>
            <b>{T("device_" + c.id)}</b>{c.count > 1 ? ` ×${c.count}` : ""}: {n(c.embodiedKg)} kg CO₂e
            {c.count > 1 ? ` ×${c.count}` : ""} ÷ {n(c.replaceYears)} {T("unitYears")} ={" "}
            <b>{n(c.co2e)} kg CO₂e{T("unitPerYear")}</b> · {n(c.waste, 1)} kg e-waste{T("unitPerYear")}
          </li>
        ))}
      </ul>
      <p>{fill("help_devices_total", {
        total: n(calc.byCategory.devices.co2e), waste: n(calc.byCategory.devices.waste, 1),
        ref: n(benchmark.byCategory.devices.co2e),
      })}</p>
      {phone && phone.replaceYears >= 5 && (
        <p>✓ {fill("help_devices_phone", { years: n(phone.replaceYears), co2: n(phone.co2e) })}</p>
      )}
    </>;
  } else if (cat === "purchases") {
    const replacements = deviceContributors(state)
      .reduce((acc, c) => acc + c.count / c.replaceYears, 0);
    const genericElectronics = Math.max(0, i.electronicsItems - replacements);
    numbers = <p>{fill("help_purchases_numbers", {
      total: n(calc.byCategory.purchases.waste),
      clothes: n(i.clothesItems * ITEM_KG.clothes),
      electronics: n(genericElectronics * ITEM_KG.electronics),
      furniture: n(i.furnitureItems * ITEM_KG.furniture),
      other: n(i.otherItems * ITEM_KG.other),
    })}</p>;
  } else if (cat === "pets") {
    numbers = <p>{fill("help_pets_numbers", {
      dogs: n(i.dogs), kgDog: n(i.petKgPerDogYear), cats: n(i.cats),
      kgCat: n(i.petKgPerCatYear), total: n(calc.byCategory.pets.waste),
    })}</p>;
  } else {
    numbers = <p>{fill("help_work_numbers", {
      carKm: n(i.workCarKm), carFactor: f3(CAR_FACTOR[i.carFuel]),
      flights: n(i.workFlights), co2: n(calc.work.co2e),
    })}</p>;
  }

  return (
    <div className="why">
      <button type="button" className="btn small ghost why-btn" aria-expanded={open}
        onClick={() => setOpen((o) => !o)}>
        {T("whyBtn")} {open ? "▾" : "▸"}
      </button>
      {open && (
        <div className="why-box">
          <p><b>{T("whyIdea")}.</b> {T(`help_${cat}_idea`)}</p>
          <div><b>{T("whyNumbers")}.</b>{numbers}</div>
          <p><b>{T("whyLevers")}.</b> {T(`help_${cat}_levers`)}</p>
        </div>
      )}
    </div>
  );
}

/* ---------- habit chips: tri-state, absent = not said ---------- */
function HabitChips({ section }: { section: CategoryId }) {
  const { state, T, patch } = useContext(Ctx)!;
  const habits = HABITS.filter((h) => h.section === section);
  if (!habits.length) return null;
  const answer = (id: string, v: "done" | "todo") => patch((st) => {
    st.habits = { ...(st.habits ?? {}) };
    if (st.habits[id] === v) delete st.habits[id]; else st.habits[id] = v;
    return pruneInvalidDraft(st);
  });
  return (
    <div style={{ borderTop: "1px dashed var(--line)", paddingTop: 8, marginTop: 8 }}>
      <b className="small">{T("habitsTitle")}</b>
      {habits.map((h) => (
        <div className="field" key={h.id}>
          <label>{T(`habit_${h.id}`)}</label>
          <div className="seg habit-seg">
            <button type="button" aria-pressed={state.habits?.[h.id] === "done"}
              className={state.habits?.[h.id] === "done" ? "on" : ""}
              onClick={() => answer(h.id, "done")}>✓ {T("alreadyDo")}</button>
            <button type="button" aria-pressed={state.habits?.[h.id] === "todo"}
              className={state.habits?.[h.id] === "todo" ? "on" : ""}
              onClick={() => answer(h.id, "todo")}>{T("notYet")}</button>
          </div>
        </div>
      ))}
    </div>
  );
}

/* ---------- action card: choosing happens ONLY in What if… ---------- */
function ActionCard({ a, rank, variant = "report", titleOverride }: {
  a: CoachAction; rank?: number; variant?: "report" | "whatif"; titleOverride?: string;
}) {
  const { state, T, lang, patch, goTab, goCompensate } = useContext(Ctx)!;
  const isComp = !!state.cantDo[a.id];
  const inScenario = state.scenarioSelected.includes(a.id) && !isComp;
  const chosen = state.promise
    ? state.promise.actions.some((x) => x.id === a.id)
    : state.planSelected.includes(a.id);
  const titleKey = a.id.startsWith("swap-") ? `swap_${a.id.slice(5)}` : `act_${a.id}`;
  const how = howSteps(lang, a.id, state.country);
  const title = titleOverride ?? (a.id === "hotel3" ? `Hotel ${String(a.derivation.stars)}★ → 3★` : T(titleKey));
  // Card marginal = leave-one-out: exactly how much the total moves when
  // this move is toggled in the current scenario (final-state recalculation).
  const scenarioIdsAll = scenarioActionIds(state);
  const marginal = inScenario ? leaveOneOutMarginal(state, scenarioIdsAll, a.id) : undefined;
  const marginalDiffers = marginal != null && scenarioIdsAll.length > 1 &&
    (Math.abs(marginal.co2e - a.effect.co2e) > 1 || Math.abs(marginal.waste - a.effect.waste) > 1);
  const fillT = (key: string, vals: Record<string, string>) =>
    Object.entries(vals).reduce((s, [k, v]) => s.replace(`{${k}}`, v), T(key));
  return (
    <div className={`action${chosen ? " chosen" : ""}${isComp ? " compensate" : ""}`}>
      <h4>{rank ? `${rank}. ` : ""}{title}{" "}
        <span className="chip" style={{ background: "var(--paper2)" }}>{T("effort" + a.effort[0].toUpperCase() + a.effort.slice(1))}</span>
        {chosen && <span className="chip role-reduce">{T("inPromise")}</span>}
        {isComp && <span className="chip role-compensate">{T("compensateIt")}</span>}
      </h4>
      {a.habitId && !state.habits?.[a.habitId] ? (
        <div>
          <p className="small"><b>{T("doYouAlready")}</b> {T(`habit_${a.habitId}`)}</p>
          <div className="row">
            <button className="btn small olive" onClick={() => patch((st) => {
              st.habits = { ...(st.habits ?? {}), [a.habitId!]: "done" };
              return pruneInvalidDraft(st);
            })}>✓ {T("alreadyDo")}</button>
            <button className="btn small ghost" onClick={() => patch((st) => {
              st.habits = { ...(st.habits ?? {}), [a.habitId!]: "todo" };
              return pruneInvalidDraft(st);
            })}>{T("notYet")}</button>
          </div>
          <p className="small muted">{T("updatesScan")}</p>
        </div>
      ) : (
      <>
      <div className="effect-chips">
        <span>{Math.abs(a.effect.co2e) > 1 ? `${a.effect.co2e < 0 ? "−" : "+"}${fmt(lang, Math.abs(a.effect.co2e))} kg CO₂e${T("perYear")}` : `CO₂e — ${T("notModelled")}`}</span>
        <span>{Math.abs(a.effect.waste) > 0.05 ? `${a.effect.waste < 0 ? "−" : "+"}${fmt(lang, Math.abs(a.effect.waste), Math.abs(a.effect.waste) < 10 ? 1 : 0)} ${T("regWaste")}${T("perYear")}` : `${T("regWaste")} — ${T("notModelled")}`}</span>
      </div>
      {a.id === "beef" && (
        <p className="small muted">
          {String(a.derivation.cut)} kg{T("unitPerWeek")} × 52 = {String(a.derivation.kgYear)} kg{T("unitPerYear")} × ({String(a.derivation.beefFactor)} − {String(a.derivation.legumeFactor)}) kg CO₂e/kg
          {" "}({state.country === "DE" ? "ifeu DE, range 11–30+" : "ADEME proxy"})
        </p>
      )}
      {(a.id === "flightTrain" || a.id.startsWith("swap-")) && (
        <p className="small muted">{fillT(a.id === "flightTrain" ? "trainDerivSame" : "trainDerivNearer", {
          trips: fmt(lang, Number(a.derivation.trips ?? 0)),
          people: fmt(lang, Number(a.derivation.people ?? 0)),
          srcKm: fmt(lang, Number(a.derivation.srcKm ?? 0)),
          km: fmt(lang, Number(a.derivation.km ?? 0)),
          perTrip: fmt(lang, Number(a.derivation.perTrip ?? 0)),
          total: fmt(lang, Math.abs(a.effect.co2e)),
        })}</p>
      )}
      {a.id.startsWith("swap-") && <p className="small muted">{T("swapNote")} ({String(a.derivation.km)} km)</p>}
      {a.id === "tgtg" && <p className="small muted">{T("tgtgNote")}</p>}
      {marginalDiffers && marginal && (
        <p className="info small" style={{ margin: "6px 0" }}>
          {Math.abs(marginal.co2e) <= 1 && Math.abs(marginal.waste) <= 1
            ? T("marginalZero")
            : fillT("marginalNote", {
                marginal: fmt(lang, Math.abs(marginal.co2e)),
                alone: fmt(lang, Math.abs(a.effect.co2e)),
              })}{Math.abs(marginal.waste) > 0.05 && <> · −{fmt(lang, Math.abs(marginal.waste))} {T("regWaste")}{T("perYear")}</>}
        </p>
      )}
      <b className="small">{T("howTo")}</b>
      <ul>{how.map((h, idx) => <li key={idx}>{h}</li>)}</ul>
      <p className="small">{T("helpsYou")}: <a href={a.enabler.url} target="_blank" rel="noreferrer">{a.enabler.name} ↗</a></p>
      {variant === "report" ? (
        <div className="row">
          <button className="btn small ghost" onClick={() => goTab("whatif")}>{T("tryInWhatif")}</button>
        </div>
      ) : (
        <>
          <div className="row" style={{ alignItems: "center" }}>
            <button className={`btn small ${inScenario ? "" : "olive"}`} aria-pressed={inScenario}
              onClick={() => patch((s) => toggleTry(s, a.id))}>
              {inScenario ? T("removeScenario") : T("tryScenario")}
            </button>
            <button className="btn small ghost" aria-pressed={isComp}
              style={{ fontSize: 13, padding: "4px 10px" }}
              onClick={() => goCompensate(a)}>
              {isComp ? `${T("compensateIt")} ✓ →` : T("cantCompensate")}
            </button>
          </div>
          {isComp && (
            <button type="button" className="info info-link" style={{ marginBottom: 0 }}
              onClick={() => goCompensate(a)}>
              🤝 {T("compensateMarked")} →
            </button>
          )}
        </>
      )}
      </>
      )}
    </div>
  );
};

const catActions = (state: AppState, cat: CategoryId) =>
  buildActions(state).filter((a) => a.category === cat)
    .sort((a, b) => Math.abs(b.effect.co2e) + Math.abs(b.effect.waste) - (Math.abs(a.effect.co2e) + Math.abs(a.effect.waste)));

const isTrainVariant = (a: CoachAction) => a.id === "flightTrain" || a.id.startsWith("swap-");
/** One "Travel by train" card: same-destination and nearer-destination are
 *  variants of the same move, exclusive choice, never two lookalike cards. */
function TrainCard({ actions, variant }: { actions: CoachAction[]; variant: "report" | "whatif" }) {
  const { T, lang, patch } = useContext(Ctx)!;
  const same = actions.filter((a) => a.id === "flightTrain");
  const nearer = actions.filter((a) => a.id.startsWith("swap-"));
  if (!same.length && !nearer.length) return null;
  const head = (same[0] ?? nearer[0]).derivation;
  const maxTrips = Math.floor(Number(head.maxTrips ?? 1));
  const trips = Math.round(Number(head.trips ?? maxTrips));
  return (
    <div className="action train-card">
      <h4>🚆 {T("trainCardTitle")}</h4>
      <p className="small muted">{T("trainPickOne")}</p>
      {variant === "whatif" && maxTrips > 1 && (
        <div className="field">
          <label>{T("trainTripsQ")}</label>
          <div className="stepper">
            <button type="button" aria-label="−" aria-disabled={trips <= 1}
              style={trips <= 1 ? { opacity: 0.35 } : undefined}
              onClick={() => { if (trips > 1) patch((st) => setTrainTrips(st, trips - 1)); }}>−</button>
            <input type="number" inputMode="numeric" aria-label={T("trainTripsQ")} value={trips}
              onChange={(e) => {
                const v = parseInt(e.target.value, 10);
                if (Number.isFinite(v)) patch((st) => setTrainTrips(st, v));
              }} />
            <button type="button" aria-label="+" aria-disabled={trips >= maxTrips}
              style={trips >= maxTrips ? { opacity: 0.35 } : undefined}
              onClick={() => { if (trips < maxTrips) patch((st) => setTrainTrips(st, trips + 1)); }}>+</button>
          </div>
          <div className="hint">{T("trainTripsOf").replace("{max}", fmt(lang, maxTrips))}</div>
        </div>
      )}
      <p className="small muted">{T("trainOrderNote")}</p>
      {same.map((a) => <ActionCard key={a.id} a={a} variant={variant} titleOverride={T("trainSame")} />)}
      {nearer.map((a) => <ActionCard key={a.id} a={a} variant={variant} titleOverride={`${T("trainNearer")} — ${T(`swap_${a.id.slice(5)}`)}`} />)}
    </div>
  );
}
const stateOf = (mine: Triple, benchmark: Triple, cat?: CategoryId) => {
  const regs: Register[] = ["co2e", "waste"];
  const ratios = regs
    .filter((r) => !(cat && (NOT_MODELLED[cat] ?? []).includes(r)))
    .map((r) => (benchmark[r] > 0 ? mine[r] / benchmark[r] : 1));
  const worst = Math.max(...ratios, 0);
  return worst > 1.15 ? "over" : worst < 0.9 ? "good" : "in";
};



/* ---------- absolute totals: now -> scenario/promise, saving, reference ---------- */
function AbsSummary({ now, next, reference, nowLabel, nextLabel }: {
  now: Triple; next: Triple; reference: Triple; nowLabel: string; nextLabel: string;
}) {
  const { T, lang } = useContext(Ctx)!;
  const rows: Register[] = ["co2e", "waste"];
  const val = (r: Register, v: number) => `${fmt(lang, v)} ${r === "co2e" ? "kg CO₂e" : T("regWaste")}`;
  return (
    <div className="abs-summary" data-testid="dual-summary">
      {rows.map((r) => {
        const saving = now[r] - next[r];
        const pct = now[r] > 0 ? Math.round((saving / now[r]) * 100) : 0;
        return (
          <div key={r} className="abs-row">
            <span>{nowLabel} <b>{val(r, now[r])}</b> → {nextLabel} <b>{val(r, next[r])}</b>
              <span className="muted"> · {T("seriesRef")} {val(r, reference[r])}{T("perYear")}</span></span>
            <b className={saving > 0 ? "delta-down" : saving < 0 ? "delta-up" : "muted"}>
              {T("youSave")} {val(r, saving)}{T("perYear")} ({saving >= 0 ? "−" : "+"}{Math.abs(pct)}%)
            </b>
          </div>
        );
      })}
    </div>
  );
}

/* ---------- comparison chart: Results / What if… / Promise ---------- */
const CAT_TITLE: Record<CategoryId, string> = {
  home: "secHome", food: "secFood", mobility: "secMobility", travel: "secTravel",
  waste: "secWaste", purchases: "secPurchases", pets: "secPets", devices: "secDevices", work: "secWork",
};
export interface UiSeries extends ChartSeries { label: string; color: string }

function ComparisonChart({ series, onTapCategory, focusId, vsFirstLabel }: {
  series: UiSeries[]; onTapCategory?: (c: CategoryId) => void;
  focusId?: string; vsFirstLabel?: string;
}) {
  const { T, lang, register, setRegister, state } = useContext(Ctx)!;
  const refIn = referenceInputs(state.country, state.inputs.people, state.level);
  const fillRef = (key: string, vals: Record<string, string>) =>
    Object.entries(vals).reduce((s, [k, v]) => s.replace(`{${k}}`, v), T(key));
  const rows = buildChartRows(series, register, "ref", focusId);
  const [compCat, setCompCat] = useState<CategoryId | null>(null);
  const comp = absoluteStacked(series, register);
  const regUnit = (register === "co2e" ? "kg CO₂e" : "kg") + T("perYear");
  const fmtVal = (v: number) => `${fmt(lang, v)} kg`;
  const deltaTxt = (d: number | null) => (d == null ? "" : `${d > 0 ? "+" : ""}${Math.round(d)}%`);
  const deltaCls = (d: number | null) => (d == null ? "muted" : d > 5 ? "delta-up" : d < -5 ? "delta-down" : "muted");
  return (
    <div className="chart">
      <div className="seg" role="group" aria-label={T("chartTitle")}>
        {([["co2e", "regCo2"], ["waste", "regWaste"]] as Array<[Register, string]>).map(([r, k]) => (
          <button key={r} className={register === r ? "on" : ""} aria-pressed={register === r}
            onClick={() => setRegister(r)}>{T(k)}</button>
        ))}
      </div>
      <div className="legend">
        {series.map((x) => (
          <span key={x.id}><i style={{ background: x.color }} />{x.label}: {fmtVal(x.total[register])}</span>
        ))}
      </div>
      {rows.map((row) => (
        <div key={row.category} className={`chart-cat${row.touched ? " touched" : ""}`}
          onClick={onTapCategory ? () => onTapCategory(row.category) : undefined}
          role={onTapCategory ? "button" : undefined} tabIndex={onTapCategory ? 0 : undefined}
          onKeyDown={onTapCategory ? (e) => { if (e.key === "Enter") onTapCategory(row.category); } : undefined}>
          <div className="chart-cat-head">
            <b>{T(CAT_TITLE[row.category])}</b>
            <span className="chart-delta">
              {series.length > 2 && row.touched && row.modelled && (
                <span className={deltaCls(row.deltaSecondVsFirstPct)}>
                  {(() => {
                    const first = series[0]; const second = focusId ? series.find((x) => x.id === focusId) : series[1];
                    const d = (second ? row.values[second.id] : 0) - row.values[first.id];
                    return `${d < 0 ? "−" : "+"}${fmtVal(Math.abs(d))}`;
                  })()}{" "}
                  ({deltaTxt(row.deltaSecondVsFirstPct)}) {vsFirstLabel ?? T("vsNow")}{" · "}
                </span>
              )}
              <span className={deltaCls(series.length > 2 ? row.deltaSecondVsRefPct : row.deltaVsRefPct)}>
                {deltaTxt(series.length > 2 ? row.deltaSecondVsRefPct : row.deltaVsRefPct)} {T("vsRef")}
              </span>
            </span>
          </div>
          {!row.modelled ? (
            <p className="small muted" style={{ margin: "2px 0" }}>{T("notModelled")}</p>
          ) : series.map((x) => (
            <div className="chart-row" key={x.id}>
              <span className="who">{x.label}</span>
              <div className="chart-track">
                <div className="chart-fill" style={{ width: `${row.widths[x.id]}%`, background: x.color }} />
              </div>
              <span className="chart-val">{fmtVal(row.values[x.id])}</span>
            </div>
          ))}
        </div>
      ))}
      <div className="composition">
        <b className="small">{T("totalByCategory")} ({regUnit})</b>
        {comp.map((c) => {
          const meta = series.find((x) => x.id === c.seriesId)!;
          return (
            <div className="comp-row abs" key={c.seriesId}>
              <span className="who">{meta.label}</span>
              <div className="comp-track">
                <div className="comp-bar" style={{ width: `${c.barWidthPct}%` }}>
                  {c.segments.map((sh) => (
                    <div key={sh.category} className="comp-seg" role="button" tabIndex={0}
                      title={`${T(CAT_TITLE[sh.category])} ${fmtVal(sh.value)}${T("perYear")} (${Math.round(sh.sharePct)}%)`}
                      onClick={() => setCompCat(sh.category)}
                      onKeyDown={(e) => { if (e.key === "Enter") setCompCat(sh.category); }}
                      style={{ width: `${sh.widthPct}%`, background: CAT_COLOR[sh.category], cursor: "pointer" }} />
                  ))}
                </div>
              </div>
              <span className="chart-val">{fmtVal(c.total)}</span>
            </div>
          );
        })}
        {compCat && (
          <p className="small" style={{ margin: "6px 0 0" }}>
            <b>{T(CAT_TITLE[compCat])}</b>: {comp.map((c) => {
              const meta = series.find((x) => x.id === c.seriesId)!;
              const seg = c.segments.find((x) => x.category === compCat);
              return `${meta.label} ${seg ? `${fmtVal(seg.value)} (${Math.round(seg.sharePct)}%)` : T("notModelled")}`;
            }).join(" · ")}{T("perYear")}
          </p>
        )}
        {comp[0] && comp[0].excluded.length > 0 && (
          <p className="small muted" style={{ margin: "6px 0 0" }}>
            {comp[0].excluded.map((c) => T(CAT_TITLE[c])).join(", ")}: {T("excludedNotModelled")}.
          </p>
        )}
        <div className="comp-legend">
          {(Object.keys(CAT_COLOR) as CategoryId[]).filter((c) => c !== "work" && !(comp[0]?.excluded.includes(c))).map((c) => (
            <span key={c}><i style={{ background: CAT_COLOR[c] }} />{T(CAT_TITLE[c])}</span>
          ))}
        </div>
      </div>
      {onTapCategory && <p className="small muted">{T("chartTapHint")}</p>}
      <details className="small" style={{ marginTop: 8 }}>
        <summary>{T("refWhatTitle")}</summary>
        <p className="muted" style={{ margin: "6px 0 0" }}>
          {fillRef("refWhatBody", {
            people: String(refIn.people),
            elec: fmt(lang, refIn.electricityKwh),
            heat: fmt(lang, refIn.heatingKwh),
            carKm: fmt(lang, refIn.carKm),
            trips: fmt(lang, refIn.tripsNational + refIn.tripsContinental + refIn.tripsIntercontinental),
            nights: fmt(lang, refIn.hotelNights),
          })}
        </p>
      </details>
    </div>
  );
}

/** Compact absolute stacked bars that stay fixed while scrolling What if… */
function StickyScenarioChart({ series }: { series: UiSeries[] }) {
  const { T, lang, register, setRegister } = useContext(Ctx)!;
  const [open, setOpen] = useState(true);
  const comp = absoluteStacked(series, register);
  const fmtVal = (v: number) => `${fmt(lang, v)} kg`;
  return (
    <div className="sticky-chart" data-testid="sticky-chart">
      <div className="sticky-chart-head">
        <b className="small">{T("totalByCategory")} ({register === "co2e" ? "kg CO₂e" : "kg"}{T("perYear")})</b>
        <div className="seg">
          {([["co2e", "regCo2"], ["waste", "regWaste"]] as Array<[Register, string]>).map(([r, k]) => (
            <button key={r} className={register === r ? "on" : ""} aria-pressed={register === r}
              onClick={() => setRegister(r)}>{T(k)}</button>
          ))}
          <button aria-expanded={open} onClick={() => setOpen((o) => !o)}>{open ? "▾" : "▸"}</button>
        </div>
      </div>
      <p className="small" style={{ margin: "2px 0 6px" }} data-testid="sticky-dual">
        {series.map((x) => `${x.label} ${fmt(lang, x.total.co2e)} kg CO₂e · ${fmt(lang, x.total.waste)} ${T("regWaste")}`).join("  →  ")}{T("perYear")}
      </p>
      {open && comp.map((c) => {
        const meta = series.find((x) => x.id === c.seriesId)!;
        return (
          <div className="comp-row abs" key={c.seriesId}>
            <span className="who">{meta.label}</span>
            <div className="comp-track">
              <div className="comp-bar" style={{ width: `${c.barWidthPct}%` }}>
                {c.segments.map((sh) => (
                  <div key={sh.category} className="comp-seg"
                    title={`${T(CAT_TITLE[sh.category])} ${fmtVal(sh.value)}${T("perYear")}`}
                    style={{ width: `${sh.widthPct}%`, background: CAT_COLOR[sh.category] }} />
                ))}
              </div>
            </div>
            <span className="chart-val">{fmtVal(c.total)}</span>
          </div>
        );
      })}
      {open && comp[0] && comp[0].excluded.length > 0 && (
        <p className="small muted" style={{ margin: "4px 0 0" }}>
          {comp[0].excluded.map((c) => T(CAT_TITLE[c])).join(", ")}: {T("excludedNotModelled")}.
        </p>
      )}
    </div>
  );
}


/** Waste & plastic chart with the same dignity as CO2e: absolute waste bars
 *  (Now / Scenario-or-Promise / Reference, by category) plus the plastic
 *  coverage bar — produced from your bags, funded collection hatched,
 *  uncovered residue solid. Funding improves coverage/residue; the kilos
 *  you generate never shrink because of a payment. */
function WastePlasticChart({ series, plasticProducedKg, plasticFundedKg }: {
  series: UiSeries[]; plasticProducedKg: number; plasticFundedKg: number;
}) {
  const { T, lang } = useContext(Ctx)!;
  const comp = absoluteStacked(series, "waste");
  const cov = plasticCoverage(plasticProducedKg, plasticFundedKg);
  const scale = Math.max(1, cov.producedKg, cov.fundedKg);
  const fmtVal = (v: number) => `${fmt(lang, v)} kg`;
  return (
    <div data-testid="waste-chart">
      <b className="small">{T("wasteChartTitle")} ({T("regWaste")}{T("perYear")})</b>
      {comp.map((c) => {
        const meta = series.find((x) => x.id === c.seriesId)!;
        return (
          <div className="comp-row abs" key={c.seriesId}>
            <span className="who">{meta.label}</span>
            <div className="comp-track">
              <div className="comp-bar" style={{ width: `${c.barWidthPct}%` }}>
                {c.segments.map((sh) => (
                  <div key={sh.category} className="comp-seg"
                    title={`${T(CAT_TITLE[sh.category])} ${fmtVal(sh.value)}${T("perYear")}`}
                    style={{ width: `${sh.widthPct}%`, background: CAT_COLOR[sh.category] }} />
                ))}
              </div>
            </div>
            <span className="chart-val">{fmtVal(c.total)}</span>
          </div>
        );
      })}
      <div className="comp-row abs" data-testid="plastic-coverage-bar">
        <span className="who">{T("plasticBarLabel")}</span>
        <div className="comp-track">
          <div className="comp-bar" style={{ width: `${(Math.max(cov.producedKg, cov.fundedKg) / scale) * 100}%` }}>
            {cov.uncoveredKg > 0 && (
              <div className="comp-seg residual"
                title={`${T("plasticProducedLabel")}: ${fmtVal(cov.producedKg)}${T("perYear")}`}
                style={{ width: `${(cov.uncoveredKg / Math.max(1, cov.producedKg, cov.fundedKg)) * 100}%` }} />
            )}
            {cov.fundedKg > 0 && (
              <div className="comp-seg hatched"
                title={`${T("plasticFundedLabel")}: ${fmtVal(cov.fundedKg)}${T("perYear")}`}
                style={{ width: `${(cov.fundedKg / Math.max(1, cov.producedKg, cov.fundedKg)) * 100}%` }} />
            )}
          </div>
        </div>
        <span className="chart-val">{fmtVal(cov.uncoveredKg)}</span>
      </div>
      <p className="small residual-caption" data-testid="plastic-coverage-caption">
        <b>{T("plasticCoverageLabel")
          .replace("{produced}", fmt(lang, cov.producedKg))
          .replace("{funded}", fmt(lang, cov.fundedKg))
          .replace("{pct}", fmt(lang, Math.round(cov.coveragePct)))
          .replace("{residue}", fmt(lang, cov.uncoveredKg))}</b>
        {cov.excessKg > 0 && <> · {T("plasticExcess").replace("{kg}", fmt(lang, cov.excessKg))}</>}
        <br /><span className="muted">{T("plasticCoverageNote")}</span>
      </p>
    </div>
  );
}

/** Other levers header chart: Now / With scenario / Reference plus the
 *  residual-after-compensation bar. The hatched part is the compensated
 *  portion of the scenario (contributions account); the footprint and the
 *  scenario bar themselves never shrink because of a payment. CO2e only:
 *  plastic and trees live in separate registers and never enter this bar. */
function LeversChart({ series, compensatedKg, plasticProducedKg, plasticFundedKg }: {
  series: UiSeries[]; compensatedKg: number;
  plasticProducedKg: number; plasticFundedKg: number;
}) {
  const { T, lang } = useContext(Ctx)!;
  const [open, setOpen] = useState(true);
  const comp = absoluteStacked(series, "co2e");
  const scenario = comp.find((c) => c.seriesId === "scenario");
  const residual = compensationResidual(scenario?.total ?? 0, compensatedKg);
  const max = Math.max(1, ...comp.map((c) => c.total));
  const fmtVal = (v: number) => `${fmt(lang, v)} kg`;
  const fill = (key: string, kg: number) => T(key).replace("{kg}", fmt(lang, kg));
  return (
    <div className="sticky-chart" data-testid="levers-chart">
      <div className="sticky-chart-head">
        <b className="small">{T("totalByCategory")} (kg CO₂e{T("perYear")})</b>
        <button aria-expanded={open} onClick={() => setOpen((o) => !o)}>{open ? "▾" : "▸"}</button>
      </div>
      {open && comp.map((c) => {
        const meta = series.find((x) => x.id === c.seriesId)!;
        return (
          <div className="comp-row abs" key={c.seriesId}>
            <span className="who">{meta.label}</span>
            <div className="comp-track">
              <div className="comp-bar" style={{ width: `${c.barWidthPct}%` }}>
                {c.segments.map((sh) => (
                  <div key={sh.category} className="comp-seg"
                    title={`${T(CAT_TITLE[sh.category])} ${fmtVal(sh.value)}${T("perYear")}`}
                    style={{ width: `${sh.widthPct}%`, background: CAT_COLOR[sh.category] }} />
                ))}
              </div>
            </div>
            <span className="chart-val">{fmtVal(c.total)}</span>
          </div>
        );
      })}
      {open && (
        <>
          <div className="comp-row abs" data-testid="residual-bar">
            <span className="who" title={T("seriesResidual")}>{T("seriesResidualShort")}</span>
            <div className="comp-track">
              <div className="comp-bar" style={{ width: `${(residual.scenarioKg / max) * 100}%` }}>
                {residual.scenarioKg > 0 && (
                  <>
                    <div className="comp-seg residual"
                      title={`${T("seriesResidual")}: ${fmtVal(residual.residualKg)}${T("perYear")}`}
                      style={{ width: `${(residual.residualKg / residual.scenarioKg) * 100}%` }} />
                    <div className="comp-seg hatched"
                      title={fill("compensatedLabel", residual.appliedKg)}
                      style={{ width: `${(residual.appliedKg / residual.scenarioKg) * 100}%` }} />
                  </>
                )}
              </div>
            </div>
            <span className="chart-val">{fmtVal(residual.residualKg)}</span>
          </div>
          <p className="small residual-caption">
            <b>{T("seriesResidual")}:</b> {fill("compensatedLabel", residual.compensatedKg)}
            {residual.excessKg > 0 && <> · {fill("residualExcess", residual.excessKg)}</>}
            <br /><span className="muted">{T("residualChartNote")}</span>
          </p>
          <WastePlasticChart series={series}
            plasticProducedKg={plasticProducedKg} plasticFundedKg={plasticFundedKg} />
        </>
      )}
    </div>
  );
}

export default function ImpactApp() {
  const [state, setState] = useState<AppState>(() => defaultState());
  const [tab, setTab] = useState<Tab>("scan");
  const [saveStatus, setSaveStatus] = useState<"idle" | "saved" | "restored" | "deleted" | "corrupt">("idle");
  const [savedAt, setSavedAt] = useState<string>("");
  const [confirm, setConfirm] = useState<null | "import" | "delete">(null);
  const [pendingImport, setPendingImport] = useState<AppState | null>(null);
  const [openQuality, setOpenQuality] = useState<string | null>(null);
  const [openSections, setOpenSections] = useState<Record<string, boolean>>({ family: true, home: true });
  const [period, setPeriod] = useState<"year" | "month">("year");
  const [scope, setScope] = useState<"household" | "person">("household");
  const [preset, setPreset] = useState<"DE" | "IT" | "custom">("DE");
  const [register, setRegister] = useState<Register>("co2e");
  const [openCat, setOpenCat] = useState<CategoryId | null>(null);
  const [commitNote, setCommitNote] = useState<number | null>(null);
  const [compKg, setCompKg] = useState<number | null>(null);
  const [compSource, setCompSource] = useState<string>("residual");
  const [compPlasticKg, setCompPlasticKg] = useState<number | null>(null);
  const [compTrees, setCompTrees] = useState(50);
  const [compFocus, setCompFocus] = useState<{ actionId: string; kgCo2e: number; kgWaste: number } | null>(null);
  // Immediate feedback for every compensation add/update/remove: the tap
  // must visibly do something in the viewport (bug 2026-12-29: card and
  // chart looked unchanged, "user experience ZERO").
  const [compFeedback, setCompFeedback] = useState<null | {
    kind: "added" | "updated" | "removed";
    providerId: string; providerName: string;
    register: "co2e" | "waste" | "plastic" | "trees";
    quantity: number; prevQuantity: number | null; source: string;
    residualKey?: string;
  }>(null);
  const suppressSave = useRef(true);
  const fileRef = useRef<HTMLInputElement>(null);

  const lang = state.lang;
  const T = (k: string) => t(lang, k);

  /* eslint-disable react-hooks/set-state-in-effect -- restore device-saved state after hydration */
  useEffect(() => {
    try {
      const step = new URLSearchParams(window.location.search).get("step");
      if (step && (STEPS as string[]).includes(step)) setTab(step as Step);
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const restored = sanitise(JSON.parse(raw));
        if (restored) {
          setState(restored); setSaveStatus("restored");
          // Persist migrations (e.g. promise deadline -> start + 12 months).
          try {
            const payload = { schema: 1, savedAt: new Date().toISOString(), data: restored };
            if (JSON.stringify(payload.data) !== JSON.stringify(JSON.parse(raw).data)) {
              localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
            }
          } catch { /* storage unavailable */ }
        }
        else { localStorage.removeItem(STORAGE_KEY); setSaveStatus("corrupt"); }
      }
    } catch { setSaveStatus("corrupt"); }
  }, []);
  /* eslint-enable react-hooks/set-state-in-effect */

  const update = (next: AppState, save = true) => {
    setState(next);
    if (save) {
      suppressSave.current = false;
      try {
        const payload = { schema: 1, savedAt: new Date().toISOString(), data: next };
        localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
        setSavedAt(new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }));
        setSaveStatus("saved");
      } catch { /* storage unavailable */ }
    }
  };
  const patch = (fn: (s: AppState) => AppState) => update(fn(JSON.parse(JSON.stringify(state)) as AppState));
  const setInput = <K extends keyof Inputs>(key: K, value: Inputs[K]) =>
    patch((s) => {
      s.inputs[key] = value; s.touched[key as string] = true;
      return pruneInvalidDraft(s);
    });

  const calc = useMemo(() => calculate(state.country, state.inputs, state.devices), [state]);
  const benchmark = useMemo(
    () => referenceCalc(state.country, state.inputs.people, state.level),
    [state.country, state.inputs.people, state.level],
  );
  const place = placeForPostcode(state.country, state.inputs.postcode, lang);
  const placeLabel = place?.city
    ? `${place.city}${state.inputs.postcode ? ` (${state.inputs.postcode})` : ""}`
    : place?.region ?? state.country;
  const refLabel = `${T("householdOf")} ${state.inputs.people} · ${T("level" + state.level[0].toUpperCase() + state.level.slice(1))} · ${placeLabel} (${T("refProfile")})`;

  /* ---------- render ---------- */
  const i = state.inputs;
  const top = topMoves(state, benchmark.total);
  const allActions = [...buildActions(state)].sort(
    (a, b) => actionScore(b, benchmark.total) - actionScore(a, benchmark.total));
  const divisor = scope === "person" ? Math.max(1, i.people) : 1;
  const periodFactor = period === "month" ? 1 / 12 : 1;

  const exportData = () => {
    const blob = new Blob([JSON.stringify({ schema: 1, savedAt: new Date().toISOString(), data: state }, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `lighter-dati-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  /* ----- scenario (simulation) & promise (commitment): scan never touched ----- */
  const today = new Date().toISOString().slice(0, 10);
  const scenarioIds = scenarioActionIds(state);
  const scenarioByCat = simulatedByCategory(state, calc.byCategory, scenarioIds);
  const scenarioSums = planSums(state, scenarioIds);
  const scenarioTotal: Triple = {
    co2e: Math.max(0, calc.total.co2e + scenarioSums.co2e),
    waste: Math.max(0, calc.total.waste + scenarioSums.waste),
  };
  // Promise numbers ALWAYS recalculated from the current scan + committed
  // moves (promiseView, same engine as the scenario). The frozen baseline
  // is dated history only — never a silent calculation base.
  const pView = promiseView(state);
  const draftIds = pView.ids;
  const draftByCat = pView.byCategory;
  const draftSums = pView.sums;
  const promiseMarginals = marginalEffects(state, draftIds);
  const promise = state.promise;
  const declarePromise = () => {
    const marginals = marginalEffects(state, draftIds);
    const acts = buildActions(state).filter((a) => draftIds.includes(a.id));
    if (!acts.length && !includedCompensationLines(state).length) return;
    patch((s) => {
      s.promise = createPromise(
        today,
        acts.map((a) => snapshotFor(a, marginals.get(a.id) ?? a.effect)),
        calc.total, calc.byCategory,
        toPromiseCompensations(includedCompensationLines(s)),
      );
      s.planSelected = [];
      return s;
    });
    goTab("checkpoints");
  };
  const summary = draftSummary(state);
  const compLines = compensationLines(state);
  const includedComp = includedCompensationLines(state);
  const freeCompLines = freeCompensationLines(state);
  const compTotals = compensationTotals(includedComp);
  const compPresets = compensationPresets(
    calc.total.co2e, Math.max(0, calc.total.co2e + draftSums.co2e), calc.byCategory.travel.co2e);
  const compAmount = compKg ?? compPresets[0].kg;
  const plasticStreamKg = plasticStreamKgYear(state.inputs);
  const plasticAmount = compPlasticKg ?? Math.round(plasticStreamKg);
  const promiseEmpty = !promise && draftIds.length === 0 && includedComp.length === 0;
  const compQtyLabel = (register: string, qty: number) =>
    register === "trees" ? `${fmt(lang, qty)} ${T("compSource_trees").toLowerCase()}`
      : register === "plastic" || register === "waste"
        ? `${fmt(lang, qty)} kg ${T("compSource_plastic").toLowerCase()}`
        : `${fmt(lang, qty)} kg CO₂e`;
  const compCostLabel = (costEur: number | null, costUsd: number | null) =>
    costEur != null ? `${fmtEur(lang, costEur)} (${T("estimate")})`
      : costUsd != null ? `${fmt(lang, costUsd, 2)} $ (${T("estimate")})` : T("priceOnSite");
  /** Add/update a free compensation with immediate visible feedback. */
  const addCompWithFeedback = (
    pr: (typeof COMP_PROVIDERS)[number], quantity: number,
  ) => {
    const register = pr.register === "waste" ? "plastic" : pr.register;
    const prev = freeCompensationFor(state, pr.id);
    const source = pr.register === "co2e" ? compSource : pr.register;
    patch((st) => addFreeCompensation(st,
      { register, providerId: pr.id, quantity, source }, today));
    setCompFeedback({
      kind: prev ? "updated" : "added", providerId: pr.id, providerName: pr.name,
      register, quantity, prevQuantity: prev ? prev.kg : null, source,
    });
  };
  const removeCompWithFeedback = (line: (typeof freeCompLines)[number]) => {
    if (!line.freeId) return;
    patch((st) => removeFreeCompensation(st, line.freeId!, today));
    setCompFeedback({
      kind: "removed", providerId: line.providerId, providerName: line.providerName,
      register: line.register, quantity: line.kg, prevQuantity: line.kg,
      source: line.source ?? "custom",
    });
  };
  const undoCompFeedback = () => {
    if (!compFeedback) return;
    const fb = compFeedback;
    if (fb.residualKey) {
      patch((st) => setCompensationChoice(st, fb.residualKey!, fb.providerId,
        fb.kind === "removed", today));
    } else if (fb.kind === "added") {
      const line = freeCompensationFor(state, fb.providerId);
      if (line?.freeId) patch((st) => removeFreeCompensation(st, line.freeId!, today));
    } else {
      patch((st) => addFreeCompensation(st, {
        register: fb.register === "waste" ? "plastic" : fb.register,
        providerId: fb.providerId,
        quantity: fb.prevQuantity ?? fb.quantity, source: fb.source,
      }, today));
    }
    setCompFeedback(null);
  };
  const scenarioCommitted = draftIds.length > 0 &&
    JSON.stringify([...draftIds].sort()) === JSON.stringify([...scenarioIds].sort()) &&
    Math.abs(draftSums.co2e - scenarioSums.co2e) < 0.5 &&
    Math.abs(draftSums.waste - scenarioSums.waste) < 0.5;
  const doCommit = () => {
    setCommitNote(scenarioIds.length);
    patch((st) => commitScenario(st, today));
    goTab("levers");
  };
  const contributionsKg = (promise?.compensations ?? toPromiseCompensations(includedComp))
    .filter((c) => c.register === "co2e").reduce((a, c) => a + c.kg, 0);
  const excessRatio = Object.fromEntries(
    (Object.keys(calc.byCategory) as CategoryId[]).map((c) => [c, Math.max(
      calc.byCategory[c].co2e / Math.max(1, benchmark.byCategory[c].co2e),
      calc.byCategory[c].waste / Math.max(1, benchmark.byCategory[c].waste),
    )]),
  ) as Partial<Record<CategoryId, number>>;
  const chosenActs = state.promise
    ? allActions.filter((a) => state.promise!.actions.some((x) => x.id === a.id))
    : allActions.filter((a) => draftIds.includes(a.id));
  const nextCp = nextCheckpoint(state, today);
  const goTab = (tb: Tab) => { setCompFocus(null); setTab(tb); window.scrollTo(0, 0); };
  /** "Compensate it" goes straight to the lever: mark (never unmark here),
   *  prefill the exact residual, land on Other levers → Compensate. */
  const goCompensate = (a: CoachAction) => {
    const next = markCompensate(state, a, today);
    const focus = compensationFocus(next, a.id);
    if (focus.kgCo2e > 0) { setCompKg(Math.round(focus.kgCo2e)); setCompSource("custom"); }
    setCompFocus(focus);
    update(next);
    setTab("levers");
  };
  useEffect(() => {
    if (tab !== "levers" || !compFocus) return;
    const id = window.setTimeout(() => {
      document.getElementById("levers-compensa")
        ?.scrollIntoView({ behavior: "smooth", block: "start" });
    }, 60);
    return () => window.clearTimeout(id);
  }, [tab, compFocus]);
  useEffect(() => {
    document.querySelector(".stepbar button.on")
      ?.scrollIntoView({ block: "nearest", inline: "center", behavior: "smooth" });
  }, [tab]);
  const promiseTargetNow = promise ? promiseTarget(promise) : null;
  const promiseVerdictNow = promise ? promiseVerdict(promise, calc.total, today) : null;
  const promiseQuarters = promise ? checkinDates(promise) : [];
  const actionTitle = (id: string) => T(id.startsWith("swap-") ? `swap_${id.slice(5)}` : `act_${id}`);


  /* ----- Other levers: complete visible list, grouped by role/category ----- */
  const allServices = servicesFor(state.country);
  const leverCategories: CategoryId[] = ["home", "food", "mobility", "travel", "waste", "purchases", "devices"];
  // Visible cards: reduce + advice services + every compensation provider
  // (Ecologi counts three times: avoidance / removals / trees registers).
  const leverCardCount =
    allServices.filter((sv) => sv.role !== "compensate").length + COMP_PROVIDERS.length;
  const serviceCard = (sv: ServiceDef) => {
    const linked = sv.role === "reduce" && chosenActs.some((a) => a.category === sv.category);
    const excess = (excessRatio[sv.category] ?? 0) > 1.15;
    return (
      <div className={`svc-card${linked ? " linked" : ""}`} key={sv.id} data-lever={sv.id}>
        <h3><a href={sv.url} target="_blank" rel="noreferrer">{sv.name} ↗</a></h3>
        <p>{T(`svc_${sv.id}_desc`)}</p>
        <p className="small muted"><b>{T("servicesForLabel")}:</b> {T(`svc_${sv.id}_for`)}</p>
        <div className="svc-meta">
          <span className={`chip role-${sv.role}`}>{T("kind" + sv.role[0].toUpperCase() + sv.role.slice(1))}</span>
          <span className="chip" style={{ background: "var(--paper2)", color: "var(--ink)" }}>{T(CAT_TITLE[sv.category])}</span>
          {linked && <span className="chip role-reduce">✓ {T("linkedChosen")}</span>}
          {excess && <span className="chip role-compensate">{T("excessCategory")}</span>}
          {sv.costKey && <span className="small"><b>{T(sv.costKey)}</b></span>}
        </div>
      </div>
    );
  };
  const providerCard = (pr: (typeof COMP_PROVIDERS)[number]) => {
    const quantity = pr.register === "co2e" ? compAmount
      : pr.register === "plastic" ? plasticAmount : compTrees;
    const unitPrice = pr.register === "co2e"
      ? (pr.eurPerKg == null ? T("priceOnSite") : `${fmt(lang, pr.eurPerKg * 1000, 2)} €/t`)
      : pr.register === "plastic"
        ? (pr.usdPerLb != null ? `${fmt(lang, pr.usdPerLb, 2)} $/lb` : T("priceOnSite"))
        : (pr.eurPerKg == null
          ? (pr.id === "treedom" ? T("priceSpeciesProject") : T("priceOnSite"))
          : `${fmt(lang, pr.eurPerKg, 2)} €`);
    const est = pr.eurPerKg != null
      ? `${fmtEur(lang, quantity * pr.eurPerKg)} (${T("estimate")})`
      : pr.usdPerLb != null
        ? `${fmt(lang, quantity * 2.20462 * pr.usdPerLb, 2)} $ (${T("estimate")})`
        : T("priceOnSite");
    const added = freeCompensationFor(state, pr.id);
    const qtyChanged = !!added && Math.abs(added.kg - quantity) > 0.001;
    return (
      <div className={`svc-card${added ? " added" : ""}`} key={pr.id} data-lever={pr.id}
        data-comp-added={added ? "1" : undefined}>
        <h3><a href={pr.url} target="_blank" rel="noreferrer">{pr.name} ↗</a></h3>
        <p>{T("compDesc_" + pr.id)}</p>
        <div className="svc-meta">
          <span className="chip role-compensate">{T("kindCompensate")}</span>
          <span className="chip" style={{ background: "var(--paper2)", color: "var(--ink)" }}>
            {pr.register === "co2e" ? T("compRegisterCo2")
              : pr.register === "plastic" ? T("compRegisterPlastic") : T("compRegisterTrees")}
          </span>
        </div>
        <p className="small">
          {T("unitPriceLabel")}: <b>{unitPrice}</b> · {T("compVerifiedOn")} {pr.verified}
          {pr.minNote && <> · {T("compMinimum")}: {T(pr.minNote)}</>}
          <br />{T("compNote_" + pr.id)}
        </p>
        {pr.id === "oceancleanup" ? (
          <p className="small muted">{T("donationOnly")}</p>
        ) : (
          <>
            <p>{T("estCostLabel")}: <b>{est}</b></p>
            {added && (
              <p className="comp-added-badge" role="status" data-testid={`comp-added-${pr.id}`}>
                {T("compInPromise")
                  .replace("{qty}", compQtyLabel(added.register, added.kg))
                  .replace("{provider}", pr.name)}
                {" · "}{compCostLabel(added.costEur, added.costUsd)}
              </p>
            )}
            {qtyChanged && added && (
              <p className="small warn">{T("compQtyChanged")
                .replace("{qty}", compQtyLabel(added.register, added.kg))}</p>
            )}
            <div className="row" style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              {!added && (
                <button className="btn small" disabled={quantity <= 0}
                  onClick={() => addCompWithFeedback(pr, quantity)}>
                  {T("compAddToPromise")}
                </button>
              )}
              {added && qtyChanged && (
                <button className="btn small" disabled={quantity <= 0}
                  onClick={() => addCompWithFeedback(pr, quantity)}>
                  {T("compUpdateQty").replace("{qty}", compQtyLabel(pr.register, quantity))}
                </button>
              )}
              {added && (
                <button className="btn small ghost" aria-pressed="true"
                  onClick={() => removeCompWithFeedback(added)}>
                  {T("compRemoveFromPromise")}
                </button>
              )}
            </div>
          </>
        )}
      </div>
    );
  };

  const appCtx: CtxValue = {
    state, lang, T, calc, benchmark, refLabel, openQuality, setOpenQuality,
    openSections, setOpenSections, register, setRegister, goTab, goCompensate,
    patch, setInput, update,
  };
  return (
    <Ctx.Provider value={appCtx}>
    <div className="app-wrap">
      <header className="topbar-in" style={{ padding: "6px 0" }}>
        <Link className="logo" href="/"><LogoMark />{APP_NAME}</Link>
        <div style={{ marginLeft: "auto", display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
          <InstallButton lang={lang} />
          <LangSwitch lang={lang} setLang={(l) => patch((s) => { s.lang = l; return s; })} />
        </div>
      </header>

      <div className="savebar" role="status">
        <span className="status">
          {saveStatus === "saved" && `✓ ${T("saveSaved")}${savedAt ? ` · ${savedAt}` : ""}`}
          {saveStatus === "restored" && `✓ ${T("saveRestored")}`}
          {saveStatus === "idle" && T("saveAuto")}
          {saveStatus === "deleted" && T("deleteBtn") + " ✓"}
          {saveStatus === "corrupt" && "⚠ " + T("saveAuto")}
        </span>
        <span className="muted small">{T("saveNote")}</span>
        <span style={{ marginLeft: "auto", display: "flex", gap: 8, flexWrap: "wrap" }}>
          <button className="btn small ghost" onClick={exportData}>{T("exportBtn")}</button>
          <button className="btn small ghost" onClick={() => fileRef.current?.click()}>{T("importBtn")}</button>
          <button className="btn small ghost" onClick={() => setConfirm("delete")}>{T("deleteBtn")}</button>
        </span>
        <input ref={fileRef} type="file" accept="application/json" hidden
          onChange={async (e) => {
            const file = e.target.files?.[0];
            if (!file) return;
            const parsed = sanitise(JSON.parse(await file.text()));
            if (parsed) { setPendingImport(parsed); setConfirm("import"); }
          }} />
        {confirm && (
          <span className="warn" style={{ width: "100%" }}>
            {confirm === "import" ? T("confirmImport") : T("confirmDelete")}{" "}
            <button className="btn small" onClick={() => {
              if (confirm === "import" && pendingImport) update(pendingImport);
              if (confirm === "delete") {
                localStorage.removeItem(STORAGE_KEY);
                suppressSave.current = true;
                setState({ ...defaultState(), lang });
                setSaveStatus("deleted");
              }
              setConfirm(null); setPendingImport(null);
            }}>{T("confirm")}</button>{" "}
            <button className="btn small ghost" onClick={() => setConfirm(null)}>{T("cancel")}</button>
          </span>
        )}
      </div>

      <nav className="tabs stepbar" aria-label="Lighter">
        {STEPS.map((tb, idx) => (
          <button key={tb} className={tab === tb ? "on" : ""} aria-current={tab === tb ? "step" : undefined}
            onClick={() => goTab(tb)}>
            <span className="step-num">{idx + 1}</span> {T("tab" + tb[0].toUpperCase() + tb.slice(1))}
          </button>
        ))}
        <button className={tab === "sources" ? "on secondary" : "secondary"} onClick={() => goTab("sources")}>
          {T("tabSources")}
        </button>
      </nav>

      {tab === "scan" && (
        <>
          <div className="seg" style={{ margin: "10px 0" }}>
            {(["DE", "IT", "custom"] as const).map((p) => (
              <button key={p} className={preset === p ? "on" : ""} onClick={() => {
                setPreset(p);
                if (p !== "custom") {
                  update({ ...defaultState(), lang, country: p, inputs: presetInputs(p) });
                }
              }}>
                {p === "DE" ? T("presetDE") : p === "IT" ? T("presetIT") : T("presetCustom")}
              </button>
            ))}
          </div>
          <p className="muted" style={{ lineHeight: 1.6 }}>{T("scanIntro")}</p>
          {(() => {
            const ids = SECTION_IDS;
            const done = touchedCount(state);
            return (
              <div className="scan-progress" aria-label={`${done}/${ids.length}`}>
                <div className="scan-progress-track"><div style={{ width: `${(done / ids.length) * 100}%` }} /></div>
                <span className="small muted">{done}/{ids.length} {T("scanProgress")}</span>
              </div>
            );
          })()}

          <Section id="family" title={T("secFamily")}>
            <div className="field">
              <label>{T("country")}</label>
              <div className="stepper">
                <select value={state.country} onChange={(e) => patch((s) => { s.country = e.target.value as Country; s.inputs.postcode = ""; s.touched.country = true; return s; })}>
                  <option value="DE">Deutschland</option><option value="IT">Italia</option>
                </select>
              </div>
            </div>
            <div className="field">
              <label>{T("postcode")}</label>
              <div className="stepper">
                <input value={i.postcode} maxLength={5} inputMode="numeric" style={{ width: 110 }}
                  onChange={(e) => setInput("postcode", e.target.value.replace(/\D/g, "").slice(0, 5))} />
              </div>
              <div className="hint">{T("postcodeHelp")}{place ? ` → ${placeLabel}` : ""}</div>
            </div>
            <Field id="people" label={T("people")} unit="" />
            <div className="field">
              <label>{T("level")}</label>
              <div className="seg">
                {(["essential", "medium", "comfort", "luxus"] as Level[]).map((l) => (
                  <button key={l} className={state.level === l ? "on" : ""}
                    onClick={() => patch((s) => { s.level = l; s.touched.level = true; return s; })}>
                    {T("level" + l[0].toUpperCase() + l.slice(1))}
                  </button>
                ))}
              </div>
              <div className="hint">{T("refContext")}: {refLabel}</div>
            </div>
          </Section>

          <Section id="home" title={T("secHome")} cat="home">
            <Field id="electricityKwh" label={T("electricity")} unit={`kWh${T("unitPerYear")}`} step={100}
              hint={`${T("elecHelp")} (${fmt(lang, i.people * 900 + 800)} kWh)`} />
            <div className="row" style={{ display: "flex", gap: 10, margin: "6px 0" }}>
              <button className="btn small ghost" onClick={() => setInput("electricityKwh", i.people * 900 + 800)}>{T("useValue")}</button>
            </div>
            <Field id="solarKwh" label={T("solar")} unit={`kWh${T("unitPerYear")}`} step={100} />
            <div className="field">
              <label>{T("greenTariff")}</label>
              <div className="seg">
                <button className={!i.greenTariff ? "on" : ""} onClick={() => setInput("greenTariff", false)}>{T("no")}</button>
                <button className={i.greenTariff ? "on" : ""} onClick={() => setInput("greenTariff", true)}>✓ {T("yes")}</button>
              </div>
              <div className="hint">{T("greenTariffHelp")}</div>
            </div>
            <Select id="heatingFuel" label={T("heatingFuel")} options={[
              ["gas", T("fuelGas")], ["oil", T("fuelOil")], ["heatpump", T("fuelHeatpump")],
              ["district", T("fuelDistrict")], ["wood", T("fuelWood")],
            ]} />
            <Field id="heatingKwh" label={T("heating")} unit={`kWh${T("unitPerYear")}`} step={500} />
            <div className="field">
              <label>{T("secondHomeGate")}</label>
              <div className="seg">
                <button className={!i.hasSecondHome ? "on" : ""} aria-pressed={!i.hasSecondHome}
                  onClick={() => setInput("hasSecondHome", false)}>{T("no")}</button>
                <button className={i.hasSecondHome ? "on" : ""} aria-pressed={i.hasSecondHome}
                  onClick={() => setInput("hasSecondHome", true)}>✓ {T("yes")}</button>
              </div>
              <div className="hint">{T("secondHomeHelp")}</div>
            </div>
            {i.hasSecondHome && (
              <Field id="secondHomeKwh" label={T("secondHomeKwh")} unit={`kWh${T("unitPerYear")}`} step={100} />
            )}
            <Field id="indoorTempC" label={T("indoorTemp")} unit="°C" step={0.5} />
            <Field id="standbyCount" label={T("standbyCount")} unit="" />
            <Field id="standbyWattsEach" label={T("standbyEach")} unit="W" step={0.5} />
            <p className="info">= <b>{fmt(lang, i.standbyCount * i.standbyWattsEach)} W</b> · {T("standbyDerived")}</p>
            <Field id="washCyclesWeek" label={T("washCycles")} unit={T("unitPerWeek")} />
            <Field id="washTempC" label={T("washTemp")} unit="°C" step={10} />
            <Field id="oldBulbs" label={T("oldBulbs")} unit="" />
            <HabitChips section="home" />
          </Section>

          <Section id="food" title={T("secFood")} cat="food">
            <p className="muted">{T("foodIntro")}</p>
            <Field id="beefKgWeek" label={T("beef")} unit={`kg${T("unitPerWeek")}`} step={0.1} />
            <Field id="porkKgWeek" label={T("pork")} unit={`kg${T("unitPerWeek")}`} step={0.1} />
            <Field id="poultryKgWeek" label={T("poultry")} unit={`kg${T("unitPerWeek")}`} step={0.1} />
            <Field id="cheeseKgWeek" label={T("cheese")} unit={`kg${T("unitPerWeek")}`} step={0.1} />
            <Field id="milkLWeek" label={T("milk")} unit={`L${T("unitPerWeek")}`} step={0.5} />
            <Field id="eggsWeek" label={T("eggs")} unit={T("unitPerWeek")} />
            <Field id="breadKgWeek" label={T("bread")} unit={`kg${T("unitPerWeek")}`} step={0.5} />
            <Field id="legumesKgWeek" label={T("legumes")} unit={`kg${T("unitPerWeek")}`} step={0.1} />
            <Field id="foodWasteKgWeek" label={T("foodWaste")} unit={`kg${T("unitPerWeek")}`} step={0.5} />
            <HabitChips section="food" />
          </Section>

          <Section id="mobility" title={T("secMobility")} cat="mobility">
            <div className="field">
              <label>{T("carsCount")}</label>
              <div className="seg">
                {([[0, T("cars0")], [1, T("cars1")], [2, T("cars2")]] as const).map(([v, label]) => (
                  <button key={v} type="button" aria-pressed={(i.carsCount ?? 1) === v}
                    className={(i.carsCount ?? 1) === v ? "on" : ""}
                    onClick={() => setInput("carsCount", v)}>{label}</button>
                ))}
              </div>
            </div>
            {(i.carsCount ?? 1) === 0 ? (
              <>
                <p className="info">✓ {T("alreadyCar")}</p>
                <Field id="rentalCarKm" label={T("rentalCarKm")} unit={`km${T("unitPerYear")}`} step={100} />
              </>
            ) : (
              <>
                <Select id="carFuel" label={T("carFuel")} options={[
                  ["petrol", T("fuelPetrol")], ["diesel", T("fuelDiesel")], ["hybrid", T("fuelHybrid")], ["electric", T("fuelElectric")],
                ]} />
                <Field id="carKm" label={T("carKm")} unit={`km${T("unitPerYear")}`} step={500} />
                {(i.carsCount ?? 1) >= 2 && (
                  <Field id="secondCarKm" label={T("secondCarKm")} unit={`km${T("unitPerYear")}`} step={500} />
                )}
                <Field id="carShareThresholdKm" label={T("carShareThreshold")} unit={`km${T("unitPerYear")}`} step={500} />
              </>
            )}
            <h4>{T("transitTitle")}</h4>
            <Field id="transitTripKm" label={T("transitTrip")} unit="km" step={2} />
            <Field id="transitDaysYear" label={T("transitDays")} unit="" step={5} />
            <Field id="transitPeople" label={T("transitPeople")} unit="" />
            <p className="info">= <b>{fmt(lang, i.transitTripKm * i.transitDaysYear * i.transitPeople)}</b> {T("transitDerived")}</p>
          </Section>

          <Section id="travel" title={T("secTravel")} cat="travel">
            <p className="muted">{T("travelIntro")}</p>
            <Field id="travelPeople" label={T("travelPeople")} unit="" />
            {([
              ["tripsNational", "modeNational", "kmNational", "tripsNational"],
              ["tripsContinental", "modeContinental", "kmContinental", "tripsContinental"],
              ["tripsIntercontinental", "modeIntercontinental", "kmIntercontinental", "tripsInter"],
            ] as const).map(([trips, mode, km, labelKey]) => (
              <div key={trips} style={{ borderTop: "1px dashed var(--line)", paddingTop: 8 }}>
                <Field id={trips} label={T(labelKey)} unit={T("unitPerYear")} step={0.5} />
                <Select id={mode} label={T("mode")} options={[
                  ["flight", T("modeFlight")], ["train", T("modeTrain")], ["car", T("modeCar")], ["bus", T("modeBus")],
                ]} />
                <Field id={km} label={T("kmAssumption")} unit="km" step={100} />
                <p className="small muted">= {fmt(lang, (i[trips] as number) * i.travelPeople * (i[km] as number))} {T("passengerKmYear")}</p>
              </div>
            ))}
            <Field id="hotelNights" label={T("hotelNights")} unit="" />
            <p className="small muted">{T("hotelStarsNote")}</p>
          </Section>

          <Section id="waste" title={T("secWaste")} cat="waste">
            <p className="muted">{T("wasteIntro")}</p>
            {([
              ["bagsResidual", "kgBagResidual", "streamResidual"],
              ["bagsBio", "kgBagBio", "streamBio"],
              ["bagsGlass", "kgBagGlass", "streamGlass"],
              ["bagsPlastic", "kgBagPlastic", "streamPlastic"],
              ["bagsPaper", "kgBagPaper", "streamPaper"],
              ["bagsMetal", "kgBagMetal", "streamMetal"],
            ] as const).map(([bags, kg, labelKey]) => (
              <div key={bags}>
                <Field id={bags} label={`${T(labelKey)} — ${T("bagsWeek")}`} unit="" step={0.25} />
                <Field id={kg} label={`${T(labelKey)} — ${T("kgBag")}`} unit="kg" step={0.5} />
                <p className="small muted">= {fmt(lang, (i[bags] as number) * (i[kg] as number) * 52)} kg{T("unitPerYear")}</p>
              </div>
            ))}
            <HabitChips section="waste" />
          </Section>

          <Section id="devices" title={T("secDevices")} cat="devices">
            <p className="muted">{T("devicesIntro")}</p>
            <div className="device-chips">
              {DEVICES.map((d) => (
                <button key={d.id} aria-pressed={!!state.devices[d.id]?.owned}
                  className={state.devices[d.id]?.owned ? "on" : ""}
                  onClick={() => patch((s) => { s.devices[d.id].owned = !s.devices[d.id].owned; s.touched.devices = true; return s; })}>
                  {T("device_" + d.id)}
                </button>
              ))}
            </div>
            {DEVICES.filter((d) => state.devices[d.id]?.owned).map((d) => {
              const s = state.devices[d.id];
              const setDev = (key: "count" | "ageYears" | "replaceYears", v: number) =>
                patch((st) => { st.devices[d.id][key] = Math.max(0, v); st.touched.devices = true; return st; });
              return (
                <div key={d.id} style={{ borderTop: "1px dashed var(--line)", padding: "10px 0" }}>
                  <b>{T("device_" + d.id)}</b>{" "}
                  <span className="small muted">
                    {d.embodiedKg} kg CO₂e{d.embodiedRange ? ` (${d.embodiedRange})` : ""} ÷ {s.replaceYears} {T("unitYears")}
                    = {fmt(lang, (d.embodiedKg * s.count) / Math.max(1, s.replaceYears))} kg CO₂e{T("unitPerYear")} ·{" "}
                    {fmt(lang, (d.weightKg * s.count) / Math.max(1, s.replaceYears), 1)} {T("eWaste")}{T("unitPerYear")}
                  </span>
                  {([["count", T("devCount")], ["ageYears", T("devAge")], ["replaceYears", T("devReplace")]] as const).map(([key, label]) => (
                    <div className="field" key={key}>
                      <label>{label}</label>
                      <div className="stepper">
                        <button type="button" onClick={() => setDev(key, s[key] - 1)}>−</button>
                        <input type="number" value={s[key]} onChange={(e) => setDev(key, parseFloat(e.target.value) || 0)} />
                        <button type="button" onClick={() => setDev(key, s[key] + 1)}>+</button>
                      </div>
                    </div>
                  ))}
                </div>
              );
            })}
          </Section>

          <Section id="purchases" title={T("secPurchases")} cat="purchases">
            <p className="muted">{T("purchasesIntro")}</p>
            <Field id="clothesItems" label={T("clothes")} unit={T("unitPerYear")} step={5} hint={T("clothesHint")} />
            <Field id="electronicsItems" label={T("electronics")} unit={T("unitPerYear")} hint={T("electronicsHint")} />
            <Field id="furnitureItems" label={T("furniture")} unit={T("unitPerYear")} hint={T("furnitureHint")} />
            <Field id="otherItems" label={T("otherGoods")} unit={T("unitPerYear")} step={5} hint={T("otherHint")} />
            <p className="info">= <b>{fmt(lang, calc.byCategory.purchases.waste)} kg</b>{T("unitPerYear")} · {T("futureKgNote")}</p>
            <HabitChips section="purchases" />
          </Section>

          <Section id="pets" title={T("secPets")} cat="pets">
            <p className="muted">{T("petsIntro")}</p>
            <Field id="dogs" label={T("dogs")} unit="" />
            <Field id="cats" label={T("cats")} unit="" />
            {(i.dogs > 0 || i.cats > 0) ? (
              <>
                {i.dogs > 0 && <Field id="petKgPerDogYear" label={T("petKgDog")} unit={`kg${T("unitPerYear")}`} step={5} />}
                {i.cats > 0 && <Field id="petKgPerCatYear" label={T("petKgCat")} unit={`kg${T("unitPerYear")}`} step={5} />}
                <p className="info">= <b>{fmt(lang, calc.byCategory.pets.waste)} kg</b> · {T("petsDerived")}</p>
              </>
            ) : <p className="info">✓ {T("petsNone")}</p>}
          </Section>

          <Section id="work" title={T("secWork")} cat="work">
            <p className="muted">{T("workIntro")}</p>
            <Field id="workCarKm" label={T("workCarKm")} unit={`km${T("unitPerYear")}`} step={500} />
            <Field id="workFlights" label={T("workFlights")} unit={T("unitPerYear")} />
          </Section>

          <div className="card">
            <h3 style={{ marginTop: 0 }}>★ {T("autonomy")}</h3>
            <p className="muted">{T("autonomyNote")}</p>
            <p>
              {i.solarKwh > 0 && <span className="chip role-reduce">☀ {T("solarChip")} {fmt(lang, i.solarKwh)} kWh</span>}{" "}
              {i.greenTariff && <span className="chip role-reduce">{T("greenTariffChip")}</span>}{" "}
            </p>
          </div>

          {HABITS.filter((h) => !state.habits?.[h.id]).length > 0 && (
            <p className="info">💡 {HABITS.filter((h) => !state.habits?.[h.id]).length} {T("habitsInvite")}</p>
          )}
          <button className="btn" onClick={() => { goTab("report"); window.scrollTo(0, 0); }}>{T("seeResults")}</button>
        </>
      )}

      {tab === "report" && (
        <>
          <div style={{ display: "flex", gap: 12, flexWrap: "wrap", margin: "10px 0" }}>
            <div className="seg">
              <button className={period === "month" ? "on" : ""} onClick={() => setPeriod("month")}>{T("perMonth")}</button>
              <button className={period === "year" ? "on" : ""} onClick={() => setPeriod("year")}>{T("perYearLabel")}</button>
            </div>
            <div className="seg">
              <button className={scope === "household" ? "on" : ""} onClick={() => setScope("household")}>{T("household")}</button>
              <button className={scope === "person" ? "on" : ""} onClick={() => setScope("person")}>{T("perPerson")}</button>
            </div>
          </div>
          <p className="small muted">{T("episodicNote")}</p>

          <div className="card">
            <h2 className="serif" style={{ marginTop: 0 }}>{T("chartTitle")}</h2>
            <p className="muted small">{refLabel}</p>
            <ComparisonChart
              series={[
                { id: "you", label: T("seriesYou"), color: "#2f9e44", byCategory: calc.byCategory, total: calc.total },
                { id: "ref", label: T("seriesRef"), color: "#9aa79b", byCategory: benchmark.byCategory, total: benchmark.total },
              ]}
              onTapCategory={(c) => {
                setOpenCat(c);
                document.getElementById(`cat-${c}`)?.scrollIntoView({ behavior: "smooth", block: "start" });
              }}
            />
            <WastePlasticChart series={[
              { id: "you", label: T("seriesNow"), color: "#2f9e44", byCategory: calc.byCategory, total: calc.total },
              { id: "ref", label: T("seriesRef"), color: "#9aa79b", byCategory: benchmark.byCategory, total: benchmark.total },
            ]} plasticProducedKg={plasticStreamKg} plasticFundedKg={compTotals.plasticKg} />
          </div>

          <div className="card">
            <h2 className="serif" style={{ marginTop: 0 }}>{T("resultsTitle")}</h2>
            <p className="muted">{refLabel}</p>
            <div className="grid3">
              {([
                [T("tripleCo2"), calc.total.co2e, benchmark.total.co2e],
                [T("tripleWaste"), calc.total.waste, benchmark.total.waste],
              ] as Array<[string, number, number]>).map(([label, v, r]) => {
                const shown = (v * periodFactor) / divisor;
                const refShown = (r * periodFactor) / divisor;
                const delta = r > 0 ? Math.round(((v - r) / r) * 100) : 0;
                return (
                  <div key={label}>
                    <div className="muted small">{label}</div>
                    <div className="big-num">{`${fmt(lang, shown)} kg`}</div>
                    <div className={delta > 5 ? "delta-up" : delta < -5 ? "delta-down" : "muted"}>
                      {delta > 0 ? "+" : ""}{delta}% · {T("ref")} {`${fmt(lang, refShown)} kg`}
                    </div>
                    <div className="bars">
                      <div className="bar-row"><span>{T("yours")}</span>
                        <div className="bar-track"><div className="bar-fill" style={{ width: `${Math.min(100, (v / Math.max(v, r)) * 100)}%`, background: delta > 15 ? "var(--red)" : delta < -10 ? "var(--green)" : "var(--ochre)" }} /></div>
                        <span>{fmt(lang, v / divisor)}</span></div>
                      <div className="bar-row"><span>{T("ref")}</span>
                        <div className="bar-track"><div className="bar-fill" style={{ width: `${Math.min(100, (r / Math.max(v, r)) * 100)}%`, background: "var(--muted)" }} /></div>
                        <span>{fmt(lang, r / divisor)}</span></div>
                    </div>
                  </div>
                );
              })}
            </div>
            <p className="small muted">
              CO₂ {fmt(lang, calc.co2Only)} kg {T("co2Of")} {fmt(lang, calc.total.co2e)} kg CO₂e
              {calc.flightNonCo2 > 0 && ` · ${T("flightNonCo2")} ≈ ${fmt(lang, calc.flightNonCo2)} kg ${T("shownSeparately")}`} ·{" "}
              {fmt(lang, calc.bagsWasteKg)} {T("bagsToday")} + {fmt(lang, calc.futureWasteKg)} {T("futureWaste")}
            </p>
            <div className="scale">
              <span className="pin" style={{ left: `${Math.min(96, Math.max(4, (calc.total.co2e / Math.max(1, benchmark.total.co2e)) * 50))}%` }}>{T("yours")}</span>
            </div>
            <div className="scale-labels"><span>{T("levelEssential")}</span><span>{T("levelMedium")}</span><span>{T("levelComfort")}</span><span>{T("levelLuxus")}</span></div>
            {anchorsFor(state.country, i.postcode).map((a) => <p key={a} className="small muted">⚓ {T(a)}</p>)}
          </div>

          {(Object.keys(calc.byCategory) as CategoryId[])
            .filter((c) => c !== "work")
            .sort((a, b) => {
              const score = (c: CategoryId) => Math.max(
                ...(["eur", "co2e", "waste"] as Register[])
                  .filter((r) => !(NOT_MODELLED[c] ?? []).includes(r))
                  .map((r) => (benchmark.byCategory[c][r] > 0
                    ? calc.byCategory[c][r] / benchmark.byCategory[c][r] : 1)));
              return score(b) - score(a);
            })
            .map((cat, idx) => {
              const st = stateOf(calc.byCategory[cat], benchmark.byCategory[cat], cat);
              const titleKey = CAT_TITLE[cat];
              return (
                <details key={cat} id={`cat-${cat}`} className="section-card"
                  open={openCat ? openCat === cat : idx < 3 && st === "over"}
                  onToggle={(e) => { if ((e.target as HTMLDetailsElement).open) setOpenCat(cat); }}>
                  <summary>
                    <div className="sec-head">
                      <h3>{st === "over" ? `${idx + 1}. ` : ""}{T(titleKey)}</h3>
                      <span className={`chip ${st === "over" ? "badge-over" : st === "good" ? "badge-good" : "badge-in"}`}>
                        {st === "over" ? T("tooMuch") : st === "good" ? T("bravo") : T("inLine")}
                      </span>
                      {tripleLine(lang, T, calc.byCategory[cat], benchmark.byCategory[cat], cat)}
                    </div>
                    <div className="small muted">{T("refContext")}: {refLabel}</div>
                  </summary>
                  <div className="sec-body">
                    {alreadyDone(state).filter((d) =>
                      (d.startsWith("habit:") && HABITS.find((h) => h.id === d.slice(6))?.section === cat) ||
                      (cat === "travel" && ["hotel3", "noHotel", "alreadyTrain"].includes(d)) ||
                      (cat === "food" && d === "beef0") || (cat === "mobility" && d === "car0") ||
                      (cat === "home" && ["thermo20", "wash30done", "ledDone", "standbyDone"].includes(d)) ||
                      (cat === "devices" && d === "phone5")).map((d) => (
                      <p key={d} className="info">✓ {d.startsWith("habit:") ? `${T("alreadyDoneShort")}: ${T(`habit_${d.slice(6)}`)}` : T(ALREADY_DONE_KEYS[d] ?? d)}</p>
                    ))}
                    <WhyHelper cat={cat} />
                    <h4>🌱 {T("coachReduce")}</h4>
                    {(() => {
                      const acts = catActions(state, cat);
                      const train = acts.filter(isTrainVariant);
                      const rest = acts.filter((a) => !isTrainVariant(a)).slice(0, train.length ? 3 : 4);
                      return (<>
                        {train.length > 0 && <TrainCard actions={train} variant="report" />}
                        {rest.map((a) => <ActionCard key={a.id} a={a} />)}
                      </>);
                    })()}
                    <h4>🤝 {T("servicesHelp")}</h4>
                    <ul>
                      {servicesFor(state.country).filter((sv) => sv.category === cat).map((sv) => (
                        <li key={sv.id} style={{ marginBottom: 8 }}>
                          <a href={sv.url} target="_blank" rel="noreferrer">{sv.name} ↗</a>{" "}
                          <span className={`chip role-${sv.role}`}>{T("kind" + sv.role[0].toUpperCase() + sv.role.slice(1))}</span>
                          <div className="small muted">{T(`svc_${sv.id}_desc`)}</div>
                        </li>
                      ))}
                    </ul>
                  </div>
                </details>
              );
            })}

          <div className="card">
            <h3 style={{ marginTop: 0 }}>{T("secWork")}</h3>
            {tripleLine(lang, T, calc.work, benchmark.work, "work")}
            <p className="muted small">{T("workIntro")}</p>
            <WhyHelper cat="work" />
          </div>

          <div className="card">
            <h3 style={{ marginTop: 0 }}>{T("refineTitle")}</h3>
            <p className="muted">
              {T("reliability")}: {Object.values(state.quality).includes("unknown") ? T("reliabilityLow") : T("reliabilityMedium")} ·{" "}
              {Object.entries(state.quality).filter(([, q]) => q === "unknown").map(([k]) => k).join(", ") || T("refineFirst") + ": " + (i.beefKgWeek > 0 ? T("beef") : T("heating"))}
            </p>
            <button className="btn small" onClick={() => goTab("scan")}>{T("tabScan")}</button>
          </div>
          <div className="nextbar">
            <span><b>{summary.doIt}</b> {T("draftSummaryDo")} · <b>{summary.compensate}</b> {T("draftSummaryComp")}</span>
            <button className="btn" onClick={() => goTab("whatif")}>{T("nextWhatif")}</button>
          </div>
        </>
      )}

      {tab === "promise" && (
        <>
          <div className="card">
            <h2 className="serif" style={{ marginTop: 0 }}>{T("reviewTitle")}</h2>
            <p className="muted">{T("reviewSub")}</p>
            <p className="small muted">{T("realityNote")}</p>
            {promise ? (
              <p className="small">
                {T("promiseFixedOn")} <b>{promise.createdAt}</b> · {T("promiseDeadline")} <b>{promise.deadline}</b>
              </p>
            ) : (
              <p className="small muted">{T("promiseTopNote")} {T("promiseDuration")} <b>{promiseDeadline(today)}</b></p>
            )}
            {promise && pView.scanChanged && pView.baselineTotal && (
              <div className="comp-focus" role="status" data-testid="scan-changed-banner">
                <b>{T("scanChangedBanner")
                  .replace("{base}", fmt(lang, pView.baselineTotal.co2e))
                  .replace("{baseWaste}", fmt(lang, pView.baselineTotal.waste))
                  .replace("{now}", fmt(lang, calc.total.co2e))
                  .replace("{nowWaste}", fmt(lang, calc.total.waste))}</b>
                <p className="small" style={{ margin: "6px 0" }}>{T("updateBaselineNote")}</p>
                <button className="btn small" onClick={() => patch((st) => redeclareBaseline(st, today))}>
                  {T("updateBaseline")} →
                </button>
              </div>
            )}
            {promiseEmpty ? (
              <>
                <h3 style={{ margin: "10px 0 4px" }}>{T("promiseStillEmpty")}</h3>
                <ol className="promise-steps">
                  <li>{T("promiseStep1")}</li>
                  <li>{T("promiseStep2")}</li>
                  <li>{T("promiseStep3")}</li>
                </ol>
                <p className="small muted">{T("baselineContext")}: {T("seriesNow")}{" "}
                  <b>{fmt(lang, calc.total.co2e)} kg CO₂e</b> · <b>{fmt(lang, calc.total.waste)} {T("regWaste")}</b>{T("perYear")}{" "}
                  ({T("seriesRef")} {fmt(lang, benchmark.total.co2e)} kg CO₂e · {fmt(lang, benchmark.total.waste)} {T("regWaste")})</p>
                <div className="row" style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
                  <button className="btn" onClick={() => goTab("whatif")}>{T("nextWhatif")}</button>
                  <button className="btn ghost" onClick={() => {
                    patch((st) => {
                      for (const a of top) {
                        delete st.cantDo[a.id];
                        if (!st.planSelected.includes(a.id)) st.planSelected.push(a.id);
                        if (!st.scenarioSelected.includes(a.id)) st.scenarioSelected.push(a.id);
                      }
                      return st;
                    });
                    goTab("whatif");
                  }}>{T("top3Shortcut")}</button>
                  <button className="btn" disabled aria-disabled="true">{T("promiseFix")} →</button>
                </div>
                <p className="small muted">{T("declareEmptyReason")}</p>
              </>
            ) : (
            <>
            <AbsSummary
              now={calc.total}
              next={pView.total}
              reference={benchmark.total}
              nowLabel={T("seriesNow")} nextLabel={T("seriesPromise")} />
            <ComparisonChart focusId="promise" vsFirstLabel={T("vsNow")}
              series={promise ? [
                { id: "you", label: T("seriesNow"), color: "#2f9e44", byCategory: calc.byCategory, total: calc.total },
                { id: "promise", label: T("seriesPromise"), color: "#84cc16", byCategory: pView.byCategory, total: pView.total },
                { id: "baseline", label: T("baselineAtDeclaration").replace("{date}", promise.createdAt), color: "#457b9d", byCategory: promise.baselineByCategory, total: promise.baselineTotal },
                { id: "ref", label: T("seriesRef"), color: "#9aa79b", byCategory: benchmark.byCategory, total: benchmark.total },
              ] : [
                { id: "you", label: T("seriesNow"), color: "#2f9e44", byCategory: calc.byCategory, total: calc.total },
                { id: "promise", label: T("seriesPromise"), color: "#84cc16", byCategory: draftByCat,
                  total: pView.total },
                { id: "ref", label: T("seriesRef"), color: "#9aa79b", byCategory: benchmark.byCategory, total: benchmark.total },
              ]}
            />
            <WastePlasticChart series={[
              { id: "you", label: T("seriesNow"), color: "#2f9e44", byCategory: calc.byCategory, total: calc.total },
              { id: "promise", label: T("seriesPromise"), color: "#84cc16", byCategory: pView.byCategory, total: pView.total },
              { id: "ref", label: T("seriesRef"), color: "#9aa79b", byCategory: benchmark.byCategory, total: benchmark.total },
            ]} plasticProducedKg={plasticStreamKg} plasticFundedKg={compTotals.plasticKg} />
            </>
            )}
          </div>

          {promiseEmpty ? null : (
            <div className="card">
              <h3 style={{ marginTop: 0 }}>{T("promiseGoal")}{promise ? ` (${promise.deadline})` : ""}</h3>
              <p style={{ fontSize: 18 }}>
                −{fmt(lang, Math.abs(draftSums.co2e))} kg CO₂e (−{calc.total.co2e ? Math.round(Math.abs(draftSums.co2e) / calc.total.co2e * 100) : 0}%) ·{" "}
                −{fmt(lang, Math.abs(draftSums.waste))} {T("regWaste")} (−{calc.total.waste ? Math.round(Math.abs(draftSums.waste) / calc.total.waste * 100) : 0}%)
              </p>
              {promise && promiseTargetNow && pView.scanChanged && (
                <p className="small muted">{T("declaredTargetNote")
                  .replace("{date}", promise.createdAt)
                  .replace("{kg}", fmt(lang, promiseTargetNow.absolute.co2e))
                  .replace("{nowKg}", fmt(lang, Math.abs(draftSums.co2e)))}</p>
              )}
              <h4>{T("promiseActions")} ({summary.doIt})</h4>
              {chosenActs.length ? (
                <ul>
                  {chosenActs.map((a) => {
                    const eff = promiseMarginals.get(a.id) ?? a.effect;
                    return (
                      <li key={a.id} style={{ marginBottom: 6 }}>
                        <b>{actionTitle(a.id)}</b>{" "}
                        <span className="muted small">
                          {eff.co2e < -1 ? `−${fmt(lang, Math.abs(eff.co2e))} kg CO₂e ` : ""}
                          {eff.waste < -0.05 ? `−${fmt(lang, Math.abs(eff.waste), Math.abs(eff.waste) < 10 ? 1 : 0)} ${T("regWaste")}` : ""}
                        </span>
                      </li>
                    );
                  })}
                  {promise && promise.actions
                    .filter((a) => !draftIds.includes(a.id) && !state.cantDo[a.id])
                    .map((a) => (
                      <li key={a.id} style={{ marginBottom: 6 }}>
                        <b>{actionTitle(a.id)}</b>{" "}
                        <span className="muted small">{T("actionNoLonger")}</span>
                      </li>
                    ))}
                </ul>
              ) : <p className="muted">{T("promiseEmpty")}</p>}
              <h4>{T("promisedComp")}</h4>
              {includedComp.length ? (
                <ul data-testid="promise-contributions">
                  {includedComp.map((l) => (
                    <li key={l.key} style={{ marginBottom: 6 }}>
                      <b>{l.providerName}</b> · {compQtyLabel(l.register, l.kg)} · {compCostLabel(l.costEur, l.costUsd)}{" "}
                      <button className="btn small ghost" onClick={() => {
                        if (l.freeId) removeCompWithFeedback(l);
                        else {
                          patch((st) => setCompensationChoice(st, l.key, l.providerId, false, today));
                          setCompFeedback({ kind: "removed", providerId: l.providerId, providerName: l.providerName,
                            register: l.register, quantity: l.kg, prevQuantity: l.kg,
                            source: l.source ?? "custom", residualKey: l.key });
                        }
                      }}>{T("compRemove")}</button>
                    </li>
                  ))}
                </ul>
              ) : <p className="muted">{T("noComp")}</p>}
              {includedComp.length > 0 && (
                <p><b>{T("compTotalLabel")}:</b>{" "}
                  {compTotals.eur > 0 && <>{fmtEur(lang, compTotals.eur)} ({T("estimate")})</>}
                  {compTotals.usd > 0 && <> · {fmt(lang, compTotals.usd, 2)} $</>}
                  {" "}· {fmt(lang, compTotals.co2eKg)} kg CO₂e
                  {" "}· {fmt(lang, compTotals.plasticKg)} kg {T("compSource_plastic").toLowerCase()}
                  {" "}· {fmt(lang, compTotals.trees)} {T("compSource_trees").toLowerCase()}</p>
              )}
              <p className="small muted">{T("separateAccount")}</p>
              <table className="src"><tbody>
                <tr><td>{T("gross")}</td><td>{fmt(lang, calc.total.co2e)} kg CO₂e · {fmt(lang, calc.total.waste)} {T("regWaste")}{T("unitPerYear")}</td></tr>
                <tr><td>{T("reductions")}</td><td>−{fmt(lang, Math.abs(draftSums.co2e))} kg CO₂e · −{fmt(lang, Math.abs(draftSums.waste))} {T("regWaste")}{T("unitPerYear")}</td></tr>
                <tr><td>{T("contributions")}</td><td>{fmt(lang, contributionsKg)} kg CO₂e · {fmt(lang, compTotals.plasticKg)} kg {T("compSource_plastic")}{T("unitPerYear")}</td></tr>
                <tr><td>{T("residue")}</td><td>{fmt(lang, Math.max(0, pView.total.co2e - contributionsKg))} kg CO₂e · {fmt(lang, pView.total.waste)} {T("regWaste")}{T("unitPerYear")}</td></tr>
              </tbody></table>
              <div className="row" style={{ display: "flex", gap: 10, flexWrap: "wrap", marginTop: 14 }}>
                <button className="btn small ghost" onClick={() => goTab("whatif")}>{T("editInWhatif")}</button>
                <button className="btn small ghost" onClick={() => goTab("levers")}>{T("editInLevers")}</button>
                {!promise && (draftIds.length > 0 || includedComp.length > 0) && (
                  <button className="btn" onClick={declarePromise}>{T("promiseFix")} →</button>
                )}
                {promise && (
                  <button className="btn" onClick={() => goTab("checkpoints")}>{T("nextCheckpoints")}</button>
                )}
              </div>
              <p className="muted small">{T("promiseModifyNote")}</p>
            </div>
          )}

          {promise && (
            <div className="card">
              <h3 style={{ marginTop: 0 }}>{T("promiseHistory")}</h3>
              <ul className="small">
                {promise.history.map((h, idx) => (
                  <li key={idx}>{h.at} — {T(
                    h.kind === "created" ? "histCreated" :
                    h.kind === "added" ? "histAdded" :
                    h.kind === "removed" ? "histRemoved" :
                    h.kind === "compensation" ? "histCompensation" :
                    h.kind === "baseline" ? "histBaseline" :
                    h.kind === "modified" ? "histModified" : "histCheckin")}: {h.detail}</li>
                ))}
              </ul>
            </div>
          )}
        </>
      )}

      {tab === "whatif" && (
        <>
          <div className="card">
            <h2 className="serif" style={{ marginTop: 0 }}>{T("whatifTitle")}</h2>
            <p className="info">🧪 {T("whatifSimNote")}</p>
            <p className="small muted">{T("realityNote")}</p>
            <AbsSummary now={calc.total} next={scenarioTotal} reference={benchmark.total}
              nowLabel={T("seriesNow")} nextLabel={T("seriesScenario")} />
            {scenarioIds.length > 0 && (
              <p className="small"><b>{T("triedActions")}:</b>{" "}
                {allActions.filter((a) => scenarioIds.includes(a.id)).map((a) => actionTitle(a.id)).join(" · ")}</p>
            )}
            {!scenarioCommitted && draftIds.length > 0 && (
              <p className="small muted">{T("draftDiffers")}: {T("youSave")}{" "}
                {fmt(lang, Math.abs(draftSums.co2e))} kg CO₂e ·{" "}
                {fmt(lang, Math.abs(draftSums.waste))} {T("regWaste")}{T("perYear")}</p>
            )}
            {summary.compensate > 0 && <p className="small muted">🤝 {T("compSeparateNote")}</p>}
            <ComparisonChart
              series={[
                { id: "you", label: T("seriesNow"), color: "#2f9e44", byCategory: calc.byCategory, total: calc.total },
                { id: "scenario", label: T("seriesScenario"), color: "#84cc16", byCategory: scenarioByCat, total: scenarioTotal },
                { id: "ref", label: T("seriesRef"), color: "#9aa79b", byCategory: benchmark.byCategory, total: benchmark.total },
              ]}
            />
              <div style={{ display: "flex", gap: 10, flexWrap: "wrap", marginTop: 12, alignItems: "center" }}>
              <b>{summary.doIt} {T("draftSummaryDo")} · {summary.compensate} {T("draftSummaryComp")}</b>
              {scenarioIds.length > 0 && (
                <button className="btn small ghost" onClick={() => patch((s) => {
                  s.scenarioSelected = [];
                  return s;
                })}>
                  {T("resetScenario")}
                </button>
              )}
            </div>
            {scenarioIds.length === 0 && <p className="muted">{T("scenarioEmpty")}</p>}
          </div>
          <StickyScenarioChart series={[
            { id: "you", label: T("seriesNow"), color: "#2f9e44", byCategory: calc.byCategory, total: calc.total },
            { id: "scenario", label: T("seriesScenario"), color: "#84cc16", byCategory: scenarioByCat, total: scenarioTotal },
            { id: "ref", label: T("seriesRef"), color: "#9aa79b", byCategory: benchmark.byCategory, total: benchmark.total },
          ]} />
          <div className="card">
            <WastePlasticChart series={[
              { id: "you", label: T("seriesNow"), color: "#2f9e44", byCategory: calc.byCategory, total: calc.total },
              { id: "scenario", label: T("seriesScenario"), color: "#84cc16", byCategory: scenarioByCat, total: scenarioTotal },
              { id: "ref", label: T("seriesRef"), color: "#9aa79b", byCategory: benchmark.byCategory, total: benchmark.total },
            ]} plasticProducedKg={plasticStreamKg} plasticFundedKg={compTotals.plasticKg} />
          </div>
          {(() => {
            const train = allActions.filter(isTrainVariant);
            const rest = allActions.filter((a) => !isTrainVariant(a));
            const trainAt = allActions.findIndex(isTrainVariant);
            const before = rest.filter((a) => allActions.indexOf(a) < trainAt);
            const after = rest.filter((a) => allActions.indexOf(a) > trainAt);
            return (<>
              {before.map((a) => <ActionCard key={a.id} a={a} variant="whatif" />)}
              {train.length > 0 && <TrainCard actions={train} variant="whatif" />}
              {after.map((a) => <ActionCard key={a.id} a={a} variant="whatif" />)}
            </>);
          })()}
          {alreadyDone(state).map((d) => (
            <p key={d} className="info">✓ {d.startsWith("habit:") ? `${T("alreadyDoneShort")}: ${T(`habit_${d.slice(6)}`)}` : T(ALREADY_DONE_KEYS[d] ?? d)}</p>
          ))}
          <div className="sticky-commit">
            {scenarioIds.length === 0 ? (
              <>
                <span className="totals">{T("tryFirstHint")}</span>
                <button className="btn" disabled aria-disabled="true">{T("commitAll")} →</button>
              </>
            ) : (
              <>
                <span className="totals">
                  {scenarioIds.length} {T(scenarioIds.length === 1 ? "moveWord" : "movesWord")} · {scenarioSums.co2e <= 0 ? "−" : "+"}{fmt(lang, Math.abs(scenarioSums.co2e))} kg CO₂e{T("perYear")} ·{" "}
                  {scenarioSums.waste <= 0 ? "−" : "+"}{fmt(lang, Math.abs(scenarioSums.waste))} {T("regWaste")}{T("perYear")}
                  {scenarioCommitted ? ` · ${T("inPromiseAlready")}` : ""}
                </span>
                {scenarioCommitted ? (
                  <button className="btn" onClick={() => goTab("levers")}>{T("nextLevers")}</button>
                ) : (
                  <button className="btn" onClick={doCommit}>
                    {draftIds.length > 0 ? T("updatePromiseScenario") : T("commitAll")} →
                  </button>
                )}
              </>
            )}
          </div>
        </>
      )}

      {tab === "levers" && (
        <>
          <LeversChart
            series={[
              { id: "you", label: T("seriesNow"), color: "#2f9e44", byCategory: calc.byCategory, total: calc.total },
              draftIds.length > 0
                ? { id: "scenario", label: T("seriesPromise"), color: "#84cc16", byCategory: pView.byCategory, total: pView.total }
                : { id: "scenario", label: T("seriesScenario"), color: "#84cc16", byCategory: scenarioByCat, total: scenarioTotal },
              { id: "ref", label: T("seriesRef"), color: "#9aa79b", byCategory: benchmark.byCategory, total: benchmark.total },
            ]}
            compensatedKg={compTotals.co2eKg}
            plasticProducedKg={plasticStreamKg}
            plasticFundedKg={compTotals.plasticKg}
          />
          {commitNote != null && (
            <p className="commit-banner">{T("commitDone").replace("{n}", String(commitNote))}</p>
          )}
          <AbsSummary now={calc.total}
            next={draftIds.length > 0 ? pView.total : scenarioTotal}
            reference={benchmark.total}
            nowLabel={T("seriesNow")}
            nextLabel={draftIds.length > 0 ? T("seriesPromise") : T("seriesScenario")} />
          <div className="card contributions-summary" data-testid="contributions-summary" role="status">
            <h3 style={{ marginTop: 0 }}>{T("contributionsSummaryTitle")}</h3>
            <p style={{ margin: "4px 0" }}>
              <b>{T("co2CompensatedLabel")}: {fmt(lang, compTotals.co2eKg)} kg CO₂e</b>
              {" · "}<b>{T("plasticFundedLabel")}: {fmt(lang, compTotals.plasticKg)} kg {T("compSource_plastic").toLowerCase()}</b>
              {" · "}<b>{T("treesFundedLabel")}: {fmt(lang, compTotals.trees)}</b>
              {(compTotals.eur > 0 || compTotals.usd > 0) && (
                <>{" · "}{compTotals.eur > 0 && <>{fmtEur(lang, compTotals.eur)} ({T("estimate")})</>}
                {compTotals.usd > 0 && <> {fmt(lang, compTotals.usd, 2)} $</>}</>
              )}
            </p>
            {includedComp.length === 0 ? (
              <p className="small muted" style={{ margin: "4px 0" }}>{T("compSummaryEmpty")}</p>
            ) : (
              <ul style={{ margin: "6px 0", paddingLeft: 18 }}>
                {includedComp.map((l) => (
                  <li key={l.key} style={{ marginBottom: 4 }}>
                    <b>{l.providerName}</b> · {compQtyLabel(l.register, l.kg)} · {compCostLabel(l.costEur, l.costUsd)}{" "}
                    <button className="btn small ghost" onClick={() => {
                      if (l.freeId) removeCompWithFeedback(l);
                      else {
                        patch((st) => setCompensationChoice(st, l.key, l.providerId, false, today));
                        setCompFeedback({ kind: "removed", providerId: l.providerId, providerName: l.providerName,
                          register: l.register, quantity: l.kg, prevQuantity: l.kg,
                          source: l.source ?? "custom", residualKey: l.key });
                      }
                    }}>{T("compRemove")}</button>
                  </li>
                ))}
              </ul>
            )}
            <p className="small muted" style={{ margin: "4px 0 0" }}>{T("separateAccount")}</p>
          </div>
          <nav className="lever-nav" aria-label={T("leversTitle")} data-testid="lever-nav">
            {([
              ["levers-compensa", T("navCompCo2")],
              ["levers-plastic", T("navPlastic")],
              ["levers-trees", T("navTrees")],
              ["levers-enabling", `🌱 ${T("leversEnabling")}`],
              ["levers-advice", `💡 ${T("leversAdvice")}`],
            ] as const).map(([target, label]) => (
              <button key={target} type="button" className="btn small ghost" data-lever-nav={target}
                onClick={() => document.getElementById(target)?.scrollIntoView({ behavior: "smooth", block: "start" })}>
                {label}
              </button>
            ))}
          </nav>
          <div className="card plastic-box" data-testid="plastic-box">
            <h3 style={{ marginTop: 0 }}>{T("plasticBoxTitle")}</h3>
            <p>{T("plasticBoxSub")
              .replace("{waste}", fmt(lang, calc.total.waste))
              .replace("{plastic}", fmt(lang, plasticStreamKg))}</p>
            <button type="button" className="btn" data-go-plastic="1"
              onClick={() => document.getElementById("levers-plastic")?.scrollIntoView({ behavior: "smooth", block: "start" })}>
              {T("goPlasticLevers")}
            </button>
          </div>
          <h2 className="serif">{T("leversTitle")}</h2>
          <p className="levers-count">{T("leversCount").replace("{n}", String(leverCardCount))}</p>
          <p className="muted">{T("leversSub")} {T("leversCountSub")}</p>

          <section className="lever-group" id="levers-enabling" aria-label={T("leversEnabling")}>
            <h3>🌱 {T("leversEnabling")}</h3>
            {leverCategories.map((cat) => {
              const list = allServices.filter((sv) => sv.role === "reduce" && sv.category === cat);
              if (!list.length) return null;
              return (
                <div key={cat}>
                  <h4 className="lever-cat">{T(CAT_TITLE[cat])}</h4>
                  <div className="grid2">{list.map(serviceCard)}</div>
                </div>
              );
            })}
          </section>

          <section className="lever-group" aria-label={T("wasteEnablingTitle")}>
            <h3>♻️ {T("wasteEnablingTitle")}</h3>
            <p className="small muted">{T("seriesNow")} <b>{fmt(lang, calc.total.waste)} {T("regWaste")}{T("perYear")}</b>
              {" → "}{draftIds.length > 0 ? T("seriesPromise") : T("seriesScenario")}{" "}
              <b>{fmt(lang, (draftIds.length > 0 ? pView.total : scenarioTotal).waste)} {T("regWaste")}{T("perYear")}</b></p>
            <div className="grid2">
              {allServices.filter((sv) => ["tgtg", "foodsharing", "vinted", "repaircafe"].includes(sv.id)).map((sv) => (
                <div className="svc-card" key={`waste-${sv.id}`}>
                  <h3><a href={sv.url} target="_blank" rel="noreferrer">{sv.name} ↗</a></h3>
                  <p>{T(`svc_${sv.id}_desc`)}</p>
                  <p className="small muted"><b>{T("servicesForLabel")}:</b> {T(`svc_${sv.id}_for`)}</p>
                  <div className="svc-meta">
                    <span className="chip role-reduce">{T("kindReduce")}</span>
                    <span className="chip" style={{ background: "var(--paper2)", color: "var(--ink)" }}>{T("regWaste")}</span>
                  </div>
                </div>
              ))}
            </div>
          </section>

          <section className="lever-group" id="levers-compensa" aria-label={T("leversComp")}>
            <h3>🤝 {T("leversComp")}</h3>
            <p className="small muted">{T("compNote")} {T("separateAccount")}</p>
            {compFocus && state.cantDo[compFocus.actionId] && (
              <div className="comp-focus" role="status" data-testid="comp-focus">
                <b>{T("compFocus")
                  .replace("{action}", actionTitle(compFocus.actionId))
                  .replace("{kg}", fmt(lang, compFocus.kgCo2e))}</b>
                {compFocus.kgWaste > 1 && (
                  <> · {T("compFocusWaste").replace("{kg}", fmt(lang, compFocus.kgWaste))}</>
                )}
                <p className="small" style={{ margin: "6px 0 0" }}>{T("compFocusNote")}</p>
                <div className="row">
                  <button className="btn small ghost" onClick={() => goTab("whatif")}>
                    ← {T("backWhatif")}
                  </button>
                  <button className="btn small ghost" onClick={() => {
                    patch((st) => unmarkCompensate(st, compFocus.actionId, today));
                    setCompFocus(null);
                  }}>
                    {T("unmarkComp")}
                  </button>
                </div>
              </div>
            )}
            {compLines.length ? compLines.map((line) => (
              <div className={`card${line.included ? " comp-line-added" : ""}`} key={line.key}
                data-comp-added={line.included ? "1" : undefined}>
                <h4 style={{ marginTop: 0 }}>{actionTitle(line.actionId)}</h4>
                <p>
                  {T("residualLabel")}: <b>{fmt(lang, line.kg)} kg {line.register === "co2e" ? "CO₂e" : ""}</b>
                  {T("unitPerYear")} · {T("unitPriceLabel")}:{" "}
                  <b>{line.eurPerKg == null ? T("priceOnSite") : `${fmt(lang, line.eurPerKg * 1000, 2)} €/t`}</b> ·{" "}
                  {T("estCostLabel")}:{" "}
                  <b>{line.costEur != null ? `${fmtEur(lang, line.costEur)} (${T("estimate")})` : line.costUsd != null ? `${fmt(lang, line.costUsd, 2)} $ (${T("estimate")})` : T("priceOnSite")}</b>
                </p>
                <div className="field">
                  <label>{T("providerLabel")}</label>
                  <div className="stepper">
                    <select value={line.providerId} aria-label={T("providerLabel")}
                      onChange={(e) => patch((st) => setCompensationChoice(st, line.key, e.target.value, line.included, today))}>
                      {COMP_PROVIDERS
                        .filter((pr) => pr.register === (line.register === "waste" ? "plastic" : line.register))
                        .filter((pr) => pr.id !== "oceancleanup")
                        .map((pr) => <option key={pr.id} value={pr.id}>{pr.name}</option>)}
                    </select>
                  </div>
                </div>
                <p className="small">
                  <a href={line.url} target="_blank" rel="noreferrer">{line.providerName} ↗</a> · {T("compNote_" + line.providerId)}
                </p>
                {line.included && (
                  <p className="comp-added-badge" role="status">
                    {T("compInPromise")
                      .replace("{qty}", compQtyLabel(line.register, line.kg))
                      .replace("{provider}", line.providerName)}
                    {" · "}{compCostLabel(line.costEur, line.costUsd)}
                  </p>
                )}
                <div className="row" style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
                  <button className={`btn small ${line.included ? "ghost" : ""}`} aria-pressed={line.included}
                    onClick={() => {
                      patch((st) => setCompensationChoice(st, line.key, line.providerId, !line.included, today));
                      setCompFeedback({
                        kind: line.included ? "removed" : "added",
                        providerId: line.providerId, providerName: line.providerName,
                        register: line.register, quantity: line.kg, prevQuantity: line.kg,
                        source: "custom", residualKey: line.key,
                      });
                    }}>
                    {line.included ? T("compRemoveFromPromise") : T("compAddToPromise")}
                  </button>
                  <button className="btn small ghost" onClick={() => {
                    patch((st) => unmarkCompensate(st, line.actionId, today));
                    if (compFocus?.actionId === line.actionId) setCompFocus(null);
                  }}>
                    {T("unmarkComp")}
                  </button>
                  <button className="btn small ghost" onClick={() => goTab("whatif")}>
                    ← {T("backWhatif")}
                  </button>
                </div>
              </div>
            )) : <p className="muted">{T("leversCompEmpty")}</p>}

            <div className="card">
              <h4 style={{ marginTop: 0 }}>{T("compFreeTitle")}</h4>
              <p className="small muted">{T("compFreeSub")}</p>
              <h4 className="lever-cat">{T("compRegisterCo2")}</h4>
              <div className="row" style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                {compPresets.map((pr) => (
                  <button key={pr.id} className={`btn small ${compSource === pr.id ? "" : "ghost"}`}
                    aria-pressed={compSource === pr.id}
                    onClick={() => { setCompSource(pr.id); setCompKg(pr.kg); }}>
                    {pr.id === "residual" ? T("compPresetResidual")
                      : pr.id === "travel" ? T("compPresetTravel")
                      : T("compSource_" + pr.id)} · {fmt(lang, pr.kg)} kg
                  </button>
                ))}
                <button className={`btn small ${compSource === "custom" ? "" : "ghost"}`}
                  aria-pressed={compSource === "custom"}
                  onClick={() => setCompSource("custom")}>{T("compPresetCustom")}</button>
              </div>
              <div className="field">
                <label>{T("compAmountLabel")}</label>
                <div className="stepper">
                  <button aria-label="-" onClick={() => { setCompSource("custom"); setCompKg(Math.max(0, compAmount - 100)); }}>−</button>
                  <input type="number" min={0} value={Math.round(compAmount)} aria-label={T("compAmountLabel")}
                    onChange={(e) => { setCompSource("custom"); setCompKg(Math.max(0, Number(e.target.value) || 0)); }} />
                  <button aria-label="+" onClick={() => { setCompSource("custom"); setCompKg(compAmount + 100); }}>+</button>
                </div>
                <input type="range" min={0} max={Math.max(1000, Math.ceil(calc.total.co2e))}
                  value={Math.min(compAmount, Math.max(1000, Math.ceil(calc.total.co2e)))}
                  aria-label={T("compAmountLabel")}
                  onChange={(e) => { setCompSource("custom"); setCompKg(Number(e.target.value)); }}
                  style={{ width: "100%" }} />
              </div>
              <div className="grid2">
                {COMP_PROVIDERS.filter((pr) => pr.register === "co2e").map(providerCard)}
              </div>

              <h4 className="lever-cat" id="levers-plastic" data-testid="waste-register">{T("wasteRegisterTitle")}</h4>
              <AbsSummary now={calc.total}
                next={draftIds.length > 0 ? pView.total : scenarioTotal}
                reference={benchmark.total}
                nowLabel={T("seriesNow")}
                nextLabel={draftIds.length > 0 ? T("seriesPromise") : T("seriesScenario")} />
              <p className="small">{T("wasteRegisterSub")
                .replace("{bags}", fmt(lang, i.bagsPlastic, i.bagsPlastic % 1 ? 2 : 0))
                .replace("{kg}", fmt(lang, i.kgBagPlastic, i.kgBagPlastic % 1 ? 1 : 0))
                .replace("{plastic}", fmt(lang, plasticStreamKg))}</p>
              <h4 className="lever-cat">{T("compRegisterPlastic")}</h4>
              <div className="field">
                <label>{T("compPlasticLabel")}</label>
                <div className="stepper">
                  <button aria-label="-" onClick={() => setCompPlasticKg(Math.max(0, plasticAmount - 10))}>−</button>
                  <input type="number" min={0} value={plasticAmount} aria-label={T("compPlasticLabel")}
                    onChange={(e) => setCompPlasticKg(Math.max(0, Number(e.target.value) || 0))} />
                  <button aria-label="+" onClick={() => setCompPlasticKg(plasticAmount + 10)}>+</button>
                </div>
              </div>
              <div className="grid2">
                {COMP_PROVIDERS.filter((pr) => pr.register === "plastic").map(providerCard)}
              </div>

              <h4 className="lever-cat" id="levers-trees">{T("compRegisterTrees")}</h4>
              <div className="field">
                <label>{T("compTreesLabel")}</label>
                <div className="stepper">
                  <button aria-label="-" onClick={() => setCompTrees(Math.max(0, compTrees - 10))}>−</button>
                  <input type="number" min={0} value={compTrees} aria-label={T("compTreesLabel")}
                    onChange={(e) => setCompTrees(Math.max(0, Number(e.target.value) || 0))} />
                  <button aria-label="+" onClick={() => setCompTrees(compTrees + 10)}>+</button>
                </div>
              </div>
              <div className="grid2">
                {COMP_PROVIDERS.filter((pr) => pr.register === "trees").map(providerCard)}
              </div>

              {freeCompLines.length > 0 && (
                <>
                  <h4>{T("compAddedTitle")}</h4>
                  <ul>
                    {freeCompLines.map((l) => (
                      <li key={l.key} style={{ marginBottom: 6 }}>
                        <b>{T("compSource_" + (l.source ?? "custom"))}</b> — {l.providerName} ·{" "}
                        {fmt(lang, l.kg)} {l.register === "trees" ? T("compSource_trees") : l.register === "plastic" ? "kg" : "kg CO₂e"} ·{" "}
                        {l.costEur != null ? `${fmtEur(lang, l.costEur)} (${T("estimate")})`
                          : l.costUsd != null ? `${fmt(lang, l.costUsd, 2)} $ (${T("estimate")})` : T("priceOnSite")}{" "}
                        <button className="btn small ghost"
                          onClick={() => removeCompWithFeedback(l)}>
                          {T("compRemove")}
                        </button>
                      </li>
                    ))}
                  </ul>
                </>
              )}
              {includedComp.length > 0 && (
                <p><b>{T("compTotalLabel")}:</b>{" "}
                  {compTotals.eur > 0 && <>{fmtEur(lang, compTotals.eur)} ({T("estimate")})</>}
                  {compTotals.usd > 0 && <> · {fmt(lang, compTotals.usd, 2)} $</>}
                  {" "}· {fmt(lang, compTotals.co2eKg)} kg CO₂e
                  {compTotals.plasticKg > 0 && <> · {fmt(lang, compTotals.plasticKg)} kg {T("compSource_plastic")}</>}
                  {compTotals.trees > 0 && <> · {fmt(lang, compTotals.trees)} {T("compSource_trees")}</>}
                  <br /><span className="small muted">{T("separateAccount")}</span>
                </p>
              )}
            </div>
          </section>

          <section className="lever-group" id="levers-advice" aria-label={T("leversAdvice")}>
            <h3>💡 {T("leversAdvice")}</h3>
            {leverCategories.map((cat) => {
              const list = allServices.filter((sv) => sv.role === "advice" && sv.category === cat);
              if (!list.length) return null;
              return (
                <div key={cat}>
                  <h4 className="lever-cat">{T(CAT_TITLE[cat])}</h4>
                  <div className="grid2">{list.map(serviceCard)}</div>
                </div>
              );
            })}
          </section>

          <div className="nextbar">
            <span><b>{summary.doIt}</b> {T("draftSummaryDo")} · <b>{includedComp.length}</b> {T("draftSummaryComp")}</span>
            <button className="btn" onClick={() => goTab("promise")}>{T("nextPromise")}</button>
          </div>
        </>
      )}

      {tab === "checkpoints" && (
        <>
          <div className="card">
            <h2 className="serif" style={{ marginTop: 0 }}>{T("checkpointsTitle")}</h2>
            <p className="muted">{T("checkpointsSub")}</p>
            <AbsSummary now={calc.total} next={pView.total} reference={benchmark.total}
              nowLabel={T("seriesNow")} nextLabel={T("seriesPromise")} />
            {includedComp.length > 0 && (
              <p className="small" data-testid="checkpoint-contributions"><b>{T("compCheckpointNote")}</b>{" "}
                {includedComp.map((l) => `${l.providerName} ${compQtyLabel(l.register, l.kg)}`).join(" · ")}
                {" — "}{fmt(lang, compTotals.co2eKg)} kg CO₂e · {fmt(lang, compTotals.plasticKg)} kg {T("compSource_plastic").toLowerCase()} · {fmt(lang, compTotals.trees)} {T("compSource_trees").toLowerCase()}
              </p>
            )}
            {promise ? (
              <p>
                {T("promiseFixedOn")} <b>{promise.createdAt}</b> · {T("promiseDeadline")} <b>{promise.deadline}</b>
                {nextCp && <> · {T("checkpointNext")}: <b>{nextCp}</b></>}
              </p>
            ) : (
              <>
                <p className="muted">{T("checkpointPreview")}</p>
                <ul>
                  {[3, 6, 9, 12].map((m) => (
                    <li key={m}><b>{addMonths(today, m)}</b> (+{m}){m === 12 ? ` — ${T("promiseFinalCheck")}` : ""}</li>
                  ))}
                </ul>
                <button className="btn" onClick={() => goTab("promise")}>{T("checkpointInvite")}</button>
              </>
            )}
          </div>

          {promise && promiseVerdictNow && (
            <>
              <div className="card">
                <h3 style={{ marginTop: 0 }}>{T("promiseCheckins")}</h3>
                <p className="muted small">{T("checkinNote")}</p>
                {promiseQuarters.map((q) => (
                  <div key={q} className={q === nextCp ? "checkpoint-next" : undefined}
                    style={{ borderTop: "1px dashed var(--line)", paddingTop: 10, marginTop: 10 }}>
                    <b>{q}</b>{" "}
                    <span className="chip role-reduce">{q <= today ? T("checkinDue") : T("checkinNext")}</span>
                    {q === nextCp && <span className="chip">{T("checkpointNext")}</span>}
                    {q === promise.deadline && <span className="chip">{T("promiseFinalCheck")}</span>}
                    {promise.actions.map((a) => (
                      <div key={a.id} className="field">
                        <label>{actionTitle(a.id)}</label>
                        <div className="seg">
                          {([["done", "done"], ["partial", "partial"], ["no", "no"]] as const).map(([v, k]) => (
                            <button key={v} className={promise.checkins[q]?.[a.id] === v ? "on" : ""}
                              aria-pressed={promise.checkins[q]?.[a.id] === v}
                              onClick={() => patch((s) => {
                                if (s.promise) s.promise = recordCheckin(s.promise, q, a.id, v, today);
                                return s;
                              })}>
                              {T(k)}
                            </button>
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                ))}
                <button className="btn small" style={{ marginTop: 12 }} onClick={() => goTab("scan")}>
                  {T("checkinUpdateScan")} →
                </button>
              </div>

              <div className="card">
                <h3 style={{ marginTop: 0 }}>{promiseVerdictNow.due ? T("promiseVerdictFinal") : T("promiseVerdict")}</h3>
                {promiseVerdictNow.scanChanged && (
                  <p className="small" role="status" data-testid="verdict-scan-changed">
                    {T("verdictScanChanged")
                      .replace("{base}", fmt(lang, promiseVerdictNow.baselineTotal.co2e))
                      .replace("{baseWaste}", fmt(lang, promiseVerdictNow.baselineTotal.waste))
                      .replace("{now}", fmt(lang, promiseVerdictNow.currentTotal.co2e))
                      .replace("{nowWaste}", fmt(lang, promiseVerdictNow.currentTotal.waste))}
                  </p>
                )}
                <table className="src"><tbody>
                  <tr><td>{T("promisedReduction")}</td>
                    <td>−{fmt(lang, promiseVerdictNow.promised.co2e)} kg CO₂e · −{fmt(lang, promiseVerdictNow.promised.waste)} {T("regWaste")}</td></tr>
                  <tr><td>{T("actualReduction")}</td>
                    <td>−{fmt(lang, promiseVerdictNow.actual.co2e)} kg CO₂e · −{fmt(lang, promiseVerdictNow.actual.waste)} {T("regWaste")}</td></tr>
                  <tr><td>{T("keptPct")}</td>
                    <td>{Math.round(promiseVerdictNow.keptPct.co2e)}% CO₂e · {Math.round(promiseVerdictNow.keptPct.waste)}% {T("regWaste")}</td></tr>
                </tbody></table>
                <ul>
                  {promiseVerdictNow.actions.map((a) => (
                    <li key={a.id}><b>{actionTitle(a.id)}</b> — {T(
                      a.status === "done" ? "actionKept" :
                      a.status === "partial" ? "actionPartial" :
                      a.status === "no" ? "actionSkipped" : "actionUnknown")}</li>
                  ))}
                </ul>
              </div>

              <div className="card">
                <h3 style={{ marginTop: 0 }}>{T("checkpointHistory")}</h3>
                <ul className="small">
                  {promise.history.filter((h) => h.kind === "checkin").map((h, idx) => (
                    <li key={idx}>{h.at} — {T("histCheckin")}: {h.detail}</li>
                  ))}
                </ul>
              </div>
            </>
          )}
        </>
      )}

      {tab === "sources" && (
        <>
          <h2 className="serif">{T("sourcesTitle")}</h2>
          <p className="muted">{T("sourcesSub")}</p>
          <div className="card" style={{ overflowX: "auto" }}>
            <table className="src">
              <thead><tr><th>{T("factorCol")}</th><th>{T("valueCol")}</th><th>{T("sourceCol")}</th><th>{T("perimeterCol")}</th></tr></thead>
              <tbody>
                {FACTORS.map((f) => (
                  <tr key={f.id}>
                    <td><a href={f.url} target="_blank" rel="noreferrer">{T(`factor_${f.id.replaceAll("-", "_")}_title`)} ↗</a></td>
                    <td>{T(`factor_${f.id.replaceAll("-", "_")}_value`)}</td>
                    <td>{T(`factor_${f.id.replaceAll("-", "_")}_source`)}</td>
                    <td>{T(`factor_${f.id.replaceAll("-", "_")}_perimeter`)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="warn">
            {T("sourcesExcluded")}
          </div>
        </>
      )}
      {compFeedback && (
        <div className="comp-toast" role="status" aria-live="polite" data-testid="comp-toast">
          <div>
            <b>{T(compFeedback.kind === "added" ? "compAddedToast"
              : compFeedback.kind === "updated" ? "compUpdatedToast" : "compRemovedToast")
              .replace("{qty}", compQtyLabel(compFeedback.register, compFeedback.quantity))
              .replace("{provider}", compFeedback.providerName)}</b>
            <div className="small">{T("compToastSeparate_" + compFeedback.register)}</div>
          </div>
          <div className="comp-toast-actions">
            <button className="btn small" onClick={() => { setCompFeedback(null); goTab("promise"); }}>
              {T("seePromise")}
            </button>
            <button className="btn small ghost" onClick={undoCompFeedback}>{T("undo")}</button>
            <button className="btn small ghost" aria-label={T("close")}
              onClick={() => setCompFeedback(null)}>✕</button>
          </div>
        </div>
      )}
    </div>
    </Ctx.Provider>
  );
}
