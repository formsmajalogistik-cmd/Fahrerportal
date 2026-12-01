// Zusätze folgen dem Kennzeichen (Migration 121) + Kennzeichen direkt im
// Dialog „Zusätze hinzufügen" (Protokollierung im Posteingang).
//
//   1) AB-Tour ohne Kennzeichen: Zusatz mit Platz „Kennzeichen der Tour"
//      (noch offen) anlegen → Kennzeichen im Dialog eintragen (klein
//      geschrieben → Großbuchstaben) → Zusatz zeigt es, Auswahl aktualisiert
//      sich sofort, Protokolleintrag „geändert im Dialog".
//   2) Ungewöhnliches Format → nur Hinweis, Speichern möglich.
//   3) ABA-Tour auf einer Rechnung mit Belege-PDF: Rück-Kennzeichen
//      korrigieren → Hinweise (abgerechnet, Rechnung bleibt, Belege-PDF ggf.
//      neu erzeugen); „Anderes Kennzeichen" mit freiem Text.
//
// Der Stub bildet die Datenbank-Trigger aus 121 nach (Slot → Text; Kennzeichen
// der Tour geändert → Zusätze des Slots folgen, außer abgerechnete). Die
// echten Trigger prüft tools/db/121.test.sh.
//
// Argumente: <Ausgabeordner> <light|dark> [mobil]
import { pw, START, BASIS, festeUhr, TESTTAG_MS } from './basis.mjs';

const OUT = process.argv[2]; const THEME = process.argv[3] ?? 'light'; const MOBIL = process.argv[4] === 'mobil';
const UID = '00000000-0000-0000-0000-0000000000a1';
let f = 0; const pr = (n, c, i) => { if (c) console.log('  ok  ', n); else { f++; console.log('  FAIL', n, i === undefined ? '' : JSON.stringify(i).slice(0, 700)); } };
const TAG = new Date(TESTTAG_MS - 3 * 864e5).toISOString().slice(0, 10);
const AG = { id: 'ag1', name: 'Arval', kontakt: null, rechnungsformat: null, rechnungsadressen: [], kundennummer: null, sachbearbeiter: null, aba_aufschlag_prozent: 0 };
const tour = (id, nr, art, kz) => ({
  id, tour_id: nr, start_stadt: 'Bremen', ziel_stadt: 'Hamburg', rueckfuehrung_stadt: art === 'AB' ? null : 'Bremen', kundenname: null, auftraggeber_id: 'ag1', fahrer_id: null,
  status: 'geplant', startdatum: TAG, enddatum: TAG, tourenart: art, kennzeichen: kz, fin: null, fin_rueck: null, barauslagen: 0, fahrer_honorar: 0,
  ist_sondervereinbarung: false, auftraggeber: { name: 'Arval' }, updated_at: '2026-11-01T10:00:00Z',
});
const TOUREN = [tour('q1', 'T-2026-0301', 'AB', []), tour('q2', 'T-2026-0302', 'ABA', ['HB-HI 1', 'HH-AB 1234'])];
let zid = 0;
let ZUSAETZE = [
  { id: `z${++zid}`, tour_id: 'q2', kategorie: 'Tankauslagen', anzahl: 1, betrag: 40, notiz: null, kennzeichen: 'HH-AB 1234', kennzeichen_slot: 'rueck', created_at: '2026-11-01T10:00:00Z', dauer_min: null, preis_quelle: null, herkunft: null },
  { id: `z${++zid}`, tour_id: 'q2', kategorie: 'Maut', anzahl: 1, betrag: 9, notiz: null, kennzeichen: 'HH-AB 1234', kennzeichen_slot: 'rueck', created_at: '2026-11-01T10:00:01Z', dauer_min: null, preis_quelle: null, herkunft: null },
];
const ABGERECHNET = new Set(['z1']);   // z1 steht auf Re_26/9 (erstellt)
const kzImSlot = (t, slot) => ((t.kennzeichen ?? [])[slot === 'hin' ? 0 : 1] ?? '').trim() || null;
const log = { zusatzPosts: [], tourPatches: [], protokoll: [], vorschau: [] };

