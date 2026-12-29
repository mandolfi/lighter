# Lighter

**Live lighter — for your wallet and the planet.**

Free household coach that shows what your choices cost in three separate
accounts — **euros, kg CO₂e and kg of waste** — compares you with a
reference household like yours, and proposes the few Pareto moves that
matter, each with how-to steps and a service that makes it easy.

- Landing page at `/`, the app at `/app` — a 6-step journey: Scan → Report →
  What if…? → Other levers → Your promise (final review) → Your checkpoints
  (quarterly), plus Sources. Moves are chosen only in What if…? ("I'll do it"
  or "Compensate it"); compensations are settled in Other levers.
- Installable PWA: manifest, leaf-L icons rendered from code (no binaries in
  the repo), network-first service worker; data stays on the device.
- English (default), Italiano, Deutsch. Germany and Italy data.
- **No account, no database, no env vars.** Data autosaves on the device
  (localStorage), with JSON export/import and delete. Postcode never leaves
  the device; no external APIs are called.
- Scan = reality, What if… = simulation, Your promise = a declared goal
  with frozen baseline, quarterly check-ins and a final verdict after 12 months.
  Scenarios and promises never rewrite the scan.
- Factors from official sources (UBA, ifeu, ADEME, Destatis, ISPRA,
  Eurostat…), each with source, year and perimeter in the Sources tab.
  Local central values, never silent global worst cases. Contributions
  (compensation) live in a separate account and are never subtracted from
  the footprint. Where no solid factor exists, the gap is declared.

## Develop

```bash
npm install
npm run dev        # http://localhost:3000
npm test           # vitest — core calculation regression cases
npm run typecheck
npm run lint
npm run build
```

## Publish (GitHub + Vercel)

Repository: `mandolfi/lighter`. Import into Vercel (team PropTech) as a
standard Next.js project — **no environment variables, no database, no
login providers to configure**. Production deploy from `main`.

## Notes

- Product name lives in one constant: `APP_NAME` in `lib/config.ts`
  (currently **Lighter**, chosen 2026-12-28).
- Imagery is remote Unsplash URLs (verified reachable), so the repo stays
  text-only; the only binary-free asset is `public/icon.svg`.
- localStorage key keeps the prototype key
  (`prototipo-impatto-ambientale:v1`) and the importer also accepts the
  prototype's JSON export shape, so device data/backups carry over.
- QA screenshots are generated locally into `qa/` (gitignored).
