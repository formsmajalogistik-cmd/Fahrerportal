// Client-Helper für den konsolidierten /api/emails-Endpunkt. Alle
// Aktionen routen via ?action=… auf dieselbe Vercel-Function (siehe
// Vercel-Hobby-Limit von 12 Functions).

import { getValidToken } from './supabase';
import { fetchWithRetry } from './fetchRetry';

export type FlagStatus = 'notFlagged' | 'flagged' | 'complete';

/** Zyklus für den Drei-Status-Klick: notFlagged → flagged → complete → … */
export const NEXT_FLAG_STATUS: Record<FlagStatus, FlagStatus> = {
  notFlagged: 'flagged',
  flagged: 'complete',
  complete: 'notFlagged',
};

export interface MailListItem {
  id: string;
  subject: string;
  from: { name: string | null; address: string | null };
  receivedDateTime: string;
  bodyPreview: string;
  hasAttachments: boolean;
  isRead: boolean;
  /** Legacy-Boolean (= flagStatus==='flagged'). */
  flagged: boolean;
  /** Drei-Status-Markierung (Outlook): 'notFlagged' | 'flagged' | 'complete'. */
  flagStatus: FlagStatus;
  /** Focused Inbox: 'focused' | 'other' | null. Wird im Frontend für
   *  die Relevant/Sonstige-Tabs ausgewertet (clientseitiges Filtern). */
  inferenceClassification: 'focused' | 'other' | null;
  /** Graph-Konversations-ID — gruppiert Antworten/Weiterleitungen zu
   *  einem Thread. null bei Konten/Items ohne Konversations-Daten. */
  conversationId: string | null;
}

export interface MailFolder {
  id: string;
  displayName: string;
  parentFolderId: string | null;
  totalItemCount: number;
  unreadItemCount: number;
  wellKnown: string | null;
}

export interface MailAttachmentMeta {
  id: string;
  name: string;
  contentType: string;
  size: number;
  /** Aufgabe 2 (additiv): Outlook-Flag — kein UI-Filter darauf, nur
   *  Hinweis für den Inline-Bild-Helper und den Belege-Import. */
  isInline?: boolean;
  /** Content-ID des Anhangs (für cid:-Referenzen im HTML-Body). */
  contentId?: string | null;
}

export interface MailDetail extends MailListItem {
  /** Stabile Kennung über Ordnerwechsel hinweg (fehlt bei älteren Servern). */
  internetMessageId?: string | null;
  to: Array<{ name: string | null; address: string | null }>;
  cc: Array<{ name: string | null; address: string | null }>;
  bodyHtml: string;
  bodyContentType: 'html' | 'text';
  attachments: MailAttachmentMeta[];
}

export class MailError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

async function authHeader(): Promise<Record<string, string>> {
  const token = await getValidToken();
  if (!token) throw new MailError(401, 'Sitzung abgelaufen — bitte neu anmelden.');
  return { Authorization: `Bearer ${token}` };
}

async function expectJson<T>(resp: Response): Promise<T> {
  if (!resp.ok) {
    let msg = `HTTP ${resp.status}`;
    try {
      const j = await resp.json() as { error?: string };
      if (j?.error) msg = j.error;
    } catch { /* nicht JSON */ }
    throw new MailError(resp.status, msg);
  }
  return resp.json() as Promise<T>;
}