const b = await pw.chromium.launch(START);
const ctx = await b.newContext({ viewport: MOBIL ? { width: 390, height: 844 } : { width: 1300, height: 1000 }, isMobile: MOBIL });
await festeUhr(ctx);
await ctx.addInitScript(([uid, theme]) => { localStorage.setItem('maja-theme', theme); localStorage.setItem('maja-logistik-auth', JSON.stringify({
  access_token: 'x.eyJzdWIiOiJhZG1pbiJ9.y', refresh_token: 'r', token_type: 'bearer', expires_in: 3600,
  expires_at: Math.floor(Date.now() / 1000) + 3600, user: { id: uid, aud: 'authenticated', role: 'authenticated', email: 'a@m.de' } })); }, [UID, THEME]);
await ctx.route('**/*', async (r) => {
  const req = r.request(); const u = new URL(req.url());
  const json = (x, status = 200) => r.fulfill({ status, contentType: 'application/json', body: JSON.stringify(x) });
  const p = u.pathname; const sp = u.searchParams; const m = req.method();
  const body = () => { try { return JSON.parse(req.postData() || 'null'); } catch { return null; } };
  if (p.startsWith('/api/emails')) {
    const a = sp.get('action');
    const mail = { id: 'm1', subject: 'Belege Tour T-2026-0301', from: { name: 'Kemal', address: 'k@x.de' }, receivedDateTime: '2026-11-02T08:00:00Z', bodyPreview: 'Anbei', hasAttachments: false, isRead: true, flagged: false, flagStatus: 'notFlagged', inferenceClassification: 'focused', conversationId: 'c1' };
    if (a === 'list' || !a) return json({ value: [mail], totalCount: 1 });
    if (a === 'message') return json({ ...mail, to: [], cc: [], bodyHtml: '<p>Anbei</p>', bodyContentType: 'html', attachments: [] });
    if (a === 'conversation') return json({ value: [mail] });
    return json({ value: [] });
  }
  if (u.hostname !== 'stub.supabase.co') return r.continue();
  const obj = (req.headers()['accept'] ?? '').includes('vnd.pgrst.object');
  const eqW = (k) => { const v = sp.get(k) ?? ''; return v.startsWith('eq.') ? v.slice(3) : ''; };
  if (p.startsWith('/auth/v1/user')) return json({ id: UID, aud: 'authenticated', role: 'authenticated', email: 'a@m.de' });
  if (p === '/rest/v1/app_users') { const a = { id: UID, role: 'admin', email: 'a@m.de', vorname: 'Ad', nachname: 'Min', aktiv: true }; return json(obj ? a : [a]); }
  if (p === '/rest/v1/app_settings') return json(obj ? null : [{ key: 'mail_inbox_1', value: { address: 'info@maja.de', label: 'Info' } }, { key: 'mail_inbox_2', value: { address: 'protokoll@maja.de', label: 'Protokollierung' } }]);
  if (p === '/rest/v1/auftraggeber') return json(obj ? AG : [AG]);
  if (p === '/rest/v1/rpc/tour_kennzeichen_vorschau') {
    const a = body(); log.vorschau.push(a);
    const t = TOUREN.find((x) => x.id === a.p_tour_id);
    let anpassen = 0; let abgerechnet = 0;
    for (const [i, slot] of [[0, 'hin'], [1, 'rueck']]) {
      const alt = (t.kennzeichen[i] ?? '').trim() || null; const neu = (a.p_kennzeichen[i] ?? '').trim() || null;
      if (!neu || alt === neu) continue;
      for (const z of ZUSAETZE.filter((x) => x.tour_id === t.id && x.kennzeichen_slot === slot)) (ABGERECHNET.has(z.id) ? abgerechnet++ : anpassen++);
    }
    return json({ anpassen, abgerechnet, ohne_slot: 0, rechnungen_mit_belege_pdf: t.id === 'q2' ? ['Re_26/9'] : [] });
  }
  if (p === '/rest/v1/rechnungspositionen') {
    const t = eqW('tour_id');
    return json(t === 'q2' ? [{ rechnung: { id: 'r9', rechnungsnummer: 'Re_26/9' } }] : []);
  }
  if (p === '/rest/v1/tour_aenderungen') { if (m === 'POST') log.protokoll.push(...[body()].flat()); return json([], 201); }
  if (p === '/rest/v1/tour_zusaetze') {
    if (m === 'POST') {
      const rows = [body()].flat();
      log.zusatzPosts.push(...rows);
      const neu = rows.map((x) => {
        const t = TOUREN.find((y) => y.id === x.tour_id);
        const kz = x.kennzeichen_slot === 'hin' || x.kennzeichen_slot === 'rueck' ? (kzImSlot(t, x.kennzeichen_slot) ?? x.kennzeichen ?? null) : (x.kennzeichen ?? null);
        return { id: `z${++zid}`, anzahl: 1, notiz: null, dauer_min: null, preis_quelle: null, herkunft: null, created_at: new Date().toISOString(), ...x, kennzeichen: kz };
      });
      ZUSAETZE.push(...neu);
      return json(obj ? neu[0] : neu, 201);
    }
    if (m === 'DELETE') { const id = eqW('id'); ZUSAETZE = ZUSAETZE.filter((z) => z.id !== id); return r.fulfill({ status: 204 }); }
    if (sp.get('select') === 'kennzeichen_slot') return json([]);
    const t = eqW('tour_id'); return json(ZUSAETZE.filter((z) => !t || z.tour_id === t));
  }
  if (p === '/rest/v1/touren') {
    const id = eqW('id');
    if (m === 'PATCH') {
      const x = body(); log.tourPatches.push({ id, ...x });
      const t = TOUREN.find((y) => y.id === id);
      if (x.kennzeichen) {
        // Trigger aus 121 nachgebildet
        for (const [i, slot] of [[0, 'hin'], [1, 'rueck']]) {
          const neu = (x.kennzeichen[i] ?? '').trim() || null;
          if (!neu) continue;
          for (const z of ZUSAETZE.filter((zz) => zz.tour_id === id && zz.kennzeichen_slot === slot && !ABGERECHNET.has(zz.id))) z.kennzeichen = neu;
        }
      }
      Object.assign(t, x);
      return json(obj ? t : [t]);
    }
    const l = TOUREN.filter((t) => !id || t.id === id);
    return obj ? json(l[0] ?? null) : json(l);
  }
  return json(obj ? null : []);
});
const pg = await ctx.newPage();
const fehler = []; pg.on('pageerror', (e) => fehler.push(e.message));
const bild = (name) => pg.screenshot({ path: `${OUT}/${name}_${THEME}${MOBIL ? '_mobil' : ''}.png`, fullPage: true });

