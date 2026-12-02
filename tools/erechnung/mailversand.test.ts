// Server-Tests Mailversand mit großen Anhängen (api/emails →
// server-lib/graph sendeMailUeberEntwurf). Microsoft Graph, OneDrive und
// Supabase sind durch einen fetch-Stub ersetzt — es geht nichts nach außen.
// Ausführen: npm run test:erechnung
import assert from 'node:assert/strict';
import handler from '../../api/emails';
import { ANHANG_DIREKT_MAX, ANHANG_TEILSTUECK } from '../../server-lib/graph';

process.env.AZURE_TENANT_ID = 't'; process.env.AZURE_CLIENT_ID = 'c'; process.env.AZURE_CLIENT_SECRET = 's';
process.env.ONEDRIVE_USER_EMAIL = 'drive@x.de';
process.env.SUPABASE_URL = 'https://sb.test'; process.env.VITE_SUPABASE_URL = 'https://sb.test';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'svc'; process.env.VITE_SUPABASE_ANON_KEY = 'anon';

const MB = 1024 * 1024;
const MAILBOX = 'info@maja.de';
// ---------------------------------------------------------------- Stub
const drive = new Map<string, Uint8Array>();
interface Entwurf { id: string; mailbox: string; subject: string; to: string[]; versandId: string | null; antwortAuf: string | null; anhaenge: Array<{ name: string; bytes: number; weg: 'direkt' | 'session' }>; gesendet: boolean }
const entwuerfe = new Map<string, Entwurf>();
const sessions = new Map<string, { draft: string; name: string; size: number; empfangen: number }>();
const log = { requests: [] as Array<{ m: string; url: string; bytes: number }>, rpc: [] as string[], legacySend: 0, deleted: [] as string[] };
const stoerung = { putAbbruchBei: -1, entwurf403: false };
const rolle = { wert: 'admin' };
let nid = 0;

const bodyBytes = (b: unknown): number => (b == null ? 0 : typeof b === 'string' ? Buffer.byteLength(b) : (b as Uint8Array).byteLength ?? 0);

globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
  const u = new URL(String(input instanceof Request ? input.url : input));
  const m = (init?.method ?? 'GET').toUpperCase();
  const json = (x: unknown, status = 200) => new Response(JSON.stringify(x), { status, headers: { 'content-type': 'application/json' } });
  log.requests.push({ m, url: u.toString(), bytes: bodyBytes(init?.body) });
  if (u.hostname === 'login.microsoftonline.com') return json({ access_token: 'tok', expires_in: 3600 });
  if (u.hostname === 'upload.example') {
    const s = sessions.get(u.pathname.slice(1))!;
    const range = String((init!.headers as Record<string, string>)['Content-Range']);
    const [, a, b, total] = /bytes (\d+)-(\d+)\/(\d+)/.exec(range)!.map(Number);
    if (stoerung.putAbbruchBei >= 0 && a >= stoerung.putAbbruchBei) return new Response('abgebrochen', { status: 500 });
    assert.equal(b - a + 1, bodyBytes(init!.body));
    assert.equal(total, s.size);
    s.empfangen += b - a + 1;
    if (s.empfangen === s.size) entwuerfe.get(s.draft)!.anhaenge.push({ name: s.name, bytes: s.size, weg: 'session' });
    return json({}, s.empfangen === s.size ? 201 : 200);
  }
  if (u.hostname === 'graph.microsoft.com') {
    const p = decodeURIComponent(u.pathname);
    // OneDrive
    const drivePfad = /\/drive\/root:\/(.*?)(:\/content|:)?$/.exec(p);
    if (drivePfad) {
      const pfad = drivePfad[1];
      if (m === 'DELETE') { log.deleted.push(pfad); drive.delete(pfad); return new Response(null, { status: 204 }); }
      if (drivePfad[2] === ':/content') return drive.has(pfad) ? new Response(drive.get(pfad)! as BodyInit, { status: 200 }) : json({}, 404);
      return drive.has(pfad) ? json({ id: pfad, name: pfad.split('/').pop(), size: drive.get(pfad)!.byteLength }) : json({}, 404);
    }
    const mb = /\/users\/([^/]+)/.exec(p)?.[1] ?? '';
    if (p.endsWith('/sendMail')) { log.legacySend++; return new Response(null, { status: 202 }); }
    if (m === 'GET' && p.includes("mailFolders('sentitems')/messages")) {
      const id = /ep\/value eq '([^']+)'/.exec(u.searchParams.get('$filter') ?? '')?.[1];
      return json({ value: [...entwuerfe.values()].filter((e) => e.gesendet && e.versandId === id).map((e) => ({ id: e.id })) });
    }
    if (m === 'GET' && p.includes("mailFolders('drafts')/messages")) {
      const id = /ep\/value eq '([^']+)'/.exec(u.searchParams.get('$filter') ?? '')?.[1];
      return json({ value: [...entwuerfe.values()].filter((e) => !e.gesendet && e.versandId === id).map((e) => ({ id: e.id })) });
    }
    const body = init?.body && typeof init.body === 'string' ? JSON.parse(init.body) : null;
    if (m === 'POST' && /\/messages$/.test(p)) {
      if (stoerung.entwurf403) return json({ error: { code: 'ErrorAccessDenied' } }, 403);
      const id = `d${++nid}`;
      entwuerfe.set(id, { id, mailbox: mb, subject: body.subject, to: body.toRecipients.map((r: { emailAddress: { address: string } }) => r.emailAddress.address), versandId: body.singleValueExtendedProperties?.[0]?.value ?? null, antwortAuf: null, anhaenge: [], gesendet: false });
      return json({ id }, 201);
    }
    const msg = /\/messages\/([^/]+)(?:\/(.*))?$/.exec(p);
    if (msg) {
      const [, mid, rest] = msg;
      if (m === 'POST' && rest === 'createReply') {
        const id = `d${++nid}`;
        entwuerfe.set(id, { id, mailbox: mb, subject: 'AW: Original', to: [], versandId: body.message.singleValueExtendedProperties?.[0]?.value ?? null, antwortAuf: mid, anhaenge: [], gesendet: false });
        return json({ id }, 201);
      }
      const e = entwuerfe.get(mid);
      if (!e) return json({}, 404);
      if (m === 'POST' && rest === 'attachments') {
        assert.ok(init!.body && bodyBytes(init!.body) < 4.2 * MB, 'direkter Anhang unter der Graph-Grenze');
        e.anhaenge.push({ name: body.name, bytes: Buffer.from(body.contentBytes, 'base64').byteLength, weg: 'direkt' });
        return json({ id: 'a' }, 201);
      }
      if (m === 'POST' && rest === 'attachments/createUploadSession') {
        const sid = `s${++nid}`;
        sessions.set(sid, { draft: mid, name: body.AttachmentItem.name, size: body.AttachmentItem.size, empfangen: 0 });
        return json({ uploadUrl: `https://upload.example/${sid}` });
      }
      if (m === 'POST' && rest === 'send') { e.gesendet = true; return new Response(null, { status: 202 }); }
      if (m === 'DELETE' && !rest) { entwuerfe.delete(mid); return new Response(null, { status: 204 }); }
    }
    return json({ error: 'unbekannt ' + p }, 400);
  }
  if (u.hostname === 'sb.test') {
    const p = u.pathname;
    if (p === '/auth/v1/user') return json({ id: 'u1', email: 'a@m.de', aud: 'authenticated' });
    if (p === '/rest/v1/app_users') return json({ role: rolle.wert });
    if (p === '/rest/v1/app_settings') return json([{ key: 'mail_inbox_1', value: { address: MAILBOX } }]);
    if (p === '/rest/v1/rpc/beleg_versand_eintragen') { log.rpc.push(String(init?.body)); return json(null); }
    return json([]);
  }
  throw new Error(`Unerwarteter Aufruf: ${u}`);
}) as typeof fetch;

