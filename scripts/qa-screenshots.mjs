// Local QA screenshots (gitignored output in qa/). Run against `npm start`.
import { chromium } from "playwright-core";
import { mkdirSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";

const base = process.env.QA_BASE ?? "http://localhost:3100";
const cache = path.join(homedir(), ".cache/ms-playwright");
const shellDir = readdirSync(cache).find((d) => d.startsWith("chromium_headless_shell"));
const executablePath = path.join(cache, shellDir, "chrome-headless-shell-linux64/chrome-headless-shell");

mkdirSync("qa", { recursive: true });
const browser = await chromium.launch({ executablePath });

async function shot(name, url, width, height, actions) {
  const page = await browser.newPage({ viewport: { width, height } });
  const errors = [];
  page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.goto(url, { waitUntil: "networkidle" });
  if (actions) await actions(page);
  await page.waitForTimeout(600);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  await page.screenshot({ path: `qa/${name}.png` });
  console.log(name, "overflowX:", overflow, "consoleErrors:", errors.length, errors.slice(0, 3));
  await page.close();
}

await shot("landing-desktop", `${base}/`, 1280, 900);
await shot("landing-phone", `${base}/`, 390, 844);
await shot("app-scan-phone", `${base}/app`, 390, 844);
await shot("app-results-phone", `${base}/app`, 390, 844, async (page) => {
  await page.getByRole("button", { name: "Results", exact: true }).click();
});
await shot("app-plan-phone", `${base}/app`, 390, 844, async (page) => {
  await page.getByRole("button", { name: "Your plan", exact: true }).click();
});
await shot("app-desktop", `${base}/app`, 1280, 900);

// Persistence + focus check: type in a field, reload, value restored.
{
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  await page.goto(`${base}/app`, { waitUntil: "networkidle" });
  const people = page.locator("#f-people");
  await people.click();
  await people.fill("4");
  const focused = await page.evaluate(() => document.activeElement?.id);
  await page.reload({ waitUntil: "networkidle" });
  const restored = await page.locator("#f-people").inputValue();
  console.log("focus-after-type:", focused, "people-after-reload:", restored);
  await page.close();
}

await browser.close();
