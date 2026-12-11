// Konsolidierter OneDrive-Endpoint — Upload, Download, Delete, List
// und Upload-Session laufen alle hier durch (Vercel-Hobby-Limit von
// 12 Functions).
//
// Routing über ?action=<name>:
//   upload         POST  body: { path, contentType, content_base64 }
//   upload-session POST  body: { path }                  → liefert uploadUrl
//   download       GET   ?path=&filename=&formular_id=&tour_dokument_id=&inline=1
//                  (auch ohne action: für direkte Browser-Links)
//   delete-pdf     POST  body: { path, formular_id }
//   files          GET   ?folder=
//   archiv-urls    POST  body: { paths[] }  → kurzlebige Direkt-Links (nur Admin, nur Archiv)
//   direkt-urls    POST  body: { paths[] }  → Direkt-Link + Größe je Datei unter Maja-Logistik/
//                  (nur Admin, nur lesen; null = nicht vorhanden) — für die Anlagen-PDF,
//                  damit große Quelldateien nicht durch die Function laufen
//   erechnung-archivieren POST body: { beleg, id, xml_base64?, pdf_base64 }
//                  (nur Admin; legt XML + PDF-Lesekopie unveränderlich ab)
//
// versionieren   POST body: { paths[] }  vorhandene Formular-PDFs als _vN behalten (Admin)
// upload mit { versionieren: true }: existiert die Datei schon, wird sie
// vorher zu <name>_vN.<ext> umbenannt statt überschrieben.
//
// Browser-direkt-Links (window.location.href) gehen über GET; das
// ?action= kann fehlen, wir interpretieren GET ohne action automatisch
// als "download" (= alter /api/download-Pfad).

import { getAuthedUser, HttpError } from '../server-lib/auth.js';
import { assertCanAccessPdfPath, assertCanAccessTourDokument } from '../server-lib/formularAuth.js';
import {
  createUploadSession, deleteFile, downloadFile, getDownloadInfo, getDownloadUrl, getItemMeta, listChildren, renameItem, uploadFile,
} from '../server-lib/graph.js';
import { ARCHIV_ROOT, archiviereERechnung } from '../server-lib/erechnungArchiv.js';
import { contentDisposition, istUnsichererPfad } from '../server-lib/paths.js';

interface Req {
  method?: string;
  headers?: Record<string, string | string[] | undefined>;
  query?: Record<string, string | string[] | undefined>;
  body?: unknown;
}
interface Res {
  status: (n: number) => Res;
  setHeader: (k: string, v: string) => void;
  json: (b: unknown) => void;
  end: (b?: unknown) => void;
  send?: (b: unknown) => void;
}

function qString(v: string | string[] | undefined): string | null {
  if (typeof v === 'string') return v;
  if (Array.isArray(v) && v.length > 0) return String(v[0]);
  return null;
}
function asString(v: unknown): string | null {
  if (typeof v === 'string') return v;
  if (Array.isArray(v) && typeof v[0] === 'string') return v[0];
  return null;
}
/**
 * Upload-Pfad-Whitelist pro Rolle. Auftraggeber-Profile (externe Kunden)
 * dürfen ausschließlich Formular-Wünsche ablegen — alle anderen
 * OneDrive-Bereiche (Formulare, Belege, Rechnungen, …) sind tabu.
 * Test-Profile haben Read-Only-Zugriff und dürfen gar nichts hochladen.
 * Admin/Fahrer behalten das bisherige Verhalten.
 */
function assertUploadPathAllowed(role: string | null, path: string): void {
  if (role === 'test') {
    throw new HttpError(403, 'Testmodus — Uploads werden nicht ausgeführt.');
  }
  if (role === 'auftraggeber' && !path.startsWith('Maja-Logistik/Formular-Wuensche/')) {
    throw new HttpError(403, 'Upload-Pfad für Auftraggeber-Profile nicht erlaubt');
  }
  // Das E-Rechnungs-Archiv beschreibt ausschließlich erechnung-archivieren.
  if (path === ARCHIV_ROOT || path.startsWith(`${ARCHIV_ROOT}/`)) {
    throw new HttpError(403, 'Das E-Rechnungs-Archiv ist schreibgeschützt.');
  }
}

/**
 * Vorhandene Datei vor dem Hochladen beiseite legen: „Re-26_5.pdf" →
 * „Re-26_5_v1.pdf" (nächste freie Nummer). Liefert den neuen Namen oder
 * null, wenn es noch keine Datei gab.
 */
