// Microsoft Graph helper. Läuft im Vercel-Server-Kontext.
// Nutzt Client-Credentials-Flow → braucht AZURE_TENANT_ID, AZURE_CLIENT_ID,
// AZURE_CLIENT_SECRET aus den Vercel-Env-Variablen.
// Alle Datei-Operationen laufen gegen das Drive von ONEDRIVE_USER_EMAIL.

const GRAPH = 'https://graph.microsoft.com/v1.0';
const LOGIN = 'https://login.microsoftonline.com';

interface CachedToken { token: string; expiresAt: number }
let cached: CachedToken | null = null;

function env(name: string, required = true): string {
  const v = process.env[name];
  if (!v && required) throw new Error(`Missing env: ${name}`);
  return v ?? '';
}

export async function getGraphToken(): Promise<string> {
  if (cached && cached.expiresAt > Date.now() + 60_000) return cached.token;
  const tenant = env('AZURE_TENANT_ID');
  const clientId = env('AZURE_CLIENT_ID');
  const clientSecret = env('AZURE_CLIENT_SECRET');

  const resp = await fetch(`${LOGIN}/${tenant}/oauth2/v2.0/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'client_credentials',
      client_id: clientId,
      client_secret: clientSecret,
      scope: 'https://graph.microsoft.com/.default',
    }),
  });
  if (!resp.ok) {
    throw new Error(`Token-Request fehlgeschlagen: ${resp.status} ${await resp.text()}`);
  }
  const j = (await resp.json()) as { access_token: string; expires_in: number };
  cached = {
    token: j.access_token,
    expiresAt: Date.now() + (j.expires_in - 60) * 1000,
  };
  return cached.token;
}

function userRoot(): string {
  const upn = env('ONEDRIVE_USER_EMAIL');
  return `${GRAPH}/users/${encodeURIComponent(upn)}/drive`;
}

/** Encodiert einen Pfad für Graph-URLs. Slashes bleiben, Sonderzeichen werden escaped. */
function encodePath(path: string): string {
  return path.split('/').map((seg) => encodeURIComponent(seg)).join('/');
}

/**
 * Legt eine Upload-Session für einen großen Datei-Upload an und gibt
 * die signierte uploadUrl zurück. Der Browser kann dann mit PUTs auf
 * diese URL hochladen — die Datei umgeht das 4.5 MB Vercel-Function-
 * Payload-Limit komplett.
 */
export async function createUploadSession(path: string): Promise<{ uploadUrl: string }> {
  const lastSlash = path.lastIndexOf('/');
  if (lastSlash > 0) {
    await ensureFolderPath(path.slice(0, lastSlash));
  }
  const sessionUrl = `${userRoot()}/root:/${encodePath(path)}:/createUploadSession`;
  const resp = await graphFetch('POST', sessionUrl, {
    item: { '@microsoft.graph.conflictBehavior': 'replace', name: path.split('/').pop() },
  });
  if (!resp.ok) {
    throw new Error(`createUploadSession fehlgeschlagen: ${resp.status} ${await resp.text()}`);
  }
  const json = (await resp.json()) as { uploadUrl: string };
  if (!json.uploadUrl) throw new Error('Graph lieferte keine uploadUrl');
  return { uploadUrl: json.uploadUrl };
}

async function graphFetch(
  method: string, url: string, body?: unknown, headers: Record<string, string> = {},
): Promise<Response> {
  const token = await getGraphToken();
  const init: RequestInit = {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      ...headers,
    },
  };
  if (body instanceof Uint8Array || body instanceof ArrayBuffer) {
    init.body = body as BodyInit;
  } else if (body !== undefined) {
    init.headers = { ...init.headers, 'Content-Type': 'application/json' };
    init.body = JSON.stringify(body);
  }
  return await fetch(url, init);
}

interface DriveItem {
  id: string;
  name: string;
  webUrl?: string;
  size?: number;
  file?: { mimeType?: string };
  folder?: unknown;
}

/**
 * Stellt sicher, dass ein Ordner-Pfad existiert. Erzeugt fehlende Segmente
 * bottom-up. Konflikt (Ordner existiert bereits) wird als „ok" behandelt.
 */
export async function ensureFolderPath(path: string): Promise<void> {
  const parts = path.split('/').filter(Boolean);
  let current = '';
  for (const part of parts) {
    const parentPath = current;
    current = current ? `${current}/${part}` : part;
    const childrenUrl = parentPath
      ? `${userRoot()}/root:/${encodePath(parentPath)}:/children`
      : `${userRoot()}/root/children`;
    const resp = await graphFetch('POST', childrenUrl, {
      name: part,
      folder: {},
      '@microsoft.graph.conflictBehavior': 'fail',
    });
    if (resp.status === 201 || resp.status === 200) continue;
    if (resp.status === 409) continue; // existiert bereits
    const text = await resp.text();
    throw new Error(`ensureFolder ${current} failed: ${resp.status} ${text}`);
  }
}

/**
 * Lädt eine Datei nach OneDrive hoch. Erzeugt fehlende Ordner automatisch.
 * Bei Dateien > 4 MB wird eine Upload-Session genutzt.
 */
export async function uploadFile(
  path: string, bytes: Uint8Array, contentType: string,
): Promise<DriveItem> {
  const lastSlash = path.lastIndexOf('/');
  if (lastSlash > 0) {
    await ensureFolderPath(path.slice(0, lastSlash));
  }
  if (bytes.byteLength <= 4 * 1024 * 1024) {
    return await uploadSmall(path, bytes, contentType);
  }
  return await uploadLarge(path, bytes, contentType);
}

async function uploadSmall(
  path: string, bytes: Uint8Array, contentType: string,
): Promise<DriveItem> {
  const url = `${userRoot()}/root:/${encodePath(path)}:/content?@microsoft.graph.conflictBehavior=replace`;
  const resp = await graphFetch('PUT', url, bytes, { 'Content-Type': contentType });
  if (!resp.ok) throw new Error(`Upload ${path} fehlgeschlagen: ${resp.status} ${await resp.text()}`);
  return (await resp.json()) as DriveItem;
}

async function uploadLarge(
  path: string, bytes: Uint8Array, contentType: string, konflikt: 'replace' | 'fail' = 'replace',
): Promise<DriveItem> {
  const sessionUrl = `${userRoot()}/root:/${encodePath(path)}:/createUploadSession`;
  const sessResp = await graphFetch('POST', sessionUrl, {
    item: { '@microsoft.graph.conflictBehavior': konflikt, name: path.split('/').pop() },
  });
  if (konflikt === 'fail' && sessResp.status === 409) throw new DateiExistiertFehler(path);
  if (!sessResp.ok) throw new Error(`UploadSession fehlgeschlagen: ${await sessResp.text()}`);
  const { uploadUrl } = (await sessResp.json()) as { uploadUrl: string };
  const chunkSize = 5 * 1024 * 1024;
  let offset = 0;
  let last: DriveItem | null = null;
  while (offset < bytes.byteLength) {
    const end = Math.min(offset + chunkSize, bytes.byteLength);
    const slice = bytes.subarray(offset, end);
    const r = await fetch(uploadUrl, {
      method: 'PUT',
      headers: {
        'Content-Type': contentType,
        'Content-Length': String(slice.byteLength),
        'Content-Range': `bytes ${offset}-${end - 1}/${bytes.byteLength}`,
      },
      body: slice as BodyInit,
    });
    if (!r.ok && r.status !== 202) throw new Error(`Chunk-Upload fehlgeschlagen: ${await r.text()}`);
    if (r.status === 200 || r.status === 201) last = (await r.json()) as DriveItem;
    offset = end;
  }
  if (!last) throw new Error('Upload abgeschlossen, aber kein DriveItem zurückgegeben');
  return last;
}

/** Fehler: Ziel existiert bereits (Upload ohne Überschreiben). */
export class DateiExistiertFehler extends Error {
  pfad: string;
  constructor(pfad: string) {
    super(`Datei existiert bereits und wird nicht überschrieben: ${pfad}`);
    this.name = 'DateiExistiertFehler';
    this.pfad = pfad;
  }
}

/**
 * Lädt eine NEUE Datei hoch — existiert der Pfad schon, wird NICHT
 * überschrieben (conflictBehavior=fail), sondern DateiExistiertFehler
 * geworfen. Für das E-Rechnungs-Archiv (Dateien < 4 MB).
 */
export async function uploadFileNeu(path: string, bytes: Uint8Array, contentType: string): Promise<DriveItem> {
  const lastSlash = path.lastIndexOf('/');
  if (lastSlash > 0) await ensureFolderPath(path.slice(0, lastSlash));
  if (bytes.byteLength > 4 * 1024 * 1024) {
    if (await getItemMeta(path)) throw new DateiExistiertFehler(path);
    return await uploadLarge(path, bytes, contentType, 'fail');
  }
  const url = `${userRoot()}/root:/${encodePath(path)}:/content?@microsoft.graph.conflictBehavior=fail`;
  const resp = await graphFetch('PUT', url, bytes, { 'Content-Type': contentType });
  if (resp.status === 409) throw new DateiExistiertFehler(path);
  if (!resp.ok) throw new Error(`Upload ${path} fehlgeschlagen: ${resp.status} ${await resp.text()}`);
  return (await resp.json()) as DriveItem;
}

/** Benennt eine Datei im selben Ordner um (schlägt fehl, wenn der neue Name belegt ist). */
export async function renameItem(path: string, neuerName: string): Promise<void> {
  const url = `${userRoot()}/root:/${encodePath(path)}?@microsoft.graph.conflictBehavior=fail`;
  const resp = await graphFetch('PATCH', url, { name: neuerName });
  if (resp.status === 409) throw new DateiExistiertFehler(neuerName);
  if (!resp.ok) throw new Error(`Umbenennen ${path}: ${resp.status} ${await resp.text()}`);
}

/**
 * Löscht eine Datei in OneDrive. 404 wird als „bereits weg" toleriert,
 * weil der Aufrufer nach erfolgreichem Submit ggf. erneut aufräumt.
 */
export async function deleteFile(path: string): Promise<void> {
  const url = `${userRoot()}/root:/${encodePath(path)}`;
  const resp = await graphFetch('DELETE', url);
  if (resp.status === 204 || resp.status === 200 || resp.status === 404) return;
  throw new Error(`Delete ${path}: ${resp.status} ${await resp.text()}`);
}

/** Lädt eine Datei aus OneDrive runter und gibt die Bytes zurück. */
export async function downloadFile(path: string): Promise<{ bytes: Uint8Array; contentType: string }> {
  const url = `${userRoot()}/root:/${encodePath(path)}:/content`;
  const resp = await graphFetch('GET', url);
  if (!resp.ok) throw new Error(`Download ${path}: ${resp.status} ${await resp.text()}`);
  const buf = new Uint8Array(await resp.arrayBuffer());
  return { bytes: buf, contentType: resp.headers.get('content-type') ?? 'application/octet-stream' };
}

/** Listet die Items eines Ordners. */
export async function listChildren(folderPath: string): Promise<DriveItem[]> {
  const url = folderPath
    ? `${userRoot()}/root:/${encodePath(folderPath)}:/children`
    : `${userRoot()}/root/children`;
  const resp = await graphFetch('GET', url);
  if (!resp.ok) throw new Error(`List ${folderPath}: ${resp.status} ${await resp.text()}`);
  const j = (await resp.json()) as { value: DriveItem[] };
  return j.value ?? [];
}

/** Liefert eine kurzlebige WebUrl/DownloadUrl für eine Datei. */
export async function getItemMeta(path: string): Promise<DriveItem | null> {
  const url = `${userRoot()}/root:/${encodePath(path)}`;
  const resp = await graphFetch('GET', url);
  if (resp.status === 404) return null;
  if (!resp.ok) throw new Error(`Meta ${path}: ${resp.status}`);
  return (await resp.json()) as DriveItem;
}

/**
 * Kurzlebige, vorab autorisierte Download-URL einer Datei (Microsoft:
 * „@microsoft.graph.downloadUrl", gültig ca. 1 Stunde, CORS-fähig). Der
 * Browser lädt damit direkt von OneDrive — nicht durch die Function.
 */
/** Direkt-Link + Größe (null = Datei nicht vorhanden). */
export async function getDownloadInfo(path: string): Promise<{ url: string; size: number } | null> {
  const url = `${userRoot()}/root:/${encodePath(path)}`;
  const resp = await graphFetch('GET', url);
  if (resp.status === 404) return null;
  if (!resp.ok) throw new Error(`Download-URL ${path}: ${resp.status}`);
  const j = (await resp.json()) as Record<string, unknown>;
  const u = j['@microsoft.graph.downloadUrl'];
  return typeof u === 'string' ? { url: u, size: typeof j.size === 'number' ? j.size : 0 } : null;
}

export async function getDownloadUrl(path: string): Promise<string | null> {
  const url = `${userRoot()}/root:/${encodePath(path)}`;
  const resp = await graphFetch('GET', url);
  if (resp.status === 404) return null;
  if (!resp.ok) throw new Error(`Download-URL ${path}: ${resp.status}`);
  const j = (await resp.json()) as Record<string, unknown>;
  const u = j['@microsoft.graph.downloadUrl'];
  return typeof u === 'string' ? u : null;
}

interface MailRecipient { emailAddress: { address: string } }
interface MailAttachment {
  '@odata.type': '#microsoft.graph.fileAttachment';
  name: string;
  contentType: string;
  contentBytes: string;  // base64
}

/** Versendet eine Email — Default-Absender ist ONEDRIVE_USER_EMAIL,
 *  per `from` lässt sich pro Aufruf ein anderes Postfach wählen
 *  (siehe Aufgabe 3: Rechnungs-Mails über info@ statt protokollierung@). */
export async function sendMail(args: {
  to: string[];
  cc?: string[];
  bcc?: string[];
  subject: string;
  /** Plain-Text-Inhalt. Wird verwendet, wenn bodyHtml nicht gesetzt ist. */
  bodyText: string;
  /** Optional: HTML-Body. Hat Vorrang vor bodyText. */
  bodyHtml?: string;
  /** Absende-Postfach (UPN). Default: ONEDRIVE_USER_EMAIL aus Env. */
  from?: string;
  attachments?: Array<{ name: string; contentType: string; bytes: Uint8Array }>;
}): Promise<void> {
  const upn = (args.from && args.from.trim()) ? args.from.trim() : env('ONEDRIVE_USER_EMAIL');
  const url = `${GRAPH}/users/${encodeURIComponent(upn)}/sendMail`;
  const recipients = (xs: string[]): MailRecipient[] =>
    xs.map((a) => ({ emailAddress: { address: a } }));

  // Self-Mail-Workaround: Wenn der Sender (= Mailbox-User) selbst in
  // toRecipients steht, lehnen viele Outlook-Setups die Zustellung in
  // die EIGENE Inbox ab (Mail landet nur im Sent-Folder). Wir verschieben
  // den Sender-Eintrag in diesem Fall in BCC, damit die Mail garantiert
  // im Postfach des Empfängers ankommt. Mindestens ein "echter" anderer
  // Empfänger MUSS in to bleiben — wenn der Sender alleine to wäre,
  // setzen wir einen Dummy-To.
  const upnNorm = upn.trim().toLowerCase();
  const toClean = args.to.filter((a) => a.trim().toLowerCase() !== upnNorm);
  const ccClean = (args.cc ?? []).filter((a) => a.trim().toLowerCase() !== upnNorm);
  const bccExtra = args.to.some((a) => a.trim().toLowerCase() === upnNorm)
                || (args.cc ?? []).some((a) => a.trim().toLowerCase() === upnNorm)
    ? [upn] : [];
  const finalTo = toClean.length > 0
    ? toClean
    : (bccExtra.length > 0 ? [upn] : args.to);
  const finalCc = ccClean.length > 0 ? ccClean : undefined;
  const finalBcc = [...(args.bcc ?? []), ...bccExtra];

  const att: MailAttachment[] = (args.attachments ?? []).map((a) => ({
    '@odata.type': '#microsoft.graph.fileAttachment',
    name: a.name,
    contentType: a.contentType,
    contentBytes: bytesToBase64(a.bytes),
  }));

  const body = {
    message: {
      subject: args.subject,
      body: args.bodyHtml
        ? { contentType: 'HTML', content: args.bodyHtml }
        : { contentType: 'Text', content: args.bodyText },
      from: { emailAddress: { address: upn } },
      toRecipients: recipients(finalTo),
      ccRecipients: finalCc ? recipients(finalCc) : undefined,
      bccRecipients: finalBcc.length > 0 ? recipients(finalBcc) : undefined,
      attachments: att.length > 0 ? att : undefined,
    },
    saveToSentItems: true,
  };

  console.info(
    `[graph.sendMail] from=${upn} to=${finalTo.join(',')} cc=${(finalCc ?? []).join(',')} bcc=${finalBcc.join(',')} attachments=${att.length}`,
  );

  const resp = await graphFetch('POST', url, body);
  if (!resp.ok) throw new Error(`sendMail: ${resp.status} ${await resp.text()}`);
}

// ============================================================
// Mail-Read / Reply / Forward / Attachment-Helpers für Posteingang
// ------------------------------------------------------------
// Die Funktionen sprechen mit Graph als der Server-App (client_
// credentials). Die Azure-App-Registration braucht für Lesen
// `Mail.Read` (Application-Permission) und für Antworten /
// Weiterleiten `Mail.Send`/`Mail.ReadWrite` (Application-Permission).
// Wenn die Berechtigungen fehlen, schlägt der Call mit 403/404 fehl —
// die Endpunkte reichen den Fehler durch, damit die UI eine
// klare Meldung anzeigen kann.
// ============================================================

export interface MailFolder {
  id: string;
  displayName: string;
  parentFolderId: string | null;
  totalItemCount: number;
  unreadItemCount: number;
  /** Well-known-Folder-Name in lowercase, wenn id ein well-known-Name
   *  ist (inbox, sentitems, drafts, deleteditems). Sonst null. */
  wellKnown: string | null;
}

/** Listet die Mail-Ordner eines Postfachs (inkl. WellKnown-Mapping). */
export async function listFolders(mailbox: string): Promise<MailFolder[]> {
  // Graph default $top ist 10 — reicht für Stammkunden meistens nicht
  // (Inbox-Subfolder), also explizit $top=200 setzen.
  const url = `${GRAPH}/users/${encodeURIComponent(mailbox)}/mailFolders?$top=200&$select=id,displayName,parentFolderId,totalItemCount,unreadItemCount`;
  const resp = await graphFetch('GET', url);
  if (!resp.ok) throw new Error(`listFolders: ${resp.status} ${await resp.text()}`);
  const j = await resp.json() as { value?: Array<Record<string, unknown>> };
  const out: MailFolder[] = (j.value ?? []).map((f) => ({
    id: String(f.id),
    displayName: String(f.displayName ?? ''),
    parentFolderId: typeof f.parentFolderId === 'string' ? f.parentFolderId : null,
    totalItemCount: Number(f.totalItemCount ?? 0),
    unreadItemCount: Number(f.unreadItemCount ?? 0),
    wellKnown: null,
  }));
  // Well-Known-Folder zusätzlich abholen — Graph akzeptiert die
  // Namen als Folder-ID für POST /move u.ä. Wir liefern sie als
  // separate Liste, damit das Frontend stable IDs für "inbox" etc.
  // bekommt, ohne sie aus displayName raten zu müssen.
  const wellKnownNames = ['inbox', 'sentitems', 'drafts', 'deleteditems', 'junkemail', 'archive'];
  const wellKnownLabels: Record<string, string> = {
    inbox: 'Posteingang',
    sentitems: 'Gesendet',
    drafts: 'Entwürfe',
    deleteditems: 'Papierkorb',
    junkemail: 'Junk',
    archive: 'Archiv',
  };
  const wellKnownFolders: MailFolder[] = [];
  for (const name of wellKnownNames) {
    try {
      const wkUrl = `${GRAPH}/users/${encodeURIComponent(mailbox)}/mailFolders/${name}?$select=id,displayName,parentFolderId,totalItemCount,unreadItemCount`;
      const r = await graphFetch('GET', wkUrl);
      if (!r.ok) continue;
      const f = await r.json() as Record<string, unknown>;
      wellKnownFolders.push({
        id: String(f.id),
        displayName: wellKnownLabels[name] ?? String(f.displayName ?? name),
        parentFolderId: typeof f.parentFolderId === 'string' ? f.parentFolderId : null,
        totalItemCount: Number(f.totalItemCount ?? 0),
        unreadItemCount: Number(f.unreadItemCount ?? 0),
        wellKnown: name,
      });
    } catch { /* einzelner WellKnown-Folder fehlt → ignorieren */ }
  }
  // Wenn ein well-known Folder denselben displayName wie ein Rohlisten-
  // Folder hat (üblich bei "Posteingang"), behalten wir den well-known —
  // sonst entsprechende Roh-Einträge anhängen.
  const wkIds = new Set(wellKnownFolders.map((f) => f.id));
  const rest = out.filter((f) => !wkIds.has(f.id));
  return [...wellKnownFolders, ...rest];
}

/** Verschiebt eine Nachricht in einen anderen Ordner. */
export async function moveMessage(args: {
  mailbox: string; messageId: string; destinationId: string;
}): Promise<void> {
  const url = `${GRAPH}/users/${encodeURIComponent(args.mailbox)}/messages/${encodeURIComponent(args.messageId)}/move`;
  const resp = await graphFetch('POST', url, { destinationId: args.destinationId });
  if (!resp.ok) throw new Error(`moveMessage: ${resp.status} ${await resp.text()}`);
}

/** Setzt Flag/Read-Status auf einer Nachricht. */
export type FlagStatus = 'notFlagged' | 'flagged' | 'complete';

/** Normalisiert den Graph-Flag-Status auf die drei bekannten Werte. */
export function normFlagStatus(s: string | null | undefined): FlagStatus {
  return s === 'flagged' ? 'flagged' : s === 'complete' ? 'complete' : 'notFlagged';
}

export async function patchMessage(args: {
  mailbox: string;
  messageId: string;
  /** Drei-Status-Markierung (Outlook): notFlagged / flagged / complete. */
  flagStatus?: FlagStatus;
  /** Legacy-Boolean — wird auf flagged/notFlagged abgebildet. */
  flagged?: boolean;
  isRead?: boolean;
}): Promise<void> {
  const url = `${GRAPH}/users/${encodeURIComponent(args.mailbox)}/messages/${encodeURIComponent(args.messageId)}`;
  const body: Record<string, unknown> = {};
  if (args.flagStatus) {
    body.flag = { flagStatus: args.flagStatus };
  } else if (typeof args.flagged === 'boolean') {
    body.flag = { flagStatus: args.flagged ? 'flagged' : 'notFlagged' };
  }
  if (typeof args.isRead === 'boolean') body.isRead = args.isRead;
  const resp = await graphFetch('PATCH', url, body);
  if (!resp.ok) throw new Error(`patchMessage: ${resp.status} ${await resp.text()}`);
}

export interface MailListItem {
  id: string;
  subject: string;
  from: { name: string | null; address: string | null };
  receivedDateTime: string;
  bodyPreview: string;
  hasAttachments: boolean;
  isRead: boolean;
  /** Legacy-Boolean (= flagStatus==='flagged'). Für bestehende UI-Pfade. */
  flagged: boolean;
  /** Drei-Status-Markierung: 'notFlagged' | 'flagged' | 'complete'. */
  flagStatus: FlagStatus;
  /** Focused Inbox: 'focused' | 'other' | null (unbekannt / nicht
   *  unterstützt). Wird im Frontend für die Relevant/Sonstige-Tabs
   *  ausgewertet — clientseitiges Filtern statt $filter, weil
   *  inferenceClassification + $orderby = InefficientFilter. */
  inferenceClassification: 'focused' | 'other' | null;
  /** Graph-Konversations-ID — gruppiert Antworten/Weiterleitungen zu
   *  einem Thread (Outlook-Konversationsansicht). */
  conversationId: string | null;
}

export interface MailDetail extends MailListItem {
  /** Additiv: stabile Kennung über Ordnerwechsel hinweg (Belege je Tour). */
  internetMessageId?: string | null;
  to: Array<{ name: string | null; address: string | null }>;
  cc: Array<{ name: string | null; address: string | null }>;
  bodyHtml: string;
  bodyContentType: 'html' | 'text';
  attachments: Array<{
    id: string;
    name: string;
    contentType: string;
    size: number;
    /** Additiv (kein UI-Filter darauf!): markiert von Outlook als inline. */
    isInline?: boolean;
    /** Content-ID für cid-Referenzen im HTML-Body. */
    contentId?: string | null;
  }>;
}

interface RawRecipient { name?: string; address?: string }
interface RawGraphRecipient { emailAddress?: RawRecipient }
interface RawAttachment {
  id: string;
  name: string;
  contentType?: string;
  size?: number;
  isInline?: boolean;
  contentId?: string | null;
  contentBytes?: string;
}
interface RawMessage {
  id: string;
  subject?: string;
  from?: RawGraphRecipient;
  toRecipients?: RawGraphRecipient[];
  ccRecipients?: RawGraphRecipient[];
  receivedDateTime?: string;
  bodyPreview?: string;
  hasAttachments?: boolean;
  isRead?: boolean;
  body?: { contentType?: string; content?: string };
  flag?: { flagStatus?: string };
  inferenceClassification?: 'focused' | 'other' | string;
  conversationId?: string;
  /** RFC-822 Message-ID — bleibt beim Verschieben gleich (anders als id). */
  internetMessageId?: string;
}

function recipient(r: RawGraphRecipient | undefined): { name: string | null; address: string | null } {
  return {
    name:    r?.emailAddress?.name    ?? null,
    address: r?.emailAddress?.address ?? null,
  };
}
function recipientList(rs: RawGraphRecipient[] | undefined) {
  return (rs ?? []).map((r) => recipient(r));
}

/** Gesendete Mail für den Versandstatus-Abgleich (nur lesen). */
export interface GesendeteMail {
  subject: string;
  sentDateTime: string;
  to: string[];
  attachments: string[];
}

/**
 * „Gesendete Elemente" seit einem Datum — Betreff, Zeitpunkt, Empfänger
 * und Anhang-NAMEN (keine Inhalte). Für den Probelauf „Versandstatus
 * übernehmen": die Rechnungsnummer wird im Client EXAKT abgeglichen.
 */
export async function listGesendeteMails(args: {
  mailbox: string; seit: string; max?: number;
}): Promise<{ value: GesendeteMail[]; abgeschnitten: boolean }> {
  const max = Math.min(20000, Math.max(100, args.max ?? 10000));
  const params = new URLSearchParams();
  params.set('$top', '100');
  params.set('$select', 'subject,sentDateTime,toRecipients,ccRecipients,hasAttachments');
  params.set('$filter', `sentDateTime ge ${args.seit}T00:00:00Z`);
  params.set('$orderby', 'sentDateTime desc');
  params.set('$expand', 'attachments($select=name)');
  let url: string | null = `${GRAPH}/users/${encodeURIComponent(args.mailbox)}/mailFolders/sentitems/messages?${params.toString()}`;
  const value: GesendeteMail[] = [];
  while (url && value.length < max) {
    const resp = await graphFetch('GET', url);
    if (!resp.ok) throw new Error(`listGesendeteMails: ${resp.status} ${await resp.text()}`);
    const j = await resp.json() as {
      value?: Array<RawMessage & { sentDateTime?: string; attachments?: Array<{ name?: string }> }>;
      '@odata.nextLink'?: string;
    };
    for (const m of j.value ?? []) {
      value.push({
        subject: m.subject ?? '',
        sentDateTime: m.sentDateTime ?? '',
        to: [...(m.toRecipients ?? []), ...(m.ccRecipients ?? [])]
          .map((r) => r.emailAddress?.address ?? '').filter(Boolean),
        attachments: (m.attachments ?? []).map((a) => a.name ?? '').filter(Boolean),
      });
    }
    url = j['@odata.nextLink'] ?? null;
  }
  return { value: value.slice(0, max), abgeschnitten: !!url };
}

/** Listet Nachrichten eines Postfachs (Posteingang-Folder).
 *
 *  `inferenceClassification` (Focused Inbox: focused/other) wird IMMER
 *  mitgeladen, aber nie als $filter benutzt — Graph wirft sonst
 *  `InefficientFilter` in Kombination mit $orderby, und $filter ist
 *  zusätzlich nicht mit $search kompatibel. Die Tabs „Relevant"/
 *  „Sonstige" filtern darum clientseitig. */
export async function listMessages(args: {
  mailbox: string;
  folder?: string;
  page?: number;
  pageSize?: number;
  search?: string | null;
}): Promise<{ value: MailListItem[]; totalCount?: number }> {
  const folder = args.folder ?? 'inbox';
  const page = Math.max(1, args.page ?? 1);
  const pageSize = Math.min(100, Math.max(1, args.pageSize ?? 20));
  const skip = (page - 1) * pageSize;
  const params = new URLSearchParams();
  params.set('$top', String(pageSize));
  params.set('$skip', String(skip));
  params.set('$orderby', 'receivedDateTime desc');
  params.set('$select', 'id,subject,from,receivedDateTime,bodyPreview,hasAttachments,isRead,flag,inferenceClassification,conversationId');
  params.set('$count', 'true');

  // Graph: $search + $filter / $orderby ist nicht kompatibel. Bei einer
  // aktiven Suche fallen $orderby und alle $filter weg; die Sortierung
  // erfolgt clientseitig.
  if (args.search) {
    params.delete('$orderby');
    params.set('$search', `"${args.search.replace(/"/g, '\\"')}"`);
  }
  const url = `${GRAPH}/users/${encodeURIComponent(args.mailbox)}/mailFolders/${encodeURIComponent(folder)}/messages?${params.toString()}`;
  const resp = await graphFetch('GET', url, undefined, { ConsistencyLevel: 'eventual' });
  if (!resp.ok) {
    throw new Error(`listMessages: ${resp.status} ${await resp.text()}`);
  }
  const j = await resp.json() as { value?: RawMessage[]; '@odata.count'?: number };
  const value = (j.value ?? []).map((m): MailListItem => ({
    id: m.id,
    subject: m.subject ?? '',
    from: recipient(m.from),
    receivedDateTime: m.receivedDateTime ?? '',
    bodyPreview: m.bodyPreview ?? '',
    hasAttachments: !!m.hasAttachments,
    isRead: !!m.isRead,
    flagged: m.flag?.flagStatus === 'flagged',
    flagStatus: normFlagStatus(m.flag?.flagStatus),
    inferenceClassification: m.inferenceClassification === 'focused' ? 'focused'
      : m.inferenceClassification === 'other' ? 'other'
      : null,
    conversationId: m.conversationId ?? null,
  }));
  // Bei aktiver Suche fällt Graph-$orderby weg → clientseitig
  // nach receivedDateTime DESC sortieren, damit die Liste konsistent
  // bleibt.
  if (args.search) {
    value.sort((a, b) =>
      (b.receivedDateTime || '').localeCompare(a.receivedDateTime || ''),
    );
  }
  return { value, totalCount: j['@odata.count'] };
}