async function dialogOeffnen(nr) {
  await pg.goto(`${BASIS}/posteingang`);
  await pg.getByText(/protokoll@maja\.de/).first().click({ timeout: 15000 });
  await pg.getByText('Belege Tour T-2026-0301').first().click({ timeout: 15000 });
  await pg.getByRole('button', { name: 'Zusätze hinzufügen', exact: true }).click();
  await pg.locator('div.fixed.inset-0').getByText(nr).first().click({ timeout: 10000 });
  if (MOBIL) await pg.getByRole('button', { name: 'Zusätze', exact: true }).click().catch(() => {});
  await pg.getByTestId('tour-fahrzeug').waitFor({ timeout: 10000 });
}
const fz = () => pg.getByTestId('tour-fahrzeug');

// ---- 1) AB-Tour ohne Kennzeichen
await dialogOeffnen('T-2026-0301');
pr('Dialog: Fahrzeug der Tour mit „noch offen"', (await fz().innerText()).includes('noch offen'));
const kzOpts = async () => (await pg.locator('#z-kz option').allInnerTexts()).join(' | ');
pr('Kennzeichen-Auswahl: „noch offen (Kennzeichen der Tour)" + „Anderes Kennzeichen …"', /noch offen \(Kennzeichen der Tour\)/.test(await kzOpts()) && /Anderes Kennzeichen/.test(await kzOpts()), await kzOpts());
await pg.locator('#z-kat').selectOption('Wartezeit');
await pg.locator('#z-betrag').fill('25,00');
await pg.getByRole('button', { name: '+ Hinzufügen' }).click();
for (let i = 0; i < 30 && !log.zusatzPosts.length; i++) await pg.waitForTimeout(100);
pr('Zusatz mit Platz „hin" gespeichert, obwohl noch kein Kennzeichen da ist', log.zusatzPosts[0]?.kennzeichen_slot === 'hin' && log.zusatzPosts[0]?.kennzeichen === null, log.zusatzPosts[0]);

