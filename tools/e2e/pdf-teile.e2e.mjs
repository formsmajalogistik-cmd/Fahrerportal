// Teil 1 (Migration 125): Einzel-PDFs neben der Gesamt-PDF.
//   * Älteres Formular (hat schon pdf_paths, aber keine Einzelteile) —
//     „PDFs neu erzeugen" in Eingänge → Gesamt-PDF wie bisher (3 Seiten:
//     Protokoll, Fahrzeugfotos, Belege) + …_Protokoll.pdf (nur die
//     Protokollseite) + …_Belege.pdf, KEINE Fotos-Datei
//   * Zuordnung pdf_teile gespeichert: Teil-Art, Pfad, SHA-256 der Datei
//   * Formularfelder entfernt (keine AcroForm)
// Argumente: <Ausgabeordner> <light|dark> [mobil]
import { createHash } from 'node:crypto';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { pw, START, BASIS } from './basis.mjs';

const OUT = process.argv[2]; const THEME = process.argv[3] ?? 'light'; const MOBIL = process.argv[4] === 'mobil';
const UID = '00000000-0000-0000-0000-0000000000a1';
let f = 0; const pr = (n, c, i) => { if (c) console.log('  ok  ', n); else { f++; console.log('  FAIL', n, i === undefined ? '' : JSON.stringify(i).slice(0, 700)); } };

// Vorlage (leere A4-Seite mit einem Formularfeld — muss beim Ablegen verschwinden)
const vd = await PDFDocument.create(); vd.addPage([595, 842]);
vd.getForm().createTextField('leer').addToPage(vd.getPage(0), { x: 50, y: 50, width: 100, height: 20 });
await vd.embedFont(StandardFonts.Helvetica);
const VORLAGE = Buffer.from(await vd.save());
// kleines JPEG (1×1) für Fotos/Belege
const JPEG = Buffer.from('/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AKp//2Q==', 'base64');

const TEMPLATE = {
  id: 'tpl1', name: 'Übergabe Muster', pdfs_zusammenfuehren: true, email_config: null,
  schema: { sections: [{ id: 's1', title: 'Übergabe', fields: [
    { id: 'kennzeichen', type: 'text', label: 'Kennzeichen' },
    { id: 'foto_front', type: 'photo', label: 'Foto Front' },
    { id: 'belege', type: 'dynamic_photos', label: 'Belege' },
  ] }] },
  pdfs: [
    { id: 'protokoll', name: 'Protokoll', path: 'tpl1/protokoll.pdf', filename_pattern: 'Uebergabe_{kennzeichen}', field_mapping: { kennzeichen: { type: 'text', page: 0, x: 300, y: 700 } } },
    { id: 'fotos', name: 'Fahrzeugfotos', path: 'tpl1/fotos.pdf', field_mapping: { foto_front: { type: 'photo', page: 0, x: 500, y: 700, width: 200, height: 150 } } },
    { id: 'belege_pdf', name: 'Belege', path: 'tpl1/belege.pdf', field_mapping: { belege: { type: 'dynamic_photos', page: 0, x: 40, y: 780, width: 240, height: 180, columns: 2, perPage: 4 } } },
  ],
};
const FORMULAR = {
  id: 'af1', template_id: 'tpl1', fahrer_id: 'f1', status: 'submitted', created_at: '2026-11-20T08:00:00Z', gesehen_am: '2026-11-21T08:00:00Z',
  daten: { kennzeichen: 'HB-MU 1', foto_front: { storage_path: 'Maja-Logistik/Formulare/x/front.jpg' }, belege: [{ storage_path: 'Maja-Logistik/Formulare/x/b1.jpg' }] },
  // älteres Formular: Gesamt-PDF schon vorhanden, aber keine Einzelteile
  pdf_paths: [{ pdf_id: 'gesamt', pdf_name: 'Gesamt-PDF', filename: 'Uebergabe_HB-MU_1.pdf', onedrive_path: 'Maja-Logistik/Formulare/2026-11/alt/Uebergabe_HB-MU_1.pdf' }],
  pdf_status: 'ok', pdf_fehler: null, email_send_log: [], email_versendet_am: null, uebertragen_von_id: null, uebertragen_auf_id: null,
  zwischenprotokoll_url: null, zwischenprotokoll_erstellt_am: null, zwischenprotokoll_status: null, zwischenprotokoll_fehler: null, zwischenprotokoll_versendet_am: null,
  fahrer: { user_id: UID, user: { email: 'k@x.de', vorname: 'Kemal', nachname: 'Y' } }, template: TEMPLATE,
};
const log = { uploads: new Map(), patches: [], jobs: [] };
let job = null;

const b = await pw.chromium.launch(START);
const ctx = await b.newContext({ viewport: MOBIL ? { width: 390, height: 844 } : { width: 1280, height: 950 }, isMobile: MOBIL });
await ctx.addInitScript(([uid, theme]) => { try { localStorage.setItem('maja-theme', theme); localStorage.setItem('maja-logistik-auth', JSON.stringify({
  access_token: 'x.eyJzdWIiOiJhZG1pbiJ9.y', refresh_token: 'r', token_type: 'bearer', expires_in: 3600,
  expires_at: Math.floor(Date.now() / 1000) + 3600, user: { id: uid, aud: 'authenticated', role: 'authenticated', email: 'a@m.de' } })); } catch { /* */ } }, [UID, THEME]);
