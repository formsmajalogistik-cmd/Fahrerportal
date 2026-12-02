import {
  useCallback, useEffect, useId, useMemo, useRef, useState, type FormEvent, type KeyboardEvent,
} from 'react';
import { supabase } from '../../../lib/supabase';
import { sendEmail } from '../../../lib/onedrive';
import { useAuth } from '../../../auth/AuthContext';
import { bodyWithSignatureHtml, signatureFromProfile } from '../../../lib/emailSignature';
import { XIcon } from '../../../components/icons';
import { formatDate, formatEuro } from '../../../lib/touren';
import { rechnungPdfFilename } from './rechnungPdf';
import { loadMailboxes, type MailboxConfig } from '../../../lib/mailboxSettings';
import type { EmailFavorit } from '../../../types/db';
import { MAIL_HINWEIS_ERECHNUNG, MAIL_HINWEIS_ZUGFERD } from '../../../lib/erechnung/texte';
import { ladeFirmendaten } from '../../../lib/firmendaten';
import { sicheresPfadSegment } from '../../../lib/onedrivePaths';
import { DEFAULT_RECHNUNG_EMAIL, RECHNUNG_EMAIL_KEY, parseRechnungEmail, rechnungMailText } from '../../../lib/rechnungEmail';
import { mbText } from '../../../lib/anlagenPdf';

/** Archivierte E-Rechnung, die statt der normalen PDF versendet wird. */
export interface ERechnungVersand {
  /** null = ZUGFeRD: nur EIN Anhang (PDF mit eingebettetem XML). */
  xmlPfad: string | null;
  pdfPfad: string;
  /** E-Rechnungs-Adresse, sonst Rechnungs-E-Mail (null = aus Auftraggeber). */
  empfaenger: string | null;
}

interface Props {
  rechnung: {
    id: string;
    rechnungsnummer: string;
    datum: string;
    brutto_summe: number;
    auftraggeber_id: string | null;
    /** Niederlassung (Migration 118): deren Rechnungs-E-Mail hat Vorrang. */
    niederlassung_id?: string | null;
    /** Bei manuellen Rechnungen: hinterlegte Empfänger-Adresse (088). */
    empfaenger_email?: string | null;
    pdf_url: string | null;
    belege_pdf_url: string | null;
    status: 'entwurf' | 'offen' | 'bezahlt' | 'storniert';
  };
  /** Gesetzt = E-Rechnung: XML (maßgeblich) + PDF-Lesekopie als Anhänge. */
  erechnung?: ERechnungVersand | null;
  /** Anlagen-PDF (Migration 123): wird als eigene Datei angehängt (abwählbar). */
  anlagen?: { pfad: string; version: number; dokumente: number; bytes: number } | null;
  onClose: () => void;
  onSent: (args: { newStatus?: 'offen' }) => void;
}

