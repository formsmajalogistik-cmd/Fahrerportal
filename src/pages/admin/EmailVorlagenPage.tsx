// Einstellungen → E-Mail-Vorlagen: alle Mail-Texte der App an einer Stelle.
//
//   /einstellungen/email-vorlagen                    Übersicht
//   /einstellungen/email-vorlagen/:id                Auftrags-, Belege-, Rechnungs-Mail
//   /einstellungen/email-vorlagen/formular/:tplId    Formular-Mails einer Vorlage
// Die alte Seite /einstellungen/auftrags-email leitet hierher weiter.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { supabase } from '../../lib/supabase';
import { Spinner } from '../../components/Spinner';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { useTestGuard } from '../../auth/TestModeContext';
import { loadMailboxes, type MailboxConfig } from '../../lib/mailboxSettings';
import { formatDateTime, formatDate } from '../../lib/touren';
import { fahrerName } from '../../lib/names';
import { buildPlatzhalter, parseAuftragsEmail, resolveAuftragsText, type AuftragsTour } from '../../lib/auftragsEmail';
import { ladeBelegeEmailVorlage } from '../../lib/belegeSenden';
import { parseRechnungEmail, rechnungMailText } from '../../lib/rechnungEmail';
import { ladeStandorte, standortTeil } from '../../lib/niederlassungen';
import {
  FESTE_VORLAGEN, VORLAGEN, benutzerNamen, ladeAenderungen, ladeVorlageRoh, pruefeVorlage, speichereVorlage,
  standardWerte, unbekanntePlatzhalter, vorlageDef, type Aenderung, type VorlageDef, type VorlageWerte,
} from '../../lib/emailVorlagen';
import { formularPlatzhalter } from '../../lib/formularPlatzhalter';
import { TemplateEmailEditor } from './TemplateEmailEditor';
import type { EmailConfig, FormSchema, TemplatePdf } from '../../types/db';
import type { Json } from '../../types/supabase';

function geaendertText(a: Aenderung | null | undefined): string {
  if (!a?.am) return 'noch nie gespeichert (Standardtext)';
  return `${formatDateTime(a.am)}${a.von ? ` von ${a.von}` : ''}`;
}

// ====================================================================== Übersicht

interface FormularZeile {
  id: string; name: string; email_config: EmailConfig | null;
  email_config_geaendert_am?: string | null; email_config_geaendert_von?: string | null;
}

function aktiveFormularMails(c: EmailConfig | null): string[] {
  if (!c) return [];
  const out: string[] = [];
  if (c.confirmation?.enabled) out.push('Bestätigung');
  if (c.sliders?.enabled) out.push('Schieberegler');
  if (c.zwischenprotokoll?.enabled) out.push('Zwischenprotokoll');
  if (c.subject_pattern?.trim() || c.body_pattern?.trim()) out.push('Manuell (Eingänge)');
  return out;
}

export function EmailVorlagenPage() {
  const { id } = useParams<{ id?: string }>();
  if (id) {
    const def = vorlageDef(id);
    if (!def) return <p className="text-sm text-maja-muted">Unbekannte Vorlage. <Link className="underline" to="/einstellungen/email-vorlagen">Zur Übersicht</Link></p>;
    return <VorlageEditor key={def.id} def={def} />;
  }
  return <Uebersicht />;
}

