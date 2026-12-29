"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { APP_NAME, APP_TAGLINE, STORAGE_KEY } from "@/lib/config";
import { t } from "@/lib/i18n";
import type { Lang } from "@/lib/model";
import { LogoMark } from "./Logo";
import { InstallButton } from "./InstallButton";

const IMG = {
  hero: "https://images.unsplash.com/photo-1542838132-92c53300491e?w=1400&q=80&auto=format&fit=crop",
  market: "https://images.unsplash.com/photo-1488459716781-31db52582fe9?w=1200&q=80&auto=format&fit=crop",
  food: "https://images.unsplash.com/photo-1512621776951-a57141f2eefd?w=1200&q=80&auto=format&fit=crop",
  travel: "https://images.unsplash.com/photo-1476514525535-07fb3b4ae5f1?w=1200&q=80&auto=format&fit=crop",
};

export function LangSwitch({ lang, setLang }: { lang: Lang; setLang: (l: Lang) => void }) {
  return (
    <div className="langswitch" role="group" aria-label={t(lang, "language")}>
      {(["en", "it", "de"] as Lang[]).map((l) => (
        <button key={l} className={lang === l ? "on" : ""} onClick={() => setLang(l)}>
          {l.toUpperCase()}
        </button>
      ))}
    </div>
  );
}

export default function Landing() {
  const [lang, setLangState] = useState<Lang>("en");

  useEffect(() => {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        const l = parsed?.data?.lang ?? parsed?.data?.L;
        if (l === "en" || l === "it" || l === "de") {
          // eslint-disable-next-line react-hooks/set-state-in-effect -- restore saved language after hydration
          setLangState(l);
        }
      }
    } catch { /* fresh visitor */ }
  }, []);

  const setLang = (l: Lang) => {
    setLangState(l);
    document.documentElement.lang = l;
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed?.data) { parsed.data.lang = l; localStorage.setItem(STORAGE_KEY, JSON.stringify(parsed)); }
      }
    } catch { /* ignore */ }
  };

  const T = (k: string) => t(lang, k);
  const cats = ["catHome", "catFood", "catMobility", "catTravel", "catWaste", "catPurchases", "catPets", "catDevices", "catWork"];

  return (
    <>
      <header className="topbar">
        <div className="wrap topbar-in">
          <Link className="logo" href="/">
            <LogoMark />{APP_NAME}
          </Link>
          <nav className="topnav">
            <a href="#how">{T("navHow")}</a>
            <a href="#coach">{T("navCoach")}</a>
            <a href="#honesty">{T("navHonesty")}</a>
            <a href="#faq">{T("navFaq")}</a>
            <LangSwitch lang={lang} setLang={setLang} />
            <Link className="btn small" href="/app">{T("ctaApp")}</Link>
          </nav>
        </div>
      </header>

      <main className="wrap">
        <section className="hero">
          <div className="hero-grid">
            <div>
              <div className="eyebrow">{T("heroKicker")}</div>
              <h1>{T("heroTitle")}</h1>
              <p className="lead">{T("heroSub")}</p>
              <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center" }}>
                <Link className="btn" href="/app">{T("ctaStart")} →</Link>
                <InstallButton lang={lang} />
              </div>
              <div className="hero-note">{T("heroNote")}</div>
            </div>
            <figure className="hero-photo">
              {/* eslint-disable-next-line @next/next/no-img-element -- remote Unsplash, no binary in repo */}
              <img src={IMG.hero} alt="" />
              <figcaption>{APP_TAGLINE[lang]}</figcaption>
            </figure>
          </div>

          <div className="triple">
            <div className="triple-card">
              <span className="dot" style={{ background: "var(--ochre)" }} /><b>{T("tripleEur")}</b>
              <div className="big">€</div><p>{T("tripleEurSub")}</p>
            </div>
            <div className="triple-card">
              <span className="dot" style={{ background: "var(--olive)" }} /><b>{T("tripleCo2")}</b>
              <div className="big">kg CO₂e</div><p>{T("tripleCo2Sub")}</p>
            </div>
            <div className="triple-card">
              <span className="dot" style={{ background: "#bc6c25" }} /><b>{T("tripleWaste")}</b>
              <div className="big">kg</div><p>{T("tripleWasteSub")}</p>
            </div>
          </div>
        </section>

        <section className="section" id="how">
          <div className="eyebrow">{APP_NAME}</div>
          <h2>{T("howTitle")}</h2>
          <div className="steps">
            <div className="step"><h3>{T("how1t")}</h3><p>{T("how1")}</p></div>
            <div className="step"><h3>{T("how2t")}</h3><p>{T("how2")}</p></div>
            <div className="step"><h3>{T("how3t")}</h3><p>{T("how3")}</p></div>
            <div className="step"><h3>{T("how4t")}</h3><p>{T("how4")}</p></div>
            <div className="step"><h3>{T("how5t")}</h3><p>{T("how5")}</p></div>
            <div className="step"><h3>{T("how6t")}</h3><p>{T("how6")}</p></div>
          </div>
          <div className="photo-band">
            {/* eslint-disable-next-line @next/next/no-img-element -- remote Unsplash */}
            <figure><img src={IMG.market} alt="" /><figcaption>{T("catFood")}</figcaption></figure>
            {/* eslint-disable-next-line @next/next/no-img-element -- remote Unsplash */}
            <figure><img src={IMG.food} alt="" /><figcaption>{T("catHome")}</figcaption></figure>
            {/* eslint-disable-next-line @next/next/no-img-element -- remote Unsplash */}
            <figure><img src={IMG.travel} alt="" /><figcaption>{T("catTravel")}</figcaption></figure>
          </div>
          <h2 style={{ marginTop: 44 }}>{T("catTitle")}</h2>
          <div className="catgrid">
            {cats.map((c) => <div key={c}>{T(c)}</div>)}
          </div>
        </section>

        <section className="band" id="coach">
          <div className="eyebrow" style={{ color: "#cde6ae" }}>{T("navCoach")}</div>
          <h2>{T("coachTitle")}</h2>
          <p className="sub">{T("coachSub")}</p>
          <Link className="btn" href="/app" style={{ marginTop: 18 }}>{T("ctaStart")} →</Link>
        </section>

        <section className="section" id="honesty">
          <div className="eyebrow">{T("navHonesty")}</div>
          <h2>{T("honestyTitle")}</h2>
          <div className="honesty">
            <div>{T("honesty1")}</div><div>{T("honesty2")}</div>
            <div>{T("honesty3")}</div><div>{T("honesty4")}</div>
          </div>
        </section>

        <section className="section faq" id="faq">
          <h2>{T("faqTitle")}</h2>
          {[1, 2, 3, 4].map((n) => (
            <details key={n}>
              <summary>{T(`faq${n}q`)}</summary>
              <p>{T(`faq${n}a`)}</p>
            </details>
          ))}
        </section>

        <section className="cta-band">
          <h2 className="serif" style={{ fontSize: 34, margin: "0 0 12px" }}>{APP_TAGLINE[lang]}</h2>
          <Link className="btn" href="/app">{T("ctaStart")} →</Link>
          <div className="hero-note">{T("heroNote")}</div>
        </section>
      </main>

      <footer>
        <div className="wrap">
          <b>{APP_NAME}</b> — {T("footerNote")}
        </div>
      </footer>
    </>
  );
}