/**
 * Alle Nachrichten einer Konversation — ORDNERÜBERGREIFEND (Posteingang
 * UND Gesendete Elemente etc.), damit Threads auch die eigenen
 * Antworten enthalten. Läuft über /messages (ohne mailFolders-Scope)
 * mit $filter auf conversationId. Bewusst OHNE $orderby: die
 * Kombination mit diesem Filter wirft bei Graph gern
 * "InefficientFilter" — sortiert wird clientseitig.
 */
export async function listConversationMessages(args: {
  mailbox: string;
  conversationId: string;
}): Promise<MailListItem[]> {
  const params = new URLSearchParams();
  params.set('$top', '50');
  // Single quotes im OData-Literal verdoppeln (Escaping).
  params.set('$filter', `conversationId eq '${args.conversationId.replace(/'/g, "''")}'`);
  params.set('$select', 'id,subject,from,receivedDateTime,bodyPreview,hasAttachments,isRead,flag,inferenceClassification,conversationId');
  const url = `${GRAPH}/users/${encodeURIComponent(args.mailbox)}/messages?${params.toString()}`;
  const resp = await graphFetch('GET', url, undefined, { ConsistencyLevel: 'eventual' });
  if (!resp.ok) {
    throw new Error(`listConversationMessages: ${resp.status} ${await resp.text()}`);
  }
  const j = await resp.json() as { value?: RawMessage[] };
  const value = (j.value ?? []).map((m): MailListItem => ({
    id: m.id,
    subject: m.subject ?? '',
    from: recipient(m.from),
    receivedDateTime: m.receivedDateTime ?? '',
    bodyPreview: m.bodyPreview ?? '',
    hasAttachments: !!m.hasAttachments,
    isRead: !!m.isRead,
    flagged: m.flag?.flagStatus === 'flagged',
    flagStatus: normFlagStatus(m.flag?.flagStatus),
    inferenceClassification: m.inferenceClassification === 'focused' ? 'focused'
      : m.inferenceClassification === 'other' ? 'other'
      : null,
    conversationId: m.conversationId ?? null,
  }));
  // Chronologisch aufsteigend — die Thread-Ansicht rendert älteste zuerst.
  value.sort((a, b) => (a.receivedDateTime || '').localeCompare(b.receivedDateTime || ''));
  return value;
}

