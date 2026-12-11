// Frontend-Client für die /api-Routen, die das OneDrive über Microsoft Graph
// bedienen. Alle Calls laufen mit dem Supabase-Bearer-Token im Header.

import { supabase, getValidToken, getValidTokenLage } from './supabase';
import { isAuthRetryableFetchError } from '@supabase/supabase-js';
import { fetchWithRetry } from './fetchRetry';

/**
 * Liefert {Authorization: "Bearer <token>"}-Header. Nutzt getValidToken(),
 * das einen baldigen Ablauf proaktiv via refreshSession() ausgleicht —
 * Safari/PWA-Sessions können sonst still mit einem abgelaufenen Token
 * weiterlaufen und der Server antwortet mit 401 "Token ungültig".
 *
 * Gibt ein leeres Objekt zurück, wenn keine Session mehr existiert.
 * In dem Fall wird `redirectToLogin` getriggert, damit der User nicht
 * mit einem stillen 401-Loop landet.
 */
async function authHeader(): Promise<Record<string, string>> {
  const { token, grund } = await getValidTokenLage();
  if (!token) {
    // Nur Verbindung weg: NICHT zum Login umleiten (das warf Fahrer
    // mitten im Formular raus). Der Aufruf scheitert normal — Fotos
    // landen dann in der Upload-Warteschlange.
    if (grund === 'netz') throw new Error('Keine Verbindung — Anmeldung kann gerade nicht erneuert werden.');
    redirectToLoginOnce();
    return {};
  }
  return { Authorization: `Bearer ${token}` };
}

/**
 * Einmaliger Login-Redirect (Safari-PWA: wenn die Session weg ist,
 * sollen mehrere parallele Calls NICHT mehrmals navigation triggern).
 */
let redirected = false;
function redirectToLoginOnce() {
  if (redirected) return;
  if (typeof window === 'undefined') return;
  // Bereits auf /login? Nichts tun.
  if (window.location.pathname.startsWith('/login')) return;
  redirected = true;
  console.warn('[onedrive] Keine gültige Session — leite zum Login um');
  window.location.href = '/login?reason=session_expired';
}

/**
 * Fetch + automatischer Retry bei 401. Wenn der Server 401 meldet,
 * versuchen wir EINMAL einen frischen Token zu holen (refreshSession)
 * und wiederholen den Call. Schlägt auch der zweite Versuch fehl,
 * geht es in den Login-Redirect.
 */
async function fetchWithAuthRetry(
  url: string,
  init: Parameters<typeof fetchWithRetry>[1] = {},
): Promise<Response> {
  const buildInit = async (): Promise<typeof init> => {
    const auth = await authHeader();
    return {
      ...init,
      headers: { ...(init.headers as Record<string, string> | undefined), ...auth },
    };
  };
  let resp = await fetchWithRetry(url, await buildInit());
  if (resp.status === 401) {
    console.warn('[onedrive] 401 — versuche Token-Refresh und Retry');
    // refreshSession durch getValidToken-Pfad — danach erneut fetchen.
    const refreshed = await supabase.auth.refreshSession();
    if (refreshed.error || !refreshed.data.session) {
      // Refresh scheiterte nur an der Verbindung → kein Login-Wurf,
      // der Aufrufer bekommt die 401 und reiht z.B. das Foto ein.
      if (!(refreshed.error && isAuthRetryableFetchError(refreshed.error))) redirectToLoginOnce();
      return resp;
    }
    resp = await fetchWithRetry(url, await buildInit());
    if (resp.status === 401) {
      redirectToLoginOnce();
    }
  }
  return resp;
}

/**
 * Fehler eines OneDrive-Uploads mit HTTP-Status. Die Upload-Warteschlange
 * unterscheidet damit vorübergehende (Netz, 5xx, 429, Timeout) von
 * dauerhaften Fehlern (400, 403, 404 …) — siehe lib/uploadQueue.
 * Die Meldung bleibt im bisherigen Format „Upload (400): …".
 */
export class UploadFehler extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = 'UploadFehler';
    this.status = status;
  }
}

async function bytesToBase64(bytes: Uint8Array): Promise<string> {
  // Browser: kein Buffer. atob/btoa arbeiten mit binary strings.
  let bin = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, Math.min(i + chunk, bytes.length)));
  }
  return btoa(bin);
}

// Vercel-Function-Body-Limit: 4.5 MB. JSON+base64 inflieren um ~33 %,
// also alles über ~3 MB binär nicht mehr durch /api/onedrive?action=upload —
// stattdessen Microsoft-Graph-Upload-Session: Server liefert nur die
// signierte URL, der Browser PUTet die Datei direkt zu Microsoft.
const DIRECT_UPLOAD_THRESHOLD = 3 * 1024 * 1024;