// ---------------------------------------------------------------- Aufruf
async function call(action: string, body: Record<string, unknown>): Promise<{ status: number; json: Record<string, unknown> }> {
  let status = 200; let out: unknown = null;
  const res = {
    status(n: number) { status = n; return res; },
    setHeader() { /* */ }, end() { /* */ },
    json(b: unknown) { out = b; },
  };
  await handler({ method: 'POST', headers: { authorization: 'Bearer x' }, query: { action }, body: { ...body, action } }, res);
  return { status, json: (out ?? {}) as Record<string, unknown> };
}
const datei = (pfad: string, bytes: number) => { drive.set(pfad, new Uint8Array(bytes).fill(7)); return { name: pfad.split('/').pop(), contentType: 'application/pdf', onedrive_path: pfad }; };
const letzterEntwurf = () => [...entwuerfe.values()].at(-1)!;
const graphAnfragenMaxBytes = () => Math.max(...log.requests.filter((r) => r.url.includes('graph.microsoft.com') || r.url.includes('upload.example')).map((r) => r.bytes));

let ok = 0; let fail = 0;
async function test(name: string, fn: () => Promise<void>) {
  try { await fn(); ok++; console.log(`  ok    ${name}`); } catch (e) { fail++; console.log(`  FAIL  ${name}\n        ${e instanceof Error ? e.message : e}`); }
}

// 2 / 8 / 25 / 40 MB über eingang-send (Eingänge, Rechnung, E-Rechnung, Gutschrift, Brief, Auftrag, Belege)
for (const groesse of [2, 8, 25, 40]) {
  await test(`eingang-send: ${groesse} MB Anhang → ${groesse * MB < ANHANG_DIREKT_MAX ? 'direkt' : 'Upload-Session in Teilstücken'}, einmal gesendet`, async () => {
    log.requests = [];
    const a = datei(`Maja-Logistik/Eingänge/x/beleg_${groesse}.pdf`, groesse * MB);
    const r = await call('eingang-send', { to: ['k@kunde.de'], subject: `Belege ${groesse}`, body: 'Anbei', from: MAILBOX, attachments: [a], versand_id: `test-${groesse}-mb` });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    const e = letzterEntwurf();
    assert.ok(e.gesendet);
    assert.equal(e.anhaenge.length, 1);
    assert.equal(e.anhaenge[0].bytes, groesse * MB);
    assert.equal(e.anhaenge[0].weg, groesse * MB < ANHANG_DIREKT_MAX ? 'direkt' : 'session');
    assert.ok(graphAnfragenMaxBytes() <= Math.max(ANHANG_TEILSTUECK, 4.2 * MB), `größte Anfrage ${graphAnfragenMaxBytes()}`);
    const puts = log.requests.filter((x) => x.url.includes('upload.example'));
    for (const p of puts.slice(0, -1)) assert.equal(p.bytes % (320 * 1024), 0, 'Teilstücke = Vielfaches von 320 KiB');
    assert.equal(r.json.gesamt_bytes, groesse * MB);
  });
}

await test('Viele kleine Anhänge (12 × 1 MB) + einer > 3 MB in derselben Mail', async () => {
  const anh = Array.from({ length: 12 }, (_, i) => datei(`Maja-Logistik/x/klein_${i}.jpg`, MB));
  anh.push(datei('Maja-Logistik/x/gross.pdf', 6 * MB));
  const r = await call('eingang-send', { to: ['k@kunde.de'], subject: 'Viele', body: '', from: MAILBOX, attachments: anh });
  assert.equal(r.status, 200);
  const e = letzterEntwurf();
  assert.equal(e.anhaenge.filter((x) => x.weg === 'direkt').length, 12);
  assert.equal(e.anhaenge.filter((x) => x.weg === 'session').length, 1);
});