/** Holt eine einzelne Nachricht inkl. Body + Anhangs-Metadaten. */
export async function getMessage(args: {
  mailbox: string;
  messageId: string;
}): Promise<MailDetail> {
  const select = '$select=id,subject,from,toRecipients,ccRecipients,receivedDateTime,bodyPreview,hasAttachments,isRead,body,flag,inferenceClassification,conversationId,internetMessageId';
  const url = `${GRAPH}/users/${encodeURIComponent(args.mailbox)}/messages/${encodeURIComponent(args.messageId)}?${select}`;
  const resp = await graphFetch('GET', url, undefined, { Prefer: 'outlook.body-content-type="html"' });
  if (!resp.ok) {
    throw new Error(`getMessage: ${resp.status} ${await resp.text()}`);
  }
  const m = await resp.json() as RawMessage;
  let attachments: MailDetail['attachments'] = [];
  // Wann sollen wir die /attachments-Collection abfragen?
  //   1) `hasAttachments=true` (klassischer Fall — sichtbare Anhänge).
  //   2) Der HTML-Body enthält `cid:`-Referenzen. Microsoft Graph setzt
  //      `hasAttachments=false`, wenn ALLE Anhänge inline sind — typisch
  //      für Gmail-Mails mit `ii_...`-Cids. Ohne diesen zweiten Pfad
  //      bliebe `attachments` leer und Inline-Bilder wären nicht
  //      auflösbar. Die klassische Karten-Liste bleibt davon
  //      unbeeinflusst (Mails ohne cid und ohne hasAttachments laden
  //      weiterhin nichts nach).
  const bodyHasCid = (m.body?.content ?? '').includes('cid:');
  if (m.hasAttachments || bodyHasCid) {
    // WICHTIG: $select darf hier NUR Basis-Properties von
    // microsoft.graph.attachment enthalten (id,name,contentType,size,
    // isInline). `contentId` gehört zum Subtyp fileAttachment und führt
    // auf der polymorphen Collection zu HTTP 400 → leere Anhangs-Liste.
    // contentId wird stattdessen pro Anhang über getAttachmentBase64
    // geliefert (Inline-Bild-Auflösung).
    const aUrl = `${GRAPH}/users/${encodeURIComponent(args.mailbox)}/messages/${encodeURIComponent(args.messageId)}/attachments?$select=id,name,contentType,size,isInline`;
    const aResp = await graphFetch('GET', aUrl);
    if (aResp.ok) {
      const aJson = await aResp.json() as { value?: RawAttachment[] };
      const raw = aJson.value ?? [];
      console.info('[graph.getMessage] attachments fetched', {
        hasAttachmentsFlag: !!m.hasAttachments,
        bodyHasCid,
        count: raw.length,
        items: raw.map((a) => ({
          name: a.name,
          contentType: a.contentType,
          isInline: !!a.isInline,
          size: a.size ?? 0,
        })),
      });
      attachments = raw.map((a) => ({
        id: a.id,
        name: a.name,
        contentType: a.contentType ?? 'application/octet-stream',
        size: a.size ?? 0,
        isInline: !!a.isInline,
        contentId: null,
      }));
    } else {
      // Nicht still schlucken — der leere-Anhänge-Bug war nur deshalb
      // unsichtbar, weil dieser Fehlerpfad keinen Log hatte.
      console.warn(`[graph.getMessage] attachments-Query HTTP ${aResp.status}: ${await aResp.text()}`);
    }
  }
  const contentType = (m.body?.contentType ?? 'html').toLowerCase() === 'text'
    ? 'text' as const : 'html' as const;
  return {
    id: m.id,
    subject: m.subject ?? '',
    from: recipient(m.from),
    to: recipientList(m.toRecipients),
    cc: recipientList(m.ccRecipients),
    receivedDateTime: m.receivedDateTime ?? '',
    bodyPreview: m.bodyPreview ?? '',
    hasAttachments: !!m.hasAttachments,
    isRead: !!m.isRead,
    flagged: m.flag?.flagStatus === 'flagged',
    flagStatus: normFlagStatus(m.flag?.flagStatus),
    inferenceClassification: m.inferenceClassification === 'focused' ? 'focused'
      : m.inferenceClassification === 'other' ? 'other'
      : null,
    conversationId: m.conversationId ?? null,
    internetMessageId: m.internetMessageId ?? null,
    bodyHtml: m.body?.content ?? '',
    bodyContentType: contentType,
    attachments,
  };
}

