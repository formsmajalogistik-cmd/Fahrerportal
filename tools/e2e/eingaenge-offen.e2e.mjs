// Browsertest: Eingänge zeigt ALLE abgeschlossenen, nicht verknüpften
// Formulare — unabhängig von Alter, Seite und „Mehr laden".
//   * vor 3 Wochen begonnen, heute abgeschlossen → sofort ganz oben
//   * vor 4 Monaten begonnen (außerhalb 90 Tage), gestern abgeschlossen → dabei
//   * 55 weitere nicht verknüpfte → alle sichtbar, Zähler = Anzahl Karten
//   * „ohne Tour erledigt", Entwürfe, übertragene → nicht in der Gruppe
//   * verknüpfte → wie bisher seitenweise („Mehr laden")
//   * Abfrage serverseitig gefiltert (Anti-Join), Template nur einmal geladen
// Der Stub wertet die PostgREST-Filter wie die Datenbank aus.
import { pw, START, BASIS } from './basis.mjs';

const OUT = process.argv[2]; const THEME = process.argv[3] ?? 'light'; const MOBIL = process.argv[4] === 'mobil';
const UID = '00000000-0000-0000-0000-0000000000a1';
let f = 0; const pr = (n, c, i) => { if (c) console.log('  ok  ', n); else { f++; console.log('  FAIL', n, i === undefined ? '' : JSON.stringify(i).slice(0, 600)); } };

const JETZT = Date.now();
const iso = (tageZurueck, stunden = 0) => new Date(JETZT - tageZurueck * 86400000 - stunden * 3600000).toISOString();
const TEMPLATE = { id: 'tpl1', name: 'Übergabe', pdfs: [], schema: { sections: [] }, email_config: null, pdfs_zusammenfuehren: false };
const F = (id, kz, status, angelegt, abgeschlossen, extra = {}) => ({
  id, template_id: 'tpl1', fahrer_id: 'f1', status, created_at: angelegt, daten_geaendert_am: abgeschlossen, gesehen_am: 'x',
  daten: { kennzeichen: kz }, pdf_paths: null, pdf_status: null, pdf_fehler: null, email_send_log: [], email_versendet_am: null,
  uebertragen_von_id: null, uebertragen_auf_id: null, zwischenprotokoll_url: null, zwischenprotokoll_erstellt_am: null, zwischenprotokoll_status: null,
  zwischenprotokoll_fehler: null, zwischenprotokoll_versendet_am: null, fahrer: { user_id: 'uf', user: { email: 'k@x.de', vorname: 'Kemal', nachname: 'Y' } }, ...extra,
});
const FORM = [
  F('alt3w', 'ALT-3-WOCHEN', 'submitted', iso(21), iso(0, 1)),            // heute abgeschlossen
  F('alt4m', 'ALT-4-MONATE', 'submitted', iso(120), iso(1)),              // gestern abgeschlossen, außerhalb 90 Tage
  ...Array.from({ length: 55 }, (_, i) => F(`o${i}`, `OFFEN-${String(i).padStart(2, '0')}`, 'submitted', iso(2 + i * 0.1), iso(2 + i * 0.1))),
  ...Array.from({ length: 30 }, (_, i) => F(`v${i}`, `VERKN-${String(i).padStart(2, '0')}`, 'submitted', iso(0, 2 + i), iso(0, 2 + i))),   // neueste, verknüpft
  F('ot1', 'OHNE-TOUR-1', 'submitted', iso(0, 1), iso(0, 1)),
  F('ent', 'ENTWURF-1', 'draft', iso(0, 1), iso(0, 1)),
  F('ueb', 'UEBERTRAGEN-1', 'submitted', iso(0, 1), iso(0, 1), { uebertragen_auf_id: 'o1' }),
];
const VERKNUEPFT = new Map(Array.from({ length: 30 }, (_, i) => [`v${i}`, { id: `t${i}`, tour_id: `T-${i}`, eingang_id: i % 2 ? `v${i}` : null, eingang_id_bc: i % 2 ? null : `v${i}` }]));
const OHNE_TOUR = new Set(['ot1']);
const log = { gruppe: [], templateAbfragen: 0, seiten: [] };