await fz().getByRole('button', { name: /bearbeiten/i }).click();
await pg.locator('#fz-kz-hin').fill('wü-it...e');
pr('Ungewöhnliches Format: Hinweis, nicht blockierend', await fz().getByText(/Bitte Kennzeichen prüfen/).isVisible() && !(await fz().getByRole('button', { name: 'Übernehmen' }).isDisabled()));
await pg.locator('#fz-kz-hin').fill('hh-ab 1234');
await pg.locator('#fz-fin').fill('wvwzzz1kzaw000001');
await bild('fahrzeug_bearbeiten');
await fz().getByRole('button', { name: 'Übernehmen' }).click();
const status = pg.getByText(/Kennzeichen gespeichert/);
await status.waitFor({ timeout: 10000 });
const p1 = log.tourPatches.at(-1);
pr('Kennzeichen + FIN gespeichert (getrimmt, Großbuchstaben)', p1?.id === 'q1' && JSON.stringify(p1.kennzeichen) === '["HH-AB 1234"]' && p1.fin === 'WVWZZZ1KZAW000001', p1);
pr('Hinweis: „1 Zusatz auf das neue Kennzeichen angepasst"', /1 Zusatz auf das neue Kennzeichen angepasst/.test(await status.innerText()), await status.innerText());
pr('Änderungsprotokoll: Kennzeichen + FIN, Quelle „kennzeichen", gesehen', log.protokoll.some((e) => e.feld === 'kennzeichen' && e.wert_neu === 'HH-AB 1234' && e.quelle === 'kennzeichen' && e.gesehen_am)
  && log.protokoll.some((e) => e.feld === 'fin'), log.protokoll);
await pg.waitForTimeout(500);
const liste = await pg.locator('section', { hasText: 'Eingetragene Zusätze' }).innerText();
pr('Zusatz zeigt das neue Kennzeichen, Auswahl aktualisiert sich sofort', liste.includes('HH-AB 1234') && /HH-AB 1234 \(Kennzeichen der Tour\)/.test(await kzOpts()), { liste: liste.slice(0, 200), opts: await kzOpts() });
await bild('fahrzeug_gespeichert');

// ---- 3) ABA-Tour auf Rechnung mit Belege-PDF
await dialogOeffnen('T-2026-0302');
pr('ABA: Kennzeichen Hin + Rück angezeigt', (await fz().innerText()).includes('HB-HI 1') && (await fz().innerText()).includes('HH-AB 1234'));
await fz().getByRole('button', { name: /bearbeiten/i }).click();
pr('Bearbeiten: Hinweis „steht bereits auf Rechnung Re_26/9"', /steht bereits auf Rechnung Re_26\/9/.test(await fz().innerText()));
await pg.locator('#fz-kz-rueck').fill('HH-AB 1235');
await fz().getByRole('button', { name: 'Übernehmen' }).click();
const st2 = pg.getByText(/Kennzeichen gespeichert/);
await st2.waitFor({ timeout: 10000 });
const t2 = await st2.innerText();
pr('Hinweise: 1 angepasst, 1 abgerechnet (nicht angepasst), Belege-PDF ggf. neu erzeugen, Rechnung bleibt',
  /1 Zusatz auf das neue Kennzeichen angepasst/.test(t2) && /1 Zusatz ist bereits abgerechnet und wird nicht angepasst/.test(t2)
    && /Belege-PDF ggf\. neu erzeugen \(Re_26\/9\)/.test(t2) && /Rechnung wird nicht geändert/.test(t2), t2);
pr('Abgerechneter Zusatz behält das alte Kennzeichen, der andere folgt', ZUSAETZE.find((z) => z.id === 'z1').kennzeichen === 'HH-AB 1234' && ZUSAETZE.find((z) => z.id === 'z2').kennzeichen === 'HH-AB 1235');
await pg.locator('#z-kat').selectOption('Wäsche');
await pg.locator('#z-kz').selectOption('frei');
await pg.locator('#z-kz-frei').fill('hb-anders 7');
await pg.locator('#z-betrag').fill('15,00');
await pg.getByRole('button', { name: '+ Hinzufügen' }).click();
for (let i = 0; i < 30 && log.zusatzPosts.length < 2; i++) await pg.waitForTimeout(100);
pr('„Anderes Kennzeichen": Platz frei mit eigenem Text', log.zusatzPosts[1]?.kennzeichen_slot === 'frei' && log.zusatzPosts[1]?.kennzeichen === 'HB-ANDERS 7', log.zusatzPosts[1]);
await bild('aba_hinweise');
pr('Keine Fehler im Ablauf', fehler.length === 0, fehler);
await b.close();
console.log(f ? `${f} FEHLER` : 'alle ok');
process.exit(f ? 1 : 0);