/**
 * Sucht eine Nachricht über ihre internetMessageId im ganzen Postfach
 * (alle Ordner) und darin einen Anhang nach Name (+ Größe). Für Belege,
 * deren Mail inzwischen verschoben wurde (Graph-id ändert sich dabei).
 */
export async function findeAnhang(args: { mailbox: string; internetMessageId: string; name: string; size?: number | null }): Promise<{ messageId: string; attachmentId: string } | null> {
  const filter = `internetMessageId eq '${args.internetMessageId.replace(/'/g, "''")}'`;
  const url = `${GRAPH}/users/${encodeURIComponent(args.mailbox)}/messages?$filter=${encodeURIComponent(filter)}&$select=id&$top=5`;
  const resp = await graphFetch('GET', url);
  if (!resp.ok) throw new Error(`findeAnhang: ${resp.status} ${await resp.text()}`);
  const liste = ((await resp.json()) as { value?: Array<{ id: string }> }).value ?? [];
  for (const m of liste) {
    const aUrl = `${GRAPH}/users/${encodeURIComponent(args.mailbox)}/messages/${encodeURIComponent(m.id)}/attachments?$select=id,name,size`;
    const aResp = await graphFetch('GET', aUrl);
    if (!aResp.ok) continue;
    const anh = ((await aResp.json()) as { value?: Array<{ id: string; name: string; size?: number }> }).value ?? [];
    const treffer = anh.find((a) => a.name === args.name && (args.size == null || !a.size || a.size === args.size))
      ?? anh.find((a) => a.name === args.name);
    if (treffer) return { messageId: m.id, attachmentId: treffer.id };
  }
  return null;
}