await test('Upload-Abbruch in der Mitte → nichts gesendet, Entwurf gelöscht, verständliche Meldung', async () => {
  stoerung.putAbbruchBei = 2 * ANHANG_TEILSTUECK;
  const a = datei('Maja-Logistik/x/abbruch.pdf', 20 * MB);
  const vorher = [...entwuerfe.values()].filter((e) => e.gesendet).length;
  const r = await call('eingang-send', { to: ['k@kunde.de'], subject: 'Abbruch', body: '', from: MAILBOX, attachments: [a], versand_id: 'abbruch-1', versand_beleg: { typ: 'rechnung', id: '00000000-0000-0000-0000-000000000001' } });
  stoerung.putAbbruchBei = -1;
  assert.equal(r.status, 502);
  assert.match(String(r.json.error), /nichts gesendet/);
  assert.equal([...entwuerfe.values()].filter((e) => e.gesendet).length, vorher);
  assert.equal([...entwuerfe.values()].filter((e) => e.versandId === 'abbruch-1').length, 0, 'kein Entwurf übrig');
  assert.equal(log.rpc.filter((x) => x.includes('fehlgeschlagen')).length, 1, 'Versandstatus „fehlgeschlagen" protokolliert');
});

await test('Erneuter Versuch sendet genau einmal; dritter Versuch erkennt „bereits gesendet" (kein Doppelversand, kein doppelter Versandstatus)', async () => {
  const a = { name: 'abbruch.pdf', contentType: 'application/pdf', onedrive_path: 'Maja-Logistik/x/abbruch.pdf' };
  const args = { to: ['k@kunde.de'], subject: 'Abbruch', body: '', from: MAILBOX, attachments: [a], versand_id: 'abbruch-1', versand_beleg: { typ: 'rechnung', id: '00000000-0000-0000-0000-000000000001' } };
  const rpcVorher = log.rpc.filter((x) => x.includes('"p_art":"app"')).length;
  const r2 = await call('eingang-send', args);
  assert.equal(r2.status, 200);
  assert.equal(r2.json.bereits_gesendet, false);
  const r3 = await call('eingang-send', args);
  assert.equal(r3.status, 200);
  assert.equal(r3.json.bereits_gesendet, true);
  assert.equal([...entwuerfe.values()].filter((e) => e.versandId === 'abbruch-1' && e.gesendet).length, 1);
  assert.equal(log.rpc.filter((x) => x.includes('"p_art":"app"')).length, rpcVorher + 1, 'Versandstatus genau einmal');
});

await test('Rechnung mit Anlagen-PDF (8 MB): Teilstück-Upload, Versandstatus wie bisher, Verlauf vermerkt die Anlagen', async () => {
  const re = datei('Maja-Logistik/Rechnungen/2026/Re-2026_9.pdf', 200 * 1024);
  const an = datei('Maja-Logistik/Rechnungen/2026/Anlagen_Re-2026_9.pdf', 8 * MB);
  const vorher = log.rpc.length;
  const r = await call('eingang-send', {
    to: ['k@kunde.de'], subject: 'Rechnung Re-2026/9 — Maja-Logistik', body: 'x', from: MAILBOX, attachments: [re, an], versand_id: 'anlagen-1',
    versand_beleg: { typ: 'rechnung', id: '00000000-0000-0000-0000-000000000009', notiz: 'mit Anlagen-PDF Anlagen_Re-2026_9.pdf (Fassung 1, 5 Dokumente, 8,0 MB)' },
  });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  const e = letzterEntwurf();
  assert.deepEqual(e.anhaenge.map((x) => [x.name, x.weg]), [['Re-2026_9.pdf', 'direkt'], ['Anlagen_Re-2026_9.pdf', 'session']]);
  const neu = log.rpc.slice(vorher);
  assert.equal(neu.length, 1);
  assert.ok(neu[0].includes('"p_art":"app"') && neu[0].includes('"p_notiz":"mit Anlagen-PDF Anlagen_Re-2026_9.pdf'), neu[0]);
});

