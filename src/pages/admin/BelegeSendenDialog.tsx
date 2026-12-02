// „Belege senden" aus dem Dialog „Zusätze hinzufügen" (lib/belegeSenden).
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
import { fetchAttachmentBlob, type MailDetail } from '../../lib/emails';
import { loadMailboxes, type MailboxConfig } from '../../lib/mailboxSettings';
import { bodyWithSignatureHtml, signatureFromProfile } from '../../lib/emailSignature';
import { buildPlatzhalter, resolveAuftragsText, type AuftragsTour } from '../../lib/auftragsEmail';
import { EmailRecipientPicker, useEmailOptions } from '../../components/EmailRecipientPicker';
import { formatDate, formatDateTime } from '../../lib/touren';
import { mbText } from '../../lib/mailVersand';
import { istZweiKennzeichen, kennzeichenImSlot } from '../../lib/zusatzKennzeichen';
import {
  belegQuelle, belegeVersandEintragen, istBelegAnhang, ladeBelegeEmailVorlage, ladeBelegeVersand,
  speichereBelegeEmailVorlage, type BelegeVersand,
} from '../../lib/belegeSenden';

interface Props {
  tourId: string;
  mailbox: string;
  thread: MailDetail[];
  onClose: () => void;
  onGesendet: (meldung: string) => void;
}

interface BelegZeile {
  quelle: string;
  messageId: string;
  attachmentId: string;
  name: string;
  contentType: string;
  size: number;
  slot: 'hin' | 'rueck';
  gewaehlt: boolean;
  versendet: BelegeVersand | null;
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

  useEffect(() => {
    let ab = false;
    void (async () => {
      const [tRes, mbs, vorlage, hist] = await Promise.all([
        supabase.from('touren').select('*, auftraggeber:auftraggeber_id (name, email1)').eq('id', tourId).single(),
        loadMailboxes(),
        ladeBelegeEmailVorlage(),
        ladeBelegeVersand(tourId),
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
      const usable = mbs.filter((m) => m.address.trim() !== '');
      setMailboxes(usable);
      setFrom((usable.find((m) => m.key === vorlage.from) ?? usable[0])?.address ?? '');
      setSubject(resolveAuftragsText(vorlage.subject, werte).replace(/\s+/g, ' ').trim());
      setBody(resolveAuftragsText(vorlage.body, werte));
      if (t.auftraggeber?.email1) setTo([t.auftraggeber.email1]);
      const v = hist ?? [];
      setVerlauf(v);
      const zeilen: BelegZeile[] = [];
      for (const m of thread) {
        for (const a of m.attachments) {
          if (!istBelegAnhang(a)) continue;
          const quelle = belegQuelle(m.id, a.id);
          const versendet = v.find((x) => x.quellen.includes(quelle)) ?? null;
          // Standard: noch nicht versendete Belege
          zeilen.push({ quelle, messageId: m.id, attachmentId: a.id, name: a.name, contentType: a.contentType, size: a.size, slot: 'hin', gewaehlt: !versendet, versendet });
        }
      }
      setBelege(zeilen);
    })();
    return () => { ab = true; };
  }, [tourId, thread]);

  const zwei = istZweiKennzeichen(tour?.tourenart);
  const gewaehlt = belege.filter((b) => b.gewaehlt);
  const schonVersendet = gewaehlt.filter((b) => b.versendet);
  const kzFuer = (slot: 'hin' | 'rueck') => kennzeichenImSlot(tour?.kennzeichen, slot) ?? '';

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
      const blob = await fetchAttachmentBlob({ mailbox, messageId: b.messageId, attachmentId: b.attachmentId, disposition: 'attachment' });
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
                <p className="text-xs text-maja-muted">Diese Mail-Konversation enthält keine Bilder oder PDFs.</p>
              ) : (
                <ul className="divide-y divide-maja-navy/10 rounded-lg border border-maja-navy/10">
                  {belege.map((b) => (
                    <li key={b.quelle} className="flex flex-wrap items-center gap-2 px-3 py-2 text-sm" data-beleg={b.name}>
                      <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2">
                        <input type="checkbox" className="h-4 w-4" checked={b.gewaehlt}
                               onChange={() => setBelege((l) => l.map((x) => (x.quelle === b.quelle ? { ...x, gewaehlt: !x.gewaehlt } : x)))} />
                        <span className="truncate">{b.name}</span>
                        <span className="shrink-0 text-xs text-maja-muted">{mbText(b.size)}</span>
                      </label>
                      {b.versendet && (
                        <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-semibold text-emerald-800 dark:!bg-emerald-900/60 dark:!text-emerald-100"
                              title={`versendet am ${formatDateTime(b.versendet.gesendet_am)} an ${b.versendet.an.join(', ')}`}>
                          versendet {formatDateTime(b.versendet.gesendet_am)}
                        </span>
                      )}
                      {zwei ? (
                        <select aria-label={`Kennzeichen für ${b.name}`} className="input w-auto py-1 text-xs" value={b.slot}
                                onChange={(e) => setBelege((l) => l.map((x) => (x.quelle === b.quelle ? { ...x, slot: e.target.value as 'hin' | 'rueck' } : x)))}>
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

            <div className="flex flex-wrap justify-end gap-2">
              <button type="button" className="btn-secondary text-sm" onClick={() => void pdfAnsehen()} disabled={!!busy}>Belege-PDF ansehen</button>
              <button type="button" className="btn-secondary text-sm" onClick={onClose} disabled={!!busy}>Abbrechen</button>
              <button type="button" className="btn-primary text-sm" onClick={() => void senden()} disabled={!!busy}>
                {busy ? 'Bitte warten …' : 'Belege senden'}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