/** Lädt einen einzelnen Anhang als Binär (FileAttachment, decoded). */
/** Additiv (Aufgabe 2: Inline-Bilder): liefert den Anhang als
 *  base64-String wie Graph ihn liefert — kein Decode-Roundtrip. Wird
 *  vom neuen `/api/emails?action=inline-bytes` benutzt. Schreibt KEINE
 *  Daten und beeinflusst nicht den klassischen Attachment-Download. */
export async function getAttachmentBase64(args: {
  mailbox: string;
  messageId: string;
  attachmentId: string;
}): Promise<{ name: string; contentType: string; contentBytes: string; contentId: string | null }> {
  const url = `${GRAPH}/users/${encodeURIComponent(args.mailbox)}/messages/${encodeURIComponent(args.messageId)}/attachments/${encodeURIComponent(args.attachmentId)}`;
  const resp = await graphFetch('GET', url);
  if (!resp.ok) {
    throw new Error(`getAttachmentBase64: ${resp.status} ${await resp.text()}`);
  }
  const a = await resp.json() as {
    '@odata.type'?: string;
    name: string;
    contentType?: string;
    contentBytes?: string;
    contentId?: string | null;
  };
  if (a['@odata.type'] !== '#microsoft.graph.fileAttachment' || !a.contentBytes) {
    throw new Error('Anhang nicht unterstützt (kein FileAttachment).');
  }
  return {
    name: a.name,
    contentType: a.contentType ?? 'application/octet-stream',
    contentBytes: a.contentBytes,
    contentId: a.contentId ?? null,
  };
}