async function postAction(action: string, payload: Record<string, unknown>, timeoutMs = 60_000): Promise<void> {
  const resp = await fetchWithRetry(`/api/emails?action=${encodeURIComponent(action)}`, {
    method: 'POST',
    headers: { ...(await authHeader()), 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    timeoutMs,
  });
  await expectJson(resp);
}

async function getAction<T>(action: string, params: URLSearchParams, timeoutMs = 25_000): Promise<T> {
  params.set('action', action);
  const resp = await fetchWithRetry(`/api/emails?${params.toString()}`, {
    headers: await authHeader(),
    timeoutMs,
  });
  return expectJson<T>(resp);
}

export async function listEmails(args: {
  mailbox: string;
  page?: number;
  pageSize?: number;
  search?: string;
  folder?: string;
}): Promise<{ value: MailListItem[]; totalCount?: number }> {
  const params = new URLSearchParams();
  params.set('mailbox', args.mailbox);
  if (args.page) params.set('page', String(args.page));
  if (args.pageSize) params.set('pageSize', String(args.pageSize));
  if (args.search) params.set('search', args.search);
  if (args.folder) params.set('folder', args.folder);
  return getAction('list', params);
}

/** Gesendete Mails (Betreff, Zeitpunkt, Empfänger, Anhang-Namen) seit
 *  einem Datum — nur lesen, für den Versandstatus-Probelauf. */
export async function listGesendeteMails(mailbox: string, seit: string): Promise<{
  value: Array<{ subject: string; sentDateTime: string; to: string[]; attachments: string[] }>;
  abgeschnitten: boolean;
}> {
  return getAction('gesendete-belege', new URLSearchParams({ mailbox, seit }), 180_000);
}

export async function listFolders(mailbox: string): Promise<MailFolder[]> {
  const j = await getAction<{ value: MailFolder[] }>('folders', new URLSearchParams({ mailbox }));
  return j.value;
}

/**
 * Alle Nachrichten einer Konversation — ORDNERÜBERGREIFEND (Posteingang
 * + Gesendete Elemente), chronologisch aufsteigend. Damit enthalten
 * Threads auch die eigenen gesendeten Antworten.
 */
export async function listConversation(
  mailbox: string, conversationId: string,
): Promise<MailListItem[]> {
  const j = await getAction<{ value: MailListItem[] }>(
    'conversation', new URLSearchParams({ mailbox, conversationId }),
  );
  return j.value ?? [];
}

export async function moveEmail(args: {
  mailbox: string; messageId: string; destinationId: string;
}): Promise<void> {
  await postAction('move', args, 25_000);
}

export async function deleteEmail(args: {
  mailbox: string; messageId: string;
}): Promise<void> {
  await postAction('delete', args, 25_000);
}

/** Drei-Status-Markierung setzen (notFlagged / flagged / complete). */
export async function setFlagStatus(args: {
  mailbox: string; messageId: string; flagStatus: FlagStatus;
}): Promise<void> {
  await postAction('flag', args, 25_000);
}

export async function markEmailRead(args: {
  mailbox: string; messageId: string; isRead: boolean;
}): Promise<void> {
  await postAction('markRead', args, 25_000);
}

export async function getEmail(mailbox: string, id: string): Promise<MailDetail> {
  return getAction('message', new URLSearchParams({ mailbox, id }));
}

/**
 * Lädt einen Anhang als Blob — die Bytes werden nicht über das DOM
 * adressiert, sondern intern als blob-URL erzeugt; der Bearer-Token
 * bleibt im Authorization-Header (nicht in der URL).
 */
/**
 * Aufgabe 2 (additiv): liefert einen Anhang als base64-String + MIME-
 * Type. Wird vom Inline-Bild-Helper und vom Belege-Import benutzt.
 * Der reguläre `fetchAttachmentBlob` bleibt unangetastet.
 */
export async function fetchAttachmentBase64(args: {
  mailbox: string; messageId: string; attachmentId: string;
}): Promise<{ contentType: string; contentBytes: string; contentId?: string | null }> {
  const params = new URLSearchParams({
    action: 'inline-bytes',
    mailbox: args.mailbox,
    messageId: args.messageId,
    attachmentId: args.attachmentId,
  });
  const resp = await fetchWithRetry(`/api/emails?${params.toString()}`, {
    headers: await authHeader(),
    timeoutMs: 40_000,
  });
  if (!resp.ok) {
    throw new MailError(resp.status, `HTTP ${resp.status}`);
  }
  return await resp.json() as { contentType: string; contentBytes: string; contentId?: string | null };
}

export async function fetchAttachmentBlob(args: {
  mailbox: string; messageId: string; attachmentId: string;
  disposition?: 'inline' | 'attachment';
}): Promise<Blob> {
  const params = new URLSearchParams({
    action: 'attachment',
    mailbox: args.mailbox,
    messageId: args.messageId,
    attachmentId: args.attachmentId,
  });
  if (args.disposition) params.set('disposition', args.disposition);
  const resp = await fetchWithRetry(`/api/emails?${params.toString()}`, {
    headers: await authHeader(),
    timeoutMs: 40_000,
  });
  if (!resp.ok) {
    throw new MailError(resp.status, `HTTP ${resp.status}`);
  }
  return resp.blob();
}

/** Anhang einer verschobenen Mail über die internetMessageId wiederfinden (null = nicht mehr da). */
export async function findeVerschobenenAnhang(args: {
  mailbox: string; internetMessageId: string; name: string; size?: number | null;
}): Promise<{ messageId: string; attachmentId: string } | null> {
  const params = new URLSearchParams({ action: 'anhang-finden', mailbox: args.mailbox, internetMessageId: args.internetMessageId, name: args.name });
  if (args.size) params.set('size', String(args.size));
  const resp = await fetchWithRetry(`/api/emails?${params.toString()}`, { headers: await authHeader(), timeoutMs: 30_000 });
  if (resp.status === 404) return null;
  if (!resp.ok) throw new MailError(resp.status, `HTTP ${resp.status}`);
  return (await resp.json()) as { messageId: string; attachmentId: string };
}

export interface OutboundAttachment {
  name: string;
  contentType: string;
  content_base64: string;
}

export async function sendEmailFrom(args: {
  mailbox: string;
  to: string[];
  cc?: string[];
  subject: string;
  bodyHtml: string;
  attachments?: OutboundAttachment[];
  /** Anhänge, die schon in OneDrive liegen (nur der Pfad geht mit). */
  attachments_onedrive?: Array<{ name: string; contentType: string; onedrive_path: string }>;
}): Promise<{ mails: number }> {
  // Großer Versand (lib/mailVersand): eigene Dateien ab ~2 MB per Upload,
  // ab der Hinweis-Schwelle Rückfrage (trotzdem / verkleinern / aufteilen).
  const { anhaengeVorbereiten } = await import('./onedrive');
  const { neueVersandId, teilBetreff, versandStatus } = await import('./mailVersand');
  const versandId = neueVersandId();
  const gruppen = await anhaengeVorbereiten({
    onedrive: args.attachments_onedrive ?? [], eingebettet: args.attachments ?? [], versandId, aufteilenErlaubt: true,
  });
  try {
    for (const [i, g] of gruppen.entries()) {
      versandStatus(gruppen.length > 1 ? `Mail ${i + 1} von ${gruppen.length} wird gesendet …` : null);
      await postAction('send', {
        ...args,
        subject: teilBetreff(args.subject, i + 1, gruppen.length),
        attachments: g.eingebettet, attachments_onedrive: g.onedrive,
        versand_id: gruppen.length > 1 ? `${versandId}-t${i + 1}` : versandId,
      }, 290_000);
    }
  } finally {
    versandStatus(null);
  }
  return { mails: gruppen.length };
}

export async function replyToEmail(args: {
  mailbox: string;
  messageId: string;
  bodyHtml: string;
  to?: string[];
  cc?: string[];
  attachments?: OutboundAttachment[];
  attachments_onedrive?: Array<{ name: string; contentType: string; onedrive_path: string }>;
}): Promise<void> {
  // Antwort bleibt EINE Mail im selben Thread (kein Aufteilen).
  const { anhaengeVorbereiten } = await import('./onedrive');
  const { neueVersandId } = await import('./mailVersand');
  const versandId = neueVersandId();
  const [g] = await anhaengeVorbereiten({
    onedrive: args.attachments_onedrive ?? [], eingebettet: args.attachments ?? [], versandId, aufteilenErlaubt: false,
  });
  await postAction('reply', { ...args, attachments: g.eingebettet, attachments_onedrive: g.onedrive, versand_id: versandId }, 290_000);
}

/** Liest einen File-Blob in OutboundAttachment um. */
export async function fileToOutboundAttachment(file: File): Promise<OutboundAttachment> {
  const buf = await file.arrayBuffer();
  const bytes = new Uint8Array(buf);
  let bin = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, Math.min(i + chunk, bytes.length)));
  }
  return {
    name: file.name,
    contentType: file.type || 'application/octet-stream',
    content_base64: btoa(bin),
  };
}

