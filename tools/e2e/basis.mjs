// Gemeinsame Basis der Browsertests: Playwright finden, Browser starten.
//
// Playwright ist bewusst KEINE Abhängigkeit des Projekts (die App braucht
// es nicht). Gesucht wird in dieser Reihenfolge:
//   1. E2E_PLAYWRIGHT=/pfad/zu/node_modules/playwright
//   2. lokal installiertes „playwright"
//   3. global installiertes („npm i -g playwright")
import { createRequire } from 'node:module';
import { execSync } from 'node:child_process';
import { existsSync } from 'node:fs';

const require = createRequire(import.meta.url);

function ladePlaywright() {
  const kandidaten = [process.env.E2E_PLAYWRIGHT, 'playwright'];
  try { kandidaten.push(`${execSync('npm root -g', { encoding: 'utf8' }).trim()}/playwright`); } catch { /* ohne npm */ }
  for (const k of kandidaten) {
    if (!k) continue;
    try { return require(k); } catch { /* nächster */ }
  }
  throw new Error('Playwright nicht gefunden. Einmalig: „npm i -g playwright && npx playwright install chromium" '
    + '— oder E2E_PLAYWRIGHT=/pfad/zu/node_modules/playwright setzen.');
}

export const pw = ladePlaywright();

/** Vorinstalliertes Chromium nutzen, falls vorhanden (E2E_CHROMIUM überschreibt). */
const chromium = process.env.E2E_CHROMIUM ?? (existsSync('/opt/pw-browsers/chromium') ? '/opt/pw-browsers/chromium' : null);
export const START = chromium ? { executablePath: chromium } : {};

/** Adresse der laufenden App (lauf.mjs startet sie und setzt E2E_BASIS). */
export const BASIS = process.env.E2E_BASIS ?? 'http://localhost:5196';

/**
 * Standort-Auswahl (Komponente StandortAuswahl) bedienen: Feld öffnen,
 * Suchtext eingeben und die passende Option wählen.
 *   await standortWaehlen(pg, '#ag', 'Arval')            → erste Option, die „Arval" enthält
 *   await standortWaehlen(pg, '#ag', 'Arval · Bremen')   → genau dieser Standort
 */
export async function standortWaehlen(pg, selector, text) {
  const feld = pg.locator(selector);
  await feld.waitFor({ timeout: 15000 });
  await feld.click();
  await feld.fill(text);
  const liste = pg.locator(`#${(await feld.getAttribute('aria-controls'))}`);
  const option = liste.getByRole('option').filter({ hasText: text }).first();
  await option.waitFor({ timeout: 10000 });
  await option.dispatchEvent('mousedown');
}

/**
 * Fester Testtag für kalenderabhängige Tests (Tourenliste zeigt standardmäßig
 * den aktuellen Monat). Browser-Uhr auf diesen Tag stellen und relative
 * Testdaten von hier aus rechnen — sonst brechen Tests am Monatswechsel.
 */
export const TESTTAG = '2026-11-12T10:00:00';
export const TESTTAG_MS = Date.parse(TESTTAG);
export async function festeUhr(ctx) {
  await ctx.clock.setFixedTime(new Date(TESTTAG));
}