export async function getAttachmentBytes(args: {
  mailbox: string;
  messageId: string;
  attachmentId: string;
}): Promise<{ name: string; contentType: string; bytes: Uint8Array }> {
  const url = `${GRAPH}/users/${encodeURIComponent(args.mailbox)}/messages/${encodeURIComponent(args.messageId)}/attachments/${encodeURIComponent(args.attachmentId)}`;
  const resp = await graphFetch('GET', url);
  if (!resp.ok) {
    throw new Error(`getAttachment: ${resp.status} ${await resp.text()}`);
  }
  const a = await resp.json() as {
    '@odata.type'?: string;
    name: string;
    contentType?: string;
    contentBytes?: string;
  };
  if (a['@odata.type'] !== '#microsoft.graph.fileAttachment' || !a.contentBytes) {
    throw new Error('Anhang nicht unterstützt (kein FileAttachment).');
  }
  const buf = typeof Buffer !== 'undefined'
    ? new Uint8Array(Buffer.from(a.contentBytes, 'base64'))
    : Uint8Array.from(atob(a.contentBytes), (c) => c.charCodeAt(0));
  return {
    name: a.name,
    contentType: a.contentType ?? 'application/octet-stream',
    bytes: buf,
  };
}

/** Sendet eine neue Mail vom angegebenen Postfach aus. */
export async function sendMailFrom(args: {
  mailbox: string;
  to: string[];
  cc?: string[];
  subject: string;
  bodyHtml: string;
  attachments?: Array<{ name: string; contentType: string; bytes: Uint8Array }>;
}): Promise<void> {
  const url = `${GRAPH}/users/${encodeURIComponent(args.mailbox)}/sendMail`;
  const recipients = (xs: string[]): MailRecipient[] =>
    xs.map((a) => ({ emailAddress: { address: a } }));
  const att: MailAttachment[] = (args.attachments ?? []).map((a) => ({
    '@odata.type': '#microsoft.graph.fileAttachment',
    name: a.name,
    contentType: a.contentType,
    contentBytes: bytesToBase64(a.bytes),
  }));
  const payload = {
    message: {
      subject: args.subject,
      body: { contentType: 'HTML', content: args.bodyHtml },
      toRecipients: recipients(args.to),
      ccRecipients: args.cc && args.cc.length > 0 ? recipients(args.cc) : undefined,
      attachments: att.length > 0 ? att : undefined,
    },
    saveToSentItems: true,
  };
  const resp = await graphFetch('POST', url, payload);
  if (!resp.ok) throw new Error(`sendMailFrom: ${resp.status} ${await resp.text()}`);
}

