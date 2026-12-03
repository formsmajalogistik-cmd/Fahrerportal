// „Belege senden" — aus dem Dialog „Zusätze hinzufügen", dem Tour-Detail
// und Eingänge (lib/belegeSenden).
//
// Der Versand geht von der TOUR aus (Migration 124): angeboten werden alle
// erfassten Belege der Tour — bei ABA/ABC oft aus zwei Mails (je Fahrzeug)
// —, gruppiert nach Kennzeichen (erst Hin, dann Rück) mit Herkunft. Noch
// nicht versendete sind vorausgewählt. Fehlen für ein Kennzeichen Belege
// (und gibt es kein „Keine Auslagen"), erscheint ein Hinweis mit
// „Trotzdem senden" / „Später senden" (Vermerk an der Tour).
//
// Vorschau der Mail (Empfänger, Betreff, Text mit den Daten dieser Tour,
// Anhänge) — alles editierbar. Die Belege sind die Bild-/PDF-Anhänge der
// Mail-Konversation; daraus entsteht ein Belege-PDF wie im Belege-Reiter
// (Kennzeichen je Beleg, mit dem AKTUELLEN Kennzeichen der Tour). Versand
// über denselben Weg wie in „Eingänge" (große Anhänge möglich). Der
// ursprüngliche Mail-Thread bleibt unberührt (keine Antwort an den Absender).
import { ladeStandorte, standortTeil } from '../../lib/niederlassungen';
import { useEffect, useMemo, useState } from 'react';
import { supabase } from '../../lib/supabase';
import { useAuth } from '../../auth/AuthContext';
import { useTestGuard } from '../../auth/TestModeContext';
import { sendEmail, uploadToOneDrive } from '../../lib/onedrive';
import type { MailDetail } from '../../lib/emails';
import { loadMailboxes, type MailboxConfig } from '../../lib/mailboxSettings';
import { bodyWithSignatureHtml, signatureFromProfile } from '../../lib/emailSignature';
import { buildPlatzhalter, resolveAuftragsText, type AuftragsTour } from '../../lib/auftragsEmail';
import { EmailRecipientPicker, useEmailOptions } from '../../components/EmailRecipientPicker';
import { formatDate, formatDateTime } from '../../lib/touren';
import { mbText } from '../../lib/mailVersand';
import { istZweiKennzeichen, kennzeichenImSlot, kzNorm } from '../../lib/zusatzKennzeichen';
import { istKeineAuslagen } from '../../lib/zusatzArten';
import {
  belegAnhangLaden, belegeErfassen, belegeVermerkSetzen, belegQuelle, belegQuellenVorhanden, belegSlotSetzen, belegeVersandEintragen,
  istBelegAnhang, ladeBelegQuellen, ladeBelegeEmailVorlage, ladeBelegeVersand, speichereBelegeEmailVorlage, type BelegeVersand,
} from '../../lib/belegeSenden';

interface Props {
  tourId: string;
  /** Postfach + Konversation, wenn aus „Zusätze hinzufügen" geöffnet (sonst nur die erfassten Belege der Tour). */
  mailbox?: string;
  thread?: MailDetail[];
  onClose: () => void;
  onGesendet: (meldung: string) => void;
}

type Slot = 'hin' | 'rueck';

interface BelegZeile {
  quelle: string;
  /** id in tour_beleg_quellen (null = nur aus der offenen Mail, noch nicht erfasst). */
  id: string | null;
  mailbox: string;
  messageId: string;
  attachmentId: string;
  internetMessageId: string | null;
  name: string;
  contentType: string;
  size: number;
  slot: Slot;
  gewaehlt: boolean;
  versendet: BelegeVersand | null;
  herkunft: string;
}

function herkunftText(datum: string | null | undefined, absender: string | null | undefined): string {
  const teile = [datum ? `Mail vom ${formatDateTime(datum)}` : 'Mail', absender ? absender : null].filter(Boolean);
  return teile.join(' · ');
}

type TourDaten = AuftragsTour & { auftraggeber: { name: string; email1: string | null } | null };

