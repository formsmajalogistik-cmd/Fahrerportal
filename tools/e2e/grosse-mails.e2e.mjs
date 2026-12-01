// Große E-Mails (Client-Seite): E-Mail-Modul im Posteingang.
//
//   1) Zwei eigene Dateien à 15 MB (30 MB, Hinweis ab 20 MB): Rückfrage
//      zeigt die Größe; „Abbrechen" → nichts hochgeladen, nichts gesendet.
//   2) Nochmal → „Auf 2 Mails aufteilen": Dateien gehen per Upload-Session
//      in Teilstücken nach Maja-Logistik/_Versand/<ID>/ (keine Anfrage an
//      die App über 4 MB), dann 2 Mails mit „(Teil 1 von 2)" im Betreff,
//      Anhänge nur als OneDrive-Verweis (temp), je eigene Versand-ID.
//   3) Kleine Datei (1 MB): keine Rückfrage, eingebettet wie bisher.
//
// Der Server (Entwurf/Upload-Session/Senden) ist durch tools/erechnung/
// mailversand.test.ts abgedeckt; hier ist /api/* abgefangen.
//
// Argumente: <Ausgabeordner> <light|dark> [mobil]
import { pw, START, BASIS } from './basis.mjs';

const OUT = process.argv[2]; const THEME = process.argv[3] ?? 'light'; const MOBIL = process.argv[4] === 'mobil';
const UID = '00000000-0000-0000-0000-0000000000a1';
let f = 0; const pr = (n, c, i) => { if (c) console.log('  ok  ', n); else { f++; console.log('  FAIL', n, i === undefined ? '' : JSON.stringify(i).slice(0, 700)); } };
const MB = 1024 * 1024;
const log = { sends: [], sessions: [], puts: [], apiBytes: [] };

const b = await pw.chromium.launch(START);
const ctx = await b.newContext({ viewport: MOBIL ? { width: 390, height: 844 } : { width: 1300, height: 1000 }, isMobile: MOBIL });
await ctx.addInitScript(([uid, theme]) => { localStorage.setItem('maja-theme', theme); localStorage.setItem('maja-logistik-auth', JSON.stringify({
  access_token: 'x.eyJzdWIiOiJhZG1pbiJ9.y', refresh_token: 'r', token_type: 'bearer', expires_in: 3600,
  expires_at: Math.floor(Date.now() / 1000) + 3600, user: { id: uid, aud: 'authenticated', role: 'authenticated', email: 'a@m.de' } })); }, [UID, THEME]);
await ctx.route('**/*', async (r) => {
  const req = r.request(); const u = new URL(req.url());
  const json = (x, status = 200) => r.fulfill({ status, contentType: 'application/json', body: JSON.stringify(x) });
  const p = u.pathname; const sp = u.searchParams; const m = req.method();
  if (u.hostname === 'upload.example') {
    log.puts.push({ path: p, bytes: req.postDataBuffer()?.length ?? 0, range: req.headers()['content-range'] });
    return json({ id: 'x' }, 201);
  }
  if (p.startsWith('/api/')) log.apiBytes.push(req.postDataBuffer()?.length ?? 0);
  if (p.startsWith('/api/onedrive')) {
    if (sp.get('action') === 'upload-session') { const x = JSON.parse(req.postData()); log.sessions.push(x.path); return json({ ok: true, uploadUrl: `https://upload.example/${log.sessions.length}` }); }
    return json({ ok: true });
  }
  if (p.startsWith('/api/emails')) {
    const a = sp.get('action');
    if (m === 'POST' && (a === 'send' || a === 'reply')) { log.sends.push(JSON.parse(req.postData())); return json({ ok: true, bereits_gesendet: false, missing: [] }); }
    if (a === 'list' || !a) return json({ value: [], totalCount: 0 });
    return json({ value: [] });
  }
  if (u.hostname !== 'stub.supabase.co') return r.continue();
  const obj = (req.headers()['accept'] ?? '').includes('vnd.pgrst.object');
  if (p.startsWith('/auth/v1/user')) return json({ id: UID, aud: 'authenticated', role: 'authenticated', email: 'a@m.de' });
  if (p === '/rest/v1/app_users') { const a = { id: UID, role: 'admin', email: 'a@m.de', vorname: 'Ad', nachname: 'Min', aktiv: true }; return json(obj ? a : [a]); }
  if (p === '/rest/v1/app_settings') {
    if ((sp.get('key') ?? '') === 'eq.mail_groesse') return json(obj ? { value: { warn_mb: 20, max_mb: 35 } } : [{ value: { warn_mb: 20, max_mb: 35 } }]);
    return json(obj ? null : [{ key: 'mail_inbox_1', value: { address: 'info@maja.de', label: 'Info' } }, { key: 'mail_inbox_2', value: { address: 'protokoll@maja.de', label: 'Protokoll' } }]);
  }
  return json(obj ? null : []);
});
const pg = await ctx.newPage();
const fehler = []; pg.on('pageerror', (e) => fehler.push(e.message));
const bild = (name) => pg.screenshot({ path: `${OUT}/${name}_${THEME}${MOBIL ? '_mobil' : ''}.png`, fullPage: false });