/** Antwortet auf eine Nachricht (an den Original-Absender). */
export async function replyMail(args: {
  mailbox: string;
  messageId: string;
  bodyHtml: string;
  to?: string[];
  cc?: string[];
  attachments?: Array<{ name: string; contentType: string; bytes: Uint8Array }>;
}): Promise<void> {
  const url = `${GRAPH}/users/${encodeURIComponent(args.mailbox)}/messages/${encodeURIComponent(args.messageId)}/reply`;
  const recipients = (xs: string[]): MailRecipient[] =>
    xs.map((a) => ({ emailAddress: { address: a } }));
  const att: MailAttachment[] = (args.attachments ?? []).map((a) => ({
    '@odata.type': '#microsoft.graph.fileAttachment',
    name: a.name,
    contentType: a.contentType,
    contentBytes: bytesToBase64(a.bytes),
  }));
  const payload: Record<string, unknown> = {
    message: {
      body: { contentType: 'HTML', content: args.bodyHtml },
      toRecipients: args.to && args.to.length > 0 ? recipients(args.to) : undefined,
      ccRecipients: args.cc && args.cc.length > 0 ? recipients(args.cc) : undefined,
      attachments: att.length > 0 ? att : undefined,
    },
  };
  const resp = await graphFetch('POST', url, payload);
  if (!resp.ok) throw new Error(`replyMail: ${resp.status} ${await resp.text()}`);
}

/** Leitet eine Nachricht weiter. */
export async function forwardMail(args: {
  mailbox: string;
  messageId: string;
  to: string[];
  cc?: string[];
  comment: string;
}): Promise<void> {
  const url = `${GRAPH}/users/${encodeURIComponent(args.mailbox)}/messages/${encodeURIComponent(args.messageId)}/forward`;
  const recipients = (xs: string[]): MailRecipient[] =>
    xs.map((a) => ({ emailAddress: { address: a } }));
  const payload = {
    toRecipients: recipients(args.to),
    ccRecipients: args.cc && args.cc.length > 0 ? recipients(args.cc) : undefined,
    comment: args.comment,
  };
  const resp = await graphFetch('POST', url, payload);
  if (!resp.ok) throw new Error(`forwardMail: ${resp.status} ${await resp.text()}`);
}

function bytesToBase64(bytes: Uint8Array): string {
  // Server-Node hat Buffer
  if (typeof Buffer !== 'undefined') return Buffer.from(bytes).toString('base64');
  // Browser-Fallback (eigentlich nur server, aber sicher ist sicher)
  let bin = '';
  for (let i = 0; i < bytes.length; i += 1) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
}

// ============================================================
// Versand über Entwurf → Anhänge → Senden (große Anhänge)
// ------------------------------------------------------------
// sendMail/reply nehmen Anhänge nur eingebettet in EINEM Aufruf an —
// Graph lehnt das ab ca. 3–4 MB ab. Deshalb:
//   1. Entwurf anlegen (neu: POST /messages, Antwort: createReply →
//      gleicher Thread), mit Versand-ID als Extended Property
//   2. Anhang < 3 MB: direkt an den Entwurf; ≥ 3 MB: Upload-Session am
//      Entwurf, Teilstücke ≤ 3,75 MiB (Vielfaches von 320 KiB)
//   3. Entwurf senden → landet im Gesendet-Ordner
// Fehler vor dem Senden: Entwurf wird gelöscht, nichts geht raus.
// Gleiche Versand-ID erneut: liegt die Mail schon im Gesendet-Ordner,
// wird nicht noch einmal gesendet.
// Benötigt Mail.ReadWrite + Mail.Send (Anwendungsberechtigung) für das
// Absende-Postfach. Ist das Anlegen eines Entwurfs nicht erlaubt (403/404)
// und die Mail klein genug, wird wie bisher in einem Aufruf gesendet.
// ============================================================

/** Anhänge kleiner als das gehen direkt an den Entwurf (Graph-Grenze 3 MB). */
export const ANHANG_DIREKT_MAX = 3 * 1024 * 1024;
/** Teilstück für Upload-Sessions: Vielfaches von 320 KiB, unter 4 MB. */
export const ANHANG_TEILSTUECK = 12 * 320 * 1024;
/** Extended Property „Maja-Versand-ID" (eigene GUID, Namensraum der App). */
export const VERSAND_PROPERTY = 'String {6b1e4a52-9c3d-4f7a-8e21-5d0c7a9b3f11} Name MajaVersandId';

export interface VersandAnhang { name: string; contentType: string; bytes: Uint8Array }

export class VersandFehler extends Error {
  readonly schritt: 'entwurf' | 'anhang' | 'senden';
  readonly status?: number;
  constructor(message: string, schritt: 'entwurf' | 'anhang' | 'senden', status?: number) {
    super(message);
    this.schritt = schritt;
    this.status = status;
  }
}

function empfaengerAufbereiten(upn: string, to: string[], cc?: string[], bcc?: string[]) {
  // Wie sendMail: Absender selbst in to/cc → in bcc (sonst landet die Mail
  // bei manchen Outlook-Setups nur im Gesendet-Ordner).
  const upnNorm = upn.trim().toLowerCase();
  const toClean = to.filter((a) => a.trim().toLowerCase() !== upnNorm);
  const ccClean = (cc ?? []).filter((a) => a.trim().toLowerCase() !== upnNorm);
  const bccExtra = to.some((a) => a.trim().toLowerCase() === upnNorm) || (cc ?? []).some((a) => a.trim().toLowerCase() === upnNorm) ? [upn] : [];
  const finalTo = toClean.length > 0 ? toClean : (bccExtra.length > 0 ? [upn] : to);
  const r = (xs: string[]): MailRecipient[] => xs.map((a) => ({ emailAddress: { address: a } }));
  return {
    toRecipients: r(finalTo),
    ccRecipients: ccClean.length > 0 ? r(ccClean) : undefined,
    bccRecipients: [...(bcc ?? []), ...bccExtra].length > 0 ? r([...(bcc ?? []), ...bccExtra]) : undefined,
  };
}

async function nachrichtenMitVersandId(mailbox: string, ordner: 'sentitems' | 'drafts', versandId: string): Promise<string[]> {
  const filter = `singleValueExtendedProperties/Any(ep: ep/id eq '${VERSAND_PROPERTY}' and ep/value eq '${versandId.replace(/'/g, "''")}')`;
  const url = `${GRAPH}/users/${encodeURIComponent(mailbox)}/mailFolders('${ordner}')/messages?$filter=${encodeURIComponent(filter)}&$select=id&$top=5`;
  const resp = await graphFetch('GET', url);
  if (!resp.ok) return [];
  const j = (await resp.json()) as { value?: Array<{ id: string }> };
  return (j.value ?? []).map((m) => m.id);
}

/** Wurde eine Mail mit dieser Versand-ID schon gesendet? */
export async function versandBereitsGesendet(mailbox: string, versandId: string): Promise<boolean> {
  return (await nachrichtenMitVersandId(mailbox, 'sentitems', versandId)).length > 0;
}

