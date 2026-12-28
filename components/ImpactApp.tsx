"use client";

import { createContext, useContext, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { APP_NAME, STORAGE_KEY } from "@/lib/config";
import { fmt, fmtEur, t } from "@/lib/i18n";
import {
  AppState, CategoryId, Country, DEVICES, FACTORS, Inputs, Lang, Level, Triple,
  anchorsFor, calculate, defaultState, placeForPostcode, presetInputs, referenceCalc,
} from "@/lib/model";
import {
  COMP_PROVIDERS, CoachAction, alreadyDone, applyAction, buildActions,
  compensationCostKg, otherMoves, planSums, swapOptions, topMoves,
} from "@/lib/actions";
import { LangSwitch } from "./Landing";

type Tab = "scan" | "results" | "plan" | "whatif" | "services" | "sources";

const HOW: Record<string, string[]> = {
  thermo: ["Check your thermostat: level 3 ≈ 20°C, level 2 ≈ 16–18°C (UBA guide values: living 20, kitchen 18, bedroom 17).", "Sweater and socks on, doors closed, one degree down for a week.", "Never below 16°C in rooms — mould risk."],
  night: ["Programme the night/away setback, or turn radiator thermostats down when leaving.", "Smart/programmable thermostats do it automatically; reversible in a rental.", "Free the radiators: move sofa/curtains, bleed the valves."],
  standby: ["TV corner, desk, console, receiver: one switch strip or timer each.", "Switch everything off when you leave.", "Programme the router WLAN off at night. Old devices are the target — new EU devices cap standby at 0.5–0.8 W."],
  wash30: ["30°C eco programme, full loads.", "60°C only when hygiene really needs it."],
  led: ["Replace the remaining old bulbs first where lights burn longest.", "60 W incandescent → ~8 W LED, same light."],
  beef: ["Swap concrete meals: lentil ragù, bean chilli, chickpea curry.", "Keep the beef you love, less often — the derivation below uses local factors with their range."],
  tgtg: ["Open the app, pick a bakery/supermarket Surprise Bag near home.", "Pick up at end of day, freeze what you won't eat.", "Counts only if the bag replaces shopping you'd otherwise do — that's the caveat in the numbers."],
  carShift: ["Pick the route you drive most; check the train/bus timetable for it.", "In Germany check whether the Deutschlandticket already covers it."],
  hotel3: ["Same nights, one star less — or a good apartment/camping.", "In Italy only the € delta is modelled (no solid star split — declared)."],
  freq: ["The long trip every second year; the in-between year, nearer by train.", "Episodic accounting stays honest: it weighs in the year it happens."],
  flightTrain: ["Book early for saver fares; night trains save a hotel night.", "Compare door-to-door time, not just flight time."],
  residualBag: ["Separate bio, glass, plastic, paper, metal consistently for two weeks.", "Compost what you can; return Pfand instead of binning it."],
  buyLess: ["Repair, borrow, buy used first (Vinted/Kleinanzeigen, Repair Café).", "One-in-one-out for clothes."],
  phonePlus: ["New battery or screen before a new phone — iFixit guides, Repair Café help.", "Clean storage, good case. Next phone: refurbished."],
  repair: ["Read the error code, search the spare part, ask Repair Café/iFixit.", "UBA: dishwashers/dryers almost always keep + repair. Fridge-freezer: measure kWh first — replace for climate only above ~340 kWh/year, financially ~560."],
};
const swapHow = ["Same holiday, nearer destination — see the note on the card.", "Night train: you sleep through the travel time and save a hotel night.", "Kids 4–11 travel free on Interrail with an adult pass (max 2 per adult, reservations extra)."];

function sanitise(parsed: unknown): AppState | null {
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
        bread: "breadKgWeek", legumes: "legumesKgWeek", foodSpend: "foodSpendEurMonth",
        carKm: "carKm", carCost: "carCostEurMonth", transitCost: "transitCostEurMonth",
        hotelNights: "hotelNights", hotelStars: "hotelStars", people: "people",
      };
      for (const [k, target] of Object.entries(map)) {
        if (typeof s[k] === "number" && Number.isFinite(s[k])) {
          (inputs as unknown as Record<string, number>)[target] = s[k];
        }
      }
      return { ...base, inputs, lang: (d.L === "de" || d.L === "en" ? d.L : "it") as Lang };
    }
    const merged: AppState = {
      ...base, ...d,
      inputs: { ...base.inputs, ...(d.inputs ?? {}) },
      devices: { ...base.devices, ...(d.devices ?? {}) },
    };
    if (!["en", "it", "de"].includes(merged.lang)) merged.lang = "en";
    if (!["DE", "IT"].includes(merged.country)) merged.country = "DE";
    return merged;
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
  patch: (fn: (s: AppState) => AppState) => void;
  setInput: <K extends keyof Inputs>(key: K, value: Inputs[K]) => void;
  update: (next: AppState, save?: boolean) => void;
}
const Ctx = createContext<CtxValue | null>(null);

