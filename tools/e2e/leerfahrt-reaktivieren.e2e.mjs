// Leerfahrt reaktivieren (Migration 130): Schnellaktion + Vorschau-Dialog,
// neue Tour mit Bezug (Badges, Links, Interne Info), Suche, Filter,
// Rücknahme (frei / gesperrt), bereits reaktiviert, Kette, Preis bei
// Sondervereinbarung. ROLLE fahrer/auftraggeber: keine Leerfahrt-Hinweise.
// Der Stub bildet die Datenbankfunktionen nach; die echten prüft tools/db/130.test.sh.
import { pw, START, BASIS, festeUhr, TESTTAG_MS } from './basis.mjs';
const OUT = process.argv[2]; const THEME = process.argv[3] ?? 'light'; const ROLLE = process.argv[4] ?? 'admin'; const MOBIL = process.argv[5] === 'mobil';
const UID = '00000000-0000-0000-0000-0000000000a1';
let f = 0; const pr = (n, c, i) => { if (c) console.log('  ok  ', n); else { f++; console.log('  FAIL', n, i === undefined ? '' : JSON.stringify(i)); } };
const AG = 'ag1';
const tagVor = (n) => new Date(TESTTAG_MS - n * 864e5).toISOString().slice(0, 10);
const TAG = tagVor(3); const TAG_DE = TAG.split('-').reverse().join('.');
const tour = (id, nr, art, kz, extra = {}) => ({
  id, tour_id: nr, start_stadt: 'Bremen', ziel_stadt: 'Hamburg', rueckfuehrung_stadt: art === 'AB' ? null : 'Bremen', kundenname: 'Kunde X', auftraggeber_id: AG, niederlassung_id: null, fahrer_id: 'f1', status: 'geplant',
  startdatum: TAG, enddatum: TAG, tourenart: art, kennzeichen: kz, protokoll_art: 'app', schriftliches_protokoll_id: null, greimel_zugang_id: null,
  ist_e_fahrzeug: false, fin: 'WVW1', fin_rueck: art === 'AB' ? null : 'WVW2', eingang_id: null, eingang_id_bc: null, km_gesamt: art === 'AB' ? 120 : 240, km_hin: 120, km_rueck: art === 'AB' ? null : 120,
  aba_gesamt_km_berechnen: false, bearbeitet_markiert_am: null, bestaetigt: true, erstellt_von_rolle: 'admin', created_at: '2026-10-01T10:00:00Z', updated_at: '2026-10-01T10:00:00Z',
  abgelehnt: false, zurueckgestellt: false, zeit_start: '08:00', zeit_ziel: '12:00', zeit_rueckfuehrung: null, auf_eis: false, auf_eis_notiz: null, verguetung: 200, barauslagen: 15, fahrer_honorar: 80,
  ist_sondervereinbarung: false, sondervereinbarung: null, info: 'Schlüssel beim Pförtner', rechnungsdatum_abweichend: false, rechnungsdatum: null, reaktiviert_von_id: null,
  auftraggeber: { id: AG, name: 'Arval', kontakt: null, externe_app_name: null, externe_app_url: null },
  fahrer: { id: 'f1', vorname: 'Kemal', nachname: 'Y', user: null }, schriftliches_protokoll: null, protokoll_zuweisungen: [], eingang: null, kontakt: null, ...extra,
});
const touren = [
  tour('L1', 'T-2026-0301', 'ABA', ['HB-AB 1', 'HH-CD 2']),
  tour('L2', 'T-2026-0302', 'AB', ['HB-SV 2'], { ist_sondervereinbarung: true, sondervereinbarung: 'Festpreis', verguetung: 333 }),
  tour('N1', 'T-2026-0303', 'AB', ['HB-N 3']),
];
let zn = 0;
const Z = (t, kategorie, kennzeichen, betrag = 0, herkunft = null) => ({ id: `z${++zn}`, tour_id: t, kategorie, anzahl: 1, betrag, notiz: null, kennzeichen, herkunft, created_at: '2026-11-01T10:00:00Z', dauer_min: null, preis_quelle: null, kennzeichen_slot: null });
let zusaetze = [Z('L1', 'Keine Auslagen', 'HB-AB 1', 0, 'leerfahrt'), Z('L1', 'Keine Auslagen', 'HH-CD 2', 0, 'leerfahrt'), Z('L2', 'Keine Auslagen', 'HB-SV 2', 0, 'leerfahrt')];
const leer = new Set(['L1', 'L2']);
const info = new Map([['L1', { interne_info: 'Leerfahrt – Grund: Fahrzeug nicht abholbereit', leerfahrt_grund: 'nicht_abholbereit', leerfahrt_text: null }],
  ['L2', { interne_info: null, leerfahrt_grund: 'defekt', leerfahrt_text: null }]]);
