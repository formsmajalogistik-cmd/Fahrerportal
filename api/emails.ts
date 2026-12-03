// Konsolidierter E-Mail-Endpoint — alle Postfach-Operationen laufen
// hier durch (Aufgabe: Vercel-Hobby-Limit von 12 Functions).
//
// Routing über ?action=<name>:
//
//   list         GET   ?action=list&mailbox=&page=&pageSize=&search=&folder=
//   folders      GET   ?action=folders&mailbox=
//   message      GET   ?action=message&mailbox=&id=
//   attachment   GET   ?action=attachment&mailbox=&messageId=&attachmentId=&disposition=
//   send         POST  ?action=send       body: { mailbox, to[], cc?, subject, bodyHtml, attachments? }
//   reply        POST  ?action=reply      body: { mailbox, messageId, bodyHtml, to?, cc?, attachments? }
//   forward      POST  ?action=forward    body: { mailbox, messageId, to[], cc?, comment }
//   move         POST  ?action=move       body: { mailbox, messageId, destinationId }
//   flag         POST  ?action=flag       body: { mailbox, messageId, flagged }
//   delete       POST  ?action=delete     body: { mailbox, messageId }
//   markRead     POST  ?action=markRead   body: { mailbox, messageId, isRead }
//   eingang-send POST  ?action=eingang-send body: { to[], cc?, subject, body, attachments?[{ name, contentType, onedrive_path, temp? }], manualAttachments?[{ name, contentType, content_base64 }], versand_id? }
//   anhang-groessen POST ?action=anhang-groessen body: { paths[] } → { groessen: { [path]: bytes|null } }
//   anhang-finden   GET  ?action=anhang-finden&mailbox&internetMessageId&name[&size] → { messageId, attachmentId }
//                   (Beleg einer verschobenen Mail wiederfinden; 404 = nicht mehr da)
//
// Versand (send, reply, eingang-send) läuft über Entwurf → Anhänge →
// Senden (server-lib/graph sendeMailUeberEntwurf): Anhänge ≥ 3 MB per
// Upload-Session, keine Größengrenze außer der des Postfachs. Anhänge, die
// schon in OneDrive liegen, schickt der Browser nur als Pfad; eigene Dateien
// lädt er vorher in Teilstücken nach Maja-Logistik/_Versand/ (temp: true —
// nach erfolgreichem Versand gelöscht). versand_id verhindert Doppelversand.
//
// Alle Aktionen prüfen Admin-Auth + Mailbox-Whitelist (sofern Mailbox-Argument).
// eingang-send nutzt das im env hinterlegte ONEDRIVE_USER_EMAIL und lädt
// die Anhänge aus OneDrive.

import { getAuthedUser, HttpError } from '../server-lib/auth.js';
import { contentDisposition, istUnsichererPfad } from '../server-lib/paths.js';
import { assertMailboxAllowed } from '../server-lib/mailboxAuth.js';
import { assertCanAccessPdfPath } from '../server-lib/formularAuth.js';
import { buildTourAenderungMail } from '../server-lib/tourAenderungMail.js';
import { parseVersandBeleg, versandProtokollieren } from '../server-lib/belegVersand.js';
import {
  deleteFile, downloadFile, forwardMail, getAttachmentBase64, getAttachmentBytes, getItemMeta, getMessage,
  listConversationMessages, listFolders, listGesendeteMails, listMessages, moveMessage, patchMessage,
  sendeMailUeberEntwurf, sendMail, VersandFehler, findeAnhang,
} from '../server-lib/graph.js';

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
  return typeof v === 'string' ? v : null;
}
function asStringArray(v: unknown): string[] {
  if (!Array.isArray(v)) return [];
  return v.filter((x): x is string => typeof x === 'string' && x.trim() !== '');
}