await ctx.route('**/*', async (r) => {
  const req = r.request(); const u = new URL(req.url());
  const json = (x, status = 200) => r.fulfill({ status, contentType: 'application/json', body: JSON.stringify(x) });
  const body = () => { try { return JSON.parse(req.postData() || 'null'); } catch { return null; } };
  const p = u.pathname; const m = req.method(); const sp = u.searchParams;
  if (p.startsWith('/api/onedrive')) {
    const a = sp.get('action');
    if (a === 'upload') { const x = body(); log.uploads.set(x.path, Buffer.from(x.content_base64, 'base64')); return json({ ok: true, path: x.path }); }
    if (a === 'download' || (m === 'GET' && !a)) return r.fulfill({ status: 200, contentType: 'image/jpeg', body: JPEG });
    return json({ ok: true });
  }
  if (p.startsWith('/api/')) return json({ ok: true });
  if (u.hostname !== 'stub.supabase.co') return r.continue();
  const obj = (req.headers()['accept'] ?? '').includes('vnd.pgrst.object');
  if (p.startsWith('/storage/v1/object')) return r.fulfill({ status: 200, contentType: 'application/pdf', body: VORLAGE });
  if (p.startsWith('/auth/v1/user')) return json({ id: UID, aud: 'authenticated', role: 'authenticated', email: 'a@m.de' });
  if (p === '/rest/v1/app_users') { const a = { id: UID, role: 'admin', email: 'a@m.de', vorname: 'Ad', nachname: 'Min', aktiv: true }; return json(obj ? a : [a]); }
  if (p === '/rest/v1/ausgefuellte_formulare') {
    if (m === 'PATCH') { const x = body(); log.patches.push(x); Object.assign(FORMULAR, x); return json(obj ? FORMULAR : [FORMULAR]); }
    if ((sp.get('select') ?? '') === 'daten') return json(obj ? { daten: FORMULAR.daten } : [{ daten: FORMULAR.daten }]);
    return json(obj ? FORMULAR : [FORMULAR]);
  }
  if (p === '/rest/v1/pdf_jobs') {
    if (m === 'POST') { const x = body(); job = { ...x, id: 'job1', halter: null, lease_bis: null, gestartet_am: new Date().toISOString(), aktualisiert_am: null, fehler: null }; log.jobs.push('insert'); return json(obj ? job : [job], 201); }
    if (m === 'PATCH') { const x = body(); Object.assign(job, x); return json([{ id: 'job1' }]); }
    if ((sp.get('status') ?? '').startsWith('in.')) return json(obj ? null : []);
    return json(job ? (obj ? job : [job]) : (obj ? null : []));
  }
  if (p === '/rest/v1/rpc/pdf_job_beanspruchen' || p === '/rest/v1/rpc/pdf_job_puls') return json(true);
  return json(obj ? null : []);
});
const pg = await ctx.newPage();
const fehler = []; pg.on('pageerror', (e) => fehler.push(e.message));
pg.on('dialog', (d) => d.accept());

await pg.goto(`${BASIS}/eingaenge`);
const knopf = pg.getByRole('button', { name: /PDFs (neu )?erzeugen/ }).first();
await knopf.waitFor({ timeout: 20000 });
await knopf.click();
for (let i = 0; i < 150 && !log.patches.some((x) => x.pdf_teile); i++) await pg.waitForTimeout(200);

const pfade = [...log.uploads.keys()];
const gesamt = pfade.find((x) => x.endsWith('/Uebergabe_HB-MU_1.pdf'));
const prot = pfade.find((x) => x.endsWith('/Uebergabe_HB-MU_1_Protokoll.pdf'));
const bel = pfade.find((x) => x.endsWith('/Uebergabe_HB-MU_1_Belege.pdf'));
pr('Gesamt-PDF wie bisher + …_Protokoll.pdf + …_Belege.pdf im selben Ordner, keine Fotos-Datei',
  !!gesamt && !!prot && !!bel && prot.slice(0, prot.lastIndexOf('/')) === gesamt.slice(0, gesamt.lastIndexOf('/')) && !pfade.some((x) => /_Fotos\.pdf$/.test(x)), pfade);
const seiten = async (pfad) => (await PDFDocument.load(log.uploads.get(pfad))).getPageCount();
pr('Seiten: Gesamt 3 (Protokoll, Fotos, Belege), Protokoll 1, Belege 1', gesamt && await seiten(gesamt) === 3 && await seiten(prot) === 1 && await seiten(bel) === 1);
const acro = (pfad) => /\/AcroForm/.test(log.uploads.get(pfad).toString('latin1'));
pr('Formularfelder entfernt (keine AcroForm in den Einzelteilen)', prot && !acro(prot) && !acro(bel));
const teile = log.patches.find((x) => x.pdf_teile)?.pdf_teile ?? [];
const sha = (pfad) => createHash('sha256').update(log.uploads.get(pfad)).digest('hex');
pr('Zuordnung gespeichert: Teil-Art, Pfad, SHA-256 der abgelegten Datei',
  teile.length === 2 && teile[0].teil === 'protokoll' && teile[0].onedrive_path === prot && teile[0].sha256 === sha(prot)
  && teile[1].teil === 'belege' && teile[1].onedrive_path === bel && teile[1].sha256 === sha(bel) && JSON.stringify(teile[1].pdf_ids) === '["belege_pdf"]', teile);
const paths = log.patches.find((x) => x.pdf_paths)?.pdf_paths ?? [];
pr('pdf_paths unverändert: nur die Gesamt-PDF (Anhänge/Mails wie bisher)', paths.length === 1 && paths[0].pdf_id === 'gesamt' && paths[0].onedrive_path === gesamt, paths);
await pg.screenshot({ path: `${OUT}/eingaenge_${THEME}${MOBIL ? '_mobil' : ''}.png`, fullPage: true });
pr('Keine Fehler im Ablauf', fehler.length === 0, fehler);
await b.close();
console.log(f ? `${f} FEHLER` : 'alle ok');
process.exit(f ? 1 : 0);