async function entwurfLoeschen(mailbox: string, id: string): Promise<void> {
  try {
    await graphFetch('DELETE', `${GRAPH}/users/${encodeURIComponent(mailbox)}/messages/${encodeURIComponent(id)}`);
  } catch { /* Aufräumen ist best effort */ }
}

async function anhangHochladen(mailbox: string, draftId: string, a: VersandAnhang): Promise<void> {
  const basis = `${GRAPH}/users/${encodeURIComponent(mailbox)}/messages/${encodeURIComponent(draftId)}/attachments`;
  if (a.bytes.byteLength < ANHANG_DIREKT_MAX) {
    const resp = await graphFetch('POST', basis, {
      '@odata.type': '#microsoft.graph.fileAttachment', name: a.name, contentType: a.contentType, contentBytes: bytesToBase64(a.bytes),
    });
    if (!resp.ok) throw new VersandFehler(`Anhang „${a.name}": ${resp.status} ${(await resp.text()).slice(0, 200)}`, 'anhang', resp.status);
    return;
  }
  const sess = await graphFetch('POST', `${basis}/createUploadSession`, {
    AttachmentItem: { attachmentType: 'file', name: a.name, size: a.bytes.byteLength, contentType: a.contentType },
  });
  if (!sess.ok) throw new VersandFehler(`Upload-Session für „${a.name}": ${sess.status} ${(await sess.text()).slice(0, 200)}`, 'anhang', sess.status);
  const { uploadUrl } = (await sess.json()) as { uploadUrl: string };
  const total = a.bytes.byteLength;
  for (let start = 0; start < total; start += ANHANG_TEILSTUECK) {
    const ende = Math.min(start + ANHANG_TEILSTUECK, total);
    // Signierte URL: KEIN Authorization-Header.
    const resp = await fetch(uploadUrl, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/octet-stream', 'Content-Range': `bytes ${start}-${ende - 1}/${total}`, 'Content-Length': String(ende - start) },
      body: a.bytes.subarray(start, ende) as BodyInit,
    });
    if (!resp.ok) {
      throw new VersandFehler(`Upload von „${a.name}" abgebrochen bei ${Math.round(start / 1048576)} von ${Math.round(total / 1048576)} MB (${resp.status})`, 'anhang', resp.status);
    }
  }
}

/**
 * Zentraler Versand (neu oder Antwort). Gibt `bereitsGesendet` zurück,
 * wenn eine Mail mit derselben Versand-ID schon im Gesendet-Ordner liegt.
 */
export async function sendeMailUeberEntwurf(args: {
  mailbox: string;
  to: string[];
  cc?: string[];
  bcc?: string[];
  subject?: string;
  bodyHtml?: string;
  bodyText?: string;
  /** Antwort auf diese Nachricht (gleicher Thread); Empfänger optional. */
  antwortAuf?: string;
  attachments: VersandAnhang[];
  versandId?: string | null;
}): Promise<{ bereitsGesendet: boolean; weg: 'entwurf' | 'direkt' }> {
  const mb = args.mailbox;
  const userUrl = `${GRAPH}/users/${encodeURIComponent(mb)}`;
  if (args.versandId) {
    if (await versandBereitsGesendet(mb, args.versandId)) return { bereitsGesendet: true, weg: 'entwurf' };
    // Reste eines abgebrochenen Versuchs aufräumen.
    for (const id of await nachrichtenMitVersandId(mb, 'drafts', args.versandId)) await entwurfLoeschen(mb, id);
  }
  const body = args.bodyHtml ? { contentType: 'HTML', content: args.bodyHtml } : { contentType: 'Text', content: args.bodyText ?? '' };
  const props = args.versandId ? [{ id: VERSAND_PROPERTY, value: args.versandId }] : undefined;
  const gesamt = args.attachments.reduce((s, a) => s + a.bytes.byteLength, 0);

  // 1. Entwurf
  let draftId: string;
  if (args.antwortAuf) {
    const msg: Record<string, unknown> = { body, singleValueExtendedProperties: props };
    if (args.to.length > 0) msg.toRecipients = args.to.map((a) => ({ emailAddress: { address: a } }));
    if (args.cc && args.cc.length > 0) msg.ccRecipients = args.cc.map((a) => ({ emailAddress: { address: a } }));
    const resp = await graphFetch('POST', `${userUrl}/messages/${encodeURIComponent(args.antwortAuf)}/createReply`, { message: msg });
    if (!resp.ok) {
      if ((resp.status === 403 || resp.status === 404) && gesamt < ANHANG_DIREKT_MAX) {
        await replyMail({ mailbox: mb, messageId: args.antwortAuf, bodyHtml: args.bodyHtml ?? '', to: args.to, cc: args.cc, attachments: args.attachments });
        return { bereitsGesendet: false, weg: 'direkt' };
      }
      throw new VersandFehler(`Antwort-Entwurf: ${resp.status} ${(await resp.text()).slice(0, 200)}`, 'entwurf', resp.status);
    }
    draftId = ((await resp.json()) as { id: string }).id;
  } else {
    const resp = await graphFetch('POST', `${userUrl}/messages`, {
      subject: args.subject ?? '', body, from: { emailAddress: { address: mb } },
      ...empfaengerAufbereiten(mb, args.to, args.cc, args.bcc),
      singleValueExtendedProperties: props,
    });
    if (!resp.ok) {
      if ((resp.status === 403 || resp.status === 404) && gesamt < ANHANG_DIREKT_MAX) {
        await sendMail({ to: args.to, cc: args.cc, bcc: args.bcc, subject: args.subject ?? '', bodyText: args.bodyText ?? '', bodyHtml: args.bodyHtml, from: mb, attachments: args.attachments });
        return { bereitsGesendet: false, weg: 'direkt' };
      }
      throw new VersandFehler(`Entwurf: ${resp.status} ${(await resp.text()).slice(0, 200)}`, 'entwurf', resp.status);
    }
    draftId = ((await resp.json()) as { id: string }).id;
  }

  // 2. Anhänge — bei Fehler Entwurf weg, nichts gesendet
  try {
    for (const a of args.attachments) await anhangHochladen(mb, draftId, a);
  } catch (e) {
    await entwurfLoeschen(mb, draftId);
    throw e;
  }

  // 3. Senden
  const send = await graphFetch('POST', `${userUrl}/messages/${encodeURIComponent(draftId)}/send`);
  if (!send.ok) {
    const text = (await send.text()).slice(0, 300);
    // Zu groß fürs Postfach (Exchange: ErrorMessageSizeExceeded) → verständlich melden.
    if (/MessageSizeExceeded|ErrorMessageSizeExceeded|size/i.test(text)) {
      await entwurfLoeschen(mb, draftId);
      throw new VersandFehler(`Die Mail ist für das Postfach zu groß (${Math.round(gesamt / 1048576)} MB) — bitte auf mehrere Mails aufteilen.`, 'senden', send.status);
    }
    await entwurfLoeschen(mb, draftId);
    throw new VersandFehler(`Senden: ${send.status} ${text}`, 'senden', send.status);
  }
  console.info(`[graph.sendeMailUeberEntwurf] from=${mb} to=${args.to.join(',')} anhaenge=${args.attachments.length} bytes=${gesamt}${args.antwortAuf ? ' (Antwort)' : ''}`);
  return { bereitsGesendet: false, weg: 'entwurf' };
}