export async function uploadToOneDrive(
  path: string, file: Blob,
  /** versionieren: vorhandene Datei als <name>_vN behalten statt überschreiben. */
  opts?: { versionieren?: boolean },
): Promise<{ ok: true; path: string; webUrl?: string; alteVersion?: string | null }> {
  const versionieren = !!opts?.versionieren;
  if (file.size > DIRECT_UPLOAD_THRESHOLD) {
    return await uploadViaSession(path, file, versionieren);
  }
  const buf = await file.arrayBuffer();
  const b64 = await bytesToBase64(new Uint8Array(buf));
  // Uploads sind groß und langsam → längeres Timeout als der 15-s-Default.
  const resp = await fetchWithAuthRetry('/api/onedrive?action=upload', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      path,
      contentType: file.type || 'application/octet-stream',
      content_base64: b64,
      ...(versionieren ? { versionieren: true } : {}),
    }),
    timeoutMs: 60_000,
  });
  if (!resp.ok) {
    const txt = await resp.text();
    // 413 → Datei doch zu groß für JSON-Pfad: einmal über Session retry.
    if (resp.status === 413) {
      console.warn('[uploadToOneDrive] /api/onedrive?action=upload 413 → Session-Fallback');
      return await uploadViaSession(path, file, versionieren);
    }
    throw new UploadFehler(resp.status, `Upload (${resp.status}): ${txt.slice(0, 200)}`);
  }
  return await resp.json();
}

/**
 * Holt eine Microsoft-Graph-Upload-Session vom Server und PUTet die
 * Datei direkt zu Microsoft. Bei großen Dateien wird in 5-MB-Chunks
 * hochgeladen (Graph erwartet Content-Range pro Chunk). Bei kleineren
 * Dateien reicht ein einzelner PUT.
 */
async function uploadViaSession(
  path: string, file: Blob, versionieren = false,
): Promise<{ ok: true; path: string; webUrl?: string }> {
  const sess = await fetchWithAuthRetry('/api/onedrive?action=upload-session', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(versionieren ? { path, versionieren: true } : { path }),
    timeoutMs: 30_000,
  });
  if (!sess.ok) {
    throw new UploadFehler(sess.status, `upload-session (${sess.status}): ${(await sess.text()).slice(0, 200)}`);
  }
  const { uploadUrl } = (await sess.json()) as { uploadUrl: string };

  const total = file.size;
  const CHUNK = 5 * 1024 * 1024; // Graph empfiehlt 5–10 MB-Chunks
  let offset = 0;
  let last: { id?: string; webUrl?: string } | null = null;
  while (offset < total) {
    const end = Math.min(offset + CHUNK, total);
    const slice = file.slice(offset, end);
    // Wichtig: KEIN auth-Header bei diesem PUT — uploadUrl ist signiert.
    // Hartes Timeout pro Chunk (60 s): ohne dieses kann ein stehender
    // PUT (iOS-Background, Netzabbruch) den Promise NIE auflösen — dann
    // bleibt der Upload-Status im UI ewig auf „Upload läuft". Bei Timeout
    // wirft der AbortController, der Aufrufer routet das Bild in die
    // Retry-Queue.
    const r = await fetchWithTimeout(uploadUrl, {
      method: 'PUT',
      headers: {
        'Content-Length': String(end - offset),
        'Content-Range': `bytes ${offset}-${end - 1}/${total}`,
      },
      body: slice,
    }, 60_000);
    if (!r.ok && r.status !== 202) {
      throw new UploadFehler(r.status, `Chunk-Upload (${r.status}): ${(await r.text()).slice(0, 200)}`);
    }
    if (r.status === 200 || r.status === 201) {
      last = await r.json() as { id?: string; webUrl?: string };
    }
    offset = end;
  }
  return { ok: true, path, webUrl: last?.webUrl };
}

/**
 * fetch mit hartem Timeout via AbortController. Garantiert, dass der
 * zurückgegebene Promise innerhalb von `timeoutMs` settled (auflöst oder
 * mit AbortError verwirft) — verhindert ewig hängende Uploads.
 */