interface AttachIn { name: string; contentType: string; content_base64: string }
function decodeAttachments(v: unknown): Array<{ name: string; contentType: string; bytes: Uint8Array }> {
  if (!Array.isArray(v)) return [];
  const out: Array<{ name: string; contentType: string; bytes: Uint8Array }> = [];
  for (const raw of v as Partial<AttachIn>[]) {
    const name = typeof raw.name === 'string' ? raw.name : null;
    const ctype = typeof raw.contentType === 'string' ? raw.contentType : 'application/octet-stream';
    const b64 = typeof raw.content_base64 === 'string' ? raw.content_base64 : null;
    if (!name || !b64) continue;
    const bytes = typeof Buffer !== 'undefined'
      ? new Uint8Array(Buffer.from(b64, 'base64'))
      : Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    out.push({ name, contentType: ctype, bytes });
  }
  return out;
}

/** Ordner für vom Browser hochgeladene Versand-Anhänge (nach dem Versand gelöscht). */
const VERSAND_TEMP = 'Maja-Logistik/_Versand/';
function versandIdAus(v: unknown): string | null {
  return typeof v === 'string' && /^[A-Za-z0-9-]{8,64}$/.test(v) ? v : null;
}
interface OnedriveAnhang { name: string; contentType: string; path: string; temp: boolean }
function onedriveAnhaengeAus(v: unknown): OnedriveAnhang[] {
  if (!Array.isArray(v)) return [];
  type Raw = { name?: unknown; contentType?: unknown; onedrive_path?: unknown; temp?: unknown };
  return (v as Raw[])
    .filter((a) => typeof a.onedrive_path === 'string' && a.onedrive_path.trim() !== ''
      // Segmentweise Traversal-Prüfung (siehe server-lib/paths) — vorher
      // fiel ein Anhang mit „…" im Kennzeichen hier STILL weg.
      && !istUnsichererPfad(a.onedrive_path))
    .map((a) => {
      const path = a.onedrive_path as string;
      return {
        path,
        name: typeof a.name === 'string' ? a.name : path.split('/').pop() ?? 'anhang',
        contentType: typeof a.contentType === 'string' ? a.contentType : 'application/octet-stream',
        temp: a.temp === true && path.startsWith(VERSAND_TEMP),
      };
    });
}
async function tempAnhaengeLoeschen(list: OnedriveAnhang[]): Promise<void> {
  for (const a of list.filter((x) => x.temp)) {
    try { await deleteFile(a.path); } catch (e) { console.warn('[/api/emails] Temp-Anhang nicht gelöscht', a.path, e instanceof Error ? e.message : e); }
  }
}
function versandFehlerText(err: unknown): string {
  if (err instanceof VersandFehler) {
    if (err.schritt === 'anhang') return `Anhang konnte nicht hochgeladen werden — es wurde nichts gesendet. Bitte erneut versuchen. (${err.message})`;
    if (err.schritt === 'entwurf') return `Mail konnte nicht vorbereitet werden — es wurde nichts gesendet. (${err.message})`;
    return err.message;
  }
  return err instanceof Error ? err.message : String(err);
}

async function downloadWithRetry(path: string, attempts: number): Promise<Uint8Array | null> {
  for (let i = 0; i < attempts; i += 1) {
    try {
      const { bytes } = await downloadFile(path);
      if (i > 0) console.info(`[/api/emails:eingang-send] Anhang nach ${i + 1}. Versuch geladen: ${path}`);
      return bytes;
    } catch (err) {
      const isLast = i === attempts - 1;
      console.warn(
        `[/api/emails:eingang-send] Anhang Versuch ${i + 1}/${attempts} fehlgeschlagen (${path}):`,
        err instanceof Error ? err.message : err,
      );
      if (isLast) return null;
      await new Promise((r) => setTimeout(r, 1000 * 2 ** i));
    }
  }
  return null;
}

async function onedriveLaden(list: OnedriveAnhang[]): Promise<{ attachments: Array<{ name: string; contentType: string; bytes: Uint8Array }>; failed: string[] }> {
  const attachments: Array<{ name: string; contentType: string; bytes: Uint8Array }> = [];
  const failed: string[] = [];
  for (const a of list) {
    const bytes = await downloadWithRetry(a.path, 3);
    if (!bytes) { failed.push(a.name); continue; }
    attachments.push({ name: a.name, contentType: a.contentType, bytes });
  }
  return { attachments, failed };
}

