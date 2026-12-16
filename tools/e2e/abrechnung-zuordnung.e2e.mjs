// Touren/Auslagen manuell als berechnet markieren (Migration 129):
// Tourenliste (Schnellaktion, Mehrfachauswahl, Warnungen, Badges),
// Doppelt-Warnung, Tour-Detail (Liste, Entfernen, Protokoll, Zusatz-Zeile,
// extern), Rechnung mit gesperrter E-Rechnung (manuelle Position
// verknüpfen, Beleg unverändert), Storno → nicht mehr berechnet.
import { createHash } from 'node:crypto';
import { erechnungUmgebung, pruefer } from './erechnung-umgebung.mjs';
import { festeUhr, TESTTAG_MS } from './basis.mjs';
import { zuordnungStub } from './zuordnung-stub.mjs';

const OUT = process.argv[2]; const THEME = process.argv[3] ?? 'light'; const MOBIL = process.argv[4] === 'mobil';
const { pr, ende } = pruefer();
const { b, ctx, pg, B, s, rechnungen, positionen, P, dokumente, log, basisR } = await erechnungUmgebung({ OUT, THEME, MOBIL });
await festeUhr(ctx);

const tagVor = (n) => new Date(TESTTAG_MS - n * 864e5).toISOString().slice(0, 10);
const TAG = tagVor(3);
const AGN = { ag1: 'EN-Kunde GmbH', ag2: 'XR-Kunde AG' };
const tour = (id, nr, ag, extra = {}) => ({
  id, tour_id: nr, start_stadt: 'Bremen', ziel_stadt: 'Hamburg', rueckfuehrung_stadt: null, kundenname: null, auftraggeber_id: ag, niederlassung_id: null, fahrer_id: null, status: 'geplant',
  startdatum: TAG, enddatum: TAG, tourenart: 'AB', kennzeichen: [`HB-${nr.slice(-3)}`], protokoll_art: 'app', schriftliches_protokoll_id: null, greimel_zugang_id: null,
  ist_e_fahrzeug: false, fin: null, eingang_id: null, eingang_id_bc: null, km_gesamt: 100, km_hin: 100, km_rueck: null, bearbeitet_markiert_am: null, bestaetigt: true,
  erstellt_von_rolle: 'admin', created_at: '2026-10-01T10:00:00Z', updated_at: '2026-10-01T10:00:00Z', abgelehnt: false, zurueckgestellt: false, zeit_start: null, zeit_ziel: null,
  auf_eis: false, auf_eis_notiz: null, verguetung: 120, barauslagen: 0, fahrer_honorar: 0, ist_sondervereinbarung: false, sondervereinbarung: null, info: null,
  rechnungsdatum_abweichend: false, rechnungsdatum: null, fin_rueck: null,
  auftraggeber: { id: ag, name: AGN[ag], kontakt: null, externe_app_name: null, externe_app_url: null },
  fahrer: null, schriftliches_protokoll: null, protokoll_zuweisungen: [], eingang: null, kontakt: null, ...extra,
});
const touren = [
  tour('t1', 'T-2026-0101', 'ag1'),   // echte Position auf Re_26/2001 (Entwurf)
  tour('t5', 'T-2026-0105', 'ag1'),   // manuell berechnet (Re_26/2004, gesperrt)
  tour('t6', 'T-2026-0106', 'ag1'),   // Mehrfachauswahl
  tour('t7', 'T-2026-0107', 'ag2'),   // aus der Rechnung verknüpft (anderer AG → Hinweis)
];
const zusaetze = [
  { id: 'z51', tour_id: 't5', kategorie: 'Tankauslagen', anzahl: 1, betrag: 40, notiz: null, kennzeichen: 'HB-105', created_at: '2026-11-09T10:00:01Z', dauer_min: null, preis_quelle: null, kennzeichen_slot: 'hin' },
  { id: 'z52', tour_id: 't5', kategorie: 'Maut', anzahl: 1, betrag: 12, notiz: null, kennzeichen: 'HB-105', created_at: '2026-11-09T10:00:02Z', dauer_min: null, preis_quelle: null, kennzeichen_slot: 'hin' },
];
// Gesperrte Rechnung r4 (offen, E-Rechnung archiviert) mit manueller Sammelposition
rechnungen.r4 = { ...basisR('r4', 'Re_26/2004', 'ag1', 'offen', ['28195', 'Bremen']), erechnung_format: 'en16931_cii' };
positionen.push(P('p7', 'r4', 1, 'Sammelposition Überführungen Oktober', 300, null, null), P('p8', 'r4', 2, 'Tankauslagen pauschal', 40, null, null));
dokumente.push({ id: 'd4', rechnung_id: 'r4', gutschrift_id: null, version: 1, format: 'en16931_cii', typ_code: '380', belegnummer: 'Re_26/2004',
  xml_pfad: 'Maja-Logistik/E-Rechnungen/2026/Re_26_2004.xml', pdf_pfad: 'Maja-Logistik/E-Rechnungen/2026/Re_26_2004.pdf', bucket_pfad: '2026/Re_26_2004.xml',
  sha256_xml: 'a'.repeat(64), sha256_pdf: 'b'.repeat(64), xml_bytes: 1000, pdf_bytes: 2000, erzeugt_am: '2026-11-06T10:00:00Z', erzeugt_von: null, erzeugt_von_name: 'Ad Min', protokoll: null });
