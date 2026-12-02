// Browsertest: Einstellungen → E-Mail-Vorlagen (Übersicht, Editor mit
// Platzhaltern, Vorschau mit echter Tour, unbekannte Platzhalter,
// Standard zurücksetzen, Formular-Mails, Weiterleitung der alten Seite).
import { erechnungUmgebung, pruefer, UID } from './erechnung-umgebung.mjs';
const OUT = process.argv[2]; const THEME = process.argv[3] ?? 'light'; const MOBIL = process.argv[4] === 'mobil';
const { pr, ende } = pruefer();
const { b, ctx, pg, B, s, settings, log } = await erechnungUmgebung({ OUT, THEME, MOBIL });

const TOUR = {
  id: 't9', tour_id: 'T-2026-0900', start_stadt: 'Bremen', ziel_stadt: 'Hamburg', rueckfuehrung_stadt: null, adresse_start: 'Weg 1, 28195 Bremen', adresse_ziel: null, adresse_rueckfuehrung: null,
  zeit_start: '08:00', zeit_ziel: null, zeit_rueckfuehrung: null, startdatum: '2026-11-10', enddatum: '2026-11-11', tourenart: 'AB', kennzeichen: ['HB-VO 42'], fin: 'WVW123', fin_rueck: null,
  fahrzeugmodell: 'Golf', fahrzeugmodell_rueck: null, kundenname: 'Kunde Vorschau', info: null, fahrer_honorar: 95, auftraggeber_id: 'ag1', niederlassung_id: null,
  auftraggeber: { name: 'EN-Kunde GmbH' }, fahrer: { vorname: 'Fritz', nachname: 'Fahrer', user: null },
};
const TPL = {
  id: 'tpl1', name: 'Übergabeprotokoll', archiviert: false, schema: { sections: [{ fields: [{ id: 'kennzeichen', type: 'text' }] }] }, pdfs: [],
  email_config: { confirmation: { enabled: true, recipient_self: true, recipient_fahrer: false, recipient_extra: '', from: 'info@maja-logistik.de', subject: 'Bestätigung {kennzeichen}', body: 'Hallo', attach_pdf_ids: [] } },
  email_config_geaendert_am: '2026-11-01T10:00:00Z', email_config_geaendert_von: UID,
};
const tplPatch = [];
const stempel = {};
await ctx.route('**/*', async (r) => {
  const req = r.request(); const u = new URL(req.url());
  if (u.hostname !== 'stub.supabase.co') return r.fallback();
  const json = (x, status = 200) => r.fulfill({ status, contentType: 'application/json', body: JSON.stringify(x) });
  const obj = (req.headers()['accept'] ?? '').includes('vnd.pgrst.object');
  const p = u.pathname; const m = req.method(); const sp = u.searchParams;
  if (p === '/rest/v1/app_settings' && m === 'GET' && (sp.get('key') ?? '').startsWith('in.')) {
    const keys = sp.get('key').replace(/^in\.\(|\)$/g, '').split(',').map((k) => k.replace(/"/g, ''));
    return json(keys.filter((k) => stempel[k]).map((k) => ({ key: k, updated_at: stempel[k], geaendert_von: UID })));
  }
  if (p === '/rest/v1/app_settings' && m === 'POST') {
    const x = JSON.parse(req.postData()); stempel[x.key] = '2026-11-12T10:00:00Z'; // Trigger (Migration 123)
    return r.fallback();
  }
  if (p === '/rest/v1/touren') {
    if ((sp.get('id') ?? '').startsWith('eq.')) return obj ? json(TOUR) : json([TOUR]);
    return json([{ id: TOUR.id, tour_id: TOUR.tour_id, start_stadt: TOUR.start_stadt, ziel_stadt: TOUR.ziel_stadt, startdatum: TOUR.startdatum }]);
  }
  if (p === '/rest/v1/formular_templates') {
    if (m === 'PATCH') { const x = JSON.parse(req.postData()); tplPatch.push(x); Object.assign(TPL, x, { email_config_geaendert_am: '2026-11-12T10:00:00Z' }); return json([], 200); }
    if ((sp.get('id') ?? '').startsWith('eq.')) return obj ? json(TPL) : json([TPL]);
    return json([TPL, { ...TPL, id: 'tpl2', name: 'Ohne Mails', email_config: null, email_config_geaendert_am: null, email_config_geaendert_von: null }]);
  }
  return r.fallback();
});

// ---- Alte Seite leitet weiter
await pg.goto(`${B}/einstellungen/auftrags-email`);
await pg.locator('#ev-subject').waitFor({ timeout: 15000 });
pr('Alte Seite „Auftrags-E-Mail" leitet auf E-Mail-Vorlagen → Auftrags-Mail weiter', pg.url().endsWith('/einstellungen/email-vorlagen/auftrag'));

// ---- Übersicht
await pg.goto(`${B}/einstellungen/email-vorlagen`);
await pg.getByTestId('vorlagen-liste').waitFor({ timeout: 15000 });
const liste = await pg.getByTestId('vorlagen-liste').innerText();
pr('Übersicht: Auftrags-, Belege-, Rechnungs-Mail mit Zweck und „zuletzt geändert"',
  ['Auftrags-Mail an Fahrer', 'Belege-Mail', 'Rechnungs-Mail', 'Zuletzt geändert: noch nie gespeichert'].every((t) => liste.includes(t)), liste);
await pg.getByTestId('formular-mails').getByRole('link', { name: 'Übergabeprotokoll' }).waitFor({ timeout: 8000 });
const fm = await pg.getByTestId('formular-mails').innerText();
pr('Formular-Mails: Vorlage mit aktiven Mails (Bestätigung) + geändert von', fm.includes('Bestätigung') && fm.includes('von Ad Min') && !fm.includes('Ohne Mails ·'), fm);
const fest = await pg.getByTestId('feste-vorlagen').innerText();
pr('Feste Texte angezeigt (Gutschrift/Storno, E-Rechnungs-Hinweis, Brief, Ablehnung, Zugang)',
  ['Gutschrift / Storno / Teilgutschrift', 'Hinweis E-Rechnung', 'Brief per E-Mail', 'Tour-Ablehnung', 'Zugang-Antwort'].every((t) => fest.includes(t)), fest);
const nav = await pg.getByRole('navigation').filter({ hasText: 'Preislisten' }).innerText();
pr('Navigation: „E-Mail-Vorlagen" statt „Auftrags-E-Mail"', nav.includes('E-Mail-Vorlagen') && !nav.includes('Auftrags-E-Mail'));
await s('vorlagen_uebersicht');

// ---- Auftrags-Mail: Vorschau mit echter Tour, Platzhalter, Fehler, Speichern, Standard
await pg.getByTestId('vorlage-auftrag').click();
await pg.getByTestId('vorschau-betreff').waitFor({ timeout: 15000 });
const betreff = await pg.getByTestId('vorschau-betreff').innerText();
const text = await pg.getByTestId('vorschau-text').innerText();
pr('Vorschau mit echter Tour: Betreff/Text aufgelöst, leere Zeilen entfallen', betreff === 'Fahrauftrag T-2026-0900 — Bremen nach Hamburg am 10.11.2026'
  && text.includes('Hallo Fritz Fahrer,') && text.includes('Kennzeichen: HB-VO 42') && text.includes('Honorar: 95,00 €') && !text.includes('Kennzeichen Rück'), { betreff, text });
const chips = await pg.getByTestId('platzhalter').innerText();
pr('Platzhalter: {niederlassung} vorhanden, keine Vergütung des Auftraggebers', chips.includes('{niederlassung}') && !/verguetung|preis/i.test(chips), chips);
await pg.locator('#ev-subject').click();
await pg.locator('#ev-subject').press('End');
await pg.getByTestId('platzhalter').getByRole('button', { name: '{niederlassung}' }).click();
pr('Klick auf Platzhalter fügt ihn in den Betreff ein', (await pg.locator('#ev-subject').inputValue()).endsWith('{niederlassung}'));
await pg.locator('#ev-body').fill('Hallo {fahrer_name}, Vergütung: {verguetung}');
await pg.getByTestId('unbekannte-platzhalter').waitFor({ timeout: 3000 });
await pg.getByRole('button', { name: 'Speichern', exact: true }).click();
await pg.getByRole('alert').getByText('Unbekannte Platzhalter: {verguetung}').waitFor({ timeout: 3000 });
pr('Unbekannter Platzhalter → Fehler, nichts gespeichert', !log.settingsUp.some((x) => x.key === 'auftrags_email'));
await s('vorlage_fehler');
await pg.locator('#ev-body').fill('Hallo {fahrer_name}, Tour {tour_id}');
await pg.getByRole('button', { name: 'Speichern', exact: true }).click();
await pg.getByRole('status').getByText('Gespeichert.').waitFor({ timeout: 5000 });
pr('Speichern: Vorlage gespeichert (Betreff mit {niederlassung}, neuer Text)', settings.auftrags_email?.body === 'Hallo {fahrer_name}, Tour {tour_id}' && settings.auftrags_email?.subject.endsWith('{niederlassung}'), settings.auftrags_email);
pr('Zuletzt geändert am/von wird angezeigt', (await pg.getByTestId('vorlage-geaendert').innerText()).includes('12.11.2026') && (await pg.getByTestId('vorlage-geaendert').innerText()).includes('Ad Min'));
pr('Änderung wirkt in der Vorschau', (await pg.getByTestId('vorschau-text').innerText()) === 'Hallo Fritz Fahrer, Tour T-2026-0900');
await pg.getByRole('button', { name: 'Auf Standard zurücksetzen' }).click();
await pg.getByRole('button', { name: 'Zurücksetzen', exact: true }).click();
await pg.getByText('Standardtext wiederhergestellt.').waitFor({ timeout: 5000 });
pr('Auf Standard zurücksetzen: Standardtext gespeichert, Vorschau wieder wie vorher', settings.auftrags_email?.body.startsWith('Hallo {fahrer_name},\n\nanbei dein Fahrauftrag:')
  && (await pg.getByTestId('vorschau-betreff').innerText()) === betreff);

// ---- Belege-Mail: kein Honorar
await pg.goto(`${B}/einstellungen/email-vorlagen/belege`);
await pg.getByTestId('vorschau-text').waitFor({ timeout: 15000 });
pr('Belege-Mail: Vorschau mit Tour, Fahrer-Honorar nicht auswählbar', (await pg.getByTestId('vorschau-text').innerText()).includes('anbei die Belege zum Auftrag T-2026-0900')
  && !(await pg.getByTestId('platzhalter').innerText()).includes('{fahrer_honorar}'));

// ---- Rechnungs-Mail mit Anlagen-Satz
await pg.goto(`${B}/einstellungen/email-vorlagen/rechnung`);
await pg.getByTestId('vorschau-text').waitFor({ timeout: 15000 });
const rt = await pg.getByTestId('vorschau-text').innerText();
pr('Rechnungs-Mail: Vorschau mit echter Rechnung, Anlagen-Satz bei aktiver Option', rt.startsWith('Sehr geehrte Damen und Herren,') && rt.includes('Die Anlagen zur Rechnung finden Sie in der separaten PDF-Datei.'), rt);
await pg.getByLabel('mit Anlagen-PDF').uncheck();
pr('… ohne Anlagen-PDF kein Satz', !(await pg.getByTestId('vorschau-text').innerText()).includes('Anlagen'));
await s('vorlage_rechnung');

// ---- Formular-Mails einer Vorlage
await pg.goto(`${B}/einstellungen/email-vorlagen`);
await pg.getByLabel('Formular-Vorlage').selectOption('tpl1');
await pg.getByRole('button', { name: 'Mails bearbeiten' }).click();
await pg.getByText('Formular-Mails: Übergabeprotokoll').waitFor({ timeout: 15000 });
const betreffFeld = pg.locator('input[placeholder^="z.B. Bestätigung"]').first();
pr('Formular-Mails: bestehende Bestätigung geladen', (await betreffFeld.inputValue()) === 'Bestätigung {kennzeichen}');
await betreffFeld.fill('Bestätigung {kennzeichen} — {template_name}');
await pg.getByRole('button', { name: 'Speichern', exact: true }).click();
await pg.getByRole('status').getByText('Gespeichert.').waitFor({ timeout: 5000 });
pr('Formular-Mails: nur email_config gespeichert (Struktur/PDFs/Name unberührt)', tplPatch.length === 1 && JSON.stringify(Object.keys(tplPatch[0])) === '["email_config"]'
  && tplPatch[0].email_config.confirmation.subject === 'Bestätigung {kennzeichen} — {template_name}', tplPatch);
await s('formular_mails');

await ende(b);
