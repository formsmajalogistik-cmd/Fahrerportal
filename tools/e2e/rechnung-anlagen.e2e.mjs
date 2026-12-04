// Browsertest: Anlagen (Protokoll + Belege) als separate PDF zur Rechnung
// (Migration 123) — Einstellung je Auftraggeber, Prüfung mit „Trotzdem
// ohne diese Anlage", Erzeugen + Ablage, Versand mit Anlagen-PDF und
// Vermerk, neu erzeugen (alte bleibt), Abwahl je Rechnung, andere
// Auftraggeber/E-Rechnung unverändert.
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { erechnungUmgebung, pruefer } from './erechnung-umgebung.mjs';
const OUT = process.argv[2]; const THEME = process.argv[3] ?? 'light'; const MOBIL = process.argv[4] === 'mobil';
const { pr, ende } = pruefer();
const { b, ctx, pg, B, s, AG, rechnungen, positionen, P, dokumente, log } = await erechnungUmgebung({ OUT, THEME, MOBIL });

async function pdf(text, seiten) {
  const d = await PDFDocument.create(); const f = await d.embedFont(StandardFonts.Helvetica);
  for (let i = 0; i < seiten; i++) d.addPage([595, 842]).drawText(`${text} Seite ${i + 1}`, { x: 50, y: 780, size: 16, font: f });
  return Buffer.from(await d.save());
}
// ---- Daten: r3 (PDF-Kunde, offen) mit zwei Touren; Option beim Auftraggeber an
AG.ag3.anlagen_mit_rechnung = true;
AG.ag3.anlagen_umfang = { protokoll: true, belege: true, weitere: false };
AG.ag1.anlagen_mit_rechnung = false;
rechnungen.r3.empfaenger_email = 'p@pdf.example';   // Empfänger vorbelegt
positionen.push({ ...P('p7', 'r3', 3, 'Tour T-5 Bremen nach Kiel', 120, 't5', '2026-10-23') });
positionen.push({ ...P('p8', 'r3', 4, 'Tanken', 54.2, 't5', null), zusatz_id: 'z1', ist_manuell: false });
const PROT = 'Maja-Logistik/Formulare/2026-10/2026-10-22_HB-XY1_Protokoll/Protokoll_T4.pdf';
const BELEG4 = 'Maja-Logistik/Tour-Dokumente/t4/1_Belege_T-4.pdf';
const BELEG5 = 'Maja-Logistik/Tour-Dokumente/t5/1_Belege_T-5.pdf';   // fehlt in OneDrive
const drive = new Map([[PROT, await pdf('PROTOKOLL T-4', 2)], [BELEG4, await pdf('BELEG T-4', 3)]]);
const TOUREN = { t4: { id: 't4', tour_id: 'T-4', eingang_id: 'f4', eingang_id_bc: null }, t5: { id: 't5', tour_id: 'T-5', eingang_id: null, eingang_id_bc: null } };
const anlagen = []; const wahl = {}; const uploads = [];