async function alteVersionAblegen(path: string): Promise<string | null> {
  if (!(await getItemMeta(path))) return null;
  const ordner = path.slice(0, path.lastIndexOf('/') + 1);
  const name = path.slice(ordner.length);
  const punkt = name.lastIndexOf('.');
  const stamm = punkt > 0 ? name.slice(0, punkt) : name;
  const endung = punkt > 0 ? name.slice(punkt) : '';
  for (let n = 1; n < 1000; n += 1) {
    const kandidat = `${stamm}_v${n}${endung}`;
    if (await getItemMeta(`${ordner}${kandidat}`)) continue;
    await renameItem(path, kandidat);
    return kandidat;
  }
  throw new HttpError(500, 'Keine freie Versionsnummer gefunden');
}

function base64ToBytes(b64: string): Uint8Array {
  const clean = b64.includes(',') ? b64.split(',').pop()! : b64;
  if (typeof Buffer !== 'undefined') return new Uint8Array(Buffer.from(clean, 'base64'));
  const bin = atob(clean);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
  return out;
}

export default async function handler(req: Req, res: Res) {
  try {
    const method = (req.method ?? 'GET').toUpperCase();
    const action = qString(req.query?.action)
      ?? (method === 'GET' ? 'download' : '');

    // Download akzeptiert Token via Query — damit Browser-direkt-Links
    // (<a target=_blank>) funktionieren. Andere Actions verlangen den
    // Header.
    const headerAuth = asString(req.headers?.authorization as string | undefined);
    const queryToken = qString(req.query?.token);
    const auth = headerAuth ?? (queryToken ? `Bearer ${queryToken}` : null);
    const user = await getAuthedUser(auth);
    const token = (auth ?? '').replace(/^bearer\s+/i, '');

    // ---- DOWNLOAD ---------------------------------------------------
    if (method === 'GET' && action === 'download') {
      const path = qString(req.query?.path);
      if (!path || istUnsichererPfad(path)) {
        throw new HttpError(400, 'Ungültiger oder fehlender Pfad');
      }
      const filename = qString(req.query?.filename) || path.split('/').pop() || 'download';
      const formularId = qString(req.query?.formular_id);
      const tourDokumentId = qString(req.query?.tour_dokument_id);
      const inline = qString(req.query?.inline) === '1';

      console.info('[Download] User:', {
        userId: user.id,
        role: user.role,
        isAdmin: user.role === 'admin',
        formularId,
        path,
      });

      if (tourDokumentId) {
        // Extern hochgeladenes Tour-Dokument (076): RLS entscheidet, ob
        // der User es sehen darf (Admin / AG der Tour / Fahrer der Tour).
        await assertCanAccessTourDokument(user, token, tourDokumentId, path);
      } else if (formularId) {
        await assertCanAccessPdfPath(user, token, formularId, path);
      } else if (user.role === 'admin') {
        // Admin-Dokumente (z.B. Rechnungs-PDFs) ohne formular_id ok.
      } else {
        throw new HttpError(
          403,
          `Kein Zugriff (Rolle=${user.role ?? 'unbekannt'}). Bei Protokoll-PDFs `
          + 'muss formular_id mitgegeben werden; Admin-Dokumente sind '
          + 'Fahrern nicht zugänglich.',
        );
      }
      const { bytes, contentType } = await downloadFile(path);
      res.setHeader('Content-Type', contentType);
      res.setHeader('Content-Disposition', contentDisposition(inline ? 'inline' : 'attachment', filename));
      // Kein Browser-Caching: PDFs werden unter GLEICHBLEIBENDEM Pfad
      // regeneriert (Rechnungen "PDF neu generieren", Protokolle "PDFs
      // erzeugen"). Mit max-age lieferte der HTTP-Cache nach einer
      // Regenerierung noch die ALTE Datei aus.
      res.setHeader('Cache-Control', 'private, no-store');
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      if (res.send) res.send(Buffer.from(bytes) as any);
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      else res.end(Buffer.from(bytes) as any);
      return;
    }

    // ---- FILES (List) ----------------------------------------------
    if (method === 'GET' && action === 'files') {
      // Auftraggeber-Profile (externe Kunden) dürfen keine OneDrive-
      // Ordner durchsuchen.
      if (user.role === 'auftraggeber') {
        throw new HttpError(403, 'Kein Zugriff für Auftraggeber-Profile');
      }
      const folder = qString(req.query?.folder) ?? '';
      if (folder && istUnsichererPfad(folder)) throw new HttpError(400, 'Ungültiger Pfad');
      const items = await listChildren(folder);
      res.status(200).json({
        items: items.map((i) => ({
          id: i.id,
          name: i.name,
          size: i.size,
          webUrl: i.webUrl,
          isFolder: !!i.folder,
          mimeType: i.file?.mimeType,
        })),
      });
      return;
    }

    if (method !== 'POST') {
      res.status(405).json({ error: 'Method Not Allowed' });
      return;
    }

    const body = (req.body && typeof req.body === 'object')
      ? req.body as Record<string, unknown>
      : {};

    // ---- UPLOAD -----------------------------------------------------
    if (action === 'upload') {
      const path = asString(body.path);
      const contentType = asString(body.contentType);
      const contentB64 = asString(body.content_base64);
      if (!path || !contentType || !contentB64) {
        throw new HttpError(400, 'path / contentType / content_base64 erforderlich');
      }
      if (istUnsichererPfad(path)) {
        throw new HttpError(400, `Ungültiger Pfad: ${path.slice(0, 160)}`);
      }
      assertUploadPathAllowed(user.role, path);
      const bytes = base64ToBytes(contentB64);
      const alteVersion = body.versionieren === true ? await alteVersionAblegen(path) : null;
      const item = await uploadFile(path, bytes, contentType);
      res.status(200).json({
        ok: true,
        path,
        alteVersion,
        item: { id: item.id, webUrl: item.webUrl, name: item.name },
      });
      return;
    }

    // ---- E-RECHNUNG ARCHIVIEREN ------------------------------------
    if (action === 'erechnung-archivieren') {
      if (user.role !== 'admin') throw new HttpError(403, 'Nur Admins dürfen E-Rechnungen erzeugen.');
      const beleg = asString(body.beleg);
      const id = asString(body.id);
      const xmlB64 = asString(body.xml_base64);
      const pdfB64 = asString(body.pdf_base64);
      // Große Dateien (z.B. mit eingebetteten Anlagen): vorher in Teilstücken
      // nach Maja-Logistik/_Versand/ hochgeladen, hier übernommen.
      const pdfTemp = asString(body.pdf_temp_pfad);
      const xmlTemp = asString(body.xml_temp_pfad);
      const tempOk = (p: string | null) => !p || (p.startsWith('Maja-Logistik/_Versand/') && !istUnsichererPfad(p));
      // xml_base64 entfällt bei ZUGFeRD (das XML steckt im PDF).
      if ((beleg !== 'rechnung' && beleg !== 'gutschrift') || !id || (!pdfB64 && !pdfTemp) || !tempOk(pdfTemp) || !tempOk(xmlTemp)) {
        throw new HttpError(400, 'beleg / id / pdf_base64 bzw. pdf_temp_pfad erforderlich');
      }
      const pdf = pdfTemp ? (await downloadFile(pdfTemp)).bytes : base64ToBytes(pdfB64!);
      const xml = xmlTemp ? (await downloadFile(xmlTemp)).bytes : xmlB64 ? base64ToBytes(xmlB64) : null;
      const dokument = await archiviereERechnung({ beleg, id, xml, pdf, userId: user.id });
      // Zwischenablage aufräumen (nur nach erfolgreicher Archivierung).
      for (const t of [pdfTemp, xmlTemp]) if (t) await deleteFile(t).catch(() => {});
      res.status(200).json({ ok: true, dokument });
      return;
    }

    // ---- ARCHIV-URLS (Export) -----------------------------------------
    // Kurzlebige Direkt-Links für Dateien des E-Rechnungs-Archivs, damit
    // der Export die Dateien direkt von OneDrive lädt (kein Transfer durch
    // die Function). Nur Admin, nur Pfade im Archiv, nur lesen.
    if (action === 'archiv-urls') {
      if (user.role !== 'admin') throw new HttpError(403, 'Nur Admins dürfen das Archiv exportieren.');
      const paths = Array.isArray(body.paths) ? body.paths.filter((x): x is string => typeof x === 'string') : [];
      if (paths.length === 0 || paths.length > 60) throw new HttpError(400, 'paths: 1–60 Pfade erforderlich');
      for (const p of paths) {
        if (istUnsichererPfad(p) || !p.startsWith(`${ARCHIV_ROOT}/`)) throw new HttpError(400, `Kein Archiv-Pfad: ${p.slice(0, 120)}`);
      }
      const urls: Record<string, string | null> = {};
      // In kleinen Gruppen, damit Graph nicht drosselt.
      for (let i = 0; i < paths.length; i += 6) {
        await Promise.all(paths.slice(i, i + 6).map(async (p) => { urls[p] = await getDownloadUrl(p); }));
      }
      res.status(200).json({ ok: true, urls });
      return;
    }

    // ---- DIREKT-URLS (Anlagen-PDF) -------------------------------------
    // Wie archiv-urls, aber für Quelldateien der Anlagen (Protokolle,
    // Belege, Tour-Dokumente): nur Admin, nur unter Maja-Logistik/, nur
    // lesen. Liefert zusätzlich die Größe; null = Datei nicht gefunden.
    if (action === 'direkt-urls') {
      if (user.role !== 'admin') throw new HttpError(403, 'Nur Admins.');
      const paths = Array.isArray(body.paths) ? body.paths.filter((x): x is string => typeof x === 'string') : [];
      if (paths.length === 0 || paths.length > 60) throw new HttpError(400, 'paths: 1–60 Pfade erforderlich');
      for (const p of paths) {
        if (istUnsichererPfad(p) || !p.startsWith('Maja-Logistik/')) throw new HttpError(400, `Ungültiger Pfad: ${p.slice(0, 120)}`);
      }
      const dateien: Record<string, { url: string; size: number } | null> = {};
      for (let i = 0; i < paths.length; i += 6) {
        await Promise.all(paths.slice(i, i + 6).map(async (p) => {
          try { dateien[p] = await getDownloadInfo(p); } catch { dateien[p] = null; }
        }));
      }
      res.status(200).json({ ok: true, dateien });
      return;
    }

    // ---- VERSIONIEREN (Formular-Korrektur, Migration 127) ----------
    // Vorhandene Formular-PDFs vor der Neuerzeugung als <name>_vN.pdf
    // behalten — nichts wird überschrieben oder gelöscht. Nur Admin,
    // nur Formular-/Zwischenprotokoll-Ordner.
    if (action === 'versionieren') {
      if (user.role !== 'admin') throw new HttpError(403, 'Nur Admins.');
      const paths = Array.isArray(body.paths) ? body.paths.filter((x): x is string => typeof x === 'string') : [];
      if (paths.length === 0 || paths.length > 30) throw new HttpError(400, 'paths: 1–30 Pfade erforderlich');
      for (const p of paths) {
        if (istUnsichererPfad(p) || !(p.startsWith('Maja-Logistik/Formulare/') || p.startsWith('Maja-Logistik/Zwischenprotokolle/')) || !p.toLowerCase().endsWith('.pdf')) {
          throw new HttpError(400, `Ungültiger Pfad: ${p.slice(0, 120)}`);
        }
      }
      const versionen: Record<string, string | null> = {};
      for (const p of paths) versionen[p] = await alteVersionAblegen(p);
      res.status(200).json({ ok: true, versionen });
      return;
    }

    // ---- UPLOAD-SESSION --------------------------------------------
    if (action === 'upload-session') {
      const path = (asString(body.path) ?? '').trim();
      if (!path || istUnsichererPfad(path)) {
        throw new HttpError(400, `Ungültiger Pfad: ${path.slice(0, 160)}`);
      }
      assertUploadPathAllowed(user.role, path);
      if (body.versionieren === true) await alteVersionAblegen(path);
      const { uploadUrl } = await createUploadSession(path);
      res.status(200).json({ ok: true, uploadUrl });
      return;
    }

    // ---- DELETE-PDF -------------------------------------------------
    if (action === 'delete-pdf') {
      // Auftraggeber-Profile haben Read-Only-Zugriff auf Protokolle.
      if (user.role === 'auftraggeber') {
        throw new HttpError(403, 'Kein Lösch-Zugriff für Auftraggeber-Profile');
      }
      if (user.role === 'test') {
        throw new HttpError(403, 'Testmodus — Löschen wird nicht ausgeführt.');
      }
      const path = asString(body.path);
      const formularId = asString(body.formular_id);
      const tourDokumentId = asString(body.tour_dokument_id);
      if (!path || istUnsichererPfad(path) || (!formularId && !tourDokumentId)) {
        throw new HttpError(400, 'path und formular_id bzw. tour_dokument_id sind Pflicht');
      }
      if (tourDokumentId) {
        // Tour-Dokument (076): RLS entscheidet. Der Aufrufer löscht die
        // DB-Zeile erst NACH der Datei — sonst wäre die Prüfung hier
        // nicht mehr möglich.
        await assertCanAccessTourDokument(user, token, tourDokumentId, path);
      } else {
        await assertCanAccessPdfPath(user, token, formularId!, path);
      }
      await deleteFile(path);
      res.status(200).json({ ok: true });
      return;
    }

    throw new HttpError(400, `Unbekannte Action: ${action}`);
  } catch (err) {
    const status = err instanceof HttpError ? err.status : 500;
    const msg = err instanceof Error ? err.message : 'Unbekannter Fehler';
    console.error('[/api/onedrive]', err);
    res.status(status).json({ error: msg });
  }
}