async function fetchWithTimeout(
  url: string, init: RequestInit, timeoutMs: number,
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

/** Inhalt eines OneDrive-Ordners (Admin/Fahrer; Auftraggeber nicht). */
/** Archiv-Eintrag einer E-Rechnung (Tabelle erechnung_dokumente). */
export interface ERechnungDokument {
  id: string; version: number; format: string; typ_code: string; belegnummer: string;
  /** null bei ZUGFeRD — dort ist pdf_pfad die maßgebliche Datei (PDF mit eingebettetem XML). */
  xml_pfad: string | null; pdf_pfad: string; bucket_pfad: string; sha256_xml: string; sha256_pdf: string;
  erzeugt_am: string; erzeugt_von_name: string | null;
  /** Vermerk des Servers (z.B. beiseitegelegte Datei aus einem früheren Versuch). */
  protokoll?: string | null;
  rechnung_id?: string | null; gutschrift_id?: string | null;
  xml_bytes?: number; pdf_bytes?: number;
}

/**
 * Legt XML + PDF-Lesekopie einer E-Rechnung unveränderlich ab (Server:
 * OneDrive ohne Überschreiben, Supabase-Bucket, SHA-256, Archiv-Eintrag).
 */
export async function archiviereERechnungApi(
  beleg: 'rechnung' | 'gutschrift', id: string,
  /** XML-Datei; null bei ZUGFeRD (das XML steckt im PDF, der Server liest es dort aus). */
  xml: string | null, pdf: Blob,
): Promise<ERechnungDokument> {
  const xmlBytes = xml == null ? null : new TextEncoder().encode(xml);
  // Vercel-Functions nehmen höchstens ~4,5 MB Body an (Base64 +33 %). Größere
  // Dateien (z.B. mit eingebetteten Anlagen) gehen in Teilstücken in einen
  // Zwischenordner; der Server übernimmt sie von dort und räumt auf.
  let nutzlast: Record<string, unknown>;
  if (pdf.size + (xmlBytes?.length ?? 0) > 2_900_000) {
    const ordner = `Maja-Logistik/_Versand/erechnung-${id}-${Date.now()}`;
    const pdfTemp = `${ordner}/${beleg}.pdf`;
    await uploadToOneDrive(pdfTemp, pdf);
    let xmlTemp: string | undefined;
    if (xmlBytes) {
      xmlTemp = `${ordner}/${beleg}.xml`;
      await uploadToOneDrive(xmlTemp, new Blob([xmlBytes as BlobPart], { type: 'application/xml' }));
    }
    nutzlast = { beleg, id, pdf_temp_pfad: pdfTemp, ...(xmlTemp ? { xml_temp_pfad: xmlTemp } : {}) };
  } else {
    const xmlB64 = xmlBytes == null ? undefined : await bytesToBase64(xmlBytes);
    const pdfB64 = await bytesToBase64(new Uint8Array(await pdf.arrayBuffer()));
    nutzlast = { beleg, id, xml_base64: xmlB64, pdf_base64: pdfB64 };
  }
  const resp = await fetchWithAuthRetry('/api/onedrive?action=erechnung-archivieren', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(nutzlast),
    timeoutMs: 240_000,
  });
  const j = await resp.json().catch(() => ({})) as { dokument?: ERechnungDokument; error?: string };
  if (!resp.ok || !j.dokument) throw new Error(j.error ?? `Archivierung fehlgeschlagen (${resp.status})`);
  return j.dokument;
}

/** Kurzlebige Direkt-Links für Dateien des E-Rechnungs-Archivs (nur Admin). */
export async function holeArchivUrls(paths: string[]): Promise<Record<string, string | null>> {
  const resp = await fetchWithAuthRetry('/api/onedrive?action=archiv-urls', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ paths }),
    timeoutMs: 60_000,
  });
  const j = await resp.json().catch(() => ({})) as { urls?: Record<string, string | null>; error?: string };
  if (!resp.ok || !j.urls) throw new Error(j.error ?? `Archiv-Links nicht abrufbar (${resp.status})`);
  return j.urls;
}

/** Direkt-Link + Größe je Datei unter Maja-Logistik/ (nur Admin; null = nicht gefunden). */
export async function holeDirektUrls(paths: string[]): Promise<Record<string, { url: string; size: number } | null>> {
  const out: Record<string, { url: string; size: number } | null> = {};
  for (let i = 0; i < paths.length; i += 60) {
    const resp = await fetchWithAuthRetry('/api/onedrive?action=direkt-urls', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ paths: paths.slice(i, i + 60) }),
      timeoutMs: 60_000,
    });
    const j = await resp.json().catch(() => ({})) as { dateien?: Record<string, { url: string; size: number } | null>; error?: string };
    if (!resp.ok || !j.dateien) throw new Error(j.error ?? `Dateien nicht abrufbar (${resp.status})`);
    Object.assign(out, j.dateien);
  }
  return out;
}