function tripleLine(lang: Lang, T: (k: string) => string, mine: Triple, benchmark: Triple) {
  const cell = (v: number, r: number, unit: string, money = false) => {
    const delta = r > 0 ? Math.round(((v - r) / r) * 100) : 0;
    const cls = delta > 5 ? "delta-up" : delta < -5 ? "delta-down" : "";
    const val = money ? fmtEur(lang, v) : `${fmt(lang, v)} ${unit}`;
    const rv = money ? fmtEur(lang, r) : `${fmt(lang, r)} ${unit}`;
    return (
      <span key={unit + val}>
        <b>{val}</b> <span className={cls}>{delta > 0 ? "+" : ""}{delta}%</span>
        <span className="muted"> ({T("ref")} {rv})</span>
      </span>
    );
  };
  return (
    <span className="triple-line">
      {T("yours")}: {cell(mine.eur, benchmark.eur, "", true)} · {cell(mine.co2e, benchmark.co2e, "kg CO₂e")} · {cell(mine.waste, benchmark.waste, "kg")}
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

function Section({ id, title, cat, children }: { id: string; title: string; cat?: CategoryId; children: React.ReactNode }) {
  const ctx = useContext(Ctx)!;
  const { T, lang, calc, benchmark, refLabel, openSections, setOpenSections } = ctx;
  return (
  <details className="section-card" open={!!openSections[id]}
    onToggle={(e) => setOpenSections((o) => ({ ...o, [id]: (e.target as HTMLDetailsElement).open }))}>
    <summary>
      <div className="sec-head"><h3>{title}</h3>
        {cat && tripleLine(lang, T, calc.byCategory[cat], benchmark.byCategory[cat])}
      </div>
      {cat && <div className="small muted">{T("refContext")}: {refLabel}</div>}
    </summary>
    <div className="sec-body">{children}</div>
  </details>
);
}

/* ---------- action card ---------- */
function ActionCard({ a, rank }: { a: CoachAction; rank?: number }) {
  const { state, T, lang, patch, update } = useContext(Ctx)!;
  const isCant = !!state.cantDo[a.id];
  const isApplied = state.applied.includes(a.id);
  const inPlan = state.planSelected.includes(a.id);
  const titleKey = a.id.startsWith("swap-") ? `swap_${a.id.slice(5)}` : `act_${a.id}`;
  const how = a.id.startsWith("swap-") ? swapHow : HOW[a.id] ?? [];
  const residualCo2 = Math.abs(a.effect.co2e);
  const residualWaste = Math.abs(a.effect.waste);
  const chosen = state.contributions[a.id];
  return (
    <div className="action">
      <h4>{rank ? `${rank}. ` : ""}{T(titleKey)}{" "}
        <span className="chip" style={{ background: "var(--paper2)" }}>{T("effort" + a.effort[0].toUpperCase() + a.effort.slice(1))}</span>
      </h4>
      <div className="effect-chips">
        <span>{a.effect.eur < -1 ? `−${fmtEur(lang, Math.abs(a.effect.eur))}${T("perYear")}` : `€ — ${T("notModelled")}`}</span>
        <span>{a.effect.co2e < -1 ? `−${fmt(lang, Math.abs(a.effect.co2e))} kg CO₂e${T("perYear")}` : `CO₂e — ${T("notModelled")}`}</span>
        <span>{a.effect.waste < -1 ? `−${fmt(lang, Math.abs(a.effect.waste))} kg${T("perYear")}` : `kg — ${T("notModelled")}`}</span>
      </div>
      {a.id === "beef" && (
        <p className="small muted">
          {String(a.derivation.cut)} kg/wk × 52 = {String(a.derivation.kgYear)} kg/yr × ({String(a.derivation.beefFactor)} − {String(a.derivation.legumeFactor)}) kg CO₂e/kg
          {" "}({state.country === "DE" ? "ifeu DE, range 11–30+" : "ADEME proxy"})
        </p>
      )}
      {a.id.startsWith("swap-") && <p className="small muted">{T("swapNote")} ({String(a.derivation.km)} km, {fmtEur(lang, Number(a.derivation.cost))}/person, {String(a.derivation.basis)}-price)</p>}
      {a.id === "tgtg" && <p className="small muted">1 bag ≈ 1 kg food, 2.7 kg CO₂e avoided (provider LCA) — only if it replaces shopping.</p>}
      <b className="small">{T("howTo")}</b>
      <ul>{how.map((h, idx) => <li key={idx}>{h}</li>)}</ul>
      <p className="small">{T("helpsYou")}: <a href={a.enabler.url} target="_blank" rel="noreferrer">{a.enabler.name} ↗</a></p>
      <div className="row">
        <button className="btn small olive" disabled={isApplied}
          onClick={() => update(applyAction(state, a.id))}>
          {isApplied ? T("applied") : T("apply")}
        </button>
        <button className="btn small ghost"
          onClick={() => patch((s) => {
            s.planSelected = inPlan ? s.planSelected.filter((x) => x !== a.id) : [...s.planSelected, a.id];
            return s;
          })}>
          {inPlan ? T("inPlan") : T("commit")}
        </button>
        {!isCant ? (
          <button className="btn small ghost" onClick={() => patch((s) => {
            s.cantDo[a.id] = true;
            s.planSelected = s.planSelected.filter((x) => x !== a.id);
            return s;
          })}>{T("cantDo")}</button>
        ) : (
          <button className="btn small ghost" onClick={() => patch((s) => { delete s.cantDo[a.id]; return s; })}>{T("retry")}</button>
        )}
      </div>
      {isCant && (
        <div className="info">
          <b>{T("cantCompensate")}</b>
          <p className="small">{T("compNote")}</p>
          {residualCo2 > 1 && COMP_PROVIDERS.filter((p) => p.register === "co2e").map((p) => {
            const cost = compensationCostKg(p, residualCo2);
            return (
              <div key={p.id} className="row" style={{ justifyContent: "space-between" }}>
                <span><a href={p.url} target="_blank" rel="noreferrer">{p.name} ↗</a> · {fmt(lang, residualCo2)} kg CO₂e · {p.note}</span>
                <span>
                  <b>{cost == null ? T("priceOnSite") : `${fmtEur(lang, cost)} (${T("estimate")})`}</b>{" "}
                  {chosen === residualCo2 ? (
                    <button className="btn small ghost" onClick={() => patch((s) => { delete s.contributions[a.id]; return s; })}>{T("removeContribution")}</button>
                  ) : (
                    <button className="btn small" onClick={() => patch((s) => { s.contributions[a.id] = residualCo2; return s; })}>{T("chooseContribution")}</button>
                  )}
                </span>
              </div>
            );
          })}
          {residualWaste > 1 && COMP_PROVIDERS.filter((p) => p.register === "waste").map((p) => (
            <div key={p.id} className="row" style={{ justifyContent: "space-between" }}>
              <span><a href={p.url} target="_blank" rel="noreferrer">{p.name} ↗</a> · {fmt(lang, residualWaste)} kg · {p.note}</span>
              <b>{fmtEur(lang, compensationCostKg(p, residualWaste) ?? 0)} ({T("estimate")})</b>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

const catActions = (state: AppState, cat: CategoryId) =>
  buildActions(state).filter((a) => a.category === cat)
    .sort((a, b) => Math.abs(b.effect.co2e) + Math.abs(b.effect.eur) - (Math.abs(a.effect.co2e) + Math.abs(a.effect.eur)));

const catServicesFor = (state: AppState): Record<string, Array<[string, string, string]>> => ({
  home: [["Verbraucherzentrale / ENEA", state.country === "DE" ? "https://www.verbraucherzentrale.de/wissen/energie" : "https://www.enea.it/", "advice"],
         ["co2online", "https://www.co2online.de/", "advice"]],
  food: [["Too Good To Go", "https://www.toogoodtogo.com/", "reduce"], ["Olio", "https://olioapp.com/", "reduce"]],
  mobility: [[state.country === "DE" ? "DB / Deutschlandticket" : "Trenitalia", state.country === "DE" ? "https://www.bahn.de/" : "https://www.trenitalia.com/", "reduce"]],
  travel: [["ÖBB Nightjet", "https://www.nightjet.com/", "reduce"], ["Interrail", "https://www.interrail.eu/", "reduce"],
           ["Omio", "https://www.omio.com/", "reduce"], ["HomeExchange", "https://www.homeexchange.com/", "reduce"],
           ["atmosfair", "https://www.atmosfair.de/en/", "compensate"]],
  waste: [["CleanHub", "https://www.cleanhub.com/buy-plastic-credits", "compensate"]],
  purchases: [["Vinted", "https://www.vinted.com/", "reduce"], ["Kleinanzeigen", "https://www.kleinanzeigen.de/", "reduce"],
              ["Repair Café", "https://www.repaircafe.org/", "reduce"]],
  devices: [["iFixit", "https://www.ifixit.com/", "reduce"], ["Repair Café", "https://www.repaircafe.org/", "reduce"]],
  work: [["atmosfair", "https://www.atmosfair.de/en/", "compensate"]],
});

const stateOf = (mine: Triple, benchmark: Triple) => {
  const ratios = [mine.eur / Math.max(1, benchmark.eur), mine.co2e / Math.max(1, benchmark.co2e), mine.waste / Math.max(1, benchmark.waste)];
  const worst = Math.max(...ratios);
  return worst > 1.15 ? "over" : worst < 0.9 ? "good" : "in";
};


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
  const suppressSave = useRef(true);
  const fileRef = useRef<HTMLInputElement>(null);

  const lang = state.lang;
  const T = (k: string) => t(lang, k);

  /* eslint-disable react-hooks/set-state-in-effect -- restore device-saved state after hydration */
  useEffect(() => {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const restored = sanitise(JSON.parse(raw));
        if (restored) { setState(restored); setSaveStatus("restored"); }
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
    patch((s) => { s.inputs[key] = value; s.touched[key as string] = true; return s; });

  const calc = useMemo(() => calculate(state.country, state.inputs, state.devices), [state]);
  const benchmark = useMemo(
    () => referenceCalc(state.country, state.inputs.people, state.level),
    [state.country, state.inputs.people, state.level],
  );
  const place = placeForPostcode(state.country, state.inputs.postcode);
  const placeLabel = place?.city
    ? `${place.city}${state.inputs.postcode ? ` (${state.inputs.postcode})` : ""}`
    : place?.region ?? state.country;
  const refLabel = `${T("householdOf")} ${state.inputs.people} · ${T("level" + state.level[0].toUpperCase() + state.level.slice(1))} · ${placeLabel} (${T("refProfile")})`;

  /* ---------- render ---------- */
  const i = state.inputs;
  const top = topMoves(state, benchmark.total);
  const others = otherMoves(state, benchmark.total);
  const selectedIds = state.planSelected.filter((id) => buildActions(state).some((a) => a.id === id));
  const sums = planSums(state, selectedIds.length ? selectedIds : top.map((a) => a.id));
  const contributionsKg = Object.values(state.contributions).reduce((a, b) => a + b, 0);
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

  const appCtx: CtxValue = {
    state, lang, T, calc, benchmark, refLabel, openQuality, setOpenQuality,
    openSections, setOpenSections, patch, setInput, update,
  };
  return (
    <Ctx.Provider value={appCtx}>
    <div className="app-wrap">
      <header className="topbar-in" style={{ padding: "6px 0" }}>
        <Link className="logo" href="/"><span className="logo-mark" aria-hidden>◐</span>{APP_NAME}</Link>
        <div style={{ marginLeft: "auto" }}>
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

      <nav className="tabs">
        {(["scan", "results", "plan", "whatif", "services", "sources"] as Tab[]).map((tb) => (
          <button key={tb} className={tab === tb ? "on" : ""} onClick={() => { setTab(tb); window.scrollTo(0, 0); }}>
            {T("tab" + tb[0].toUpperCase() + tb.slice(1))}
          </button>
        ))}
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

          <Section id="family" title={T("secFamily")}>
            <div className="field">
              <label>{T("country")}</label>
              <div className="stepper">
                <select value={state.country} onChange={(e) => patch((s) => { s.country = e.target.value as Country; s.inputs.postcode = ""; return s; })}>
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
                    onClick={() => patch((s) => { s.level = l; return s; })}>
                    {T("level" + l[0].toUpperCase() + l.slice(1))}
                  </button>
                ))}
              </div>
              <div className="hint">{T("refContext")}: {refLabel}</div>
            </div>
          </Section>

          <Section id="home" title={T("secHome")} cat="home">
            <Select id="heatingFuel" label={T("heatingFuel")} options={[
              ["gas", T("fuelGas")], ["oil", T("fuelOil")], ["heatpump", T("fuelHeatpump")],
              ["district", T("fuelDistrict")], ["wood", T("fuelWood")],
            ]} />
            <Field id="electricityKwh" label={T("electricity")} unit="kWh/yr" step={100}
              hint={`${T("elecHelp")} (${fmt(lang, i.people * 900 + 800)} kWh)`} />
            <div className="row" style={{ display: "flex", gap: 10, margin: "6px 0" }}>
              <button className="btn small ghost" onClick={() => setInput("electricityKwh", i.people * 900 + 800)}>{T("useValue")}</button>
            </div>
            <Field id="solarKwh" label={T("solar")} unit="kWh/yr" step={100} />
            <Field id="heatingKwh" label={T("heating")} unit="kWh/yr" step={500} />
            <div className="field">
              <label>{T("greenTariff")}</label>
              <div className="seg">
                <button className={!i.greenTariff ? "on" : ""} onClick={() => setInput("greenTariff", false)}>No</button>
                <button className={i.greenTariff ? "on" : ""} onClick={() => setInput("greenTariff", true)}>✓</button>
              </div>
            </div>
            <Field id="standbyWatts" label="Standby" unit="W" step={5} />
            <Field id="washCyclesWeek" label="Wash cycles" unit="/wk" />
            <Field id="oldBulbs" label="Old bulbs" unit="" />
          </Section>

          <Section id="food" title={T("secFood")} cat="food">
            <p className="muted">{T("foodIntro")}</p>
            <Field id="beefKgWeek" label={T("beef")} unit="kg/wk" step={0.1} />
            <Field id="porkKgWeek" label={T("pork")} unit="kg/wk" step={0.1} />
            <Field id="poultryKgWeek" label={T("poultry")} unit="kg/wk" step={0.1} />
            <Field id="cheeseKgWeek" label={T("cheese")} unit="kg/wk" step={0.1} />
            <Field id="milkLWeek" label={T("milk")} unit="L/wk" step={0.5} />
            <Field id="eggsWeek" label={T("eggs")} unit="/wk" />
            <Field id="breadKgWeek" label={T("bread")} unit="kg/wk" step={0.5} />
            <Field id="legumesKgWeek" label={T("legumes")} unit="kg/wk" step={0.1} />
            <Field id="foodSpendEurMonth" label={T("foodSpend")} unit="€/mo" step={10} />
          </Section>

          <Section id="mobility" title={T("secMobility")} cat="mobility">
            <Select id="carFuel" label={T("carFuel")} options={[
              ["petrol", T("fuelPetrol")], ["diesel", T("fuelDiesel")], ["hybrid", T("fuelHybrid")], ["electric", T("fuelElectric")],
            ]} />
            <Field id="carKm" label={T("carKm")} unit="km/yr" step={500} />
            <Field id="carCostEurMonth" label={T("carCost")} unit="€/mo" step={10} />
            {i.carKm > 0 && i.carCostEurMonth === 0 && <div className="warn">⚠ {T("carWarn")}</div>}
            <h4>{T("transitTitle")}</h4>
            <Field id="transitTripKm" label={T("transitTrip")} unit="km" step={2} />
            <Field id="transitDaysYear" label={T("transitDays")} unit="" step={5} />
            <Field id="transitPeople" label={T("transitPeople")} unit="" />
            <p className="info">= <b>{fmt(lang, i.transitTripKm * i.transitDaysYear * i.transitPeople)}</b> {T("transitDerived")}</p>
            <Field id="transitCostEurMonth" label={T("transitCost")} unit="€/mo" step={5} />
          </Section>

          <Section id="travel" title={T("secTravel")} cat="travel">
            <p className="muted">{T("travelIntro")}</p>
            <Field id="travelPeople" label={T("travelPeople")} unit="" />
            {([
              ["tripsNational", "modeNational", "kmNational", "costNationalEur", "tripsNational"],
              ["tripsContinental", "modeContinental", "kmContinental", "costContinentalEur", "tripsContinental"],
              ["tripsIntercontinental", "modeIntercontinental", "kmIntercontinental", "costIntercontinentalEur", "tripsInter"],
            ] as const).map(([trips, mode, km, cost, labelKey]) => (
              <div key={trips} style={{ borderTop: "1px dashed var(--line)", paddingTop: 8 }}>
                <Field id={trips} label={T(labelKey)} unit="/yr" step={0.5} />
                <Select id={mode} label={T("mode")} options={[
                  ["flight", T("modeFlight")], ["train", T("modeTrain")], ["car", T("modeCar")], ["bus", T("modeBus")],
                ]} />
                <Field id={km} label={T("kmAssumption")} unit="km" step={100} />
                <Field id={cost} label={T("costPerPerson")} unit="€" step={10} />
                <p className="small muted">= {fmt(lang, (i[trips] as number) * i.travelPeople * (i[km] as number))} passenger-km/yr</p>
              </div>
            ))}
            <Field id="hotelNights" label={T("hotelNights")} unit="" />
            <Field id="hotelStars" label={T("hotelStars")} unit="★" />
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
                <p className="small muted">= {fmt(lang, (i[bags] as number) * (i[kg] as number) * 52)} kg/yr</p>
              </div>
            ))}
            <Field id="wasteFeeEurMonth" label={T("wasteFee")} unit="€/mo" step={5} />
            <Field id="pfandEurMonth" label={T("pfand")} unit="€/mo" step={1} />
          </Section>

          <Section id="devices" title={T("secDevices")} cat="devices">
            <p className="muted">{T("devicesIntro")}</p>
            <div className="device-chips">
              {DEVICES.map((d) => (
                <button key={d.id} aria-pressed={!!state.devices[d.id]?.owned}
                  className={state.devices[d.id]?.owned ? "on" : ""}
                  onClick={() => patch((s) => { s.devices[d.id].owned = !s.devices[d.id].owned; return s; })}>
                  {T("device_" + d.id)}
                </button>
              ))}
            </div>
            {DEVICES.filter((d) => state.devices[d.id]?.owned).map((d) => {
              const s = state.devices[d.id];
              const setDev = (key: "count" | "ageYears" | "replaceYears" | "priceEur", v: number) =>
                patch((st) => { st.devices[d.id][key] = Math.max(0, v); return st; });
              return (
                <div key={d.id} style={{ borderTop: "1px dashed var(--line)", padding: "10px 0" }}>
                  <b>{T("device_" + d.id)}</b>{" "}
                  <span className="small muted">
                    {d.embodiedKg} kg CO₂e{d.embodiedRange ? ` (${d.embodiedRange})` : ""} ÷ {s.replaceYears} yr
                    = {fmt(lang, (d.embodiedKg * s.count) / Math.max(1, s.replaceYears))} kg CO₂e/yr ·{" "}
                    {fmt(lang, (d.weightKg * s.count) / Math.max(1, s.replaceYears), 1)} kg e-waste/yr ·{" "}
                    {fmtEur(lang, (s.priceEur * s.count) / Math.max(1, s.replaceYears))}/yr
                  </span>
                  {([["count", T("devCount")], ["ageYears", T("devAge")], ["replaceYears", T("devReplace")], ["priceEur", T("devPrice")]] as const).map(([key, label]) => (
                    <div className="field" key={key}>
                      <label>{label}</label>
                      <div className="stepper">
                        <button type="button" onClick={() => setDev(key, s[key] - (key === "priceEur" ? 50 : 1))}>−</button>
                        <input type="number" value={s[key]} onChange={(e) => setDev(key, parseFloat(e.target.value) || 0)} />
                        <button type="button" onClick={() => setDev(key, s[key] + (key === "priceEur" ? 50 : 1))}>+</button>
                      </div>
                    </div>
                  ))}
                </div>
              );
            })}
          </Section>

          <Section id="purchases" title={T("secPurchases")} cat="purchases">
            <p className="muted">{T("purchasesIntro")}</p>
            <Field id="clothesItems" label={T("clothes")} unit="/yr" step={5} />
            <Field id="electronicsItems" label={T("electronics")} unit="/yr" />
            <Field id="furnitureItems" label={T("furniture")} unit="/yr" />
            <Field id="otherItems" label={T("otherGoods")} unit="/yr" step={5} />
            <Field id="purchasesEurMonth" label={T("purchasesSpend")} unit="€/mo" step={10} />
            <p className="small muted">
              Destatis LWR 2024, family of 4: clothes/shoes €225/mo + furnishing/appliances €240/mo = €465/mo before toys/electronics.
            </p>
            <Field id="petsEurMonth" label={T("petsSpend")} unit="€/mo" step={5} />
            <Field id="petsKgYear" label={T("petsKg")} unit="kg/yr" step={1} />
            <Field id="secondHomeEurMonth" label={T("secondHomeSpend")} unit="€/mo" step={10} />
            <Field id="secondHomeKwh" label={T("secondHomeKwh")} unit="kWh/yr" step={100} />
          </Section>

          <Section id="work" title={T("secWork")} cat="work">
            <p className="muted">{T("workIntro")}</p>
            <Field id="workCarKm" label={T("workCarKm")} unit="km/yr" step={500} />
            <Field id="workFlights" label={T("workFlights")} unit="/yr" />
            <Field id="workEurMonth" label={T("workSpend")} unit="€/mo" step={10} />
          </Section>

          <div className="card">
            <h3 style={{ marginTop: 0 }}>★ {T("autonomy")}</h3>
            <p className="muted">{T("autonomyNote")}</p>
            <p>
              {i.solarKwh > 0 && <span className="chip" style={{ background: "#e2eed3" }}>☀ solar {fmt(lang, i.solarKwh)} kWh</span>}{" "}
              {i.greenTariff && <span className="chip" style={{ background: "#e2eed3" }}>green tariff</span>}{" "}
              {i.pfandEurMonth > 0 && <span className="chip" style={{ background: "#e2eed3" }}>Pfand</span>}
            </p>
          </div>

          <button className="btn" onClick={() => { setTab("results"); window.scrollTo(0, 0); }}>{T("seeResults")}</button>
        </>
      )}

      {tab === "results" && (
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
            <h2 className="serif" style={{ marginTop: 0 }}>{T("resultsTitle")}</h2>
            <p className="muted">{refLabel}</p>
            <div className="grid3">
              {([
                [T("tripleEur"), calc.total.eur, benchmark.total.eur, true],
                [T("tripleCo2"), calc.total.co2e, benchmark.total.co2e, false],
                [T("tripleWaste"), calc.total.waste, benchmark.total.waste, false],
              ] as Array<[string, number, number, boolean]>).map(([label, v, r, money]) => {
                const shown = (v * periodFactor) / divisor;
                const refShown = (r * periodFactor) / divisor;
                const delta = r > 0 ? Math.round(((v - r) / r) * 100) : 0;
                return (
                  <div key={label}>
                    <div className="muted small">{label}</div>
                    <div className="big-num">{money ? fmtEur(lang, shown) : `${fmt(lang, shown)} kg`}</div>
                    <div className={delta > 5 ? "delta-up" : delta < -5 ? "delta-down" : "muted"}>
                      {delta > 0 ? "+" : ""}{delta}% · {T("ref")} {money ? fmtEur(lang, refShown) : `${fmt(lang, refShown)} kg`}
                    </div>
                    <div className="bars">
                      <div className="bar-row"><span>{T("yours")}</span>
                        <div className="bar-track"><div className="bar-fill" style={{ width: `${Math.min(100, (v / Math.max(v, r)) * 100)}%`, background: delta > 15 ? "var(--red)" : delta < -10 ? "var(--green)" : "var(--ochre)" }} /></div>
                        <span>{money ? fmtEur(lang, v / divisor) : fmt(lang, v / divisor)}</span></div>
                      <div className="bar-row"><span>{T("ref")}</span>
                        <div className="bar-track"><div className="bar-fill" style={{ width: `${Math.min(100, (r / Math.max(v, r)) * 100)}%`, background: "var(--muted)" }} /></div>
                        <span>{money ? fmtEur(lang, r / divisor) : fmt(lang, r / divisor)}</span></div>
                    </div>
                  </div>
                );
              })}
            </div>
            <p className="small muted">
              CO₂ {fmt(lang, calc.co2Only)} kg of {fmt(lang, calc.total.co2e)} kg CO₂e
              {calc.flightNonCo2 > 0 && ` · flight non-CO₂ ≈ ${fmt(lang, calc.flightNonCo2)} kg shown separately`} ·{" "}
              {fmt(lang, calc.bagsWasteKg)} kg bags today + {fmt(lang, calc.futureWasteKg)} kg future waste
            </p>
            <div className="scale">
              <span className="pin" style={{ left: `${Math.min(96, Math.max(4, (calc.total.co2e / Math.max(1, benchmark.total.co2e)) * 50))}%` }}>{T("yours")}</span>
            </div>
            <div className="scale-labels"><span>{T("levelEssential")}</span><span>{T("levelMedium")}</span><span>{T("levelComfort")}</span><span>{T("levelLuxus")}</span></div>
            {anchorsFor(state.country, i.postcode).map((a) => <p key={a} className="small muted">⚓ {a}</p>)}
          </div>

          {(Object.keys(calc.byCategory) as CategoryId[])
            .filter((c) => c !== "work")
            .sort((a, b) => {
              const score = (c: CategoryId) => Math.max(
                calc.byCategory[c].eur / Math.max(1, benchmark.byCategory[c].eur),
                calc.byCategory[c].co2e / Math.max(1, benchmark.byCategory[c].co2e),
                calc.byCategory[c].waste / Math.max(1, benchmark.byCategory[c].waste));
              return score(b) - score(a);
            })
            .map((cat, idx) => {
              const st = stateOf(calc.byCategory[cat], benchmark.byCategory[cat]);
              const titleKey = { home: "secHome", food: "secFood", mobility: "secMobility", travel: "secTravel", waste: "secWaste", purchases: "secPurchases", devices: "secDevices", work: "secWork" }[cat];
              return (
                <details key={cat} className="section-card" open={idx < 3 && st === "over"}>
                  <summary>
                    <div className="sec-head">
                      <h3>{st === "over" ? `${idx + 1}. ` : ""}{T(titleKey)}</h3>
                      <span className={`chip ${st === "over" ? "badge-over" : st === "good" ? "badge-good" : "badge-in"}`}>
                        {st === "over" ? T("tooMuch") : st === "good" ? T("bravo") : T("inLine")}
                      </span>
                      {tripleLine(lang, T, calc.byCategory[cat], benchmark.byCategory[cat])}
                    </div>
                    <div className="small muted">{T("refContext")}: {refLabel}</div>
                  </summary>
                  <div className="sec-body">
                    {alreadyDone(state).filter((d) =>
                      (cat === "travel" && ["hotel3", "noHotel", "alreadyTrain"].includes(d)) ||
                      (cat === "food" && d === "beef0") || (cat === "mobility" && d === "car0") ||
                      (cat === "devices" && d === "phone5")).map((d) => (
                      <p key={d} className="info">✓ {T("already" + d[0].toUpperCase() + d.slice(1))}</p>
                    ))}
                    <h4>🌱 {T("coachReduce")}</h4>
                    {catActions(state, cat).slice(0, 4).map((a) => <ActionCard key={a.id} a={a} />)}
                    <h4>🤝 {T("servicesHelp")}</h4>
                    <ul>
                      {(catServicesFor(state)[cat] ?? []).map(([name, url, kind]) => (
                        <li key={name}><a href={url} target="_blank" rel="noreferrer">{name} ↗</a>{" "}
                          <span className="chip" style={{ background: "var(--paper2)" }}>{kind}</span></li>
                      ))}
                    </ul>
                  </div>
                </details>
              );
            })}

          <div className="card">
            <h3 style={{ marginTop: 0 }}>{T("secWork")}</h3>
            {tripleLine(lang, T, calc.work, benchmark.work)}
            <p className="muted small">{T("workIntro")}</p>
          </div>

          <div className="card">
            <h3 style={{ marginTop: 0 }}>{T("refineTitle")}</h3>
            <p className="muted">
              {T("reliability")}: {Object.values(state.quality).includes("unknown") ? "low" : Object.keys(state.quality).length ? "medium" : "medium"} ·{" "}
              {Object.entries(state.quality).filter(([, q]) => q === "unknown").map(([k]) => k).join(", ") || T("refineFirst") + ": " + (i.beefKgWeek > 0 ? T("beef") : T("heating"))}
            </p>
            <button className="btn small" onClick={() => setTab("scan")}>{T("tabScan")}</button>
          </div>
        </>
      )}

      {tab === "plan" && (
        <>
          <div className="card">
            <h2 className="serif" style={{ marginTop: 0 }}>{T("planTitle")}</h2>
            <p className="muted">{T("planSub")}</p>
            <p style={{ fontSize: 19 }}>
              <b>{top.length}</b> → −{fmt(lang, Math.abs(top.reduce((a, x) => a + x.effect.co2e, 0)))} kg CO₂e/yr ·{" "}
              −{fmtEur(lang, Math.abs(top.reduce((a, x) => a + x.effect.eur, 0)))}/yr ·{" "}
              −{fmt(lang, Math.abs(top.reduce((a, x) => a + x.effect.waste, 0)))} kg/yr
            </p>
          </div>
          <h3>{T("topMoves")}</h3>
          {top.map((a, idx) => <ActionCard key={a.id} a={a} rank={idx + 1} />)}

          <div className="card">
            <h3 style={{ marginTop: 0 }}>{T("myPlan")} ({selectedIds.length || top.length})</h3>
            <div className="seg">
              <button className={state.horizonMonths === 1 ? "on" : ""} onClick={() => patch((s) => { s.horizonMonths = 1; return s; })}>{T("thisMonth")}</button>
              <button className={state.horizonMonths === 3 ? "on" : ""} onClick={() => patch((s) => { s.horizonMonths = 3; return s; })}>{T("threeMonths")}</button>
            </div>
            <p>
              {T("expectedByCheckin")}: −{fmtEur(lang, Math.abs(sums.eur) * state.horizonMonths / 12)} ·{" "}
              −{fmt(lang, Math.abs(sums.co2e) * state.horizonMonths / 12)} kg CO₂e ·{" "}
              −{fmt(lang, Math.abs(sums.waste) * state.horizonMonths / 12)} kg
            </p>
            <p>
              {T("today")} {fmtEur(lang, calc.total.eur)} · {fmt(lang, calc.total.co2e)} kg CO₂e · {fmt(lang, calc.total.waste)} kg
              {" → "}{T("withPlan")} {fmtEur(lang, calc.total.eur + sums.eur)} · {fmt(lang, calc.total.co2e + sums.co2e)} kg · {fmt(lang, calc.total.waste + sums.waste)} kg
              {" "}({T("ref")} {fmtEur(lang, benchmark.total.eur)} · {fmt(lang, benchmark.total.co2e)} kg · {fmt(lang, benchmark.total.waste)} kg)
            </p>
            <table className="src"><tbody>
              <tr><td>{T("gross")}</td><td>{fmt(lang, calc.total.co2e)} kg CO₂e/yr</td></tr>
              <tr><td>{T("reductions")}</td><td>−{fmt(lang, Math.abs(sums.co2e))} kg/yr</td></tr>
              <tr><td>{T("contributions")}</td><td>{fmt(lang, contributionsKg)} kg/yr</td></tr>
              <tr><td>{T("residue")}</td><td>{fmt(lang, Math.max(0, calc.total.co2e + sums.co2e - contributionsKg))} kg/yr</td></tr>
            </tbody></table>
            <p className="muted small">{T("ambition")}: {fmt(lang, benchmark.total.co2e * 0.8)} kg CO₂e/yr</p>
          </div>

          <div className="card">
            <h3 style={{ marginTop: 0 }}>{T("checkinTitle")}</h3>
            {top.map((a) => (
              <div key={a.id} className="field">
                <label>{T(a.id.startsWith("swap-") ? `swap_${a.id.slice(5)}` : `act_${a.id}`)}</label>
                <div className="seg">
                  {(["done", "partial", "no"] as const).map((v) => (
                    <button key={v} className={state.checkin[a.id] === v ? "on" : ""}
                      onClick={() => patch((s) => { s.checkin[a.id] = v; s.checkNothing = false; return s; })}>
                      {T(v)}
                    </button>
                  ))}
                </div>
              </div>
            ))}
            <button className="btn small ghost" onClick={() => patch((s) => { s.checkNothing = true; return s; })}>
              {T("checkNothing")}{state.checkNothing ? " ✓" : ""}
            </button>
            <p className="muted small">
              {T("promised")}: −{fmtEur(lang, Math.abs(sums.eur) * state.horizonMonths / 12)} / −{fmt(lang, Math.abs(sums.co2e) * state.horizonMonths / 12)} kg CO₂e ·{" "}
              {T("actual")}: −{fmt(lang, top.reduce((acc, a) => acc + Math.abs(a.effect.co2e) * (state.checkin[a.id] === "done" ? 1 : state.checkin[a.id] === "partial" ? 0.5 : 0), 0) * state.horizonMonths / 12)} kg CO₂e
            </p>
          </div>

          <details className="section-card">
            <summary><div className="sec-head"><h3>{T("otherMoves")} ({others.length})</h3></div></summary>
            <div className="sec-body">{others.map((a) => <ActionCard key={a.id} a={a} />)}</div>
          </details>
        </>
      )}

      {tab === "whatif" && (
        <>
          <p className="muted">{T("planSub")}</p>
          {buildActions(state).slice(0, 8).map((a) => <ActionCard key={a.id} a={a} />)}
          {alreadyDone(state).map((d) => (
            <p key={d} className="info">✓ {T("already" + d[0].toUpperCase() + d.slice(1))}</p>
          ))}
        </>
      )}

      {tab === "services" && (
        <>
          <h2 className="serif">{T("servicesTitle")}</h2>
          <p className="muted">{T("servicesSub")}</p>
          <div className="grid2">
            {Object.entries(catServicesFor(state)).flatMap(([cat, list]) =>
              list.map(([name, url, kind]) => (
                <div className="card" key={cat + name} style={{ margin: 0 }}>
                  <b><a href={url} target="_blank" rel="noreferrer">{name} ↗</a></b>{" "}
                  <span className="chip" style={{ background: "var(--paper2)" }}>{kind}</span>
                  <div className="small muted">{cat}</div>
                </div>
              )))}
          </div>
          <div className="card">
            <h3 style={{ marginTop: 0 }}>Compensation unit prices (verified 2026-12-28)</h3>
            <table className="src"><tbody>
              {COMP_PROVIDERS.map((p) => (
                <tr key={p.id}>
                  <td><a href={p.url} target="_blank" rel="noreferrer">{p.name} ↗</a></td>
                  <td>{p.register}</td><td>{p.note}</td>
                </tr>
              ))}
            </tbody></table>
          </div>
        </>
      )}

      {tab === "sources" && (
        <>
          <h2 className="serif">{T("sourcesTitle")}</h2>
          <p className="muted">{T("sourcesSub")}</p>
          <div className="card" style={{ overflowX: "auto" }}>
            <table className="src">
              <thead><tr><th>Factor</th><th>Value</th><th>Source</th><th>Perimeter</th></tr></thead>
              <tbody>
                {FACTORS.map((f) => (
                  <tr key={f.id}>
                    <td><a href={f.url} target="_blank" rel="noreferrer">{f.id} ↗</a></td>
                    <td>{f.value}</td><td>{f.source}</td><td>{f.perimeter}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="warn">
            Excluded for lack of a solid factor: waste-treatment emissions, wood/pellets & district-heating split,
            hotel star split for Italy, embodied CO₂e of generic purchases/pets (only € + future kg),
            local € anchor. Declared gaps — never filled with plausible numbers.
          </div>
        </>
      )}
    </div>
    </Ctx.Provider>
  );
}