await ctx.route('**/*', async (r) => {
  const req = r.request(); const u = new URL(req.url());
  const json = (x, status = 200) => r.fulfill({ status, contentType: 'application/json', body: JSON.stringify(x) });
  const body = () => JSON.parse(req.postData() ?? 'null');
  if (u.hostname === 'direkt.example') {
    const pfad = decodeURIComponent(u.pathname.slice(1));
    return drive.has(pfad) ? r.fulfill({ status: 200, contentType: 'application/pdf', body: drive.get(pfad), headers: { 'access-control-allow-origin': '*' } }) : r.fulfill({ status: 404 });
  }
  if (u.pathname.startsWith('/api/onedrive')) {
    const a = u.searchParams.get('action');
    if (a === 'direkt-urls') {
      const dateien = {};
      for (const p of body().paths) dateien[p] = drive.has(p) ? { url: `https://direkt.example/${encodeURIComponent(p)}`, size: drive.get(p).length } : null;
      return json({ ok: true, dateien });
    }
    if (a === 'upload' && body().path.includes('/Anlagen_')) {
      const x = body(); uploads.push({ path: x.path, versionieren: x.versionieren }); drive.set(x.path, Buffer.from(x.content_base64, 'base64'));
      return json({ ok: true, path: x.path, alteVersion: null });
    }
    return r.fallback();
  }
  if (u.hostname !== 'stub.supabase.co') return r.fallback();
  const obj = (req.headers()['accept'] ?? '').includes('vnd.pgrst.object');
  const p = u.pathname; const m = req.method(); const sp = u.searchParams;
  const eqW = (k) => (sp.get(k) ?? '').replace(/^eq\./, '');
  const inW = (k) => (sp.get(k) ?? '').replace(/^in\.\(|\)$/g, '').split(',').map((x) => x.replace(/"/g, '')).filter(Boolean);
  if (p === '/rest/v1/rechnung_anlagen') {
    if (m === 'POST') {
      const x = body(); if (anlagen.some((a) => a.rechnung_id === x.rechnung_id && a.version === x.version)) return json({ message: 'duplicate key' }, 409);
      const row = { ...x, id: `ra${anlagen.length + 1}`, erzeugt_am: '2026-11-12T10:00:00Z', erzeugt_von: 'a1' }; anlagen.push(row); return obj ? json(row, 201) : json([row], 201);
    }
    const rid = eqW('rechnung_id');
    const l = anlagen.filter((a) => !rid || a.rechnung_id === rid).sort((a, c) => c.version - a.version);
    return json(sp.get('limit') ? l.slice(0, Number(sp.get('limit'))) : l);
  }
  if (p === '/rest/v1/rechnung_anlagen_wahl') {
    const rid = eqW('rechnung_id');
    if (m === 'POST') { const x = body(); wahl[x.rechnung_id] = x.senden; return json([x], 201); }
    if (m === 'DELETE') { delete wahl[rid]; return json([], 200); }
    return obj ? json(rid in wahl ? { senden: wahl[rid] } : null) : json(rid in wahl ? [{ senden: wahl[rid] }] : []);
  }
  if (p === '/rest/v1/touren') return json(inW('id').map((id) => TOUREN[id]).filter(Boolean));
  if (p === '/rest/v1/ausgefuellte_formulare') return json(inW('id').includes('f4') ? [{ id: 'f4', pdf_paths: [{ pdf_id: 'gesamt', pdf_name: 'Protokoll', filename: 'Protokoll_T4.pdf', onedrive_path: PROT }] }] : []);
  if (p === '/rest/v1/tour_belege_versand') return json([{ tour_id: 't4', gesendet_am: '2026-10-25T10:00:00Z', pdf_pfad: BELEG4, quellen: ['m1/a1'] }, { tour_id: 't5', gesendet_am: '2026-10-26T10:00:00Z', pdf_pfad: BELEG5, quellen: ['m2/a1'] }]);
  if (p === '/rest/v1/tour_zusaetze') return json(inW('id').includes('z1') ? [{ id: 'z1', tour_id: 't5', kategorie: 'Tanken' }] : []);
  return r.fallback();
});

async function seitenText(bytes) {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const doc = await pdfjs.getDocument({ data: new Uint8Array(bytes), verbosity: 0 }).promise;
  const t = []; for (let i = 1; i <= doc.numPages; i++) t.push((await (await doc.getPage(i)).getTextContent()).items.map((x) => x.str).join(' '));
  return t;
}

// ---- 1) Rechnung r3: Option vom Auftraggeber an, noch keine Anlagen-PDF
await pg.goto(`${B}/rechnungen/r3`);
await pg.getByTestId('anlagen-abschnitt').waitFor({ timeout: 15000 });
pr('Anlagen-Abschnitt: Option an (vom Auftraggeber), noch nicht erzeugt', await pg.getByTestId('anlagen-wahl').isChecked()
  && (await pg.getByTestId('anlagen-abschnitt').innerText()).includes('noch nicht erzeugt'));

// ---- 2) Versand → Anlagen werden erzeugt; fehlendes Protokoll + fehlende Datei gemeldet
await pg.getByRole('button', { name: 'Rechnung per E-Mail versenden' }).click();
await pg.getByTestId('anlagen-warnungen').waitFor({ timeout: 15000 });
const warn = await pg.getByTestId('anlagen-warnungen').innerText();
pr('Prüfung: „Tour T-5 hat keine verknüpfte Protokoll-PDF" und „Datei in OneDrive nicht gefunden"', warn.includes('Tour T-5 hat keine verknüpfte Protokoll-PDF') && warn.includes('Datei in OneDrive nicht gefunden (1_Belege_T-5.pdf)'), warn);
pr('Vor der Bestätigung nichts abgelegt (nie still unvollständig)', uploads.length === 0 && anlagen.length === 0);
await s('anlagen_warnung');
await pg.getByRole('button', { name: 'Trotzdem ohne diese Anlage(n) versenden' }).click();
await pg.getByTestId('anhang-anlagen').waitFor({ timeout: 20000 }).catch(async () => console.log('Dialog:', await pg.getByTestId('anlagen-dialog').innerText().catch(() => '—')));
pr('Anlagen-PDF abgelegt neben der Rechnung (gleicher Jahresordner, Teilstück-fähig hochgeladen)', uploads.length === 1 && uploads[0].path === 'Maja-Logistik/Rechnungen/2026/Anlagen_Re_26_2003.pdf', uploads);
const e1 = anlagen[0];
pr('Eintrag: Version 1, SHA-256, Quellen mit Pfad + SHA-256, Ausgelassenes vermerkt', e1?.version === 1 && /^[0-9a-f]{64}$/.test(e1.pdf_sha256) && e1.quellen.length === 2
  && e1.quellen.every((q) => /^[0-9a-f]{64}$/.test(q.sha256)) && e1.quellen[0].pfad === PROT && e1.quellen[1].pfad === BELEG4 && e1.ausgelassen.length === 2, e1);
const t1 = await seitenText(drive.get(uploads[0].path));
pr('Inhalt: Deckblatt, dann Protokoll T-4 (2 Seiten), dann Belege T-4 (3 Seiten) — Seiten unverändert', t1.length === 6 && t1[0].includes('Anlagen zur Rechnung Re_26/2003')
  && t1[1].includes('PROTOKOLL T-4 Seite 1') && t1[2].includes('PROTOKOLL T-4 Seite 2') && t1[3].includes('BELEG T-4 Seite 1') && t1[5].includes('BELEG T-4 Seite 3'), t1);
pr('Nicht im E-Rechnungs-Archiv, keine Sperre', dokumente.length === 0 && log.archiv.length === 0);

// ---- 3) Mail-Dialog: Rechnung + Anlagen-PDF, Satz im Text
const anhang = pg.getByTestId('anhang-anlagen');
await anhang.waitFor({ timeout: 10000 });
pr('Mail-Dialog: Anlagen-PDF als eigener Anhang (2 Dokumente), angehakt', (await anhang.innerText()).includes('2 Dokumente') && await anhang.locator('input').isChecked());
const text1 = (await pg.locator('#re-body').inputValue()).replace(/\u00a0/g, ' ');
pr('Text mit Anlagen-Satz (sonst wie bisher)', text1 === 'Sehr geehrte Damen und Herren,\n\nanbei erhalten Sie die Rechnung Re_26/2003 vom 05.11.2026.\n\nRechnungsbetrag: 773,50 € (brutto)\n\nDie Anlagen zur Rechnung finden Sie in der separaten PDF-Datei.', text1);
await s('anlagen_mail');
await pg.getByRole('button', { name: 'Senden', exact: true }).click();
await pg.locator('#re-body').waitFor({ state: 'detached', timeout: 15000 });
const mail1 = log.mails.at(-1);
pr('Versand: Rechnungs-PDF unverändert + Anlagen-PDF; Verlauf vermerkt die Anlagen', mail1?.attachments?.length === 2
  && mail1.attachments[0].onedrive_path === rechnungen.r3.pdf_url && mail1.attachments[0].name === 'Re_26_2003.pdf'
  && mail1.attachments[1].name === 'Anlagen_Re_26_2003.pdf' && mail1.attachments[1].onedrive_path === uploads[0].path
  && mail1.versand_beleg?.notiz?.startsWith('mit Anlagen-PDF Anlagen_Re_26_2003.pdf (Fassung 1, 2 Dokumente'), mail1);
const abschnitt = await pg.getByTestId('anlagen-abschnitt').innerText();
pr('Anzeige: „Anlagen-PDF: vorhanden (2 Dokumente, … MB) · ansehen · neu erzeugen" + bewusst ohne', /vorhanden \(2 Dokumente, \d+(,\d)? (KB|MB)\)/.test(abschnitt) && abschnitt.includes('ansehen') && abschnitt.includes('neu erzeugen') && abschnitt.includes('Bewusst ohne'), abschnitt);

// ---- 4) Neu erzeugen: alte Fassung bleibt
drive.set(BELEG5, await pdf('BELEG T-5', 1));   // Datei inzwischen da
await pg.getByTestId('anlagen-abschnitt').getByRole('button', { name: 'neu erzeugen' }).click();
await pg.getByTestId('anlagen-warnungen').waitFor({ timeout: 15000 });
pr('Neu erzeugen: nur noch das fehlende Protokoll T-5 gemeldet', (await pg.getByTestId('anlagen-warnungen').innerText()).trim().split('\n').length === 1);
await pg.getByRole('button', { name: 'Trotzdem ohne diese Anlage(n) erzeugen' }).click();
await pg.getByTestId('anlagen-abschnitt').getByText('vorhanden (3 Dokumente').waitFor({ timeout: 15000 });
pr('Neue Fassung als …_v2.pdf, alte unverändert (nicht überschrieben)', uploads.length === 2 && uploads[1].path.endsWith('/Anlagen_Re_26_2003_v2.pdf') && drive.has(uploads[0].path) && anlagen.length === 2 && anlagen[0].version === 1, uploads);
pr('Frühere Fassungen sichtbar', (await pg.getByTestId('anlagen-abschnitt').innerText()).includes('Frühere Fassungen (1)'));

// ---- 5) Je Rechnung abgewählt → Mail wie bisher
await pg.getByTestId('anlagen-wahl').click();
await pg.waitForFunction(() => !document.querySelector('[data-testid=anlagen-wahl]')?.checked, null, { timeout: 5000 });
pr('Abwahl je Rechnung gespeichert', wahl.r3 === false);
await pg.getByRole('button', { name: 'Rechnung per E-Mail versenden' }).click();
await pg.locator('#re-body').waitFor({ timeout: 10000 });
pr('Abgewählt: kein Anlagen-Anhang, Text exakt wie bisher', await pg.getByTestId('anhang-anlagen').count() === 0
  && (await pg.locator('#re-body').inputValue()).replace(/\u00a0/g, ' ') === 'Sehr geehrte Damen und Herren,\n\nanbei erhalten Sie die Rechnung Re_26/2003 vom 05.11.2026.\n\nRechnungsbetrag: 773,50 € (brutto)'
  && (await pg.locator('#re-subject').inputValue()) === 'Rechnung Re_26/2003 — Maja-Logistik');
await pg.getByRole('button', { name: 'Abbrechen' }).click();

// ---- 6) Anderer Auftraggeber (Option aus), E-Rechnung: Erstellen wie bisher
await pg.goto(`${B}/rechnungen/r1`);
await pg.getByTestId('erechnung-abschnitt').waitFor({ timeout: 15000 });
await pg.getByTestId('anlagen-abschnitt').waitFor({ timeout: 10000 });
pr('Anderer Auftraggeber: Option aus', !(await pg.getByTestId('anlagen-wahl').isChecked()) && !(await pg.getByTestId('anlagen-abschnitt').innerText()).includes('Anlagen-PDF:'));
await pg.getByRole('button', { name: 'Rechnung erstellen' }).click();
await pg.getByText('E-Rechnung erzeugt und archiviert').waitFor({ timeout: 20000 });
pr('E-Rechnung wie bisher (ein Archiv-Aufruf), kein Anlagen-Dialog, keine Anlagen-Datei', log.archiv.length === 1 && uploads.length === 2 && await pg.getByTestId('anlagen-dialog').count() === 0);

// ---- 7) Auftraggeber-Einstellung im Dialog (EN-Kunde, Option aus → einschalten)
await pg.goto(`${B}/einstellungen/auftraggeber`);
await pg.getByRole('button', { name: 'Bearbeiten' }).first().click({ timeout: 20000 });
const agBox = pg.getByTestId('ag-anlagen');
await agBox.waitFor({ timeout: 15000 });
pr('Auftraggeber: „Anlagen zur Rechnung" standardmäßig „Keine"', await agBox.getByLabel('Keine', { exact: true }).isChecked() && !(await agBox.getByLabel('weitere Dokumente der Tour').count()));
await agBox.getByLabel(/^Separate PDF in derselben Mail/).check();
const agText = await agBox.innerText();
pr('… „Separate PDF": Auswahl Protokoll ✓, Belege ✓, weitere ✗', agText.includes('Protokoll-PDF der verknüpften Formulare') && agText.includes('Belege (Zusätze)') && agText.includes('weitere Dokumente')
  && await agBox.getByLabel('Protokoll-PDF der verknüpften Formulare').isChecked() && await agBox.getByLabel('Belege (Zusätze)').isChecked() && !(await agBox.getByLabel('weitere Dokumente der Tour').isChecked()), agText);
await agBox.scrollIntoViewIfNeeded();
await s('ag_anlagen');

await ende(b);
