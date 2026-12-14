// Browsertest: Tour-Such-/Auswahldialoge sortieren einheitlich „neueste
// zuerst" (Startdatum absteigend, bei gleichem Datum höhere Tour-ID zuerst).
//   Postfach: „Tour öffnen", „Zusätze hinzufügen", „Zusätze + Belege"
//   Eingänge: „Mit Tour verknüpfen"
//   Rechnung: „+ Tour hinzufügen"
// Der Stub führt die order-Angabe der Abfrage wirklich aus (sonst Anlage-
// reihenfolge) und liefert die Such-Funktion absichtlich ungeordnet — so
// zählt nur die Sortierung in der Abfrage (serverseitig), nicht der Zufall.
import { erechnungUmgebung, pruefer } from './erechnung-umgebung.mjs';

const OUT = process.argv[2]; const THEME = process.argv[3] ?? 'light'; const MOBIL = process.argv[4] === 'mobil';
const { pr, ende } = pruefer();
const { b, ctx, pg, B, log } = await erechnungUmgebung({ OUT, THEME, MOBIL });

// Angelegt (created_at) in anderer Reihenfolge als das Tourdatum
const T = (id, nr, start, ende, angelegt) => ({
  id, tour_id: nr, auftraggeber_id: 'ag1', niederlassung_id: null, start_stadt: 'Bremen', ziel_stadt: 'Hamburg', rueckfuehrung_stadt: null,
  startdatum: start, enddatum: ende, auf_eis: false, tourenart: 'AB', kennzeichen: ['HB-ST 1'], kundenname: null, fin: null, fin_rueck: null,
  fahrzeugmodell: null, fahrzeugmodell_rueck: null, km_hin: 100, km_rueck: null, km_gesamt: 100, sondervereinbarung: null, verguetung: 150, info: null,
  eingang_id: null, eingang_id_bc: null, status: 'abgeschlossen', created_at: angelegt, fahrer_id: 'f1', kontakt_id: null,
  adresse_start: null, adresse_ziel: null, adresse_rueckfuehrung: null, strasse_start: null, plz_start: null, strasse_ziel: null, plz_ziel: null,
  strasse_rueckfuehrung: null, plz_rueckfuehrung: null, kontakt_start: null, kontakt_ziel: null, kontakt_rueckfuehrung: null,
  protokoll_daten_felder: null, protokoll_daten_felder_bc: null, rechnungsdatum: null, rechnungsdatum_abweichend: false,
});
const TOUREN = [
  T('t90', 'T-2026-0090', '2026-10-05', '2026-10-05', '2026-12-10T10:00:00Z'),
  T('t100', 'T-2026-0100', '2026-10-20', '2026-10-20', '2026-09-01T10:00:00Z'),
  T('t104', 'T-2026-0104', '2026-10-25', '2026-10-25', '2026-09-03T10:00:00Z'),
  T('t110', 'T-2026-0110', '2026-10-28', '2026-10-29', '2026-09-02T10:00:00Z'),
  T('t105', 'T-2026-0105', '2026-10-25', '2026-10-25', '2026-11-30T10:00:00Z'),
];
const SOLL = 'T-2026-0110,T-2026-0105,T-2026-0104,T-2026-0100,T-2026-0090';
const FORM = { id: 'fx', template_id: 'tpl1', fahrer_id: 'f1', status: 'submitted', created_at: '2026-10-28T08:00:00Z', gesehen_am: 'x', daten_geaendert_am: '2026-10-28T09:00:00Z',
  daten: { kennzeichen: 'HB-ST 1' }, pdf_paths: null, pdf_status: null, pdf_fehler: null, email_send_log: [], email_versendet_am: null, uebertragen_von_id: null, uebertragen_auf_id: null,
  zwischenprotokoll_url: null, zwischenprotokoll_erstellt_am: null, zwischenprotokoll_status: null, zwischenprotokoll_fehler: null, zwischenprotokoll_versendet_am: null,
  fahrer: { user_id: 'uf', user: { email: 'k@x.de', vorname: 'Kemal', nachname: 'Y' } },
  template: { id: 'tpl1', name: 'Übergabe', pdfs: [], schema: { sections: [] }, email_config: null, pdfs_zusammenfuehren: false } };
const ordnungen = [];