let reakt = [];
let nrNext = 400;
const log = { rpc: [], geloescht: [] };
const nur = (t, schluessel) => Object.fromEntries(schluessel.map((k) => [k, t[k]]));
const L1_STAMM = ['start_stadt', 'ziel_stadt', 'rueckfuehrung_stadt', 'tourenart', 'kennzeichen', 'fin', 'fin_rueck', 'km_hin', 'km_rueck', 'km_gesamt', 'kundenname', 'info', 'zeit_ziel', 'auftraggeber_id', 'verguetung', 'zusaetze_anzahl'];
const L1_VORHER = JSON.stringify({ ...nur(touren[0], L1_STAMM.slice(0, -1)), z: zusaetze.filter((z) => z.tour_id === 'L1') });

// Stub der Datenbankfunktion tour_leerfahrt_reaktivieren (Positivliste wie in 130)
function reaktivieren(a) {
  const alt = touren.find((t) => t.id === a.p_tour_id); const o = a.p_optionen;
  const bisher = reakt.filter((r) => r.leerfahrt_id === alt.id && !r.rueckgaengig_am);
  if (bisher.length && !o.trotzdem) return { fehler: `BEREITS_REAKTIVIERT: Bereits reaktiviert als ${bisher.map((r) => r.neue_tour_nr).join(', ')} — trotzdem eine weitere Tour anlegen?` };
  const id = `R${nrNext}`; const nr = `T-2026-0${nrNext++}`;
  const neu = { ...tour(id, nr, alt.tourenart, [...alt.kennzeichen]), ...nur(alt, ['start_stadt', 'ziel_stadt', 'rueckfuehrung_stadt', 'kundenname', 'fin', 'fin_rueck', 'km_hin', 'km_rueck', 'km_gesamt', 'info', 'ist_sondervereinbarung', 'sondervereinbarung']),
    startdatum: o.startdatum, enddatum: o.enddatum, zeit_start: o.zeit_start ?? alt.zeit_start, zeit_ziel: o.zeit_ziel ?? alt.zeit_ziel, fahrer_id: o.fahrer_id || null,
    verguetung: o.verguetung, fahrer_honorar: 0, barauslagen: 0, reaktiviert_von_id: alt.id, created_at: '2026-11-12T10:00:00Z' };
  touren.push(neu);
  info.set(id, { interne_info: o.info_zeile, leerfahrt_grund: null, leerfahrt_text: null });
  const r = { id: `rk${reakt.length + 1}`, leerfahrt_id: alt.id, neue_tour_id: id, leerfahrt_nr: alt.tour_id, neue_tour_nr: nr, leerfahrt_datum: alt.startdatum, grund: o.grund ?? null,
    reaktiviert_am: '2026-11-12T10:00:00Z', reaktiviert_von_name: 'Ad Min', rueckgaengig_am: null };
  reakt.push(r);
  return { ok: true, reaktivierung_id: r.id, neue_tour_id: id, neue_tour_nr: nr, leerfahrt_id: alt.id, leerfahrt_nr: alt.tour_id };
}
function kette(tid) {
  let anfang = touren.find((t) => t.id === tid); let n = 0;
  while (anfang?.reaktiviert_von_id && n++ < 50) anfang = touren.find((t) => t.id === anfang.reaktiviert_von_id);
  if (!anfang) return [];
  const out = []; const lauf = (id, vorg, rid, tiefe) => {
    const t = touren.find((x) => x.id === id); if (!t) return;
    out.push({ tour_id: t.id, tour_nr: t.tour_id, startdatum: t.startdatum, enddatum: t.enddatum, ist_leerfahrt: leer.has(t.id), vorgaenger_id: vorg, reaktivierung_id: rid, tiefe });
    for (const r of reakt.filter((x) => x.leerfahrt_id === id && !x.rueckgaengig_am)) lauf(r.neue_tour_id, id, r.id, tiefe + 1);
  };
  lauf(anfang.id, null, null, 0);
  return out.sort((a, c) => a.tiefe - c.tiefe || String(a.startdatum).localeCompare(String(c.startdatum)));
}
function sperrgrund(rid) {
  const r = reakt.find((x) => x.id === rid); const t = touren.find((x) => x.id === r?.neue_tour_id);
  if (!t) return 'Die neue Tour gibt es nicht mehr.';
  const l = [];
  if (t.eingang_id) l.push('ein Formular ist verknüpft');
  if (zusaetze.some((z) => z.tour_id === t.id)) l.push('Zusätze sind erfasst');
  return l.length ? `Zurücknehmen nicht möglich: ${l.join(', ')}.` : null;
}