await test('Ohne Notiz bleibt der Verlauf wie bisher (p_notiz null); zu lange Notiz wird gekürzt', async () => {
  const vorher = log.rpc.length;
  await call('eingang-send', { to: ['k@kunde.de'], subject: 'R', body: 'x', from: MAILBOX, attachments: [datei('Maja-Logistik/Rechnungen/2026/R1.pdf', 1000)], versand_id: 'ohne-notiz', versand_beleg: { typ: 'rechnung', id: '00000000-0000-0000-0000-000000000010' } });
  await call('eingang-send', { to: ['k@kunde.de'], subject: 'R', body: 'x', from: MAILBOX, attachments: [datei('Maja-Logistik/Rechnungen/2026/R2.pdf', 1000)], versand_id: 'lange-notiz', versand_beleg: { typ: 'rechnung', id: '00000000-0000-0000-0000-000000000011', notiz: 'x'.repeat(1000) } });
  const [a, b] = log.rpc.slice(vorher).map((x) => JSON.parse(x) as { p_notiz: string | null });
  assert.equal(a.p_notiz, null);
  assert.equal(b.p_notiz?.length, 300);
});

await test('E-Mail-Modul „Neu": eigene Datei (temp, 9 MB) per OneDrive-Verweis → gesendet, Temp-Datei gelöscht', async () => {
  const a = { ...datei('Maja-Logistik/_Versand/v1/01_foto.jpg', 9 * MB), temp: true };
  const r = await call('send', { mailbox: MAILBOX, to: ['k@kunde.de'], subject: 'Fotos', bodyHtml: '<p>x</p>', attachments_onedrive: [a], versand_id: 'modul-neu-1' });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.ok(letzterEntwurf().gesendet && letzterEntwurf().anhaenge[0].weg === 'session');
  assert.ok(log.deleted.includes('Maja-Logistik/_Versand/v1/01_foto.jpg'));
});

await test('E-Mail-Modul „Antworten": Entwurf per createReply (gleicher Thread), 12 MB Anhang, gesendet', async () => {
  const a = { ...datei('Maja-Logistik/_Versand/v2/01_scan.pdf', 12 * MB), temp: true };
  const r = await call('reply', { mailbox: MAILBOX, messageId: 'orig-1', bodyHtml: '<p>Antwort</p>', attachments_onedrive: [a], versand_id: 'modul-antwort-1' });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  const e = letzterEntwurf();
  assert.equal(e.antwortAuf, 'orig-1');
  assert.ok(e.gesendet);
});

await test('Temp-Pfad außerhalb von _Versand wird NIE gelöscht', async () => {
  const a = { ...datei('Maja-Logistik/Rechnungen/2026/Re_1.pdf', MB), temp: true };
  await call('send', { mailbox: MAILBOX, to: ['k@kunde.de'], subject: 'x', bodyHtml: '', attachments_onedrive: [a] });
  assert.ok(!log.deleted.includes('Maja-Logistik/Rechnungen/2026/Re_1.pdf'));
});

await test('Ohne Entwurfs-Recht (403) und kleine Mail: wie bisher in einem Aufruf gesendet', async () => {
  stoerung.entwurf403 = true;
  const vorher = log.legacySend;
  const r = await call('eingang-send', { to: ['k@kunde.de'], subject: 'Klein', body: '', from: MAILBOX, attachments: [datei('Maja-Logistik/x/k.pdf', MB)] });
  stoerung.entwurf403 = false;
  assert.equal(r.status, 200);
  assert.equal(log.legacySend, vorher + 1);
});

await test('Fahrer: Anhang-Größen nicht abfragbar (nur Admin)', async () => {
  rolle.wert = 'fahrer';
  const r = await call('anhang-groessen', { paths: ['Maja-Logistik/x/k.pdf'] });
  rolle.wert = 'admin';
  assert.equal(r.status, 403);
});

await test('Admin: Anhang-Größen aus OneDrive', async () => {
  const r = await call('anhang-groessen', { paths: ['Maja-Logistik/x/gross.pdf', 'Maja-Logistik/gibt/es/nicht.pdf'] });
  assert.deepEqual(r.json.groessen, { 'Maja-Logistik/x/gross.pdf': 6 * MB, 'Maja-Logistik/gibt/es/nicht.pdf': null });
});

console.log(`Server-Tests (Mailversand): ${ok}/${ok + fail} bestanden`);
if (fail) process.exitCode = 1;