interface EmailOption {
  email: string;
  name: string | null;
  source: 'favorit' | 'auftraggeber';
  favoritId?: string;
  ist_favorit: boolean;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const norm = (s: string) => s.trim().toLowerCase();
const splitList = (s: string) => s.split(/[,;]+/).map((x) => x.trim()).filter(Boolean);

/**
 * E-Mail-Versand-Dialog für eine Rechnung (Aufgabe 3). Empfänger werden
 * wie im Eingangs-Dialog aus Favoriten + Auftraggeber-Adressen gespeist;
 * Betreff, Body und Anhänge sind vorbefüllt aus der Rechnung. Anhänge
 * sind Rechnungs-PDF + (falls zugeordnet) Belege-PDF, beide einzeln
 * abwählbar. Body wird mit der Admin-Signatur (Aufgabe 1) gesendet.
 */
export function RechnungEmailDialog({ rechnung, erechnung = null, anlagen = null, onClose, onSent }: Props) {
  const { profile } = useAuth();
  const sig = useMemo(() => signatureFromProfile(profile), [profile]);

  const [options, setOptions] = useState<EmailOption[]>([]);
  const [optionsLoading, setOptionsLoading] = useState(true);
  // Bei manuellen Rechnungen ist die Empfänger-Adresse Teil der
  // Rechnung — sie belegt das To-Feld vor, bleibt aber änderbar.
  const [to, setTo] = useState<string[]>(() => {
    const vorgabe = (erechnung ? erechnung.empfaenger : rechnung.empfaenger_email)?.trim();
    return vorgabe ? [vorgabe] : [];
  });
  const [cc, setCc] = useState<string[]>([]);
  const [ccOpen, setCcOpen] = useState(false);
  // Betreff/Text aus der Vorlage (Einstellungen → E-Mail-Vorlagen); der
  // Standard ist wortgleich mit dem bisherigen festen Text.
  const erechnungHinweis = erechnung ? (erechnung.xmlPfad ? MAIL_HINWEIS_ERECHNUNG : MAIL_HINWEIS_ZUGFERD) : null;
  const [vorlage, setVorlage] = useState(DEFAULT_RECHNUNG_EMAIL);
  const [mailDaten, setMailDaten] = useState<{ auftraggeber: string | null; niederlassung: string | null }>({ auftraggeber: null, niederlassung: null });
  const [attachAnlagen, setAttachAnlagen] = useState<boolean>(!!anlagen);
  const erzeugt = useMemo(() => rechnungMailText(vorlage, { ...rechnung, ...mailDaten }, { anlagen: attachAnlagen, erechnungHinweis }),
    [vorlage, rechnung, mailDaten, attachAnlagen, erechnungHinweis]);
  const [subject, setSubject] = useState(erzeugt.subject);
  const [body, setBody] = useState(erzeugt.body);
  /** Was zuletzt automatisch eingesetzt wurde — selbst Geändertes wird nicht überschrieben. */
  const zuletzt = useRef(erzeugt);
  useEffect(() => {
    if (subject === zuletzt.current.subject) setSubject(erzeugt.subject);
    if (body === zuletzt.current.body) setBody(erzeugt.body);
    else if (attachAnlagen !== zuletzt.current.body.includes(vorlage.anlagen_satz)) {
      // Text wurde bearbeitet: nur den Anlagen-Satz hinzufügen/entfernen.
      setBody((b) => (attachAnlagen ? `${b}\n\n${vorlage.anlagen_satz}` : b.replace(`\n\n${vorlage.anlagen_satz}`, '')));
    }
    zuletzt.current = erzeugt;
  // nur auf neue automatische Texte reagieren
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [erzeugt]);
  useEffect(() => {
    let ab = false;
    void (async () => {
      const [v, ag, nl] = await Promise.all([
        supabase.from('app_settings').select('value').eq('key', RECHNUNG_EMAIL_KEY).maybeSingle(),
        rechnung.auftraggeber_id ? supabase.from('auftraggeber').select('name').eq('id', rechnung.auftraggeber_id).maybeSingle() : Promise.resolve({ data: null }),
        rechnung.niederlassung_id ? supabase.from('auftraggeber_niederlassungen').select('bezeichnung').eq('id', rechnung.niederlassung_id).maybeSingle() : Promise.resolve({ data: null }),
      ]);
      if (ab) return;
      if (!v.error && v.data) setVorlage(parseRechnungEmail((v.data as { value?: unknown }).value));
      setMailDaten({ auftraggeber: (ag.data as { name?: string } | null)?.name ?? null, niederlassung: (nl.data as { bezeichnung?: string } | null)?.bezeichnung ?? null });
    })();
    return () => { ab = true; };
  }, [rechnung.auftraggeber_id, rechnung.niederlassung_id]);
  /** Probeversand an die eigene Kontakt-E-Mail (Firmendaten) — ohne Versandstatus. */
  const [probeAn, setProbeAn] = useState<string | null>(null);
  const [probeMeldung, setProbeMeldung] = useState<string | null>(null);
  useEffect(() => {
    if (!erechnung) return;
    let aktiv = true;
    void ladeFirmendaten().then((f) => { if (aktiv) setProbeAn(f.kontaktEmail || f.email || null); });
    return () => { aktiv = false; };
  }, [erechnung]);
  const [attachRechnung, setAttachRechnung] = useState<boolean>(!!rechnung.pdf_url);
  const [attachBelege, setAttachBelege] = useState<boolean>(!!rechnung.belege_pdf_url);
  const [setOpen, setSetOpen] = useState(rechnung.status === 'entwurf');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Aufgabe 3: Rechnungs-Mails standardmäßig aus mail_inbox_1 (info@).
  const [mailboxes, setMailboxes] = useState<MailboxConfig[]>([]);
  const [from, setFrom] = useState<string>('');
  useEffect(() => {
    void loadMailboxes().then((mbs) => {
      const usable = mbs.filter((m) => m.address.trim() !== '');
      setMailboxes(usable);
      const def = usable.find((m) => m.key === vorlage.from) ?? usable.find((m) => m.key === 'mail_inbox_1') ?? usable[0];
      if (def) setFrom(def.address);
    });
  }, [vorlage.from]);

  const loadOptions = useCallback(async () => {
    setOptionsLoading(true);
    const favRes = await supabase
      .from('email_favoriten')
      .select('id, email, name, ist_favorit')
      .order('ist_favorit', { ascending: false })
      .order('email', { ascending: true });
    const favs: EmailFavorit[] = (favRes.data as EmailFavorit[]) ?? [];
    const byEmail = new Map<string, EmailOption>();
    for (const f of favs) {
      if (!EMAIL_RE.test(f.email)) continue;
      byEmail.set(norm(f.email), {
        email: f.email, name: f.name ?? null,
        source: 'favorit', favoritId: f.id, ist_favorit: !!f.ist_favorit,
      });
    }
    if (rechnung.auftraggeber_id) {
      const agRes = await supabase
        .from('auftraggeber')
        .select('name, email1, email2')
        .eq('id', rechnung.auftraggeber_id)
        .maybeSingle();
      type AgRow = { name: string; email1: string | null; email2: string | null };
      const ag = (agRes.data as AgRow | null) ?? null;
      if (ag) {
        // Niederlassung (Migration 118): eigene Rechnungs-E-Mail zuerst
        // (leer = die des Auftraggebers).
        type NlRow = { bezeichnung: string; rechnungs_email: string | null };
        let nl = null as NlRow | null;
        if (rechnung.niederlassung_id) {
          const nlRes = await supabase.from('auftraggeber_niederlassungen').select('bezeichnung, rechnungs_email')
            .eq('id', rechnung.niederlassung_id).maybeSingle();
          nl = (nlRes.data as NlRow | null) ?? null;
        }
        const add = (email: string | null, name = ag.name) => {
          if (!email || !EMAIL_RE.test(email.trim())) return;
          const key = norm(email);
          if (byEmail.has(key)) return;
          byEmail.set(key, {
            email: email.trim(), name,
            source: 'auftraggeber', ist_favorit: false,
          });
        };
        if (nl?.rechnungs_email) add(nl.rechnungs_email, `${ag.name} · ${nl.bezeichnung}`);
        add(ag.email1);
        add(ag.email2);
        const rechnungsEmail = (nl?.rechnungs_email?.trim() || ag.email1?.trim()) ?? '';
        // E-Rechnung ohne eigene E-Rechnungs-Adresse: an die Rechnungs-
        // E-Mail (der Niederlassung, sonst des Auftraggebers).
        if (erechnung && !erechnung.empfaenger && rechnungsEmail && EMAIL_RE.test(rechnungsEmail)) {
          setTo((t) => (t.length ? t : [rechnungsEmail]));
        } else if (!erechnung && nl?.rechnungs_email && EMAIL_RE.test(nl.rechnungs_email.trim())) {
          // Rechnung an eine Niederlassung mit eigener Rechnungs-E-Mail: vorbelegen.
          const e = nl.rechnungs_email.trim();
          setTo((t) => (t.length ? t : [e]));
        }
      }
      const kRes = await supabase
        .from('auftraggeber_kontakte')
        .select('name, email')
        .eq('auftraggeber_id', rechnung.auftraggeber_id)
        .not('email', 'is', null);
      type KRow = { name: string | null; email: string | null };
      for (const k of (kRes.data as KRow[]) ?? []) {
        if (!k.email || !EMAIL_RE.test(k.email.trim())) continue;
        const key = norm(k.email);
        if (byEmail.has(key)) continue;
        byEmail.set(key, {
          email: k.email.trim(), name: k.name ?? null,
          source: 'auftraggeber', ist_favorit: false,
        });
      }
    }
    setOptions([...byEmail.values()]);
    setOptionsLoading(false);
  }, [rechnung.auftraggeber_id, erechnung]);

  useEffect(() => {
    // setState läuft async, damit der React-19-Linter
    // (set-state-in-effect) zufrieden ist.
    void Promise.resolve().then(() => { void loadOptions(); });
  }, [loadOptions]);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (to.length === 0) { setError('Mindestens ein Empfänger ist erforderlich.'); return; }
    if (!erechnung && !attachRechnung && !attachBelege) {
      setError('Mindestens ein Anhang muss ausgewählt sein.');
      return;
    }
    setBusy(true);
    try {
      const attachments = anhaenge();
      const bodyHtml = bodyWithSignatureHtml({ body, sig });
      const result = await sendEmail({
        to, cc: cc.length > 0 ? cc : undefined,
        subject, body, bodyHtml,
        from: from || undefined,
        attachments,
        versand_beleg: {
          typ: 'rechnung', id: rechnung.id,
          ...(anlagen && attachAnlagen ? { notiz: `mit Anlagen-PDF ${anlagenName()} (Fassung ${anlagen.version}, ${anlagen.dokumente} Dokumente, ${mbText(anlagen.bytes)})` } : {}),
        },
      });
      if (result.missing.length > 0) {
        setError(
          `E-Mail versendet, aber ${result.missing.length} Anhang/Anhänge fehlten: `
          + `${result.missing.join(', ')}.`,
        );
      }
      // Versanddatum + ggf. Status-Bump
      const willBumpStatus = !erechnung && setOpen && rechnung.status === 'entwurf';
      const patch = willBumpStatus
        ? { email_versendet_am: new Date().toISOString(), status: 'offen' as const }
        : { email_versendet_am: new Date().toISOString() };
      await supabase.from('rechnungen').update(patch).eq('id', rechnung.id);
      onSent({ newStatus: willBumpStatus ? 'offen' : undefined });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Versand fehlgeschlagen.');
    } finally {
      setBusy(false);
    }
  }

  /** Probeversand: gleiche Mail an die eigene Kontakt-E-Mail, ohne Versandstatus. */
  async function probeversand() {
    if (!probeAn) return;
    setError(null); setProbeMeldung(null);
    setBusy(true);
    try {
      const result = await sendEmail({
        to: [probeAn], subject: `[Probeversand] ${subject}`, body,
        bodyHtml: bodyWithSignatureHtml({ body, sig }),
        from: from || undefined,
        attachments: anhaenge(),
        // bewusst KEIN versand_beleg und kein email_versendet_am
      });
      setProbeMeldung(result.missing.length
        ? `Probeversand an ${probeAn} — fehlende Anhänge: ${result.missing.join(', ')}.`
        : `Probeversand an ${probeAn} gesendet (${result.attached} Anhänge). Kein Versandstatus gesetzt.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Probeversand fehlgeschlagen.');
    } finally {
      setBusy(false);
    }
  }

  function anlagenName(): string {
    // Ohne „_vN": der Empfänger sieht immer Anlagen_<Rechnung>.pdf
    return (anlagen?.pfad.split('/').pop() ?? 'Anlagen.pdf').replace(/_v\d+\.pdf$/i, '.pdf');
  }

  function anhaenge(): Array<{ name: string; contentType: string; onedrive_path: string }> {
      const attachments: Array<{ name: string; contentType: string; onedrive_path: string }> = [];
      if (erechnung) {
        const basis = sicheresPfadSegment(rechnung.rechnungsnummer, 'Rechnung');
        if (erechnung.xmlPfad) attachments.push({ name: `${basis}.xml`, contentType: 'application/xml', onedrive_path: erechnung.xmlPfad });
        attachments.push({ name: `${basis}.pdf`, contentType: 'application/pdf', onedrive_path: erechnung.pdfPfad });
      } else if (attachRechnung && rechnung.pdf_url) {
        attachments.push({
          name: rechnungPdfFilename(rechnung.rechnungsnummer),
          contentType: 'application/pdf',
          onedrive_path: rechnung.pdf_url,
        });
      }
      if (anlagen && attachAnlagen) {
        attachments.push({ name: anlagenName(), contentType: 'application/pdf', onedrive_path: anlagen.pfad });
      }
      if (attachBelege && rechnung.belege_pdf_url) {
        attachments.push({
          name: `Belege_${rechnung.rechnungsnummer}.pdf`,
          contentType: 'application/pdf',
          onedrive_path: rechnung.belege_pdf_url,
        });
      }
      return attachments;
  }

  async function toggleFavorit(opt: EmailOption) {
    if (opt.favoritId) {
      const { error: err } = await supabase
        .from('email_favoriten')
        .update({ ist_favorit: !opt.ist_favorit })
        .eq('id', opt.favoritId);
      if (err) { setError(err.message); return; }
    } else {
      const { error: err } = await supabase
        .from('email_favoriten')
        .insert({ email: opt.email, name: opt.name, ist_favorit: true });
      if (err) { setError(err.message); return; }
    }
    await loadOptions();
  }

  return (
    <div className="fixed inset-0 z-30 flex items-start justify-center overflow-auto bg-maja-ink/40 px-4 py-8">
      <div className="card w-full max-w-2xl p-6">
        <div className="mb-4 flex items-start justify-between">
          <div>
            <h2 className="text-lg font-semibold text-maja-navy">Rechnung per E-Mail versenden</h2>
            <p className="text-xs text-maja-muted">
              {rechnung.rechnungsnummer} · {formatDate(rechnung.datum)} · {formatEuro(Number(rechnung.brutto_summe))} brutto
            </p>
          </div>
          <button type="button" onClick={onClose}
                  className="rounded-md p-1 text-maja-muted hover:bg-maja-light"
                  aria-label="Schließen">
            <XIcon className="h-4 w-4" />
          </button>
        </div>
        <form onSubmit={handleSubmit} className="space-y-3" noValidate>
          {mailboxes.length > 0 && (
            <div>
              <label htmlFor="re-from" className="label">Von</label>
              <select
                id="re-from"
                className="input"
                value={from}
                onChange={(e) => setFrom(e.target.value)}
                disabled={mailboxes.length === 1}
              >
                {mailboxes.map((m) => (
                  <option key={m.key} value={m.address}>
                    {m.address}{m.label ? ` (${m.label})` : ''}
                  </option>
                ))}
              </select>
            </div>
          )}
          <EmailRecipientField label="An" value={to} onChange={setTo}
                               options={options} optionsLoading={optionsLoading}
                               onToggleFavorit={toggleFavorit} />
          {ccOpen ? (
            <EmailRecipientField label="CC" value={cc} onChange={setCc}
                                 options={options} optionsLoading={optionsLoading}
                                 onToggleFavorit={toggleFavorit} />
          ) : (
            <button type="button" className="text-xs font-medium text-maja-accent hover:underline"
                    onClick={() => setCcOpen(true)}>
              + CC hinzufügen
            </button>
          )}
          <div>
            <label htmlFor="re-subject" className="label">Betreff</label>
            <input id="re-subject" className="input" value={subject}
                   onChange={(e) => setSubject(e.target.value)} />
          </div>
          <div>
            <label htmlFor="re-body" className="label">Nachricht</label>
            <textarea id="re-body" className="input min-h-[8rem]" value={body}
                      onChange={(e) => setBody(e.target.value)} />
            <p className="mt-0.5 text-[11px] text-maja-muted">
              Signatur wird automatisch angehängt.
            </p>
          </div>
          <div>
            <span className="label">Anhänge</span>
            <div className="space-y-1">
              {erechnung ? (
                <div className="rounded-md bg-maja-light/50 px-3 py-2 text-sm" data-testid="erechnung-anhaenge">
                  <div className="font-medium text-maja-ink">{erechnung.xmlPfad ? 'E-Rechnung (XML, maßgeblich) + PDF-Lesekopie' : 'ZUGFeRD-PDF (mit eingebettetem XML)'}</div>
                  <div className="text-xs text-maja-muted">Aus dem Archiv: {[erechnung.xmlPfad, erechnung.pdfPfad].filter(Boolean).map((x) => x!.split('/').pop()).join(' · ')}</div>
                </div>
              ) : (
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" className="h-4 w-4 rounded border-maja-navy/30 text-maja-navy"
                       checked={attachRechnung}
                       disabled={!rechnung.pdf_url}
                       onChange={(e) => setAttachRechnung(e.target.checked)} />
                <span className={rechnung.pdf_url ? 'font-medium text-maja-ink' : 'text-maja-muted'}>
                  Rechnungs-PDF
                </span>
                {!rechnung.pdf_url && (
                  <span className="text-[11px] text-maja-muted">(noch nicht generiert)</span>
                )}
              </label>
              )}
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" className="h-4 w-4 rounded border-maja-navy/30 text-maja-navy"
                       checked={attachBelege}
                       disabled={!rechnung.belege_pdf_url}
                       onChange={(e) => setAttachBelege(e.target.checked)} />
                <span className={rechnung.belege_pdf_url ? 'font-medium text-maja-ink' : 'text-maja-muted'}>
                  Beleg-PDF
                </span>
                {!rechnung.belege_pdf_url && (
                  <span className="text-[11px] text-maja-muted">(keine zugeordnet)</span>
                )}
              </label>
              {anlagen && (
                <label className="flex items-center gap-2 text-sm" data-testid="anhang-anlagen">
                  <input type="checkbox" className="h-4 w-4 rounded border-maja-navy/30 text-maja-navy"
                         checked={attachAnlagen} onChange={(e) => setAttachAnlagen(e.target.checked)} />
                  <span className="font-medium text-maja-ink">Anlagen-PDF</span>
                  <span className="text-[11px] text-maja-muted">({anlagen.dokumente} Dokumente, {mbText(anlagen.bytes)}{anlagen.bytes > 3 * 1_048_576 ? ' — wird über den Weg für große Anhänge gesendet' : ''})</span>
                </label>
              )}
            </div>
          </div>
          {rechnung.status === 'entwurf' && !erechnung && (
            <label className="flex items-center gap-2 rounded-md bg-maja-light/40 px-3 py-2 text-sm">
              <input type="checkbox" className="h-4 w-4 rounded border-maja-navy/30 text-maja-navy"
                     checked={setOpen}
                     onChange={(e) => setSetOpen(e.target.checked)} />
              <span className="text-maja-ink">Status nach Versand auf „offen" setzen</span>
            </label>
          )}
          {error && (
            <div role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
              {error}
            </div>
          )}
          {probeMeldung && (
            <p role="status" className="rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-800 dark:!bg-emerald-900/40 dark:!text-emerald-100">{probeMeldung}</p>
          )}
          <div className="flex flex-wrap justify-end gap-2">
            {erechnung && (
              <button type="button" className="btn-secondary mr-auto" disabled={busy || !probeAn}
                      title={probeAn ? `An ${probeAn} — setzt keinen Versandstatus` : 'Keine Kontakt-E-Mail in den Firmendaten'}
                      onClick={() => void probeversand()}>
                Probeversand an mich
              </button>
            )}
            <button type="button" onClick={onClose} className="btn-secondary" disabled={busy}>
              Abbrechen
            </button>
            <button type="submit" className="btn-primary" disabled={busy}>
              {busy ? 'Sendet …' : 'Senden'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}


// ---- Chip-Input mit Favoriten-Dropdown (vereinfachte Variante) ---------

interface RecipientFieldProps {
  label: string;
  value: string[];
  onChange: (next: string[]) => void;
  options: EmailOption[];
  optionsLoading: boolean;
  onToggleFavorit: (opt: EmailOption) => void;
}

function EmailRecipientField({
  label, value, onChange, options, optionsLoading, onToggleFavorit,
}: RecipientFieldProps) {
  const [input, setInput] = useState('');
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLDivElement | null>(null);
  const inputId = useId();

  useEffect(() => {
    function onDocClick(e: MouseEvent) {
      if (!wrap.current) return;
      if (!wrap.current.contains(e.target as Node)) setOpen(false);
    }
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, []);

  function addTag(raw: string) {
    const present = new Set(value.map(norm));
    const adds: string[] = [];
    for (const c of splitList(raw)) {
      if (!EMAIL_RE.test(c)) continue;
      const k = norm(c);
      if (present.has(k)) continue;
      present.add(k);
      adds.push(c);
    }
    if (adds.length > 0) onChange([...value, ...adds]);
    setInput('');
  }

  function onKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'Enter' || e.key === ',' || e.key === ';') {
      e.preventDefault();
      if (input.trim()) addTag(input);
    } else if (e.key === 'Backspace' && input === '' && value.length > 0) {
      onChange(value.slice(0, -1));
    }
  }

  const filtered = useMemo(() => {
    const q = norm(input);
    const taken = new Set(value.map(norm));
    const visible = options
      .filter((o) => !taken.has(norm(o.email)))
      .filter((o) => !q || norm(o.email).includes(q) || (o.name && norm(o.name).includes(q)));
    return {
      fav:  visible.filter((o) =>  o.ist_favorit),
      rest: visible.filter((o) => !o.ist_favorit),
    };
  }, [options, input, value]);

  return (
    <div ref={wrap} className="relative">
      <label htmlFor={inputId} className="label">{label}</label>
      <div
        className="input flex flex-wrap items-center gap-1 px-2 py-1"
        onClick={() => document.getElementById(inputId)?.focus()}
      >
        {value.map((tag) => (
          <span key={tag} className="inline-flex items-center gap-1 rounded-full bg-maja-navy/10 px-2 py-0.5 text-xs text-maja-navy">
            {tag}
            <button type="button"
                    onClick={() => onChange(value.filter((v) => v !== tag))}
                    className="rounded-full p-0.5 text-maja-navy/70 hover:bg-maja-navy/15"
                    aria-label={`${tag} entfernen`}>
              <XIcon className="h-3 w-3" />
            </button>
          </span>
        ))}
        <input
          id={inputId}
          type="email"
          className="min-w-[8rem] flex-1 border-0 bg-transparent px-1 py-1 text-sm outline-none focus:ring-0"
          value={input}
          onChange={(e) => { setInput(e.target.value); setOpen(true); }}
          onFocus={() => setOpen(true)}
          onKeyDown={onKeyDown}
          onBlur={() => { if (input.trim() && EMAIL_RE.test(input.trim())) addTag(input); }}
          placeholder={value.length === 0 ? 'E-Mail-Adresse eingeben oder auswählen …' : ''}
        />
      </div>
      {open && (optionsLoading || filtered.fav.length > 0 || filtered.rest.length > 0) && (
        <div className="absolute z-10 mt-1 max-h-64 w-full overflow-auto rounded-md border border-maja-navy/15 bg-white shadow-lg">
          {optionsLoading && (
            <p className="px-3 py-2 text-xs text-maja-muted">Lade Adressen …</p>
          )}
          {filtered.fav.length > 0 && (
            <div>
              <div className="border-b border-maja-navy/10 bg-maja-light/40 px-3 py-1 text-[11px] font-semibold uppercase tracking-wide text-maja-navy">
                Favoriten
              </div>
              {filtered.fav.map((o) => (
                <Row key={`fav-${norm(o.email)}`} opt={o}
                     onSelect={() => { addTag(o.email); setOpen(false); }}
                     onToggle={() => onToggleFavorit(o)} />
              ))}
            </div>
          )}
          {filtered.rest.length > 0 && (
            <div>
              {filtered.fav.length > 0 && (
                <div className="border-b border-maja-navy/10 bg-maja-light/40 px-3 py-1 text-[11px] font-semibold uppercase tracking-wide text-maja-navy">
                  Auftraggeber
                </div>
              )}
              {filtered.rest.map((o) => (
                <Row key={`ag-${norm(o.email)}`} opt={o}
                     onSelect={() => { addTag(o.email); setOpen(false); }}
                     onToggle={() => onToggleFavorit(o)} />
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function Row({
  opt, onSelect, onToggle,
}: { opt: EmailOption; onSelect: () => void; onToggle: () => void }) {
  return (
    <div className="flex items-center gap-2 border-b border-maja-navy/5 px-3 py-1.5 text-sm last:border-b-0 hover:bg-maja-light/40">
      <button type="button" onClick={onToggle}
              className={'p-0.5 ' + (opt.ist_favorit ? 'text-amber-500' : 'text-maja-muted hover:text-amber-500')}
              aria-label={opt.ist_favorit ? 'Favorit entfernen' : 'Als Favorit markieren'}>
        <Star filled={opt.ist_favorit} />
      </button>
      <button type="button" onClick={onSelect} className="min-w-0 flex-1 text-left">
        <span className="block truncate text-maja-ink">
          {opt.name ? <span className="font-medium">{opt.name} — </span> : null}
          {opt.email}
        </span>
      </button>
    </div>
  );
}

function Star({ filled }: { filled?: boolean }) {
  return (
    <svg viewBox="0 0 24 24" className="h-4 w-4"
         fill={filled ? 'currentColor' : 'none'}
         stroke="currentColor" strokeWidth={1.5}
         strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <polygon points="12 2 15 9 22 9.5 17 14.5 18.5 22 12 18 5.5 22 7 14.5 2 9.5 9 9 12 2" />
    </svg>
  );
}