export async function listeOneDriveOrdner(folder: string): Promise<Array<{ name: string; isFolder: boolean; size?: number }>> {
  const qs = new URLSearchParams({ action: 'files', folder });
  const resp = await fetchWithAuthRetry(`/api/onedrive?${qs.toString()}`, { timeoutMs: 30_000 });
  if (resp.status === 404) return [];
  if (!resp.ok) throw new Error(`Ordner nicht lesbar (${resp.status})`);
  const j = await resp.json() as { items?: Array<{ name: string; isFolder: boolean; size?: number }> };
  return j.items ?? [];
}

/**
 * Vorhandene Formular-PDFs als <name>_vN.pdf behalten (vor der Neuerzeugung
 * nach einer Korrektur, Migration 127). Nichts wird überschrieben oder
 * gelöscht. Liefert je Pfad den neuen Namen der alten Fassung (null = gab es nicht).
 */
export async function versioniereFormularPdfs(paths: string[]): Promise<Record<string, string | null>> {
  if (paths.length === 0) return {};
  const resp = await fetchWithAuthRetry('/api/onedrive?action=versionieren', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ paths }), timeoutMs: 60_000,
  });
  const j = await resp.json().catch(() => ({})) as { versionen?: Record<string, string | null>; error?: string };
  if (!resp.ok || !j.versionen) throw new Error(j.error ?? `Alte Fassungen konnten nicht gesichert werden (${resp.status})`);
  return j.versionen;
}

export async function downloadFromOneDrive(
  path: string, opts?: { formularId?: string | null; tourDokumentId?: string | null },
): Promise<Blob> {
  const qs = new URLSearchParams({ action: 'download', path });
  if (opts?.formularId) qs.set('formular_id', opts.formularId);
  if (opts?.tourDokumentId) qs.set('tour_dokument_id', opts.tourDokumentId);
  const resp = await fetchWithAuthRetry(
    `/api/onedrive?${qs.toString()}`,
    { timeoutMs: 60_000 },
  );
  if (!resp.ok) {
    const text = await resp.text().catch(() => '');
    console.warn(
      `[onedrive.download] ${resp.status} ${resp.statusText} path=${path}`
      + (opts?.formularId ? ` formular=${opts.formularId}` : '')
      + (text ? ` body=${text.slice(0, 200)}` : ''),
    );
    throw new Error(`Download fehlgeschlagen (${resp.status})`);
  }
  return await resp.blob();
}

/**
 * True, wenn der aktuelle Tab als installierte PWA läuft. In iOS-/macOS-
 * Safari-PWAs ist `window.open()` blockiert, und `<a download>` mit
 * Object-URLs verhält sich unzuverlässig. Aufrufer können das nutzen,
 * um direkt auf den Inline-Modal-Fallback umzuschalten, statt erst auf
 * den Popup-Block zu warten.
 */
export function isStandalonePwa(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    if (window.matchMedia?.('(display-mode: standalone)').matches) return true;
  } catch { /* ignore */ }
  // iOS-Safari hat den nicht-standard navigator.standalone-Flag.
  const nav = window.navigator as Navigator & { standalone?: boolean };
  return nav.standalone === true;
}

/** True für Safari (incl. iOS), false für Chrome/Edge/Firefox. */
export function isSafari(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent ?? '';
  return /^((?!chrome|android|crios|fxios|edg).)*safari/i.test(ua);
}

/**
 * Triggert einen Datei-Download über eine data-URL (FileReader). In
 * Safari-PWAs ist dieser Weg deutlich zuverlässiger als der klassische
 * URL.createObjectURL-Anchor-Click — und auf Chrome/Edge funktioniert
 * er ebenfalls problemlos.
 */
function downloadBlobViaDataUrl(blob: Blob, filename: string): Promise<boolean> {
  return new Promise<boolean>((resolve) => {
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const a = document.createElement('a');
        a.href = String(reader.result ?? '');
        a.download = filename;
        a.style.display = 'none';
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        resolve(true);
      } catch (err) {
        console.warn('[downloadBlobViaDataUrl] anchor-click fehlgeschlagen', err);
        resolve(false);
      }
    };
    reader.onerror = () => {
      console.warn('[downloadBlobViaDataUrl] FileReader-Fehler', reader.error);
      resolve(false);
    };
    reader.readAsDataURL(blob);
  });
}

/**
 * Letzter Notnagel-Fallback für PWA-Browser, die weder Object-URL- noch
 * data-URL-Downloads zulassen: navigiere direkt zum Proxy-Endpoint
 * mit Token als Query-Parameter — der Server triggert dann selbst die
 * Content-Disposition. Funktioniert immer, weil hier kein JS-Download
 * mehr involviert ist; Nachteil: der Token landet in der History.
 */