/** order-Parameter von PostgREST wirklich ausführen (Spalte.richtung[.nullsfirst|nullslast]) */
function sortiere(liste, order) {
  if (!order) return liste;   // ohne order: Anlagereihenfolge der Tabelle
  const teile = order.split(',').map((o) => { const [s, r = 'asc', n] = o.split('.'); return { s, desc: r === 'desc', nullsFirst: n ? n === 'nullsfirst' : r === 'desc' }; });
  return [...liste].sort((a, c) => {
    for (const { s, desc, nullsFirst } of teile) {
      const x = a[s]; const y = c[s];
      if (x == null && y == null) continue;
      if (x == null) return nullsFirst ? -1 : 1;
      if (y == null) return nullsFirst ? 1 : -1;
      const v = String(x).localeCompare(String(y));
      if (v) return desc ? -v : v;
    }
    return 0;
  });
}

await ctx.route('**/*', async (r) => {
  const req = r.request(); const u = new URL(req.url()); const m = req.method();
  const json = (x, status = 200) => r.fulfill({ status, contentType: 'application/json', body: JSON.stringify(x) });
  const p = u.pathname; const sp = u.searchParams;
  if (p.startsWith('/api/emails')) {
    const a = sp.get('action');
    const mail = { id: 'm1', subject: 'Zusätze Tour', from: { name: 'Kemal', address: 'k@x.de' }, receivedDateTime: '2026-10-29T08:00:00Z', bodyPreview: 'Anbei', hasAttachments: false, isRead: true, flagged: false, flagStatus: 'notFlagged', inferenceClassification: 'focused', conversationId: 'c1' };
    if (a === 'list' || !a) return json({ value: [mail], totalCount: 1 });
    if (a === 'message') return json({ ...mail, to: [], cc: [], bodyHtml: '<p>Anbei</p>', bodyContentType: 'html', attachments: [] });
    if (a === 'conversation') return json({ value: [{ ...mail, attachments: [] }] });
    if (m === 'POST') return json({ ok: true });
    return json({ value: [] });
  }
  if (u.hostname !== 'stub.supabase.co') return r.fallback();
  const obj = (req.headers()['accept'] ?? '').includes('vnd.pgrst.object');
  if (p === '/rest/v1/app_settings' && (sp.get('key') ?? '').includes('mail_inbox') || (p === '/rest/v1/app_settings' && !sp.get('key'))) {
    return json(obj ? null : [{ key: 'mail_inbox_1', value: { address: 'info@maja.de', label: 'Info' } }, { key: 'mail_inbox_2', value: { address: 'protokoll@maja.de', label: 'Protokollierung' } }]);
  }
  if (p === '/rest/v1/rpc/touren_suche') {
    const s = JSON.parse(req.postData() || '{}').p_suche ?? '';
    // absichtlich ungeordnet (Anlagereihenfolge) — die Datenbank sortiert in Wahrheit selbst (DB-Test 128)
    return json(TOUREN.filter((t) => JSON.stringify(t).toLowerCase().includes(s.toLowerCase().replace(/\s+/g, ' '))).map((t) => ({ id: t.id, gesamt: TOUREN.length })));
  }
  if (p === '/rest/v1/touren') {
    if (m !== 'GET') return json([]);
    const sel = sp.get('select') ?? '';
    if (sel.startsWith('kontakt') || sel === 'id' || sel.startsWith('id,info') || sel.startsWith('id, info')) return json([]);
    const orRoh = sp.get('or') ?? '';
    // nur Listen-Abfragen der Dialoge zählen (nicht Einzel-Tour oder Formular↔Tour-Zuordnung)
    // (Auslagen-Prüfung der Rechnung lädt Touren per ID — keine Auswahlliste)
    if (sel.includes('start_stadt') && !sel.startsWith('id,tour_id,auftraggeber_id,startdatum') && !orRoh.includes('eingang_id.in.') && !(sp.get('id') ?? '').startsWith('eq.')) ordnungen.push(sp.get('order') ?? `ohne order: ${sel.slice(0, 60)}`);
    let l = TOUREN;
    const ids = (sp.get('id') ?? '').startsWith('in.') ? sp.get('id').replace(/^in\.\(|\)$/g, '').split(',').map((x) => x.replace(/"/g, '')) : null;
    if (ids) l = l.filter((t) => ids.includes(t.id));
    const or = (sp.get('or') ?? '').replace(/^\(/, '').replace(/\)$/, '').replace(/"/g, '');
    if (or.startsWith('eingang_id.in.')) return json([]);   // Eingänge: Formular ist nicht verknüpft
    const ordered = sortiere(l, sp.get('order'));
    const o = Number(sp.get('offset') ?? 0);
    const seite = sp.has('limit') ? ordered.slice(o, o + Number(sp.get('limit'))) : ordered;
    return json(obj ? seite[0] ?? null : seite.map((t) => ({ ...t, zusaetze: [], auftraggeber: { name: 'EN-Kunde GmbH' }, fahrer: null })));
  }
  if (p === '/rest/v1/ausgefuellte_formulare') {
    if (m === 'HEAD') return r.fulfill({ status: 200, body: '', headers: { 'content-range': '0-0/1', 'access-control-expose-headers': 'content-range' } });
    return json(obj ? FORM : [FORM]);
  }
  if (p === '/rest/v1/formular_templates') return json([FORM.template]);
  return r.fallback();
});

/** Tour-IDs in der angezeigten Reihenfolge innerhalb des obersten Dialogs */
async function reihenfolge(dialog) {
  await dialog.getByText('T-2026-0090').first().waitFor({ timeout: 15000 });
  const text = await dialog.innerText();
  return [...new Set([...text.matchAll(/T-2026-\d{4}/g)].map((x) => x[0]))].join(',');
}
const datumSichtbar = async (dialog) => (await dialog.getByTestId('tour-datum').count()) >= TOUREN.length;

// ---- Postfach: drei Dialoge
await pg.goto(`${B}/posteingang`);
await pg.getByText(/info@maja\.de/).first().click({ timeout: 20000 });
await pg.getByText('Zusätze Tour').first().click({ timeout: 20000 });
for (const [knopf, titel] of [['Tour öffnen', 'Tour öffnen'], ['Zusätze hinzufügen', 'Tour für Zusätze wählen'], ['Zusätze + Belege', 'Tour für Zusätze + Belege wählen']]) {
  if (knopf === 'Zusätze hinzufügen') {   // nur im Protokoll-Postfach
    await pg.getByText(/protokoll@maja\.de/).first().click({ timeout: 15000 });
    await pg.getByText('Zusätze Tour').first().click({ timeout: 15000 });
  }
  await pg.getByRole('button', { name: knopf, exact: true }).first().click({ timeout: 15000 });
  const dlg = pg.locator('div.fixed.inset-0').filter({ hasText: titel }).last();
  const liste = await reihenfolge(dlg);
  pr(`Postfach „${knopf}": Liste neueste zuerst, Datum je Zeile`, liste === SOLL && await datumSichtbar(dlg), liste);
  await dlg.getByPlaceholder(/Suche/).fill('HB-ST');
  await pg.waitForTimeout(900);
  const suche = await reihenfolge(dlg);
  pr(`Postfach „${knopf}": Suchtreffer neueste zuerst (Abfrage sortiert, nicht der Zufall)`, suche === SOLL, suche);
  if (knopf === 'Zusätze hinzufügen') await pg.screenshot({ path: `${OUT}/tour_suche_postfach_${THEME}${MOBIL ? '_mobil' : ''}.png` });
  await dlg.getByRole('button', { name: 'Abbrechen' }).click();
}

// ---- Eingänge: Mit Tour verknüpfen
await pg.goto(`${B}/eingaenge`);
await pg.getByRole('button', { name: 'Mit Tour verknüpfen' }).first().click({ timeout: 20000 });
const link = pg.locator('div.fixed.inset-0').filter({ hasText: 'Mit Tour verknüpfen' }).last();
pr('Eingänge „Mit Tour verknüpfen": neueste zuerst, Datum je Zeile', await reihenfolge(link) === SOLL && await datumSichtbar(link), await reihenfolge(link));
await link.getByPlaceholder(/Tour-ID/).fill('HB-ST');
await pg.waitForTimeout(900);
pr('Eingänge: Suchtreffer neueste zuerst', await reihenfolge(link) === SOLL, await reihenfolge(link));
await link.getByRole('button', { name: 'Abbrechen' }).click();

// ---- Rechnung: + Tour hinzufügen
await pg.goto(`${B}/rechnungen/r1`);
await pg.getByRole('button', { name: 'Bearbeiten', exact: true }).last().click({ timeout: 20000 });
await pg.getByRole('button', { name: '+ Tour hinzufügen' }).click({ timeout: 15000 });
const add = pg.locator('div.fixed.inset-0').last();
const addListe = await reihenfolge(add);
pr('Rechnung „+ Tour hinzufügen": neueste zuerst, Datum je Zeile', addListe === SOLL && await datumSichtbar(add), addListe);

pr('Alle Tour-Abfragen der Dialoge sortieren serverseitig nach Startdatum, Tour-ID absteigend',
  ordnungen.length >= 6 && ordnungen.every((o) => o.startsWith('startdatum.desc.nullslast,tour_id.desc.nullslast')), ordnungen);
void log;
await ende(b);