async function verfassen(betreff, dateien) {
  await pg.goto(`${BASIS}/posteingang`);
  await pg.getByRole('button', { name: '+ Neue E-Mail' }).click({ timeout: 20000 });
  const an = pg.getByLabel('An', { exact: true });
  await an.fill('kunde@example.de'); await an.press('Enter');
  await pg.locator('#cmp-subj').fill(betreff);
  await pg.locator('input[type=file]').last().setInputFiles(dateien);
  await pg.waitForTimeout(800);
  await pg.getByRole('button', { name: 'Senden', exact: true }).click();
}
const gross = (name) => ({ name, mimeType: 'application/pdf', buffer: Buffer.alloc(15 * MB, 1) });

// ---- 1) Abbrechen
await verfassen('Belege Tour T-1', [gross('belege_a.pdf'), gross('belege_b.pdf')]);
const frage = pg.getByTestId('versand-groesse');
await frage.waitFor({ timeout: 20000 });
const ft = await frage.innerText();
pr('Rückfrage ab 20 MB zeigt die Gesamtgröße (30 MB) und „Auf 2 Mails aufteilen"', /30 MB/.test(ft) && /Auf 2 Mails aufteilen/.test(ft) && /Trotzdem als Anhang senden/.test(ft), ft);
await bild('rueckfrage');
await frage.getByRole('button', { name: 'Abbrechen' }).click();
await pg.waitForTimeout(800);
pr('Abbrechen: nichts hochgeladen, nichts gesendet', log.sends.length === 0 && log.sessions.length === 0, { sends: log.sends.length, sessions: log.sessions });

// ---- 2) Aufteilen
await pg.getByRole('button', { name: 'Senden', exact: true }).click();
await frage.waitFor({ timeout: 20000 });
await frage.getByRole('button', { name: /Auf 2 Mails aufteilen/ }).click();
for (let i = 0; i < 100 && log.sends.length < 2; i++) await pg.waitForTimeout(200);
pr('Eigene Dateien per Upload-Session nach Maja-Logistik/_Versand/<ID>/', log.sessions.length === 2 && log.sessions.every((x) => /^Maja-Logistik\/_Versand\/[A-Za-z0-9-]+\/0[12]_belege_[ab]\.pdf$/.test(x)), log.sessions);
const putSumme = log.puts.reduce((s, x) => s + x.bytes, 0);
pr('Upload in Teilstücken direkt zu Microsoft (2 × 15 MB komplett)', putSumme === 30 * MB && log.puts.length >= 6, { putSumme, puts: log.puts.length });
pr('Keine Anfrage an die App über 4 MB', Math.max(...log.apiBytes) < 4 * MB, Math.max(...log.apiBytes));
const [s1, s2] = log.sends;
pr('2 Mails: „(Teil 1 von 2)" / „(Teil 2 von 2)", Anhänge nur als Verweis (temp), keine eingebetteten Dateien',
  s1?.subject === 'Belege Tour T-1 (Teil 1 von 2)' && s2?.subject === 'Belege Tour T-1 (Teil 2 von 2)'
    && s1.attachments_onedrive.length === 1 && s2.attachments_onedrive.length === 1 && s1.attachments_onedrive[0].temp === true
    && (s1.attachments ?? []).length === 0, log.sends.map((x) => ({ subject: x.subject, od: x.attachments_onedrive, eing: (x.attachments ?? []).length })));
pr('Je Teil eine eigene Versand-ID (Schutz vor Doppelversand)', s1?.versand_id && s2?.versand_id && s1.versand_id !== s2.versand_id && s1.versand_id.endsWith('-t1'), [s1?.versand_id, s2?.versand_id]);

// ---- 3) Klein
log.sends = []; log.sessions = [];
await verfassen('Kurz', [{ name: 'foto.jpg', mimeType: 'image/jpeg', buffer: Buffer.alloc(MB, 2) }]);
for (let i = 0; i < 50 && log.sends.length < 1; i++) await pg.waitForTimeout(200);
pr('1 MB: keine Rückfrage, eingebettet wie bisher, kein Upload', log.sends.length === 1 && (log.sends[0].attachments ?? []).length === 1 && log.sessions.length === 0
  && (await pg.getByTestId('versand-groesse').count()) === 0, { sends: log.sends.length, sessions: log.sessions });
pr('Keine Fehler im Ablauf', fehler.length === 0, fehler);
await b.close();
console.log(f ? `${f} FEHLER` : 'alle ok');
process.exit(f ? 1 : 0);