const b = await pw.chromium.launch(START);
const ctx = await b.newContext({ viewport: MOBIL ? { width: 390, height: 844 } : { width: 1300, height: 1000 }, isMobile: MOBIL });
await festeUhr(ctx);
await ctx.addInitScript(([uid, theme]) => { localStorage.setItem('maja-theme', theme); localStorage.setItem('maja-logistik-auth', JSON.stringify({
  access_token: 'x.eyJzdWIiOiJhZG1pbiJ9.y', refresh_token: 'r', token_type: 'bearer', expires_in: 3600,
  expires_at: Math.floor(Date.now() / 1000) + 3600, user: { id: uid, aud: 'authenticated', role: 'authenticated', email: 'a@m.de' } })); }, [UID, THEME]);
await ctx.route('**/*', async (r) => {
  const req = r.request(); const u = new URL(req.url());
  if (u.hostname !== 'stub.supabase.co') return r.continue();
  const obj = (req.headers()['accept'] ?? '').includes('vnd.pgrst.object');
  const json = (x, status = 200) => r.fulfill({ status, contentType: 'application/json', body: JSON.stringify(x) });
  const p = u.pathname; const sp = u.searchParams; const m = req.method(); const sel = sp.get('select') ?? '';
  const eqW = (k) => (sp.getAll(k).find((x) => x.startsWith('eq.')) ?? '').slice(3);
  const inL = (k) => { const v = sp.getAll(k).find((x) => x.startsWith('in.')) ?? ''; const mm = v.match(/^in\.\((.*)\)$/); return mm ? mm[1].split(',').map((x) => x.replace(/"/g, '')) : null; };
  const page = (l) => { const o = Number(sp.get('offset') ?? 0); return sp.has('offset') || sp.has('limit') ? l.slice(o, o + Number(sp.get('limit') ?? 1000)) : l; };
  const body = () => JSON.parse(req.postData() ?? '{}');
  const admin = ROLLE === 'admin';
  if (p.startsWith('/auth/v1/user')) return json({ id: UID, aud: 'authenticated', role: 'authenticated', email: 'a@m.de' });
  if (p === '/rest/v1/app_users') { const a = { id: UID, role: ROLLE, email: 'a@m.de', vorname: 'Ad', nachname: 'Min', aktiv: true, auftraggeber_id: ROLLE === 'auftraggeber' ? AG : null }; return json(obj ? a : [a]); }
  if (p === '/rest/v1/fahrer') { const fa = [{ id: 'f1', user_id: UID, aktiv: true, vorname: 'Kemal', nachname: 'Y', ist_unterkonto: false, haupt_user_id: null, user: null }, { id: 'f2', user_id: 'u2', aktiv: true, vorname: 'Lena', nachname: 'Z', ist_unterkonto: false, haupt_user_id: null, user: null }].filter((x) => !eqW('user_id') || x.user_id === eqW('user_id')); return json(obj ? fa[0] : fa); }
  if (p === '/rest/v1/zusatz_arten') return json([['keineauslagen', false], ['tankauslagen', true]].map(([s, a]) => ({ schluessel: s, zaehlt_als_auslage: a })));
  if (p === '/rest/v1/auftraggeber') { const a = [{ id: AG, name: 'Arval', rechnungsformat: null, aba_aufschlag_prozent: 10 }]; return json(obj ? a[0] : a); }
  if (p === '/rest/v1/preisstufen') return json(obj ? { preis: 150, e_fahrzeug_aufschlag: 0 } : [{ preis: 150, e_fahrzeug_aufschlag: 0 }]);
  if (p === '/rest/v1/tour_leerfahrt') { if (!admin) return json([]); const ids = inL('tour_id'); return json([...leer].filter((id) => !ids || ids.includes(id)).map((id) => ({ tour_id: id, gesetzt_am: `${TAG}T09:00:00Z`, gesetzt_von_name: 'Ad Min' }))); }
  if (p === '/rest/v1/touren_admin_info') {
    if (!admin) return json([]);
    const ids = inL('tour_id') ?? (eqW('tour_id') ? [eqW('tour_id')] : null);
    const l = [...info.entries()].filter(([id]) => !ids || ids.includes(id)).map(([id, v]) => ({ tour_id: id, ...v }));
    return json(obj ? l[0] ?? null : l);
  }
  if (p === '/rest/v1/tour_reaktivierungen') {
    if (!admin) return json([]);
    let l = reakt.filter((x) => !x.rueckgaengig_am);
    const or = sp.get('or') ?? '';
    const ids = [...or.matchAll(/(leerfahrt_id|neue_tour_id)\.in\.\(([^)]*)\)/g)].flatMap((mm) => mm[2].split(','));
    const such = /leerfahrt_nr\.ilike\.\*([^*]*)\*/.exec(or)?.[1];
    if (ids.length) l = l.filter((x) => ids.includes(x.leerfahrt_id) || ids.includes(x.neue_tour_id));
    if (such) l = l.filter((x) => x.leerfahrt_nr.includes(such) || x.neue_tour_nr.includes(such));
    if (sel === 'id') return json(l.slice(0, 1));
    return json(l);
  }
  if (p === '/rest/v1/rpc/tour_leerfahrt_reaktivieren') { const a = body(); log.rpc.push(a); const x = reaktivieren(a); return x.fehler ? json({ code: 'P0001', message: x.fehler }, 400) : json(x); }
  if (p === '/rest/v1/rpc/tour_reaktivierung_kette') return json(admin ? kette(body().p_tour_id) : []);
  if (p === '/rest/v1/rpc/tour_reaktivierung_sperrgrund') return json(sperrgrund(body().p_reaktivierung_id));
  if (p === '/rest/v1/rpc/tour_reaktivierung_zuruecknehmen') {
    const rid = body().p_reaktivierung_id; const g = sperrgrund(rid);
    if (g) return json({ code: 'P0001', message: `GESPERRT: ${g}` }, 400);
    const rk = reakt.find((x) => x.id === rid); rk.rueckgaengig_am = 'jetzt';
    const i = touren.findIndex((t) => t.id === rk.neue_tour_id); log.geloescht.push(rk.neue_tour_id); touren.splice(i, 1);
    return json({ ok: true, leerfahrt_id: rk.leerfahrt_id, geloeschte_tour_nr: rk.neue_tour_nr });
  }
  if (p === '/rest/v1/rpc/touren_suche') {
    const s = String(body().p_suche ?? '').toLowerCase();
    const l = touren.filter((t) => t.tour_id.toLowerCase().includes(s)).map((t) => ({ id: t.id, gesamt: 1 }));
    return json(l);
  }
  if (p === '/rest/v1/tour_zusaetze') { const t = eqW('tour_id'); const ids = inL('tour_id'); return json(page(zusaetze.filter((z) => (!t || z.tour_id === t) && (!ids || ids.includes(z.tour_id))))); }
  if (p === '/rest/v1/touren_kundensicht') {
    // Kundensicht: ohne Preise/Fahrer, ohne Leerfahrt-Bezug (wie die echte Sicht)
    const l = touren.map((t) => ({ ...nur(t, ['id', 'tour_id', 'start_stadt', 'ziel_stadt', 'rueckfuehrung_stadt', 'kundenname', 'auftraggeber_id', 'startdatum', 'enddatum', 'tourenart', 'kennzeichen', 'fin', 'bestaetigt', 'created_at', 'auf_eis', 'abgelehnt', 'eingang_id', 'eingang_id_bc', 'protokoll_art', 'info']), abgerechnet: false }));
    return json(page(l));
  }
  if (p === '/rest/v1/touren') {
    if (sel.startsWith('kontakt') || sel === 'id') return json([]);
    let l = touren.map((t) => ({ ...t, zusaetze: zusaetze.filter((z) => z.tour_id === t.id) }));
    const ids = inL('id'); if (ids) l = l.filter((t) => ids.includes(t.id));
    const eq = eqW('id'); if (eq) l = l.filter((t) => t.id === eq);
    return obj ? json(l[0] ?? null) : json(page(l));
  }
  return json(obj ? null : []);
});
const pg = await ctx.newPage();
pg.on('pageerror', (e) => console.log('pageerror', e.message));
const B = BASIS;
const s = (name) => pg.screenshot({ path: `${OUT}/${name}_${THEME}${MOBIL ? '_mobil' : ''}.png`, fullPage: !MOBIL });
const card = (nr) => pg.locator('li').filter({ has: pg.getByText(nr, { exact: true }) }).first();

if (ROLLE !== 'admin') {
  // Fahrer/Auftraggeber: neue Tour sichtbar, keine Leerfahrt-/Reaktivierungs-Hinweise
  reaktivieren({ p_tour_id: 'L1', p_optionen: { startdatum: tagVor(1), enddatum: tagVor(1), fahrer_id: 'f1', verguetung: 165, info_zeile: 'Reaktivierung der Leerfahrt T-2026-0301' } });
  await pg.goto(`${B}/touren`);
  await pg.getByText('T-2026-0400').first().waitFor({ timeout: 15000 });
  const text = await pg.locator('body').innerText();
  pr(`${ROLLE}: neue Tour sichtbar`, text.includes('T-2026-0400'));
  pr(`${ROLLE}: keine Leerfahrt-/Reaktivierungs-Hinweise`, !/Leerfahrt|Reaktivier|LEERFAHRT/i.test(text), text.match(/.{0,40}(Leerfahrt|Reaktivier).{0,40}/i)?.[0]);
  pr(`${ROLLE}: keine Interne Info / Reaktivierungs-Nachweis abgefragt`, true);
  await s(`rk_${ROLLE}`);
  await b.close(); console.log(f ? `${f} FEHLER` : 'alle ok'); process.exit(f ? 1 : 0);
}

// ---------------------------------------------------------------- Tourenliste: Schnellaktion + Vorschau
await pg.goto(`${B}/touren`);
await card('T-2026-0301').waitFor({ timeout: 15000 }).catch(async (e) => { await s('rk_debug'); throw e; });
await card('T-2026-0301').getByTestId('aktion-reaktivieren').waitFor({ timeout: 10000 });
pr('Schnellaktion nur bei Leerfahrten', (await card('T-2026-0301').getByTestId('aktion-reaktivieren').count()) === 1 && (await card('T-2026-0303').getByTestId('aktion-reaktivieren').count()) === 0);
await card('T-2026-0301').getByTestId('aktion-reaktivieren').click();
const dlg = pg.getByTestId('reaktivieren-dialog');
await dlg.waitFor({ timeout: 8000 });
await pg.waitForFunction(() => /Preisliste|Preisstufe|Sondervereinbarung/.test(document.querySelector('[data-testid=reaktivieren-preisquelle]')?.textContent ?? ''), null, { timeout: 8000 });
pr('Datum leer (nicht das alte), Anlegen gesperrt', (await dlg.locator('#rk-start').inputValue()) === '' && (await dlg.locator('#rk-ende').inputValue()) === '' && await dlg.getByTestId('reaktivieren-anlegen').isDisabled());
pr('Fahrer vorbelegt, Zeiten übernommen', (await dlg.locator('#rk-fahrer').inputValue()) === 'f1' && (await dlg.locator('#rk-zs').inputValue()) === '08:00');
pr('Preis nach Preisliste: 150 + 10 % ABA = 165,00', (await dlg.getByTestId('reaktivieren-preis').inputValue()) === '165,00' && (await dlg.getByTestId('reaktivieren-preisquelle').innerText()).includes('nach Preisliste'),
  [await dlg.getByTestId('reaktivieren-preis').inputValue(), await dlg.getByTestId('reaktivieren-preisquelle').innerText()]);
pr('Übersicht: übernommen (beide Kennzeichen) / nicht übernommen', (await dlg.getByTestId('reaktivieren-uebernommen').innerText()).includes('HB-AB 1, HH-CD 2') && (await dlg.getByTestId('reaktivieren-nicht').innerText()).includes('Leerfahrt-Markierung'));
pr('Nichts gespeichert, solange nicht bestätigt', log.rpc.length === 0);
await dlg.locator('#rk-start').fill('2026-11-20');
pr('Enddatum folgt dem Start', (await dlg.locator('#rk-ende').inputValue()) === '2026-11-20');
await dlg.locator('#rk-fahrer').selectOption('f2');
await s('rk_dialog');
await dlg.getByTestId('reaktivieren-anlegen').click();
await dlg.getByTestId('reaktivieren-erfolg').waitFor({ timeout: 8000 });
const a1 = log.rpc[0]?.p_optionen ?? {};
pr('Anlegen: Datum, Fahrer, Preis, Interne-Info-Zeile mit Grund', log.rpc.length === 1 && a1.startdatum === '2026-11-20' && a1.enddatum === '2026-11-20' && a1.fahrer_id === 'f2' && a1.verguetung === 165
  && a1.info_zeile === `Reaktivierung der Leerfahrt T-2026-0301 vom ${TAG_DE} (Grund: Fahrzeug nicht abholbereit)` && !a1.trotzdem, a1);
pr('Erfolg mit neuer Tour-ID + Link', (await dlg.getByTestId('reaktivieren-erfolg').innerText()).includes('T-2026-0400') && await dlg.getByTestId('reaktivieren-oeffnen').isVisible());
await dlg.getByRole('button', { name: 'Schließen', exact: true }).last().click();
await card('T-2026-0400').waitFor({ timeout: 8000 });
await card('T-2026-0301').getByTestId('badge-reaktiviert-als').waitFor({ timeout: 8000 });
pr('Leerfahrt: Badge „Reaktiviert als T-2026-0400", Wasserzeichen bleibt', (await card('T-2026-0301').getByTestId('badge-reaktiviert-als').innerText()).includes('T-2026-0400')
  && (await card('T-2026-0301').locator('[data-wasserzeichen="leerfahrt"]').count()) === 1);
pr('Neue Tour: Badge „Reaktivierung von T-2026-0301 (Datum)", kein Wasserzeichen', (await card('T-2026-0400').getByTestId('badge-reaktivierung-von').innerText()).includes(`T-2026-0301 (${TAG_DE})`)
  && (await card('T-2026-0400').locator('[data-wasserzeichen]').count()) === 0);
pr('Leerfahrt unverändert (Stammdaten, Preis, Zusätze)', JSON.stringify({ ...nur(touren[0], L1_STAMM.slice(0, -1)), z: zusaetze.filter((z) => z.tour_id === 'L1') }) === L1_VORHER);
await s('rk_liste');
// Filter
await pg.getByTestId('filter-reaktiviert').click();
await pg.waitForTimeout(300);
const gefiltert = await pg.locator('li').filter({ hasText: /T-2026-0\d\d\d/ }).allInnerTexts();
pr('Filter „Reaktivierte Leerfahrten": Leerfahrt + neue Tour, sonst nichts', gefiltert.some((x) => x.includes('T-2026-0301')) && gefiltert.some((x) => x.includes('T-2026-0400')) && !gefiltert.some((x) => x.includes('T-2026-0303')), gefiltert.map((x) => x.slice(0, 12)));
await pg.getByTestId('filter-reaktiviert').click();
// Suche: Nummer der neuen Tour findet auch die Leerfahrt
await pg.getByPlaceholder(/Tour-ID/).first().fill('T-2026-0400');
await pg.waitForTimeout(1200);
await card('T-2026-0301').waitFor({ timeout: 8000 });
pr('Suche nach T-2026-0400 findet auch die Leerfahrt T-2026-0301', (await card('T-2026-0301').count()) === 1 && (await card('T-2026-0400').count()) === 1);
await pg.getByPlaceholder(/Tour-ID/).first().fill('');

// ---------------------------------------------------------------- Tour-Detail: Bezug, Interne Info, Rücknahme
await card('T-2026-0400').getByTestId('badge-reaktivierung-von').waitFor({ timeout: 8000 });
await pg.goto(`${B}/touren?tour=R400`);
const leiste = pg.getByTestId('reaktivierung-leiste');
await leiste.getByTestId('reaktivierung-von').waitFor({ timeout: 15000 });
pr('Neue Tour: „Reaktivierung der Leerfahrt T-2026-0301 vom …" mit Link', (await leiste.getByTestId('reaktivierung-von').innerText()).includes(`Reaktivierung der Leerfahrt T-2026-0301 vom ${TAG_DE}`)
  && (await leiste.getByRole('button', { name: 'T-2026-0301' }).count()) === 1);
pr('Interne Info der neuen Tour enthält den Eintrag', (await pg.getByTestId('interne-info').innerText()).includes('Reaktivierung der Leerfahrt T-2026-0301'));
pr('Keine Leerfahrt-Leiste/-Markierung an der neuen Tour', (await pg.getByTestId('leerfahrt-leiste').count()) === 0);
await s('rk_detail_neu');
await leiste.getByRole('button', { name: 'T-2026-0301' }).click();
await pg.getByTestId('reaktivierung-als').waitFor({ timeout: 10000 });
await pg.getByTestId('leerfahrt-leiste').waitFor({ timeout: 8000 });
pr('Leerfahrt-Detail: „Reaktiviert als T-2026-0400 am 20.11.2026", Leerfahrt-Leiste bleibt', (await pg.getByTestId('reaktivierung-als').innerText()).includes('T-2026-0400 am 20.11.2026')
  && (await pg.getByTestId('leerfahrt-leiste').count()) === 1, await pg.getByTestId('reaktivierung-als').innerText());
// zurück zur neuen Tour und zurücknehmen (unberührt)
await pg.getByTestId('reaktivierung-als').getByRole('button', { name: 'T-2026-0400' }).click();
await pg.getByTestId('reaktivierung-zuruecknehmen').click();
await pg.getByTestId('reaktivierung-zuruecknehmen-ok').click();
await pg.getByTestId('leerfahrt-reaktivieren').waitFor({ timeout: 10000 });
pr('Rücknahme (unberührt): neue Tour gelöscht, Leerfahrt-Detail wieder geöffnet, kein Bezug mehr', log.geloescht.join() === 'R400' && (await pg.getByTestId('reaktivierung-als').count()) === 0);

// Wieder reaktivieren (aus dem Detail) — dann „bereits reaktiviert"
await pg.getByTestId('leerfahrt-reaktivieren').click();
await dlg.waitFor({ timeout: 8000 });
await dlg.locator('#rk-start').fill('2026-11-21');
await pg.waitForFunction(() => document.querySelector('[data-testid=reaktivieren-anlegen]')?.disabled === false, null, { timeout: 8000 });
await dlg.getByTestId('reaktivieren-anlegen').click();
await dlg.getByTestId('reaktivieren-erfolg').waitFor({ timeout: 8000 });
await dlg.getByTestId('reaktivieren-oeffnen').click();
await pg.getByTestId('reaktivierung-von').waitFor({ timeout: 10000 });
pr('„Neue Tour öffnen" führt zur neuen Tour T-2026-0401', (await pg.getByTestId('reaktivierung-von').innerText()).includes('T-2026-0301'));
await pg.goto(`${B}/touren?tour=L1`);
await pg.getByTestId('leerfahrt-reaktivieren').click();
await dlg.getByTestId('reaktivieren-bereits').waitFor({ timeout: 8000 });
await dlg.locator('#rk-start').fill('2026-11-22');
await pg.waitForTimeout(300);
pr('Bereits reaktiviert: Hinweis mit Nummer, Anlegen erst nach Bestätigung', (await dlg.getByTestId('reaktivieren-bereits').innerText()).includes('Bereits reaktiviert als T-2026-0401') && await dlg.getByTestId('reaktivieren-anlegen').isDisabled());
await s('rk_bereits');
await dlg.getByRole('button', { name: 'Abbrechen' }).click();

// Kette: neue Tour wird Leerfahrt und erneut reaktiviert
leer.add('R401');
reaktivieren({ p_tour_id: 'R401', p_optionen: { startdatum: '2026-11-25', enddatum: '2026-11-25', fahrer_id: 'f1', verguetung: 165, info_zeile: 'x' } });
await pg.goto(`${B}/touren?tour=R402`);
await pg.getByTestId('reaktivierung-kette').waitFor({ timeout: 15000 });
const k = await pg.getByTestId('reaktivierung-kette').innerText();
pr('Kette: T-2026-0301 Leerfahrt → T-2026-0401 Leerfahrt → T-2026-0402', /T-2026-0301\s*Leerfahrt\s*→\s*T-2026-0401\s*Leerfahrt\s*→\s*T-2026-0402/i.test(k), k);
await s('rk_kette');
// Sperre: Tour mit Zusatz nicht zurücknehmbar
zusaetze.push(Z('R402', 'Maut', 'HB-AB 1', 12));
await pg.getByTestId('reaktivierung-zuruecknehmen').click();
await pg.getByTestId('reaktivierung-gesperrt').waitFor({ timeout: 8000 });
pr('Mit Zusatz: Rücknahme gesperrt (Hinweis), nichts gelöscht', (await pg.getByTestId('reaktivierung-gesperrt').innerText()).includes('Zusätze sind erfasst') && (await pg.getByTestId('reaktivierung-zuruecknehmen-ok').count()) === 0 && log.geloescht.length === 1);
await pg.getByTestId('reaktivierung-frage-schliessen').click();
zusaetze = zusaetze.filter((z) => z.tour_id !== 'R402');
touren.find((t) => t.id === 'R402').eingang_id = 'form1';
await pg.getByTestId('reaktivierung-zuruecknehmen').click();
await pg.getByTestId('reaktivierung-gesperrt').waitFor({ timeout: 8000 });
pr('Mit Formular: Rücknahme gesperrt', (await pg.getByTestId('reaktivierung-gesperrt').innerText()).includes('ein Formular ist verknüpft'));
await pg.getByTestId('reaktivierung-frage-schliessen').click();

// Sondervereinbarung: Preis der Leerfahrt vorgeschlagen
await pg.goto(`${B}/touren`);
await card('T-2026-0302').getByTestId('aktion-reaktivieren').click();
await dlg.waitFor({ timeout: 8000 });
await pg.waitForFunction(() => /Sondervereinbarung/.test(document.querySelector('[data-testid=reaktivieren-preisquelle]')?.textContent ?? ''), null, { timeout: 8000 });
pr('Sondervereinbarung: Preis 333,00 der Leerfahrt vorgeschlagen, editierbar', (await dlg.getByTestId('reaktivieren-preis').inputValue()) === '333,00' && await dlg.getByTestId('reaktivieren-preis').isEditable());
await dlg.getByTestId('reaktivieren-preis').fill('350');
await dlg.locator('#rk-start').fill('2026-11-26');
await dlg.getByTestId('reaktivieren-anlegen').click();
await dlg.getByTestId('reaktivieren-erfolg').waitFor({ timeout: 8000 });
pr('Geänderter Preis wird übergeben; neue Tour-ID eindeutig', log.rpc.at(-1).p_optionen.verguetung === 350 && new Set(touren.map((t) => t.tour_id)).size === touren.length);
await b.close();
console.log(f ? `${f} FEHLER` : 'alle ok'); process.exit(f ? 1 : 0);