async function downloadViaWindowLocation(
  path: string, opts?: { formularId?: string | null; tourDokumentId?: string | null },
): Promise<boolean> {
  // Token MUSS frisch sein — sonst landet der Server-Aufruf im 401.
  const token = await getValidToken();
  if (!token) {
    redirectToLoginOnce();
    return false;
  }
  const qs = new URLSearchParams({ action: 'download', path, token });
  if (opts?.formularId) qs.set('formular_id', opts.formularId);
  if (opts?.tourDokumentId) qs.set('tour_dokument_id', opts.tourDokumentId);
  window.location.href = `/api/onedrive?${qs.toString()}`;
  return true;
}

/** Lädt eine Datei aus OneDrive und triggert einen Browser-Download mit Wunsch-Filename. */
export async function triggerOneDriveDownload(
  path: string, filename: string, opts?: { formularId?: string | null; tourDokumentId?: string | null },
): Promise<boolean> {
  try {
    const blob = await downloadFromOneDrive(path, opts);
    // Safari/PWA: bevorzugt data-URL — Object-URL + <a download> verhält
    // sich dort unzuverlässig (Tab öffnet sich, statt zu downloaden).
    if (isSafari() || isStandalonePwa()) {
      const ok = await downloadBlobViaDataUrl(blob, filename);
      if (ok) return true;
      // Wenn auch das fehlschlägt, navigiere via Server-Redirect.
      return await downloadViaWindowLocation(path, opts);
    }
    // Chrome/Edge/Firefox: Object-URL ist schneller (kein FileReader-RT).
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = filename; a.style.display = 'none';
    document.body.appendChild(a); a.click(); document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 2000);
    return true;
  } catch (err) {
    console.warn('triggerOneDriveDownload', err);
    return false;
  }
}

/**
 * Öffnet die PDF als Vorschau. Strategie:
 *   1. Safari/iOS- oder Mac-PWA (Standalone): direkt das Inline-Modal
 *      öffnen — `window.open()` ist dort entweder gesperrt oder zeigt
 *      Blob-URLs nicht zuverlässig an. Wir senden ein CustomEvent
 *      `maja:pdf-preview`, den `<PdfPreviewProvider />` (einmalig in
 *      AppShell/AdminShell montiert) abfängt und rendert.
 *   2. Sonstige Browser: synchrones `window.open('about:blank')`, dann
 *      nach dem Fetch via `placeholder.location.href = blobUrl`
 *      umlenken — schlägt das fehl, fällt es ebenfalls aufs Modal.
 *
 * `filename` ist optional; wenn nicht gegeben, leitet sich der Anzeige-
 * Name aus dem Dateinamen am Pfad-Ende ab.
 */
export async function previewOneDrivePdf(
  path: string, opts?: { formularId?: string | null; filename?: string; tourDokumentId?: string | null },
): Promise<boolean> {
  const filename = opts?.filename || path.split('/').pop() || 'preview.pdf';
  // Mobile (< 640px) immer ins Modal: dort rendert PdfBlobPreviewModal
  // die PDF mit pdf.js als Canvas — Blob-URLs in neuen Tabs / iframes
  // sind auf iOS Safari wie Android Chrome unzuverlässig (Platzhalter
  // mit funktionslosem „Öffnen"-Button).
  const isMobile = window.matchMedia('(max-width: 639px)').matches;
  const useModalDirectly = isSafari() || isStandalonePwa() || isMobile;

  // Bei "klassischen" Browsern: Platzhalter-Tab SYNCHRON öffnen (zählt
  // als User-Gesture). Bei Safari/PWA überspringen wir das.
  const placeholder = useModalDirectly ? null : window.open('about:blank', '_blank');

  try {
    const qs = new URLSearchParams({ action: 'download', path, inline: '1' });
    if (opts?.formularId) qs.set('formular_id', opts.formularId);
  if (opts?.tourDokumentId) qs.set('tour_dokument_id', opts.tourDokumentId);
    const resp = await fetchWithAuthRetry(
      `/api/onedrive?${qs.toString()}`,
      { timeoutMs: 60_000 },
    );
    if (!resp.ok) {
      const text = await resp.text().catch(() => '');
      console.warn(
        `[onedrive.preview] ${resp.status} ${resp.statusText} path=${path}`
        + (text ? ` body=${text.slice(0, 200)}` : ''),
      );
      placeholder?.close();
      throw new Error(`Vorschau fehlgeschlagen (${resp.status})`);
    }
    const blob = await resp.blob();
    const url = URL.createObjectURL(blob);

    // Safari/PWA → immer Modal.
    if (useModalDirectly) {
      window.dispatchEvent(new CustomEvent('maja:pdf-preview', {
        detail: { blobUrl: url, filename },
      }));
      // Der Provider übernimmt das URL.revokeObjectURL beim Schließen.
      return true;
    }

    if (placeholder && !placeholder.closed) {
      placeholder.location.href = url;
      // Object-URL nach 60 s wieder freigeben.
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
      return true;
    }
    // Popup wurde nachträglich geblockt → ebenfalls Modal.
    window.dispatchEvent(new CustomEvent('maja:pdf-preview', {
      detail: { blobUrl: url, filename },
    }));
    return true;
  } catch (err) {
    placeholder?.close();
    console.warn('previewOneDrivePdf', err);
    return false;
  }
}