function Uebersicht() {
  const [aenderungen, setAenderungen] = useState<Record<string, Aenderung>>({});
  const [formulare, setFormulare] = useState<FormularZeile[] | null>(null);
  const [namen, setNamen] = useState<Record<string, string>>({});
  const [formularWahl, setFormularWahl] = useState('');
  const navigate = useNavigate();

  useEffect(() => {
    let ab = false;
    void (async () => {
      const a = await ladeAenderungen(VORLAGEN.map((v) => v.key));
      let res = await supabase.from('formular_templates')
        .select('id, name, email_config, email_config_geaendert_am, email_config_geaendert_von')
        .eq('archiviert', false).order('name');
      if (res.error) res = await supabase.from('formular_templates').select('id, name, email_config').eq('archiviert', false).order('name') as typeof res;
      const zeilen = (res.data ?? []) as unknown as FormularZeile[];
      const n = await benutzerNamen(zeilen.map((z) => z.email_config_geaendert_von).filter((x): x is string => !!x));
      if (ab) return;
      setAenderungen(a); setFormulare(zeilen); setNamen(n);
    })();
    return () => { ab = true; };
  }, []);

  return (
    <div className="max-w-4xl space-y-6">
      <div>
        <h2 className="text-lg font-semibold text-maja-navy">E-Mail-Vorlagen</h2>
        <p className="text-sm text-maja-muted">
          Alle Texte, die die App per E-Mail verschickt. Betreff und Text sind beim Versand jeweils noch änderbar;
          die Signatur aus dem Profil wird automatisch angehängt.
        </p>
      </div>

      <section className="card divide-y divide-maja-navy/10" data-testid="vorlagen-liste">
        {VORLAGEN.map((v) => (
          <div key={v.id} className="flex flex-col gap-2 p-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0">
              <div className="font-medium text-maja-ink">{v.name}</div>
              <div className="text-xs text-maja-muted">{v.zweck}</div>
              <div className="mt-0.5 text-xs text-maja-muted">An: {v.empfaenger} · Zuletzt geändert: {geaendertText(aenderungen[v.key])}</div>
            </div>
            <Link to={`/einstellungen/email-vorlagen/${v.id}`} className="btn-secondary shrink-0 text-center" data-testid={`vorlage-${v.id}`}>Bearbeiten</Link>
          </div>
        ))}
      </section>

      <section className="card space-y-3 p-4" data-testid="formular-mails">
        <div>
          <h3 className="font-medium text-maja-ink">Mails aus den Formularen</h3>
          <p className="text-xs text-maja-muted">
            Jede Formular-Vorlage hat eigene Mails (Bestätigung beim Absenden, Schieberegler, Zwischenprotokoll,
            manueller Versand aus „Eingänge"). Formular wählen, um sie hier zu bearbeiten.
          </p>
        </div>
        {formulare === null ? <Spinner label="Formulare werden geladen …" /> : (
          <>
            <div className="flex flex-col gap-2 sm:flex-row">
              <select className="input" aria-label="Formular-Vorlage" value={formularWahl} onChange={(e) => setFormularWahl(e.target.value)}>
                <option value="">Formular-Vorlage wählen …</option>
                {formulare.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
              </select>
              <button type="button" className="btn-primary shrink-0" disabled={!formularWahl}
                      onClick={() => navigate(`/einstellungen/email-vorlagen/formular/${formularWahl}`)}>Mails bearbeiten</button>
            </div>
            <ul className="divide-y divide-maja-navy/5 text-sm">
              {formulare.filter((f) => aktiveFormularMails(f.email_config).length > 0).map((f) => (
                <li key={f.id} className="flex flex-col gap-0.5 py-2 sm:flex-row sm:items-center sm:justify-between">
                  <Link to={`/einstellungen/email-vorlagen/formular/${f.id}`} className="font-medium text-maja-navy underline-offset-2 hover:underline">{f.name}</Link>
                  <span className="text-xs text-maja-muted">
                    {aktiveFormularMails(f.email_config).join(' · ')}
                    {f.email_config_geaendert_am ? ` · geändert ${formatDateTime(f.email_config_geaendert_am)}${f.email_config_geaendert_von && namen[f.email_config_geaendert_von] ? ` von ${namen[f.email_config_geaendert_von]}` : ''}` : ''}
                  </span>
                </li>
              ))}
            </ul>
          </>
        )}
      </section>

      <section className="card space-y-2 p-4" data-testid="feste-vorlagen">
        <h3 className="font-medium text-maja-ink">Weitere Mails (feste Texte, nur Anzeige)</h3>
        <p className="text-xs text-maja-muted">Diese Texte stehen im Programm. Wo sie beim Versand angepasst werden können, steht jeweils dabei.</p>
        {FESTE_VORLAGEN.map((f) => (
          <details key={f.name} className="rounded-md border border-maja-navy/10 px-3 py-2">
            <summary className="cursor-pointer text-sm font-medium text-maja-ink">{f.name} <span className="font-normal text-maja-muted">— {f.zweck}</span></summary>
            <div className="mt-2 space-y-1 text-xs">
              <div><span className="text-maja-muted">Betreff:</span> {f.betreff}</div>
              <pre className="whitespace-pre-wrap rounded bg-maja-light/60 p-2 font-sans text-maja-ink">{f.text}</pre>
              <div className="text-maja-muted">
                {f.bearbeiten} {f.link && <Link to={f.link} className="underline">öffnen</Link>}
              </div>
            </div>
          </details>
        ))}
      </section>
    </div>
  );
}

// ====================================================================== Editor

type Vorschau = { subject: string; body: string } | null;

interface TourAuswahl { id: string; tour_id: string | null; start_stadt: string; ziel_stadt: string; startdatum: string | null }
interface RechnungAuswahl { id: string; rechnungsnummer: string; datum: string; brutto_summe: number; auftraggeber_id: string | null; niederlassung_id?: string | null }

async function ladeWerte(def: VorlageDef): Promise<VorlageWerte> {
  if (def.id === 'auftrag') return parseAuftragsEmail(await ladeVorlageRoh(def.key));
  if (def.id === 'belege') return ladeBelegeEmailVorlage();
  return parseRechnungEmail(await ladeVorlageRoh(def.key));
}

function VorlageEditor({ def }: { def: VorlageDef }) {
  const guard = useTestGuard();
  const [w, setW] = useState<VorlageWerte | null>(null);
  const [aenderung, setAenderung] = useState<Aenderung | null>(null);
  const [mailboxes, setMailboxes] = useState<MailboxConfig[]>([]);
  const [fehler, setFehler] = useState<string | null>(null);
  const [meldung, setMeldung] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [resetFrage, setResetFrage] = useState(false);
  const [ziel, setZiel] = useState<'subject' | 'body' | 'anlagen_satz'>('body');
  const subjectRef = useRef<HTMLInputElement | null>(null);
  const bodyRef = useRef<HTMLTextAreaElement | null>(null);
  const satzRef = useRef<HTMLInputElement | null>(null);

  const laden = useCallback(async () => {
    const [werte, mbs, a] = await Promise.all([ladeWerte(def), loadMailboxes(), ladeAenderungen([def.key])]);
    setW(werte); setMailboxes(mbs.filter((m) => m.address.trim() !== '')); setAenderung(a[def.key] ?? null);
  }, [def]);
  useEffect(() => { const t = window.setTimeout(() => { void laden(); }, 0); return () => window.clearTimeout(t); }, [laden]);

  const patch = (p: Partial<VorlageWerte>) => { setW((c) => (c ? { ...c, ...p } : c)); setMeldung(null); setFehler(null); };

  function einfuegen(token: string) {
    if (!w) return;
    const feld = ziel === 'anlagen_satz' && !def.zusatzFeld ? 'body' : ziel;
    const el = feld === 'subject' ? subjectRef.current : feld === 'body' ? bodyRef.current : satzRef.current;
    const alt = (w[feld] ?? '') as string;
    const pos = el?.selectionStart ?? alt.length;
    patch({ [feld]: alt.slice(0, pos) + token + alt.slice(pos) } as Partial<VorlageWerte>);
  }

  async function speichern(werte: VorlageWerte, text = 'Gespeichert.') {
    if (guard('Testmodus — Vorlagen werden nicht gespeichert.')) return;
    const f = pruefeVorlage(def, werte);
    if (f) { setFehler(f); return; }
    setSaving(true); setFehler(null);
    try {
      await speichereVorlage(def.key, werte);
      setAenderung((await ladeAenderungen([def.key]))[def.key] ?? null);
      setMeldung(text);
    } catch (e) {
      setFehler(e instanceof Error ? e.message : 'Speichern fehlgeschlagen');
    } finally { setSaving(false); }
  }

  const unbekannt = useMemo(() => (w ? [...new Set([w.subject, w.body, w.anlagen_satz ?? ''].flatMap((t) => unbekanntePlatzhalter(t, def.platzhalter)))] : []), [w, def]);

  if (!w) return <Spinner label="Vorlage wird geladen …" />;

  return (
    <div className="max-w-6xl space-y-4">
      <div>
        <Link to="/einstellungen/email-vorlagen" className="text-xs text-maja-muted underline">← Alle E-Mail-Vorlagen</Link>
        <h2 className="text-lg font-semibold text-maja-navy">{def.name}</h2>
        <p className="text-sm text-maja-muted">{def.zweck}</p>
        <p className="text-xs text-maja-muted" data-testid="vorlage-geaendert">Zuletzt geändert: {geaendertText(aenderung)}</p>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <section className="card min-w-0 space-y-4 p-4 sm:p-5">
          <div>
            <label htmlFor="ev-from" className="label">Absender (Standard)</label>
            <select id="ev-from" className="input" value={w.from} onChange={(e) => patch({ from: e.target.value as VorlageWerte['from'] })}>
              {mailboxes.length === 0 && <option value={w.from}>{w.from}</option>}
              {mailboxes.map((m) => <option key={m.key} value={m.key}>{m.address}{m.label ? ` (${m.label})` : ''}</option>)}
            </select>
          </div>
          <div>
            <label htmlFor="ev-subject" className="label">Betreff</label>
            <input id="ev-subject" ref={subjectRef} className="input" value={w.subject}
                   onFocus={() => setZiel('subject')} onChange={(e) => patch({ subject: e.target.value })} />
          </div>
          <div>
            <label htmlFor="ev-body" className="label">Text</label>
            <textarea id="ev-body" ref={bodyRef} className="input min-h-[18rem] font-mono text-xs" value={w.body}
                      onFocus={() => setZiel('body')} onChange={(e) => patch({ body: e.target.value })} />
          </div>
          {def.zusatzFeld && (
            <div>
              <label htmlFor="ev-satz" className="label">{def.zusatzFeld.label}</label>
              <input id="ev-satz" ref={satzRef} className="input" value={w.anlagen_satz ?? ''}
                     onFocus={() => setZiel('anlagen_satz')} onChange={(e) => patch({ anlagen_satz: e.target.value })} />
              <p className="mt-0.5 text-xs text-maja-muted">{def.zusatzFeld.hilfe}</p>
            </div>
          )}
          <div>
            <span className="label">Platzhalter — Klick fügt ein ({ziel === 'subject' ? 'Betreff' : ziel === 'anlagen_satz' ? def.zusatzFeld?.label ?? 'Text' : 'Text'})</span>
            <div className="flex flex-wrap gap-1.5" data-testid="platzhalter">
              {def.platzhalter.map((p) => (
                <button key={p.token} type="button" title={p.label} onClick={() => einfuegen(p.token)}
                        className="rounded-full border border-maja-navy/20 bg-maja-light px-2.5 py-1 font-mono text-[11px] text-maja-navy hover:bg-maja-accent/20">
                  {p.token}
                </button>
              ))}
            </div>
            {def.hinweis && <p className="mt-2 text-xs text-maja-muted">{def.hinweis}</p>}
            {unbekannt.length > 0 && (
              <p className="mt-2 text-xs text-red-700 dark:text-red-300" data-testid="unbekannte-platzhalter">
                Unbekannte Platzhalter: {unbekannt.join(', ')} — so nicht speicherbar.
              </p>
            )}
          </div>
          {fehler && <div role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700 dark:!bg-red-900/40 dark:!text-red-100">{fehler}</div>}
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" className="btn-primary" disabled={saving} onClick={() => void speichern(w)}>{saving ? 'Speichert …' : 'Speichern'}</button>
            <button type="button" className="btn-secondary" disabled={saving} onClick={() => setResetFrage(true)}>Auf Standard zurücksetzen</button>
            {meldung && <span role="status" className="text-sm text-emerald-700 dark:text-emerald-300">{meldung}</span>}
          </div>
        </section>

        <VorschauPanel def={def} w={w} />
      </div>

      {resetFrage && (
        <ConfirmDialog
          title="Auf Standard zurücksetzen?"
          message="Betreff, Text und Absender werden durch den Standardtext ersetzt und gespeichert."
          confirmLabel="Zurücksetzen"
          onClose={() => setResetFrage(false)}
          onConfirm={async () => { const s = standardWerte(def.id); setW(s); setResetFrage(false); await speichern(s, 'Standardtext wiederhergestellt.'); }}
        />
      )}
    </div>
  );
}

function VorschauPanel({ def, w }: { def: VorlageDef; w: VorlageWerte }) {
  const [touren, setTouren] = useState<TourAuswahl[]>([]);
  const [rechnungen, setRechnungen] = useState<RechnungAuswahl[]>([]);
  const [wahl, setWahl] = useState('');
  const [mitAnlagen, setMitAnlagen] = useState(true);
  const [werte, setWerte] = useState<Record<string, string> | null>(null);
  const [rechnung, setRechnung] = useState<(RechnungAuswahl & { ag: string | null; nl: string | null }) | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);

  useEffect(() => {
    let ab = false;
    void (async () => {
      if (def.id === 'rechnung') {
        const { data } = await supabase.from('rechnungen').select('id, rechnungsnummer, datum, brutto_summe, auftraggeber_id, niederlassung_id')
          .not('rechnungsnummer', 'is', null).order('datum', { ascending: false }).limit(40);
        let liste = (data ?? []) as RechnungAuswahl[];
        if (!data) {
          const ohne = await supabase.from('rechnungen').select('id, rechnungsnummer, datum, brutto_summe, auftraggeber_id').order('datum', { ascending: false }).limit(40);
          liste = (ohne.data ?? []) as RechnungAuswahl[];
        }
        if (!ab) { setRechnungen(liste); setWahl(liste[0]?.id ?? ''); }
      } else {
        const { data } = await supabase.from('touren').select('id, tour_id, start_stadt, ziel_stadt, startdatum')
          .order('startdatum', { ascending: false, nullsFirst: false }).order('tour_id', { ascending: false, nullsFirst: false }).limit(40);
        const liste = (data ?? []) as TourAuswahl[];
        if (!ab) { setTouren(liste); setWahl(liste[0]?.id ?? ''); }
      }
    })();
    return () => { ab = true; };
  }, [def.id]);

  useEffect(() => {
    if (!wahl) return;
    let ab = false;
    void (async () => {
      setFehler(null);
      try {
        if (def.id === 'rechnung') {
          const r = rechnungen.find((x) => x.id === wahl);
          if (!r) return;
          const [ag, st] = await Promise.all([
            r.auftraggeber_id ? supabase.from('auftraggeber').select('name').eq('id', r.auftraggeber_id).maybeSingle() : Promise.resolve({ data: null }),
            ladeStandorte(),
          ]);
          if (!ab) setRechnung({ ...r, ag: (ag.data as { name?: string } | null)?.name ?? null, nl: standortTeil(st, r.auftraggeber_id, r.niederlassung_id ?? null) });
          return;
        }
        const { data, error } = await supabase.from('touren')
          .select('*, auftraggeber:auftraggeber_id (name), fahrer:fahrer_id (vorname, nachname, user:user_id (email, vorname, nachname))')
          .eq('id', wahl).single();
        if (error || !data) throw new Error(error?.message ?? 'Tour nicht gefunden');
        type T = AuftragsTour & { auftraggeber_id: string | null; niederlassung_id?: string | null; auftraggeber: { name: string } | null;
          fahrer: { vorname: string | null; nachname: string | null; user: { email: string; vorname: string | null; nachname: string | null } | null } | null };
        const t = data as unknown as T;
        const st = await ladeStandorte();
        const v = await buildPlatzhalter(t, {
          // Belege-Mail: wie der Dialog (ohne Fahrer); Auftrags-Mail: mit Fahrer.
          fahrerName: def.id === 'auftrag' && t.fahrer ? fahrerName(t.fahrer, t.fahrer.user) : null,
          auftraggeberName: t.auftraggeber?.name ?? null,
          niederlassung: standortTeil(st, t.auftraggeber_id, t.niederlassung_id ?? null),
        });
        if (!ab) setWerte(v);
      } catch (e) {
        if (!ab) setFehler(e instanceof Error ? e.message : 'Vorschau nicht möglich');
      }
    })();
    return () => { ab = true; };
  }, [wahl, def.id, rechnungen]);

  const vorschau: Vorschau = useMemo(() => {
    if (def.id === 'rechnung') {
      if (!rechnung) return null;
      return rechnungMailText({ ...w, anlagen_satz: w.anlagen_satz ?? '' }, {
        rechnungsnummer: rechnung.rechnungsnummer, datum: rechnung.datum, brutto_summe: rechnung.brutto_summe,
        auftraggeber: rechnung.ag, niederlassung: rechnung.nl,
      }, { anlagen: mitAnlagen, erechnungHinweis: null });
    }
    if (!werte) return null;
    return { subject: resolveAuftragsText(w.subject, werte).replace(/\s+/g, ' ').trim(), body: resolveAuftragsText(w.body, werte) };
  }, [def.id, w, werte, rechnung, mitAnlagen]);

  return (
    <section className="card min-w-0 space-y-3 p-4 sm:p-5" data-testid="vorschau">
      <div className="flex flex-col gap-2">
        <label htmlFor="ev-vorschau" className="label">Vorschau mit {def.id === 'rechnung' ? 'Rechnung' : 'Tour'}</label>
        <select id="ev-vorschau" className="input" value={wahl} onChange={(e) => setWahl(e.target.value)}>
          {def.id === 'rechnung'
            ? rechnungen.map((r) => <option key={r.id} value={r.id}>{r.rechnungsnummer} · {formatDate(r.datum)}</option>)
            : touren.map((t) => <option key={t.id} value={t.id}>{t.tour_id ?? t.id.slice(0, 8)} · {t.start_stadt} → {t.ziel_stadt}{t.startdatum ? ` · ${formatDate(t.startdatum)}` : ''}</option>)}
        </select>
        {def.id === 'rechnung' && (
          <label className="flex items-center gap-2 text-xs text-maja-muted">
            <input type="checkbox" checked={mitAnlagen} onChange={(e) => setMitAnlagen(e.target.checked)} /> mit Anlagen-PDF
          </label>
        )}
      </div>
      {fehler && <p className="text-sm text-red-700 dark:text-red-300">{fehler}</p>}
      {!vorschau ? <p className="text-sm text-maja-muted">{(def.id === 'rechnung' ? rechnungen : touren).length === 0 ? 'Keine Daten für die Vorschau vorhanden.' : 'Vorschau wird erstellt …'}</p> : (
        <div className="space-y-2 text-sm">
          <div><span className="text-xs text-maja-muted">Betreff</span><div className="font-medium text-maja-ink" data-testid="vorschau-betreff">{vorschau.subject}</div></div>
          <pre className="whitespace-pre-wrap break-words rounded-md bg-maja-light/60 p-3 font-sans text-maja-ink" data-testid="vorschau-text">{vorschau.body}</pre>
          <p className="text-xs text-maja-muted">Leere Platzhalter-Zeilen entfallen beim Versand{def.id === 'rechnung' ? ' nicht (Rechnungs-Mail: einfache Ersetzung)' : ''}. Signatur wird angehängt.</p>
        </div>
      )}
    </section>
  );
}

// ====================================================================== Formular-Mails

export function FormularMailsPage() {
  const { tplId } = useParams<{ tplId: string }>();
  const guard = useTestGuard();
  const [tpl, setTpl] = useState<{ id: string; name: string; schema: FormSchema; pdfs: TemplatePdf[] } | null>(null);
  const [cfg, setCfg] = useState<EmailConfig | null>(null);
  const [gespeichert, setGespeichert] = useState<string>('');
  const [aenderung, setAenderung] = useState<Aenderung | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  const [meldung, setMeldung] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const laden = useCallback(async () => {
    let res = await supabase.from('formular_templates').select('id, name, schema, pdfs, email_config, email_config_geaendert_am, email_config_geaendert_von').eq('id', tplId ?? '').single();
    if (res.error) res = await supabase.from('formular_templates').select('id, name, schema, pdfs, email_config').eq('id', tplId ?? '').single() as typeof res;
    if (res.error || !res.data) { setFehler(res.error?.message ?? 'Formular-Vorlage nicht gefunden.'); return; }
    const d = res.data as unknown as { id: string; name: string; schema: FormSchema | null; pdfs: TemplatePdf[] | null; email_config: EmailConfig | null; email_config_geaendert_am?: string | null; email_config_geaendert_von?: string | null };
    const schema = d.schema && typeof d.schema === 'object' && 'sections' in d.schema ? d.schema : { sections: [] };
    setTpl({ id: d.id, name: d.name, schema, pdfs: Array.isArray(d.pdfs) ? d.pdfs : [] });
    setCfg(d.email_config ?? null);
    setGespeichert(JSON.stringify(d.email_config ?? null));
    const namen = d.email_config_geaendert_von ? await benutzerNamen([d.email_config_geaendert_von]) : {};
    setAenderung({ am: d.email_config_geaendert_am ?? null, von: d.email_config_geaendert_von ? namen[d.email_config_geaendert_von] ?? null : null });
  }, [tplId]);
  useEffect(() => { const t = window.setTimeout(() => { void laden(); }, 0); return () => window.clearTimeout(t); }, [laden]);

  const platzhalter = useMemo(() => (tpl ? formularPlatzhalter(tpl.schema) : []), [tpl]);
  const geaendert = JSON.stringify(cfg ?? null) !== gespeichert;

  async function speichern() {
    if (!tpl || guard('Testmodus — Vorlagen werden nicht gespeichert.')) return;
    setSaving(true); setFehler(null); setMeldung(null);
    // Nur email_config — Struktur, PDFs, Name des Formulars bleiben unberührt.
    const { error } = await supabase.from('formular_templates').update({ email_config: (cfg ?? null) as unknown as Json }).eq('id', tpl.id);
    setSaving(false);
    if (error) { setFehler(error.message); return; }
    setMeldung('Gespeichert.');
    await laden();
  }

  if (fehler && !tpl) return <p role="alert" className="text-sm text-red-700">{fehler}</p>;
  if (!tpl) return <Spinner label="Formular-Vorlage wird geladen …" />;
  return (
    <div className="max-w-4xl space-y-4">
      <div>
        <Link to="/einstellungen/email-vorlagen" className="text-xs text-maja-muted underline">← Alle E-Mail-Vorlagen</Link>
        <h2 className="text-lg font-semibold text-maja-navy">Formular-Mails: {tpl.name}</h2>
        <p className="text-sm text-maja-muted">
          Dieselben Einstellungen wie im Template-Editor (Reiter „Email"). Gespeichert werden nur die Mail-Einstellungen dieser Vorlage.{' '}
          <Link to={`/templates/${tpl.id}`} className="underline">Template-Editor öffnen</Link>
        </p>
        <p className="text-xs text-maja-muted" data-testid="vorlage-geaendert">Zuletzt geändert: {geaendertText(aenderung)}</p>
      </div>
      <TemplateEmailEditor config={cfg} onChange={(c) => { setCfg(c); setMeldung(null); }} pdfs={tpl.pdfs} placeholders={platzhalter} />
      {fehler && <div role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{fehler}</div>}
      <div className="sticky bottom-0 flex items-center gap-3 border-t border-maja-navy/10 bg-white/95 py-3 dark:bg-maja-ink/95">
        <button type="button" className="btn-primary" disabled={saving || !geaendert} onClick={() => void speichern()}>{saving ? 'Speichert …' : 'Speichern'}</button>
        {geaendert && <span className="text-xs text-amber-700 dark:text-amber-300">Ungespeicherte Änderungen</span>}
        {meldung && <span role="status" className="text-sm text-emerald-700 dark:text-emerald-300">{meldung}</span>}
      </div>
    </div>
  );
}