export default async function handler(req: Req, res: Res) {
  try {
    const auth = asString(req.headers?.authorization as string | undefined);
    const user = await getAuthedUser(auth);
    const token = (auth ?? '').replace(/^bearer\s+/i, '');

    const action = qString(req.query?.action)
      ?? (typeof (req.body as Record<string, unknown> | null)?.action === 'string'
            ? ((req.body as Record<string, unknown>).action as string)
            : '');

    // Posteingang-/Mailbox-Aktionen sind Admin-only. Einzige Ausnahme:
    // eingang-send — die automatischen Mails nach Formular-Einreichung
    // (Bestätigung/Schieberegler) laufen mit dem JWT des einreichenden
    // FAHRERS. Für Nicht-Admins gelten dort strengere Checks (siehe
    // eingang-send: formular_id-Pflicht + Pfad-Autorisierung, keine
    // manuellen base64-Anhänge). Test-/Auftraggeber-Profile senden nie.
    const isEingangSend = req.method === 'POST' && action === 'eingang-send';
    // Zweite Ausnahme: tour-aenderung-melden. Der Auftraggeber löst nur
    // aus, Empfänger/Betreff/Inhalt baut der Server aus der DB — und
    // erst, nachdem er geprüft hat, dass die Tour ihm gehört. Es geht
    // kein clientseitiger Inhalt und kein freier Empfänger raus.
    const isTourAenderung = req.method === 'POST' && action === 'tour-aenderung-melden';
    const allowed = user.role === 'admin'
      || (isEingangSend && user.role === 'fahrer')
      || (isTourAenderung && user.role === 'auftraggeber');
    if (!allowed) throw new HttpError(403, 'Keine Berechtigung für diese Aktion');
    const body = (req.body && typeof req.body === 'object')
      ? req.body as Record<string, unknown>
      : {};

    // ---- GET ---------------------------------------------------------
    if (req.method === 'GET') {
      if (action === 'list' || action === '') {
        const mailbox = qString(req.query?.mailbox);
        if (!mailbox) throw new HttpError(400, 'mailbox-Query fehlt');
        await assertMailboxAllowed(token, mailbox);
        const page = Number(qString(req.query?.page) ?? '1') || 1;
        const pageSize = Number(qString(req.query?.pageSize) ?? '20') || 20;
        const search = qString(req.query?.search);
        const folder = qString(req.query?.folder) ?? 'inbox';
        const result = await listMessages({ mailbox, folder, page, pageSize, search });
        res.status(200).json(result);
        return;
      }
      if (action === 'gesendete-belege') {
        // Probelauf Versandstatus: nur lesen, nur Admin (s.o.), nur
        // freigegebene Postfächer.
        const mailbox = qString(req.query?.mailbox);
        const seit = qString(req.query?.seit);
        if (!mailbox || !seit || !/^\d{4}-\d{2}-\d{2}$/.test(seit)) {
          throw new HttpError(400, 'mailbox und seit (YYYY-MM-DD) sind Pflicht');
        }
        await assertMailboxAllowed(token, mailbox);
        const result = await listGesendeteMails({ mailbox, seit });
        res.status(200).json(result);
        return;
      }
      if (action === 'folders') {
        const mailbox = qString(req.query?.mailbox);
        if (!mailbox) throw new HttpError(400, 'mailbox-Query fehlt');
        await assertMailboxAllowed(token, mailbox);
        const folders = await listFolders(mailbox);
        res.status(200).json({ value: folders });
        return;
      }
      if (action === 'conversation') {
        // Alle Nachrichten einer Konversation — ordnerübergreifend
        // (inkl. Gesendete Elemente), für die Thread-Ansicht.
        const mailbox = qString(req.query?.mailbox);
        const conversationId = qString(req.query?.conversationId);
        if (!mailbox || !conversationId) {
          throw new HttpError(400, 'mailbox und conversationId sind Pflicht');
        }
        await assertMailboxAllowed(token, mailbox);
        const value = await listConversationMessages({ mailbox, conversationId });
        res.status(200).json({ value });
        return;
      }
      if (action === 'message') {
        const mailbox = qString(req.query?.mailbox);
        const id = qString(req.query?.id);
        if (!mailbox || !id) throw new HttpError(400, 'mailbox und id sind Pflicht');
        await assertMailboxAllowed(token, mailbox);
        const msg = await getMessage({ mailbox, messageId: id });
        res.status(200).json(msg);
        return;
      }
      if (action === 'attachment') {
        const mailbox = qString(req.query?.mailbox);
        const messageId = qString(req.query?.messageId);
        const attachmentId = qString(req.query?.attachmentId);
        const disposition = qString(req.query?.disposition) === 'inline' ? 'inline' : 'attachment';
        if (!mailbox || !messageId || !attachmentId) {
          throw new HttpError(400, 'mailbox, messageId und attachmentId sind Pflicht');
        }
        await assertMailboxAllowed(token, mailbox);
        const { name, contentType, bytes } = await getAttachmentBytes({ mailbox, messageId, attachmentId });
        res.setHeader('Content-Type', contentType);
        res.setHeader('Content-Length', String(bytes.byteLength));
        res.setHeader('Content-Disposition', contentDisposition(disposition, name));
        if (res.send) res.send(Buffer.from(bytes));
        else res.end(Buffer.from(bytes));
        return;
      }
      if (action === 'anhang-finden') {
        const mailbox = qString(req.query?.mailbox);
        const internetMessageId = qString(req.query?.internetMessageId);
        const name = qString(req.query?.name);
        const sizeRaw = qString(req.query?.size);
        if (!mailbox || !internetMessageId || !name) throw new HttpError(400, 'mailbox, internetMessageId und name sind Pflicht');
        await assertMailboxAllowed(token, mailbox);
        const treffer = await findeAnhang({ mailbox, internetMessageId, name, size: sizeRaw ? Number(sizeRaw) : null });
        if (!treffer) throw new HttpError(404, 'Mail oder Anhang nicht mehr im Postfach gefunden');
        res.status(200).json(treffer);
        return;
      }
      // ---- inline-bytes (Aufgabe 2 — Inline-Bilder) -------------------
      // Additive Action: liefert einen Anhang als { contentBytes (base64),
      // contentType } statt binär. Wird vom Inline-Bild-Helper UND vom
      // Belege-Import benutzt. Die klassische `attachment`-Action darüber
      // ist UNVERÄNDERT.
      if (action === 'inline-bytes') {
        const mailbox = qString(req.query?.mailbox);
        const messageId = qString(req.query?.messageId);
        const attachmentId = qString(req.query?.attachmentId);
        if (!mailbox || !messageId || !attachmentId) {
          throw new HttpError(400, 'mailbox, messageId und attachmentId sind Pflicht');
        }
        await assertMailboxAllowed(token, mailbox);
        const { contentType, contentBytes, contentId } = await getAttachmentBase64({ mailbox, messageId, attachmentId });
        res.status(200).json({ contentType, contentBytes, contentId });
        return;
      }
      throw new HttpError(400, `Unbekannte GET-Action: ${action}`);
    }

    // ---- POST -------------------------------------------------------
    if (req.method !== 'POST') {
      res.status(405).json({ error: 'Method Not Allowed' });
      return;
    }

    if (action === 'send') {
      const mailbox = asString(body.mailbox);
      if (!mailbox) throw new HttpError(400, 'mailbox fehlt');
      await assertMailboxAllowed(token, mailbox);
      const to = asStringArray(body.to);
      if (to.length === 0) throw new HttpError(400, 'Mindestens ein Empfänger ist erforderlich');
      const cc = asStringArray(body.cc);
      const subject = asString(body.subject) ?? '';
      const bodyHtml = asString(body.bodyHtml) ?? '';
      const od = onedriveAnhaengeAus(body.attachments_onedrive);
      const geladen = await onedriveLaden(od);
      const r = await sendeMailUeberEntwurf({
        mailbox, to, cc: cc.length > 0 ? cc : undefined, subject, bodyHtml,
        attachments: [...decodeAttachments(body.attachments), ...geladen.attachments],
        versandId: versandIdAus(body.versand_id),
      }).catch((e) => { throw new HttpError(e instanceof VersandFehler && e.status === 413 ? 413 : 502, versandFehlerText(e)); });
      await tempAnhaengeLoeschen(od);
      res.status(200).json({ ok: true, bereits_gesendet: r.bereitsGesendet, missing: geladen.failed });
      return;
    }

    if (action === 'reply') {
      const mailbox = asString(body.mailbox);
      const messageId = asString(body.messageId);
      if (!mailbox || !messageId) throw new HttpError(400, 'mailbox und messageId sind Pflicht');
      await assertMailboxAllowed(token, mailbox);
      const bodyHtml = asString(body.bodyHtml) ?? '';
      const to = asStringArray(body.to);
      const cc = asStringArray(body.cc);
      const od = onedriveAnhaengeAus(body.attachments_onedrive);
      const geladen = await onedriveLaden(od);
      const r = await sendeMailUeberEntwurf({
        mailbox, antwortAuf: messageId, bodyHtml, to,
        cc: cc.length > 0 ? cc : undefined,
        attachments: [...decodeAttachments(body.attachments), ...geladen.attachments],
        versandId: versandIdAus(body.versand_id),
      }).catch((e) => { throw new HttpError(502, versandFehlerText(e)); });
      await tempAnhaengeLoeschen(od);
      res.status(200).json({ ok: true, bereits_gesendet: r.bereitsGesendet, missing: geladen.failed });
      return;
    }

    if (action === 'anhang-groessen') {
      // Größen von OneDrive-Anhängen vor dem Versand (Gesamtgröße/Hinweis).
      const paths = asStringArray(body.paths).filter((p) => !istUnsichererPfad(p)).slice(0, 100);
      const groessen: Record<string, number | null> = {};
      for (const p of paths) {
        try { groessen[p] = (await getItemMeta(p))?.size ?? null; } catch { groessen[p] = null; }
      }
      res.status(200).json({ groessen });
      return;
    }

    if (action === 'forward') {
      const mailbox = asString(body.mailbox);
      const messageId = asString(body.messageId);
      if (!mailbox || !messageId) throw new HttpError(400, 'mailbox und messageId sind Pflicht');
      await assertMailboxAllowed(token, mailbox);
      const to = asStringArray(body.to);
      if (to.length === 0) throw new HttpError(400, 'forward braucht mindestens einen Empfänger');
      const cc = asStringArray(body.cc);
      const comment = asString(body.comment) ?? '';
      await forwardMail({
        mailbox, messageId, to,
        cc: cc.length > 0 ? cc : undefined,
        comment,
      });
      res.status(200).json({ ok: true });
      return;
    }

    if (action === 'move' || action === 'delete') {
      const mailbox = asString(body.mailbox);
      const messageId = asString(body.messageId);
      if (!mailbox || !messageId) throw new HttpError(400, 'mailbox und messageId sind Pflicht');
      await assertMailboxAllowed(token, mailbox);
      const destinationId = action === 'delete'
        ? 'deleteditems'
        : asString(body.destinationId);
      if (!destinationId) throw new HttpError(400, 'destinationId fehlt');
      await moveMessage({ mailbox, messageId, destinationId });
      res.status(200).json({ ok: true });
      return;
    }

    if (action === 'flag') {
      const mailbox = asString(body.mailbox);
      const messageId = asString(body.messageId);
      if (!mailbox || !messageId) throw new HttpError(400, 'mailbox und messageId sind Pflicht');
      await assertMailboxAllowed(token, mailbox);
      // Drei-Status-Markierung: bevorzugt flagStatus; Legacy-Fallback auf
      // den flagged-Boolean.
      const fs = asString(body.flagStatus);
      if (fs === 'notFlagged' || fs === 'flagged' || fs === 'complete') {
        await patchMessage({ mailbox, messageId, flagStatus: fs });
      } else {
        await patchMessage({ mailbox, messageId, flagged: body.flagged === true });
      }
      res.status(200).json({ ok: true });
      return;
    }

    if (action === 'markRead') {
      const mailbox = asString(body.mailbox);
      const messageId = asString(body.messageId);
      if (!mailbox || !messageId) throw new HttpError(400, 'mailbox und messageId sind Pflicht');
      await assertMailboxAllowed(token, mailbox);
      await patchMessage({ mailbox, messageId, isRead: body.isRead === true });
      res.status(200).json({ ok: true });
      return;
    }

    if (action === 'tour-aenderung-melden') {
      const tourId = asString(body.tour_id);
      if (!tourId) throw new HttpError(400, 'tour_id fehlt');
      const mail = await buildTourAenderungMail({
        userId: user.id, role: user.role, tourId,
      });
      if (!mail) {
        // Nichts zu melden (Tour unbestätigt oder keine offenen
        // Änderungen) — kein Fehler, damit das Speichern nicht scheitert.
        res.status(200).json({ sent: false });
        return;
      }
      // Kein assertMailboxAllowed: die Adresse ist nicht vom Client
      // gesetzt, sondern kommt aus demselben app_settings-Eintrag
      // (mail_inbox_1), aus dem auch die Whitelist gebaut wird. Der
      // Whitelist-Check würde hier zudem scheitern, weil er mit dem JWT
      // des Aufrufers liest — und Auftraggeber sehen app_settings nicht.
      await sendMail({
        to: mail.to,
        subject: mail.subject,
        bodyText: '',
        bodyHtml: mail.bodyHtml,
        from: mail.from,
      });
      res.status(200).json({ sent: true });
      return;
    }

    if (action === 'eingang-send') {
      // Legacy-Pfad: Eingangs-PDFs aus OneDrive anhängen.
      // Default-Postfach ist ONEDRIVE_USER_EMAIL; per `from` lässt sich
      // ein anderes Postfach wählen (z. B. info@ für Rechnungs-Mails).
      // Whitelist-Check, wenn `from` gesetzt wurde — sonst nutzt sendMail
      // den serverseitig fest hinterlegten Default.
      const to = asStringArray(body.to);
      if (to.length === 0) throw new HttpError(400, 'Mindestens ein Empfänger nötig');
      const cc = asStringArray(body.cc);
      const subject = asString(body.subject);
      if (!subject) throw new HttpError(400, 'Betreff fehlt');
      const fromMailbox = asString(body.from);
      if (fromMailbox) await assertMailboxAllowed(token, fromMailbox);
      // Rechnung/Gutschrift: Versand nach der Graph-Antwort protokollieren
      // (Migration 111) — Erfolg erst bei bestätigtem Versand, sonst Fehler.
      const versandBeleg = user.role === 'admin' ? parseVersandBeleg(body.versand_beleg) : null;
      const versandDaten = {
        empfaenger: to, cc, betreff: subject,
        absender: fromMailbox ?? process.env.ONEDRIVE_USER_EMAIL ?? null,
      };
      try {
        const requested = onedriveAnhaengeAus(body.attachments)
          // Temporäre Versand-Anhänge nur vom Admin.
          .map((a) => (user.role === 'admin' ? a : { ...a, temp: false }));
        // Nicht-Admins (Fahrer beim Submit): jeder Anhang-Pfad muss zu einem
        // per RLS sichtbaren EIGENEN Formular gehören — sonst könnte ein
        // manipulierter Request beliebige OneDrive-PDFs exfiltrieren.
        // Manuelle base64-Anhänge sind dem Admin-Dialog vorbehalten.
        if (user.role !== 'admin') {
          const formularId = asString(body.formular_id);
          if (requested.length > 0) {
            if (!formularId) {
              throw new HttpError(400, 'formular_id fehlt (für Anhänge erforderlich)');
            }
            for (const a of requested) {
              await assertCanAccessPdfPath(user, token, formularId, a.path);
            }
          }
          const manual = body.manualAttachments;
          if (Array.isArray(manual) && manual.length > 0) {
            throw new HttpError(403, 'Manuelle Anhänge nur für Admins');
          }
        }
        const { attachments, failed } = await onedriveLaden(requested);
        // Manuell hinzugefügte Dateien (base64 inline) anhängen. Defense-in-
        // depth-Größencheck: das clientseitige Limit wird hier gespiegelt,
        // damit ein manipulierter Request Graph sendMail nicht sprengt.
        const MAX_MANUAL_TOTAL = 3 * 1024 * 1024;
        const manual = decodeAttachments(body.manualAttachments);
        const manualTotal = manual.reduce((sum, m) => sum + m.bytes.byteLength, 0);
        if (manualTotal > MAX_MANUAL_TOTAL) {
          throw new HttpError(413, `Manuelle Anhänge zu groß (${manualTotal} Bytes, max. ${MAX_MANUAL_TOTAL}).`);
        }
        for (const m of manual) attachments.push(m);
        let bodyText = asString(body.body) ?? '';
        let bodyHtml = asString(body.bodyHtml);
        if (failed.length > 0) {
          const note = `\n\n---\nHinweis: ${failed.length} Anhang/Anhänge konnten nicht geladen werden `
            + `(${failed.join(', ')}). Bitte beim Admin nachfragen oder "E-Mail versenden" nutzen.`;
          bodyText = `${bodyText}${note}`;
          if (bodyHtml) {
            // HTML-Variante hängt den Hinweis als Absatz an — escape vom
            // Client-seitig erzeugten HTML wäre falsch, der Note-Text ist
            // jedoch literal & ASCII-only.
            const noteHtml = `<p style="color:#b45309">${note.replace(/\n/g, '<br/>')}</p>`;
            bodyHtml = `${bodyHtml}${noteHtml}`;
          }
        }
        let r: { bereitsGesendet: boolean };
        try {
          r = await sendeMailUeberEntwurf({
            mailbox: fromMailbox ?? process.env.ONEDRIVE_USER_EMAIL ?? '',
            to, cc: cc.length > 0 ? cc : undefined,
            subject, bodyText,
            bodyHtml: bodyHtml ?? undefined,
            attachments,
            versandId: versandIdAus(body.versand_id),
          });
        } catch (e) {
          throw new HttpError(e instanceof VersandFehler && e.schritt === 'senden' && /zu groß/.test(e.message) ? 413 : 502, versandFehlerText(e));
        }
        await tempAnhaengeLoeschen(requested);
        // Schon gesendet (erneuter Versuch derselben Mail): nicht doppelt protokollieren.
        const versandProtokolliert = versandBeleg && !r.bereitsGesendet
          ? await versandProtokollieren(token, versandBeleg, 'app', versandDaten)
          : false;
        res.status(200).json({
          ok: true,
          sent_to: to,
          cc,
          attached: attachments.length,
          missing: failed,
          bereits_gesendet: r.bereitsGesendet,
          gesamt_bytes: attachments.reduce((s, a) => s + a.bytes.byteLength, 0),
          versand_protokolliert: versandProtokolliert,
        });
        return;
      } catch (sendErr) {
        if (versandBeleg) {
          await versandProtokollieren(token, versandBeleg, 'fehlgeschlagen', {
            ...versandDaten, fehler: sendErr instanceof Error ? sendErr.message : String(sendErr),
          });
        }
        throw sendErr;
      }
    }

    throw new HttpError(400, `Unbekannte POST-Action: ${action}`);
  } catch (err) {
    const status = err instanceof HttpError ? err.status : 500;
    const msg = err instanceof Error ? err.message : 'Unbekannter Fehler';
    console.error('[/api/emails]', err);
    res.status(status).json({ error: msg });
  }
}