/**
 * Liefert eine Object-URL für die Datei aus OneDrive — geeignet für <img src>.
 * Achtung: muss vom Aufrufer mit URL.revokeObjectURL freigegeben werden.
 */
export async function getOneDriveObjectUrl(
  path: string, opts?: { formularId?: string | null; tourDokumentId?: string | null },
): Promise<string | null> {
  try {
    const blob = await downloadFromOneDrive(path, opts);
    return URL.createObjectURL(blob);
  } catch (err) {
    console.warn('getOneDriveObjectUrl', err);
    return null;
  }
}

/**
 * Löscht eine Datei aus OneDrive. Nutzt /api/onedrive?action=delete-pdf
 * mit derselben Pro-Resource-Authorisierung wie der Download.
 */
export async function deleteFromOneDrive(
  path: string,
  formularId: string | null,
  opts?: { tourDokumentId?: string | null },
): Promise<boolean> {
  try {
    const resp = await fetchWithAuthRetry('/api/onedrive?action=delete-pdf', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path, formular_id: formularId, tour_dokument_id: opts?.tourDokumentId ?? null }),
      timeoutMs: 30_000,
    });
    return resp.ok;
  } catch (err) {
    console.warn('deleteFromOneDrive', err);
    return false;
  }
}

export interface SendEmailResult {
  /** Dateinamen von Anhängen, die der Server nach Retries nicht laden konnte.
   *  Die Mail wurde trotzdem versendet (mit Hinweis im Body). */
  missing: string[];
  attached: number;
  /** Rechnung/Gutschrift: Versand serverseitig im Verlauf gespeichert. */
  versand_protokolliert?: boolean;
  /** Erneuter Versuch derselben Mail: lag schon im Gesendet-Ordner, nicht doppelt gesendet. */
  bereits_gesendet?: boolean;
  /** Anzahl gesendeter Mails (> 1, wenn aufgeteilt). */
  mails?: number;
}

// ---------------------------------------------------------------- Große Mails
// (lib/mailVersand) — Anhänge vorbereiten: Größen ermitteln, ab der
// Hinweis-Schwelle nachfragen, Bilder ggf. verkleinern, eigene Dateien in
// Teilstücken nach OneDrive (_Versand) laden, ggf. auf mehrere Mails aufteilen.

export interface OnedriveVersandAnhang { name: string; contentType: string; onedrive_path: string; temp?: boolean }
export interface EingebetteterAnhang { name: string; contentType: string; content_base64: string }
export interface VersandGruppe { onedrive: OnedriveVersandAnhang[]; eingebettet: EingebetteterAnhang[] }

function base64ZuBlob(b64: string, type: string): Blob {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type });
}

async function anhangGroessen(paths: string[]): Promise<Record<string, number | null>> {
  if (paths.length === 0) return {};
  try {
    const resp = await fetchWithAuthRetry('/api/emails?action=anhang-groessen', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'anhang-groessen', paths }),
    });
    if (!resp.ok) return {};
    return ((await resp.json()) as { groessen?: Record<string, number | null> }).groessen ?? {};
  } catch { return {}; }
}