export function BelegeSendenDialog({ tourId, mailbox, thread, onClose, onGesendet }: Props) {
  const guard = useTestGuard();
  const { profile } = useAuth();
  const sig = useMemo(() => signatureFromProfile(profile), [profile]);
  const { options, loading: optionsLoading, toggleFavorit } = useEmailOptions();
  const [tour, setTour] = useState<TourDaten | null>(null);
  const [mailboxes, setMailboxes] = useState<MailboxConfig[]>([]);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState<string[]>([]);
  const [cc, setCc] = useState<string[]>([]);
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const [belege, setBelege] = useState<BelegZeile[]>([]);
  const [verlauf, setVerlauf] = useState<BelegeVersand[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  const [hinweis, setHinweis] = useState<string | null>(null);
  const [zusaetze, setZusaetze] = useState<Array<{ kategorie: string; kennzeichen: string | null; kennzeichen_slot?: string | null }>>([]);
  const [schema124, setSchema124] = useState(false);

  useEffect(() => {
    let ab = false;
    void (async () => {
      const [tRes, mbs, vorlage, hist, gespeichert, zRes, mitQuellen] = await Promise.all([
        supabase.from('touren').select('*, auftraggeber:auftraggeber_id (name, email1)').eq('id', tourId).single(),
        loadMailboxes(),
        ladeBelegeEmailVorlage(),
        ladeBelegeVersand(tourId),
        ladeBelegQuellen(tourId),
        supabase.from('tour_zusaetze').select('kategorie, kennzeichen, kennzeichen_slot').eq('tour_id', tourId),
        belegQuellenVorhanden(),
      ]);
      if (ab) return;
      if (tRes.error || !tRes.data) { setFehler(tRes.error?.message ?? 'Tour nicht gefunden.'); return; }
      const t = tRes.data as unknown as TourDaten;
      const tt = t as unknown as { auftraggeber_id?: string | null; niederlassung_id?: string | null };
      const standorte = await ladeStandorte().catch(() => null);
      const werte = await buildPlatzhalter(t, {
        auftraggeberName: t.auftraggeber?.name ?? null,
        niederlassung: standortTeil(standorte, tt.auftraggeber_id ?? null, tt.niederlassung_id ?? null),
      });
      if (ab) return;
      setTour(t);
      setSchema124(mitQuellen);
      setZusaetze(((zRes.data ?? []) as Array<{ kategorie: string; kennzeichen: string | null; kennzeichen_slot?: string | null }>));
      const usable = mbs.filter((m) => m.address.trim() !== '');
      setMailboxes(usable);
      setFrom((usable.find((m) => m.key === vorlage.from) ?? usable[0])?.address ?? '');
      setSubject(resolveAuftragsText(vorlage.subject, werte).replace(/\s+/g, ' ').trim());
      setBody(resolveAuftragsText(vorlage.body, werte));
      if (t.auftraggeber?.email1) setTo([t.auftraggeber.email1]);
      const v = hist ?? [];
      setVerlauf(v);
      const versendetFuer = (quelle: string) => v.find((x) => x.quellen.includes(quelle)) ?? null;
      // 1) Erfasste Belege der Tour (aus allen Mails)
      const zeilen: BelegZeile[] = gespeichert.map((q) => {
        const versendet = versendetFuer(q.quelle);
        return {
          quelle: q.quelle, id: q.id, mailbox: q.mailbox, messageId: q.message_id, attachmentId: q.attachment_id, internetMessageId: q.internet_message_id,
          name: q.name, contentType: q.content_type, size: Number(q.groesse ?? 0), slot: (q.slot ?? 'hin') as Slot,
          gewaehlt: !versendet, versendet, herkunft: herkunftText(q.mail_datum, q.absender),
        };
      });
      // 2) Anhänge der gerade offenen Mail, die (noch) nicht erfasst sind
      for (const m of thread ?? []) {
        for (const a of m.attachments) {
          if (!istBelegAnhang(a)) continue;
          const quelle = belegQuelle(m.id, a.id);
          const schonDa = zeilen.some((z) => z.quelle === quelle
            || (!!m.internetMessageId && z.internetMessageId === m.internetMessageId && z.name === a.name && (!z.size || z.size === a.size)));
          if (schonDa) continue;
          const versendet = versendetFuer(quelle);
          zeilen.push({
            quelle, id: null, mailbox: mailbox ?? '', messageId: m.id, attachmentId: a.id, internetMessageId: m.internetMessageId ?? null,
            name: a.name, contentType: a.contentType, size: a.size, slot: 'hin', gewaehlt: !versendet, versendet,
            herkunft: herkunftText(m.receivedDateTime, m.from?.address ?? m.from?.name),
          });
        }
      }
      setBelege(zeilen);
    })();
    return () => { ab = true; };
  }, [tourId, thread, mailbox]);

  const zwei = istZweiKennzeichen(tour?.tourenart);
  // PDF und Versand: erst Hin, dann Rück (innerhalb in Mail-Reihenfolge).
  const gewaehlt = useMemo(() => {
    const g = belege.filter((b) => b.gewaehlt);
    return zwei ? [...g.filter((b) => b.slot === 'hin'), ...g.filter((b) => b.slot === 'rueck')] : g;
  }, [belege, zwei]);
  const schonVersendet = gewaehlt.filter((b) => b.versendet);
  const kzFuer = (slot: 'hin' | 'rueck') => kennzeichenImSlot(tour?.kennzeichen, slot) ?? '';

  /** ABA/ABC: Kennzeichen ohne Belege und ohne „Keine Auslagen". */
  const fehlend = useMemo(() => {
    if (!zwei || !tour) return [] as Array<{ slot: Slot; text: string }>;
    const out: Array<{ slot: Slot; text: string }> = [];
    for (const slot of ['hin', 'rueck'] as const) {
      const kz = kennzeichenImSlot(tour.kennzeichen, slot);
      if (belege.some((x) => x.slot === slot)) continue;
      const keine = zusaetze.some((z) => istKeineAuslagen(z.kategorie)
        && (z.kennzeichen_slot === slot || (!!kz && kzNorm(z.kennzeichen) === kzNorm(kz))));
      if (keine) continue;
      out.push({ slot, text: `Für ${slot === 'hin' ? 'Hin' : 'Rück'}-Kennzeichen ${kz ?? '(noch offen)'} liegen noch keine Belege vor.` });
    }
    return out;
  }, [zwei, tour, belege, zusaetze]);

  /** Belege der offenen Mail für die Tour merken (damit sie später überall auftauchen). */
  async function erfassen() {
    if (!tour || !thread || !mailbox || !schema124) return;
    const neu = belege.filter((b) => !b.id);
    if (neu.length === 0) return;
    await belegeErfassen(tour.id, mailbox, thread, null).catch((e) => console.warn('[BelegeSenden] Erfassen fehlgeschlagen', e));
    // gewählte Plätze der neuen Zeilen übernehmen
    const gespeichert = await ladeBelegQuellen(tour.id);
    await Promise.all(neu.map((b) => {
      const q = gespeichert.find((x) => x.quelle === b.quelle);
      return q && q.slot !== b.slot ? belegSlotSetzen(q.id, b.slot).catch(() => {}) : Promise.resolve();
    }));
  }

  async function slotAendern(b: BelegZeile, slot: Slot) {
    setBelege((l) => l.map((x) => (x.quelle === b.quelle ? { ...x, slot } : x)));
    if (b.id) await belegSlotSetzen(b.id, slot).catch((e) => setFehler(e instanceof Error ? e.message : 'Kennzeichen nicht gespeichert'));
  }

  async function spaeter() {
    if (!tour) return;
    if (guard()) return;
    setBusy('Vermerk wird gesetzt …');
    try {
      await erfassen();
      await belegeVermerkSetzen(tour.id, fehlend.map((f) => f.text).join(' ') || null);
      onGesendet('Nicht gesendet — Vermerk „Belege noch nicht versendet" an der Tour gesetzt.');
    } catch (e) {
      setFehler(e instanceof Error ? e.message : 'Vermerk nicht gespeichert.');
    } finally {
      setBusy(null);
    }
  }

  async function belegePdf(): Promise<{ blob: Blob; anzahlBilder: number }> {
    // Einzelseiten-Layout (ein Beleg je Seite) — für Mails besser lesbar
    // als das Raster des Belege-Reiters. PDF-Belege werden Seite für Seite
    // unverändert übernommen; Fotos wie im Belege-Reiter aufbereitet.
    const [{ generateBelegePdfEinzeln }, { pdfToJpegPages }, { compressImage }] = await Promise.all([
      import('./belege/belegPdf'), import('../../lib/pdfSeiten'), import('../../lib/photo'),
    ]);
    const belegListe: import('./belege/belegPdf').EinzelBeleg[] = [];
    for (const [i, b] of gewaehlt.entries()) {
      setBusy(`Beleg ${i + 1} von ${gewaehlt.length} wird vorbereitet …`);
      const blob = await belegAnhangLaden({
        id: b.id ?? '', gespeichert: !!b.id, mailbox: b.mailbox || mailbox || '', message_id: b.messageId, attachment_id: b.attachmentId,
        internet_message_id: b.internetMessageId, name: b.name, groesse: b.size,
      });
      const kennzeichen = kzFuer(b.slot) || null;
      if (b.contentType === 'application/pdf') {
        belegListe.push({ art: 'pdf', bytes: new Uint8Array(await blob.arrayBuffer()), kennzeichen, name: b.name });
      } else {
        belegListe.push({ art: 'bild', blob: await compressImage(new File([blob], b.name, { type: b.contentType })), kennzeichen, name: b.name });
      }
    }
    setBusy('Belege-PDF wird erstellt …');
    const titel = tour ? `Belege ${tour.tour_id ?? ''} — ${tour.ziel_stadt}${tour.enddatum ? `, ${formatDate(tour.enddatum)}` : ''}` : 'Belege';
    const pdf = await generateBelegePdfEinzeln(belegListe, {
      titel,
      // Nicht lesbares PDF (z.B. verschlüsselt): Seiten als Bilder.
      pdfAlsBilder: async (bytes, name) => Promise.all((await pdfToJpegPages(new File([bytes as BlobPart], name, { type: 'application/pdf' }))).map((f) => compressImage(f))),
    });
    return { blob: pdf, anzahlBilder: belegListe.length };
  }

  async function pdfAnsehen() {
    if (gewaehlt.length === 0) { setFehler('Bitte mindestens einen Beleg auswählen.'); return; }
    setFehler(null);
    try {
      const { blob } = await belegePdf();
      window.open(URL.createObjectURL(blob), '_blank', 'noopener');
    } catch (e) {
      setFehler(e instanceof Error ? e.message : 'Belege-PDF konnte nicht erstellt werden.');
    } finally {
      setBusy(null);
    }
  }

  async function senden() {
    if (!tour) return;
    if (to.length === 0) { setFehler('Bitte mindestens einen Empfänger angeben.'); return; }
    if (gewaehlt.length === 0) { setFehler('Bitte mindestens einen Beleg auswählen.'); return; }
    if (guard()) return;
    setFehler(null);
    try {
      const { blob } = await belegePdf();
      const nr = (tour.tour_id ?? 'Tour').replace(/[^A-Za-z0-9_-]+/g, '_');
      const dateiname = `Belege_${nr}.pdf`;
      const pfad = `Maja-Logistik/Tour-Dokumente/${tour.id}/${Date.now()}_${dateiname}`;
      setBusy(`Belege-PDF wird abgelegt (${mbText(blob.size)}) …`);
      await uploadToOneDrive(pfad, blob);
      setBusy('Mail wird gesendet …');
      await erfassen();
      const result = await sendEmail({
        to, cc: cc.length > 0 ? cc : undefined, subject, body,
        bodyHtml: bodyWithSignatureHtml({ body, sig }),
        from: from || undefined,
        attachments: [{ name: dateiname, contentType: 'application/pdf', onedrive_path: pfad }],
      });
      await belegeVersandEintragen({
        tour_id: tour.id, an: to, cc, betreff: subject, pdf_pfad: pfad, anzahl_belege: gewaehlt.length,
        quellen: gewaehlt.map((b) => b.quelle),
        kennzeichen: [...new Set(gewaehlt.map((b) => kzFuer(b.slot)).filter(Boolean))],
      }).catch((e) => console.warn('[BelegeSenden] Vermerk nicht gespeichert', e));
      const fehlt = result.missing.length > 0 ? ` (Anhang fehlte: ${result.missing.join(', ')})` : '';
      onGesendet(`${gewaehlt.length} ${gewaehlt.length === 1 ? 'Beleg' : 'Belege'} an ${to.join(', ')} gesendet${fehlt}.`);
    } catch (e) {
      setFehler(e instanceof Error ? e.message : 'Versand fehlgeschlagen.');
    } finally {
      setBusy(null);
    }
  }

  async function alsVorlage() {
    try {
      await speichereBelegeEmailVorlage({ from: mailboxes.find((m) => m.address === from)?.key ?? 'mail_inbox_2', subject: rohVorlage.subject, body: rohVorlage.body });
      setHinweis('Vorlage gespeichert.');
    } catch (e) {
      setFehler(e instanceof Error ? e.message : 'Vorlage nicht gespeichert.');
    }
  }
  // Vorlage = aktuelle Texte mit den Tourwerten wieder als Platzhalter.
  const rohVorlage = useMemo(() => {
    if (!tour) return { subject, body };
    const ersetze = (txt: string) => {
      let out = txt;
      const paare: Array<[string | null | undefined, string]> = [
        [tour.tour_id, '{tour_id}'], [kzFuer('hin'), '{kennzeichen}'], [kzFuer('rueck'), '{kennzeichen_rueck}'], [tour.ziel_stadt, '{stadt_ziel}'],
      ];
      for (const [wert, token] of paare) if (wert && wert.trim()) out = out.split(wert).join(token);
      return out;
    };
    return { subject: ersetze(subject), body: ersetze(body) };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tour, subject, body]);

  return (
    <div className="fixed inset-0 z-40 flex items-start justify-center overflow-auto bg-maja-ink/40 px-3 py-6">
      <div role="dialog" aria-modal="true" aria-labelledby="bs-titel" data-testid="belege-senden" className="card w-full max-w-3xl space-y-4 p-5">
        <div className="flex items-start justify-between gap-2">
          <div>
            <h2 id="bs-titel" className="text-lg font-semibold text-maja-navy">Belege senden</h2>
            {tour && (
              <p className="text-xs text-maja-muted">
                {tour.tour_id} · {tour.start_stadt} → {tour.ziel_stadt}{tour.rueckfuehrung_stadt ? ` → ${tour.rueckfuehrung_stadt}` : ''} · Kennzeichen {kzFuer('hin') || 'noch offen'}{zwei ? ` / ${kzFuer('rueck') || 'noch offen'}` : ''}
              </p>
            )}
          </div>
          <button type="button" className="btn-secondary text-sm" onClick={onClose} disabled={!!busy}>Schließen</button>
        </div>

        {!tour ? <p className="text-sm text-maja-muted">{fehler ?? 'Wird geladen …'}</p> : (
          <>
            <div>
              <label htmlFor="bs-from" className="label">Von</label>
              <select id="bs-from" className="input" value={from} onChange={(e) => setFrom(e.target.value)}>
                {mailboxes.map((m) => <option key={m.key} value={m.address}>{m.address}{m.label ? ` (${m.label})` : ''}</option>)}
              </select>
            </div>
            <EmailRecipientPicker label="An" value={to} onChange={setTo} options={options} optionsLoading={optionsLoading} onToggleFavorit={(o) => void toggleFavorit(o)} />
            <EmailRecipientPicker label="CC" value={cc} onChange={setCc} options={options} optionsLoading={optionsLoading} onToggleFavorit={(o) => void toggleFavorit(o)} />
            <div>
              <label htmlFor="bs-betreff" className="label">Betreff</label>
              <input id="bs-betreff" className="input" value={subject} onChange={(e) => setSubject(e.target.value)} />
            </div>
            <div>
              <div className="flex items-baseline justify-between gap-2">
                <label htmlFor="bs-text" className="label">Text</label>
                <button type="button" className="text-xs font-medium text-maja-accent hover:underline" onClick={() => void alsVorlage()}>Als Vorlage speichern</button>
              </div>
              <textarea id="bs-text" className="input min-h-[10rem]" value={body} onChange={(e) => setBody(e.target.value)} />
              <p className="mt-0.5 text-[11px] text-maja-muted">Die Signatur aus dem Profil wird angehängt.</p>
            </div>

            <section className="space-y-2">
              <h3 className="text-sm font-semibold text-maja-navy">Belege ({gewaehlt.length} von {belege.length} ausgewählt)</h3>
              {belege.length === 0 ? (
                <p className="text-xs text-maja-muted">{thread ? 'Diese Mail-Konversation enthält keine Bilder oder PDFs.' : 'Für diese Tour sind noch keine Belege erfasst — Belege kommen über „Zusätze hinzufügen" aus der Mail.'}</p>
              ) : (
                <div className="space-y-2">
                  {(zwei ? (['hin', 'rueck'] as const) : (['hin'] as const)).map((slot) => {
                    const gruppe = zwei ? belege.filter((b) => b.slot === slot) : belege;
                    return (
                      <div key={slot} data-gruppe={slot}>
                        {zwei && (
                          <h4 className="mb-1 text-xs font-semibold uppercase tracking-wide text-maja-muted">
                            {slot === 'hin' ? 'Hin' : 'Rück'} — {kzFuer(slot) || 'Kennzeichen noch offen'} ({gruppe.length})
                          </h4>
                        )}
                        {gruppe.length === 0 ? (
                          <p className="rounded-lg border border-dashed border-maja-navy/20 px-3 py-2 text-xs text-maja-muted">Keine Belege.</p>
                        ) : (
                          <ul className="divide-y divide-maja-navy/10 rounded-lg border border-maja-navy/10">
                            {gruppe.map((b) => (
                              <li key={b.quelle} className="flex flex-wrap items-center gap-2 px-3 py-2 text-sm" data-beleg={b.name}>
                                <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2">
                                  <input type="checkbox" className="h-4 w-4" checked={b.gewaehlt}
                                         onChange={() => setBelege((l) => l.map((x) => (x.quelle === b.quelle ? { ...x, gewaehlt: !x.gewaehlt } : x)))} />
                                  <span className="min-w-0">
                                    <span className="block truncate">{b.name} <span className="text-xs text-maja-muted">{mbText(b.size)}</span></span>
                                    <span className="block truncate text-[11px] text-maja-muted" data-testid="beleg-herkunft">{b.herkunft}</span>
                                  </span>
                                </label>
                                {b.versendet && (
                                  <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-semibold text-emerald-800 dark:!bg-emerald-900/60 dark:!text-emerald-100"
                                        title={`versendet am ${formatDateTime(b.versendet.gesendet_am)} an ${b.versendet.an.join(', ')}`}>
                                    versendet am {formatDateTime(b.versendet.gesendet_am)} an {b.versendet.an.join(', ')}
                                  </span>
                                )}
                                {zwei ? (
                                  <select aria-label={`Kennzeichen für ${b.name}`} className="input w-auto py-1 text-xs" value={b.slot}
                                          onChange={(e) => void slotAendern(b, e.target.value as Slot)}>
                                    <option value="hin">{kzFuer('hin') || 'Hin (noch offen)'} (Hin)</option>
                                    <option value="rueck">{kzFuer('rueck') || 'Rück (noch offen)'} (Rück)</option>
                                  </select>
                                ) : (
                                  <span className="rounded-full bg-maja-light px-2 py-0.5 text-[10px] font-semibold text-maja-navy">{kzFuer('hin') || 'ohne Kennzeichen'}</span>
                                )}
                              </li>
                            ))}
                          </ul>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
              {schonVersendet.length > 0 && (
                <p className="text-xs text-amber-800 dark:!text-amber-200" data-testid="belege-schon-versendet">
                  {schonVersendet.length} der ausgewählten Belege wurden bereits versendet — sie werden erneut gesendet.
                </p>
              )}
            </section>

            {verlauf.length > 0 && (
              <section className="space-y-1" data-testid="belege-verlauf">
                <h3 className="text-sm font-semibold text-maja-navy">Bereits versendet</h3>
                <ul className="space-y-0.5 text-xs text-maja-muted">
                  {verlauf.map((v) => (
                    <li key={v.id}>{formatDateTime(v.gesendet_am)} an {v.an.join(', ')} — {v.anzahl_belege} {v.anzahl_belege === 1 ? 'Beleg' : 'Belege'}{v.gesendet_von_name ? ` (${v.gesendet_von_name})` : ''}</li>
                  ))}
                </ul>
              </section>
            )}

            {fehler && <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:!bg-red-950/40 dark:!text-red-200">{fehler}</p>}
            {hinweis && <p role="status" className="text-xs text-emerald-700 dark:!text-emerald-300">{hinweis}</p>}
            {busy && <p role="status" className="text-sm text-maja-muted">{busy}</p>}

            {fehlend.length > 0 && (
              <div role="status" className="space-y-1 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:!bg-amber-900/30 dark:!text-amber-100" data-testid="belege-unvollstaendig">
                {fehlend.map((f) => <p key={f.slot}>⚠ {f.text}</p>)}
                <p className="text-xs">Trotzdem jetzt senden oder später, wenn die übrigen Belege da sind{schema124 ? ' (die Tour bekommt dann den Vermerk „Belege noch nicht versendet")' : ''}.</p>
              </div>
            )}

            <div className="flex flex-wrap justify-end gap-2">
              <button type="button" className="btn-secondary text-sm" onClick={() => void pdfAnsehen()} disabled={!!busy}>Belege-PDF ansehen</button>
              <button type="button" className="btn-secondary text-sm" onClick={onClose} disabled={!!busy}>Abbrechen</button>
              {fehlend.length > 0 && schema124 && (
                <button type="button" className="btn-secondary text-sm" onClick={() => void spaeter()} disabled={!!busy}>Später senden</button>
              )}
              <button type="button" className="btn-primary text-sm" onClick={() => void senden()} disabled={!!busy}>
                {busy ? 'Bitte warten …' : fehlend.length > 0 ? 'Trotzdem senden' : 'Belege senden'}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