const b = await pw.chromium.launch(START);
const ctx = await b.newContext({ viewport: MOBIL ? { width: 390, height: 844 } : { width: 1280, height: 950 }, isMobile: MOBIL });
await ctx.addInitScript(([uid, theme]) => { try { localStorage.setItem('maja-theme', theme); localStorage.setItem('maja-logistik-auth', JSON.stringify({
  access_token: 'x.eyJzdWIiOiJhZG1pbiJ9.y', refresh_token: 'r', token_type: 'bearer', expires_in: 3600,
  expires_at: Math.floor(Date.now() / 1000) + 3600, user: { id: uid, aud: 'authenticated', role: 'authenticated', email: 'a@m.de' } })); } catch { /* */ } }, [UID, THEME]);
await ctx.route('**/*', async (r) => {
  const req = r.request(); const u = new URL(req.url()); const m = req.method();
  const json = (x, status = 200) => r.fulfill({ status, contentType: 'application/json', body: JSON.stringify(x) });
  if (u.pathname.startsWith('/api/')) return json({ ok: true });
  if (u.hostname !== 'stub.supabase.co') return r.continue();
  const obj = (req.headers()['accept'] ?? '').includes('vnd.pgrst.object');
  const p = u.pathname; const sp = u.searchParams; const sel = sp.get('select') ?? '';
  if (p.startsWith('/auth/v1/user')) return json({ id: UID, aud: 'authenticated', role: 'authenticated', email: 'a@m.de' });
  if (p === '/rest/v1/app_users') { const a = { id: UID, role: 'admin', email: 'a@m.de', vorname: 'Ad', nachname: 'Min', aktiv: true }; return json(obj ? a : [a]); }
  if (p === '/rest/v1/ausgefuellte_formulare') {
    if (m === 'HEAD') return r.fulfill({ status: 200, body: '', headers: { 'content-range': '0-0/0', 'access-control-expose-headers': 'content-range' } });
    let l = FORM.filter((x) => (sp.get('uebertragen_auf_id') === 'is.null' ? !x.uebertragen_auf_id : true));
    const st = sp.get('status'); if (st?.startsWith('eq.')) l = l.filter((x) => x.status === st.slice(3));
    const gte = sp.get('created_at'); if (gte?.startsWith('gte.')) l = l.filter((x) => x.created_at >= gte.slice(4));
    const offset = Number(sp.get('offset') ?? 0); const limit = Number(sp.get('limit') ?? 1000);
    if (sp.get('ab') === 'is.null') {
      // Anti-Join wie PostgREST: keine Tour über eingang_id / eingang_id_bc, nicht „ohne Tour"
      log.gruppe.push({ sel, params: u.search });
      l = l.filter((x) => !VERKNUEPFT.has(x.id) && (sp.get('ot') !== 'is.null' || !OHNE_TOUR.has(x.id)));
      l = [...l].sort((a, c) => c.daten_geaendert_am.localeCompare(a.daten_geaendert_am) || c.created_at.localeCompare(a.created_at));
      return json(l.slice(offset, offset + limit).map((x) => ({ ...x, ab: [], bc: [], ot: null })));
    }
    log.seiten.push(offset);
    l = [...l].sort((a, c) => c.created_at.localeCompare(a.created_at));
    return json(l.slice(offset, offset + limit).map((x) => ({ ...x, template: TEMPLATE })));
  }
  if (p === '/rest/v1/formular_templates') { log.templateAbfragen++; return json([TEMPLATE]); }
  if (p === '/rest/v1/touren') {
    const or = (sp.get('or') ?? '').replace(/"/g, '');
    const ids = /eingang_id\.in\.\(([^)]*)\)/.exec(or)?.[1].split(',') ?? [];
    return json([...VERKNUEPFT.values()].filter((t) => ids.includes(t.eingang_id) || ids.includes(t.eingang_id_bc)));
  }
  if (p === '/rest/v1/formular_ohne_tour') { const ids = (sp.get('formular_id') ?? '').replace(/^in\.\(|\)$/g, '').split(',').map((x) => x.replace(/"/g, '')); return json([...OHNE_TOUR].filter((x) => ids.includes(x)).map((x) => ({ formular_id: x, notiz: 'Test', gesetzt_am: iso(0), gesetzt_von_name: 'Ad Min' }))); }
  return json(obj ? null : []);
});
const pg = await ctx.newPage();
const fehler = []; pg.on('pageerror', (e) => fehler.push(e.message));
const karten = () => pg.locator('li.card');
const ansicht = (t) => pg.getByTestId('eingang-ansicht').getByRole('button', { name: new RegExp(`^${t}`) });
const zahl = async (t) => Number(/\((\d+)\)/.exec(await ansicht(t).innerText())?.[1] ?? -1);

await pg.goto(`${BASIS}/eingaenge`);
await pg.getByTestId('offen-vollstaendig').waitFor({ timeout: 20000 });
const n = await karten().count();
const titel = await karten().locator('h3').allInnerTexts();
pr('Vor 3 Wochen begonnen, heute abgeschlossen → ganz oben; 4 Monate alt (gestern abgeschlossen) → direkt danach',
  titel[0] === 'ALT-3-WOCHEN' && titel[1] === 'ALT-4-MONATE', titel.slice(0, 4));
pr('Alle 57 nicht verknüpften sichtbar ohne „Mehr laden", Zähler = Anzahl Karten', n === 57 && await zahl('Nicht verknüpft') === 57
  && await pg.getByRole('button', { name: /Mehr laden/ }).count() === 0, { n, zaehler: await zahl('Nicht verknüpft') });
pr('Nicht in der Gruppe: verknüpfte (AB/BC), „ohne Tour erledigt", Entwurf, übertragene',
  !titel.some((t) => /^VERKN|OHNE-TOUR|ENTWURF|UEBERTRAGEN/.test(t)), titel.filter((t) => /^VERKN|OHNE|ENTW|UEBER/.test(t)));
const g = log.gruppe[0]?.params ?? '';
pr('Serverseitig gefiltert: status=submitted, nicht übertragen, Anti-Join Tour (AB+BC), ohne-Tour, nach Abschluss sortiert',
  /status=eq\.submitted/.test(g) && /uebertragen_auf_id=is\.null/.test(g) && /ab=is\.null/.test(g) && /bc=is\.null/.test(g) && /ot=is\.null/.test(g)
  && /order=daten_geaendert_am\.desc/.test(g) && !/created_at=gte/.test(g), g);
pr('Datenmenge: Gruppe ohne Template je Zeile, Template einmal je Ladevorgang (nicht je Formular), Block ≤ 1000',
  !/template:template_id/.test(log.gruppe[0]?.sel ?? '') && log.templateAbfragen === log.gruppe.length && /limit=1000/.test(g), { sel: (log.gruppe[0]?.sel ?? '').slice(0, 200), templ: log.templateAbfragen, ladevorgaenge: log.gruppe.length });
await pg.screenshot({ path: `${OUT}/eingaenge_offen_${THEME}${MOBIL ? '_mobil' : ''}.png` });

// Verknüpfte wie bisher: seitenweise
await ansicht('Alle eingereichten').click();
await pg.waitForTimeout(500);
const verknVorher = await pg.locator('li.card', { hasText: 'Verknüpft' }).count();
const mehr = pg.getByRole('button', { name: /Mehr laden/ });
pr('„Alle eingereichten": verknüpfte seitenweise, „Mehr laden" vorhanden', verknVorher > 0 && verknVorher < 30 && await mehr.count() === 1, verknVorher);
await mehr.click();
await pg.waitForTimeout(1200);
const verknNachher = await pg.locator('li.card', { hasText: 'Verknüpft' }).count();
pr('„Mehr laden" lädt die nächste Seite (Offset ohne die Gruppe)', verknNachher > verknVorher && log.seiten.includes(25), { verknVorher, verknNachher, seiten: log.seiten });
await ansicht('Nicht verknüpft').click();
pr('Zurück auf „Nicht verknüpft": weiterhin genau 57', await karten().count() === 57 && await zahl('Nicht verknüpft') === 57);
pr('Keine Seitenfehler', fehler.length === 0, fehler);
await b.close();
console.log(f ? `${f} FEHLER` : 'alle ok');
process.exit(f ? 1 : 0);