/** Dateiname für den Upload-Ordner (keine Pfadzeichen). */
function sichererName(n: string, i: number): string {
  const s = n.replace(/[\\/:*?"<>|#%]+/g, '_').replace(/\.{2,}/g, '.').trim() || `anhang-${i + 1}`;
  return `${String(i + 1).padStart(2, '0')}_${s}`.slice(0, 120);
}

export async function anhaengeVorbereiten(args: {
  onedrive: OnedriveVersandAnhang[];
  eingebettet: EingebetteterAnhang[];
  versandId: string;
  /** Aufteilen anbieten (nicht bei Antworten). */
  aufteilenErlaubt: boolean;
}): Promise<VersandGruppe[]> {
  const { versandEntscheidung, versandFragerAktiv, aufteilenNachGroesse, base64Bytes, EINGEBETTET_MAX, VERSAND_TEMP_ORDNER, ladeMailGrenzen, versandStatus, mbText } = await import('./mailVersand');
  let eingebettet = [...args.eingebettet];
  // Größen nur, wenn nachgefragt werden kann (Admin-Oberfläche) — die
  // Fahrer-App sendet wie bisher ohne Rückfrage.
  const groessen = versandFragerAktiv() ? await anhangGroessen(args.onedrive.filter((a) => !a.temp).map((a) => a.onedrive_path)) : {};
  const odGroesse = (a: OnedriveVersandAnhang) => groessen[a.onedrive_path] ?? 0;
  const summe = () => args.onedrive.reduce((s, a) => s + odGroesse(a), 0) + eingebettet.reduce((s, a) => s + base64Bytes(a.content_base64), 0);
  const bild = (a: EingebetteterAnhang) => /^image\/(jpeg|png|webp|heic|heif)$/i.test(a.contentType);

  const grenzen = await ladeMailGrenzen();
  const teile = aufteilenNachGroesse(
    [...args.onedrive.map(odGroesse), ...eingebettet.map((a) => base64Bytes(a.content_base64))].map((g) => ({ groesse: g })),
    grenzen.warnMb * 1048576,
  ).length;
  const entscheidung = await versandEntscheidung({
    gesamtBytes: summe(), teile: args.aufteilenErlaubt ? teile : null, verkleinerbar: eingebettet.some(bild),
  });
  if (entscheidung === 'abbrechen') throw new Error('Versand abgebrochen — es wurde nichts gesendet.');
  if (entscheidung === 'verkleinern') {
    // Gleiche Bildverarbeitung wie für Belege (Lesbarkeit bleibt erhalten).
    const { compressImage } = await import('./photo');
    eingebettet = await Promise.all(eingebettet.map(async (a) => {
      if (!bild(a)) return a;
      const klein = await compressImage(new File([base64ZuBlob(a.content_base64, a.contentType)], a.name, { type: a.contentType }));
      return { name: klein.name, contentType: klein.type || a.contentType, content_base64: await bytesToBase64(new Uint8Array(await klein.arrayBuffer())) };
    }));
  }

  // Eigene Dateien: klein → eingebettet, sonst Upload in Teilstücken nach _Versand.
  const eingebettetSumme = eingebettet.reduce((s, a) => s + base64Bytes(a.content_base64), 0);
  const hochladen = entscheidung === 'aufteilen' || eingebettetSumme > EINGEBETTET_MAX;
  const onedrive = [...args.onedrive];
  const tempGroesse = new Map<string, number>();
  if (hochladen && eingebettet.length > 0) {
    versandStatus(`Anhänge werden hochgeladen (${mbText(eingebettetSumme)}) …`);
    try {
      for (const [i, a] of eingebettet.entries()) {
        const pfad = `${VERSAND_TEMP_ORDNER}/${args.versandId}/${sichererName(a.name, i)}`;
        const blob = base64ZuBlob(a.content_base64, a.contentType);
        await uploadToOneDrive(pfad, blob);
        tempGroesse.set(pfad, blob.size);
        onedrive.push({ name: a.name, contentType: a.contentType, onedrive_path: pfad, temp: true });
      }
    } finally {
      versandStatus(null);
    }
    eingebettet = [];
  }

  if (entscheidung !== 'aufteilen') return [{ onedrive, eingebettet }];
  const liste = onedrive.map((a) => ({ a, groesse: tempGroesse.get(a.onedrive_path) ?? odGroesse(a) }));
  return aufteilenNachGroesse(liste, grenzen.warnMb * 1048576).map((g) => ({ onedrive: g.map((x) => x.a), eingebettet: [] }));
}

/**
 * Meldet dem Admin per E-Mail, dass ein Auftraggeber eine BESTÄTIGTE
 * Tour geändert hat (Migration 079).
 *
 * Es geht bewusst NUR die Tour-ID raus: Empfänger, Betreff und Inhalt
 * baut der Server aus der Datenbank, nachdem er geprüft hat, dass die
 * Tour dem aufrufenden Auftraggeber gehört. Damit lässt sich über diesen
 * Weg weder fremder Inhalt versenden noch ein fremder Empfänger setzen.
 *
 * Fehler sind unkritisch — das Protokoll und das Badge in der
 * Tourenliste informieren den Admin ohnehin.
 */
export async function meldeTourAenderung(tourId: string): Promise<boolean> {
  try {
    const resp = await fetchWithAuthRetry('/api/emails?action=tour-aenderung-melden', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'tour-aenderung-melden', tour_id: tourId }),
    });
    if (!resp.ok) {
      console.warn('[meldeTourAenderung] fehlgeschlagen', resp.status);
      return false;
    }
    return true;
  } catch (err) {
    console.warn('[meldeTourAenderung] warf', err);
    return false;
  }
}