const belegHash = () => createHash('sha256').update(JSON.stringify([rechnungen.r4, positionen.filter((x) => x.rechnung_id === 'r4'), dokumente.filter((d) => d.rechnung_id === 'r4')])).digest('hex');
const hashVorher = belegHash();

const zs = zuordnungStub({
  rechnung: (id) => rechnungen[id] ?? null,
  zusatz: (id) => { const z = zusaetze.find((x) => x.id === id); return z ? { tour_id: z.tour_id, kategorie: z.kategorie } : null; },
  position: (id) => positionen.find((x) => x.id === id) ?? null,
});
const posLog = { patch: 0, post: 0, del: 0 };

await ctx.route('**/*', async (r) => {
  const req = r.request(); const u = new URL(req.url());
  if (u.hostname !== 'stub.supabase.co') return r.fallback();
  const p = u.pathname; const sp = u.searchParams; const m = req.method(); const sel = sp.get('select') ?? '';
  const json = (x, status = 200) => r.fulfill({ status, contentType: 'application/json', body: JSON.stringify(x) });
  const obj = (req.headers()['accept'] ?? '').includes('vnd.pgrst.object');
  const inL = (k) => { const v = sp.getAll(k).find((x) => x.startsWith('in.')); const mm = v?.match(/^in\.\((.*)\)$/); return mm ? mm[1].split(',').map((x) => x.replace(/"/g, '')) : null; };
  const eqW = (k) => (sp.getAll(k).find((x) => x.startsWith('eq.')) ?? '').slice(3);
  const page = (l) => { const o = Number(sp.get('offset') ?? 0); return sp.has('offset') || sp.has('limit') ? l.slice(o, o + Number(sp.get('limit') ?? 1000)) : l; };
  if (zs.passt(p)) return zs.antwort(r, req, u);
  if (p === '/rest/v1/zusatz_arten') return json([['maut', false], ['keineauslagen', false], ['tankauslagen', true]].map(([k, a]) => ({ schluessel: k, zaehlt_als_auslage: a })));
  if (p === '/rest/v1/tour_zusaetze') { const t = eqW('tour_id'); const ids = inL('tour_id'); return json(page(zusaetze.filter((z) => (!t || z.tour_id === t) && (!ids || ids.includes(z.tour_id))))); }
  if (p === '/rest/v1/touren') {
    if (sel.startsWith('kontakt') || sel === 'id') return json([]);
    let l = touren.map((t) => ({ ...t, zusaetze: zusaetze.filter((z) => z.tour_id === t.id) }));
    const ids = inL('id'); if (ids) l = l.filter((t) => ids.includes(t.id));
    const eq = eqW('id'); if (eq) l = l.filter((t) => t.id === eq);
    return obj ? json(l[0] ?? null) : json(page(l));
  }
  if (p === '/rest/v1/rechnungspositionen') {
    if (m === 'PATCH') posLog.patch++; if (m === 'POST') posLog.post++; if (m === 'DELETE') posLog.del++;
    const tIn = inL('tour_id'); const zIn = inL('zusatz_id');
    if (m === 'GET' && (tIn || zIn)) {
      const re = (id) => { const x = rechnungen[id]; return x ? { id: x.id, rechnungsnummer: x.rechnungsnummer, status: x.status, storniert_am: x.storniert_am, ist_auslagen_rechnung: !!x.ist_auslagen_rechnung, datum: x.datum } : null; };
      return json(page(positionen.filter((x) => (tIn && tIn.includes(x.tour_id)) || (zIn && zIn.includes(x.zusatz_id))).map((x) => ({ ...x, rechnung: re(x.rechnung_id) }))));
    }
    return r.fallback();
  }
  if (p === '/rest/v1/rechnungen' && m === 'GET') {
    if (sp.get('ist_auslagen_rechnung') === 'eq.true') return json([]);
    if (sel.replace(/\s/g, '').startsWith('id,rechnungsnummer,datum,status')) {
      // Rechnungssuche im Dialog: kein Storno, optional AG, neueste zuerst
      const ag = eqW('auftraggeber_id');
      const l = Object.values(rechnungen).filter((x) => x.status !== 'storniert' && (!ag || x.auftraggeber_id === ag))
        .sort((a, c) => (c.datum + c.rechnungsnummer).localeCompare(a.datum + a.rechnungsnummer));
      return json(l.map((x) => ({ id: x.id, rechnungsnummer: x.rechnungsnummer, datum: x.datum, status: x.status, auftraggeber_id: x.auftraggeber_id, niederlassung_id: null, rechnungsadresse_firma: x.rechnungsadresse_firma, brutto_summe: x.brutto_summe, storniert_am: x.storniert_am })));
    }
  }
  return r.fallback();
});
const card = (nr) => pg.locator('li').filter({ has: pg.getByText(nr, { exact: true }) }).first();
const ohneRechnungLeiste = () => pg.getByRole('button', { name: /abgeschlossene ohne Rechnung/ });

// ---------------------------------------------------------------- Tourenliste: Schnellaktion
await pg.goto(`${B}/touren`);
await card('T-2026-0105').waitFor({ timeout: 15000 }).catch(async (e) => { await s('az_debug'); throw e; });
await ohneRechnungLeiste().waitFor({ timeout: 10000 });
pr('Vorher: Warnungsleiste 3 abgeschlossene ohne Rechnung (t5, t6, t7)', (await ohneRechnungLeiste().innerText()).startsWith('3 '), await ohneRechnungLeiste().innerText());
pr('Vorher: t5 Auslagen offen', (await card('T-2026-0105').locator('[data-auslagen]').first().getAttribute('data-auslagen')) === 'offen');
pr('t1 (echte Position): Badge „auf Rechnung", keine Schnellaktion', (await card('T-2026-0101').getByTestId('badge-rechnung').count()) === 1 && (await card('T-2026-0101').getByTestId('aktion-als-berechnet').count()) === 0);
await card('T-2026-0105').getByTestId('aktion-als-berechnet').click();
const dlg = pg.getByTestId('als-berechnet-dialog');
await dlg.waitFor({ timeout: 8000 });
await dlg.getByTestId('als-berechnet-treffer').getByRole('button').first().waitFor({ timeout: 8000 });
const trefferText = await dlg.getByTestId('als-berechnet-treffer').innerText();
pr('Vorschlag: nur Rechnungen desselben AG, neueste zuerst, ohne Storno', trefferText.includes('Re_26/2004') && trefferText.includes('Re_26/2001') && !trefferText.includes('Re_26/2002') && !trefferText.includes('Re_26/2003'), trefferText);
await dlg.getByTestId('als-berechnet-zusaetze').check();
pr('„Auch Zusätze": beide (noch nicht berechneten) vorgewählt', await dlg.getByTestId('als-berechnet-zusatz-z51').isChecked() && await dlg.getByTestId('als-berechnet-zusatz-z52').isChecked());
await dlg.getByTestId('als-berechnet-treffer').getByRole('button', { name: /Re_26\/2004/ }).click();
await dlg.getByTestId('als-berechnet-position').selectOption('p7');
await dlg.locator('#ab-notiz').fill('Sammelposition');
await s('az_dialog');
pr('Keine Doppelt-Warnung', (await dlg.getByTestId('als-berechnet-doppelt').count()) === 0);
pr('Hinweis: Anlagen werden nicht eingebettet', await dlg.getByTestId('als-berechnet-anlagen-hinweis').isVisible());
await dlg.getByTestId('als-berechnet-speichern').click();
await dlg.waitFor({ state: 'detached', timeout: 8000 });
const post1 = zs.log.posts.slice();
pr('Gespeichert: Tour + 2 Zusätze, Position nur an der Tour, Notiz', post1.length === 3 && post1[0].tour_id === 't5' && post1[0].rechnungsposition_id === 'p7' && post1[0].rechnung_id === 'r4'
  && post1.slice(1).every((x) => x.zusatz_id && !x.rechnungsposition_id && x.rechnung_id === 'r4' && x.notiz === 'Sammelposition'), post1);
await card('T-2026-0105').getByTestId('badge-rechnung-manuell').waitFor({ timeout: 8000 });
pr('Badge t5: „Auf Rechnung Re_26/2004 (manuell)"', (await card('T-2026-0105').getByTestId('badge-rechnung-manuell').innerText()).includes('Re_26/2004 (manuell)'), await card('T-2026-0105').getByTestId('badge-rechnung-manuell').innerText());
pr('t5: Auslagen abgerechnet, kein „Ohne Rechnung", keine Schnellaktion mehr', (await card('T-2026-0105').locator('[data-auslagen]').first().getAttribute('data-auslagen')) === 'abgerechnet'
  && (await card('T-2026-0105').getByText('Ohne Rechnung').count()) === 0 && (await card('T-2026-0105').getByTestId('aktion-als-berechnet').count()) === 0);
pr('Warnungsleiste: nur noch 2 ohne Rechnung', (await ohneRechnungLeiste().innerText()).startsWith('2 '), await ohneRechnungLeiste().innerText());
await s('az_liste');

// ---------------------------------------------------------------- Mehrfachauswahl + Doppelt-Warnung
await pg.getByTestId('auswahl-start').click();
await pg.getByTestId('auswahl-t1').check();
await pg.getByTestId('auswahl-t6').check();
await pg.getByTestId('auswahl-als-berechnet').click();
await dlg.waitFor({ timeout: 8000 });
await dlg.getByTestId('als-berechnet-treffer').getByRole('button', { name: /Re_26\/2004/ }).click();
await dlg.getByTestId('als-berechnet-doppelt').waitFor({ timeout: 8000 });
const doppelt = await dlg.getByTestId('als-berechnet-doppelt').innerText();
pr('Doppelt-Warnung: t1 bereits auf Re_26/2001', doppelt.includes('T-2026-0101') && doppelt.includes('Re_26/2001') && !doppelt.includes('T-2026-0106'), doppelt);
pr('Speichern erst nach Bestätigung', await dlg.getByTestId('als-berechnet-speichern').isDisabled());
await s('az_doppelt');
await dlg.getByTestId('als-berechnet-doppelt-ok').check();
pr('Nach Bestätigung speicherbar', await dlg.getByTestId('als-berechnet-speichern').isEnabled());
await dlg.getByTestId('als-berechnet-speichern').click();
await dlg.waitFor({ state: 'detached', timeout: 8000 });
const post2 = zs.log.posts.slice(3);
pr('Mehrfachauswahl: t1 + t6 mit einer Rechnung', post2.length === 2 && post2.map((x) => x.tour_id).sort().join() === 't1,t6' && post2.every((x) => x.rechnung_id === 'r4'), post2);
await card('T-2026-0106').getByTestId('badge-rechnung-manuell').waitFor({ timeout: 8000 });
pr('Warnungsleiste: nur noch t7', (await ohneRechnungLeiste().innerText()).startsWith('1 '), await ohneRechnungLeiste().innerText());
pr('t1 (Position + manuell): normales Badge bleibt', (await card('T-2026-0101').getByTestId('badge-rechnung').count()) === 1);

// ---------------------------------------------------------------- Tour-Detail
await pg.goto(`${B}/touren?tour=t5`);
const abschnitt = pg.getByTestId('tour-abrechnung-zuordnungen');
await abschnitt.getByTestId('tour-zuordnung').first().waitFor({ timeout: 15000 });
pr('Tour-Detail: 3 Zuordnungen (Tour + 2 Zusätze) mit Link zur Rechnung', (await abschnitt.getByTestId('tour-zuordnung').count()) === 3 && (await abschnitt.getByRole('link', { name: 'Re_26/2004' }).count()) === 3);
pr('„Auf Rechnung" nennt Re_26/2004 (manuell)', await pg.getByText('Re_26/2004 (manuell)', { exact: true }).first().isVisible());
pr('Zusatz-Zeilen: Badge „Abgerechnet Re_26/2004 (manuell)"', (await pg.getByTestId('zusatz-abgerechnet-manuell').count()) === 2
  && (await pg.getByTestId('zusatz-abgerechnet-manuell').first().innerText()).includes('Re_26/2004 (manuell)'));
await abschnitt.locator('summary').click();
pr('Protokoll: 3 × gesetzt, mit Rechnungsnummer und Name', (await abschnitt.getByTestId('zuordnung-protokoll').count()) === 3 && (await abschnitt.getByTestId('zuordnung-protokoll').first().innerText()).includes('Re_26/2004'));
await s('az_detail');
// Zusatz Maut: Zuordnung entfernen → Zusatz-Zeile bietet „Als berechnet markieren" → extern
const mautZeile = abschnitt.getByTestId('tour-zuordnung').filter({ hasText: 'Maut' });
await mautZeile.getByTestId('zuordnung-entfernen').click();
await pg.getByTestId('zuordnung-entfernen-ok').click();
await abschnitt.getByTestId('tour-zuordnung').nth(1).waitFor({ timeout: 8000 });
await pg.waitForTimeout(500);
pr('Entfernen: DELETE, 2 Zuordnungen übrig', zs.log.deletes.length === 1 && (await abschnitt.getByTestId('tour-zuordnung').count()) === 2, zs.log.deletes);
await pg.getByTestId('zusatz-als-berechnet').waitFor({ timeout: 8000 });
pr('Maut wieder offen: Aktion an der Zusatz-Zeile', (await pg.getByTestId('zusatz-als-berechnet').count()) === 1 && (await pg.getByTestId('zusatz-abgerechnet-manuell').count()) === 1);
await pg.getByTestId('zusatz-als-berechnet').click();
await dlg.waitFor({ timeout: 8000 });
pr('Zusatz-Einstieg: nur der Zusatz vorgewählt, Tour nicht', !(await dlg.getByTestId('als-berechnet-tour-t5').isChecked()) && await dlg.getByTestId('als-berechnet-zusatz-z52').isChecked() && !(await dlg.getByTestId('als-berechnet-zusatz-z51').isChecked()));
await dlg.getByTestId('als-berechnet-extern').check();
pr('Extern: ohne Nummer nicht speicherbar', await dlg.getByTestId('als-berechnet-speichern').isDisabled());
await dlg.getByTestId('als-berechnet-extern-nummer').fill('EXT-77');
await dlg.getByTestId('als-berechnet-speichern').click();
await dlg.waitFor({ state: 'detached', timeout: 8000 });
const post3 = zs.log.posts.at(-1);
pr('Extern gespeichert: Zusatz z52, keine Rechnung, Nummer EXT-77', zs.log.posts.length === 6 && post3.zusatz_id === 'z52' && post3.rechnung_id === null && post3.extern_nummer === 'EXT-77', post3);
await pg.getByText('Abgerechnet extern EXT-77 (manuell)').waitFor({ timeout: 8000 });
pr('Zusatz-Badge „Abgerechnet extern EXT-77 (manuell)"', true);

// ---------------------------------------------------------------- Rechnung mit gesperrter E-Rechnung
await pg.goto(`${B}/rechnungen/r4`);
const bereich = pg.getByTestId('rechnung-manuell-zugeordnet');
await bereich.getByTestId('rechnung-zuordnung').first().waitFor({ timeout: 15000 });
pr('Rechnung: Abschnitt „Manuell zugeordnet" (t5, Tank t5, t1, t6)', (await bereich.getByTestId('rechnung-zuordnung').count()) === 4, await bereich.innerText());
pr('Link zur Tour', (await bereich.getByRole('link', { name: 'T-2026-0105', exact: true }).getAttribute('href')) === '/touren?tour=t5');
pr('Position 1 zeigt verknüpfte Tour', (await pg.getByTestId('position-zuordnung').first().innerText()).includes('T-2026-0105'));
await pg.getByTestId('position-verknuepfen').nth(1).click();   // Pos. 2 „Tankauslagen pauschal"
await pg.getByText('T-2026-0107').first().click({ timeout: 10000 });
await dlg.waitFor({ timeout: 8000 });
await dlg.getByTestId('als-berechnet-position').waitFor({ timeout: 8000 });
await pg.waitForFunction(() => document.querySelector('[data-testid=als-berechnet-speichern]')?.disabled === false, null, { timeout: 8000 });
pr('Feste Rechnung + Position vorgewählt', (await dlg.innerText()).includes('Re_26/2004') && (await dlg.getByTestId('als-berechnet-position').inputValue()) === 'p8');
await dlg.getByTestId('als-berechnet-abweichung').waitFor({ timeout: 8000 });
pr('Hinweis anderer Auftraggeber (nicht blockierend)', (await dlg.getByTestId('als-berechnet-abweichung').innerText()).includes('anderer Auftraggeber') && await dlg.getByTestId('als-berechnet-speichern').isEnabled());
await s('az_rechnung_dialog');
await dlg.getByTestId('als-berechnet-speichern').click();
await dlg.waitFor({ state: 'detached', timeout: 8000 });
const post4 = zs.log.posts.at(-1);
pr('Aus Rechnungsposition verknüpft: t7 → r4 / p8', post4.tour_id === 't7' && post4.rechnung_id === 'r4' && post4.rechnungsposition_id === 'p8', post4);
await bereich.getByTestId('rechnung-zuordnung').nth(4).waitFor({ timeout: 8000 });
await bereich.getByTestId('rechnung-zuordnung').filter({ hasText: 'T-2026-0106' }).getByTestId('zuordnung-entfernen').click();
await pg.getByTestId('zuordnung-entfernen-ok').click();
await pg.waitForTimeout(800);
pr('Gesperrte Rechnung: Entfernen möglich', zs.log.deletes.length === 2 && (await bereich.getByTestId('rechnung-zuordnung').count()) === 4);
await s('az_rechnung');
pr('Beleg unverändert (Rechnung, Positionen, E-Rechnung/Archiv-Hash)', belegHash() === hashVorher);
pr('Keine Änderung an Rechnung/Positionen/Archiv', log.patchR.length === 0 && posLog.patch + posLog.post + posLog.del === 0 && log.archiv.length === 0 && log.upload.length === 0, { patchR: log.patchR, posLog, archiv: log.archiv.length });

// ---------------------------------------------------------------- Storno → nicht mehr berechnet
rechnungen.r4.status = 'storniert'; rechnungen.r4.storniert_am = '2026-11-12T09:00:00Z';
await pg.goto(`${B}/touren`);
await card('T-2026-0105').waitFor({ timeout: 15000 });
await ohneRechnungLeiste().waitFor({ timeout: 10000 });
pr('Storno: t5/t6/t7 wieder ohne Rechnung (3), t1 nicht', (await ohneRechnungLeiste().innerText()).startsWith('3 '), await ohneRechnungLeiste().innerText());
pr('Storno: t5 kein Manuell-Badge, Auslagen wieder offen (Tank)', (await card('T-2026-0105').getByTestId('badge-rechnung-manuell').count()) === 0
  && (await card('T-2026-0105').locator('[data-auslagen]').first().getAttribute('data-auslagen')) === 'offen');
await ende(b);