/**
 * Formatiert ein ISO-Datum als deutsche relative oder absolute
 * Zeitangabe. < 1 Std → "vor X Min.", < 24 h → "vor X Std.",
 * heute → "Heute HH:MM", sonst "dd.mm.yyyy HH:MM".
 */
export function formatMailDate(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const now = new Date();
  const diff = now.getTime() - d.getTime();
  const min = Math.floor(diff / 60_000);
  if (min < 1) return 'gerade eben';
  if (min < 60) return `vor ${min} Min.`;
  const hours = Math.floor(min / 60);
  if (hours < 24 && d.getDate() === now.getDate()) {
    const hh = String(d.getHours()).padStart(2, '0');
    const mm = String(d.getMinutes()).padStart(2, '0');
    return `Heute ${hh}:${mm}`;
  }
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yyyy = d.getFullYear();
  const hh = String(d.getHours()).padStart(2, '0');
  const min2 = String(d.getMinutes()).padStart(2, '0');
  return `${dd}.${mm}.${yyyy} ${hh}:${min2}`;
}

/** Formatiert Byte-Größen knapp ("23 KB", "1,2 MB"). */
export function formatBytes(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  let v = n;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) { v /= 1024; i += 1; }
  const decimals = v < 10 && i > 0 ? 1 : 0;
  return `${v.toFixed(decimals).replace('.', ',')} ${units[i]}`;
}