export async function sendEmail(args: {
  to: string[];
  cc?: string[];
  subject: string;
  /** Plain-Text-Body. Wird ignoriert, wenn bodyHtml gesetzt ist. */
  body: string;
  /** Optional: HTML-Body (inkl. Signatur). Hat Vorrang vor body. */
  bodyHtml?: string;
  /** Optional: Absende-Postfach (UPN). Default: serverseitig hinterlegtes
   *  ONEDRIVE_USER_EMAIL. Muss in der Mailbox-Whitelist stehen. */
  from?: string;
  attachments: Array<{ name: string; contentType: string; onedrive_path: string }>;
  /** Optional: manuell hinzugefügte Dateien, die als base64 direkt
   *  mitgeschickt werden (kein OneDrive-Upload). Nur für Admins. */
  manualAttachments?: Array<{ name: string; contentType: string; content_base64: string }>;
  /** Formular-Id des Eingangs. Für Nicht-Admins (Fahrer beim Submit)
   *  PFLICHT sobald Anhänge dabei sind — der Server autorisiert jeden
   *  Anhang-Pfad gegen dieses Formular (RLS). */
  formular_id?: string;
  /** Rechnung/Gutschrift: der Server protokolliert den Versand nach der
   *  Graph-Antwort im Versand-Verlauf (Migration 111). */
  versand_beleg?: { typ: 'rechnung' | 'gutschrift'; id: string; notiz?: string };
  /** Versand-ID gegen Doppelversand beim erneuten Versuch (Standard: neu je Aufruf). */
  versand_id?: string;
}): Promise<SendEmailResult> {
  const { neueVersandId, teilBetreff, versandStatus } = await import('./mailVersand');
  const versandId = args.versand_id ?? neueVersandId();
  const gruppen = (args.attachments.length > 0 || (args.manualAttachments?.length ?? 0) > 0)
    ? await anhaengeVorbereiten({ onedrive: args.attachments, eingebettet: args.manualAttachments ?? [], versandId, aufteilenErlaubt: true })
    : [{ onedrive: args.attachments, eingebettet: [] as EingebetteterAnhang[] }];
  const gesamt: SendEmailResult = { missing: [], attached: 0, versand_protokolliert: false, bereits_gesendet: false, mails: gruppen.length };
  try {
    for (const [i, g] of gruppen.entries()) {
      const letzte = i === gruppen.length - 1;
      if (gruppen.length > 1) versandStatus(`Mail ${i + 1} von ${gruppen.length} wird gesendet …`);
      else if (g.onedrive.length > 0) versandStatus('Mail wird gesendet …');
      const resp = await fetchWithAuthRetry('/api/emails?action=eingang-send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...args,
          subject: teilBetreff(args.subject, i + 1, gruppen.length),
          attachments: g.onedrive,
          manualAttachments: g.eingebettet.length > 0 ? g.eingebettet : undefined,
          versand_id: gruppen.length > 1 ? `${versandId}-t${i + 1}` : versandId,
          // Versand-Verlauf erst mit der letzten Mail („alles ist raus").
          versand_beleg: letzte ? args.versand_beleg : undefined,
        }),
        // Große Anhänge lädt der Server selbst — dauert länger als der Standard.
        timeoutMs: 290_000,
      });
      if (!resp.ok) {
        const txt = await resp.text();
        let msg = txt.slice(0, 300);
        try { msg = (JSON.parse(txt) as { error?: string }).error ?? msg; } catch { /* Text */ }
        const teilInfo = gruppen.length > 1 ? ` (Mail ${i + 1} von ${gruppen.length}${i > 0 ? `; ${i} bereits gesendet` : ''})` : '';
        throw new Error(`Email-Versand fehlgeschlagen${teilInfo}: ${msg}`);
      }
      const json = await resp.json().catch(() => ({})) as Partial<SendEmailResult>;
      gesamt.missing.push(...(Array.isArray(json.missing) ? json.missing : []));
      gesamt.attached += typeof json.attached === 'number' ? json.attached : 0;
      if (letzte) gesamt.versand_protokolliert = json.versand_protokolliert === true;
      if (json.bereits_gesendet) gesamt.bereits_gesendet = true;
    }
  } finally {
    versandStatus(null);
  }
  return gesamt;
}
