import { useEffect, useState, type FormEvent, useMemo } from 'react';
import { anlagenSchemaVorhanden, parseUmfang, type AnlagenUmfang } from '../../lib/rechnungAnlagen';
import { anlagenModusAus, STANDARD_GRENZE_MB, type AnlagenModus } from '../../lib/rechnungEinbetten';
import { supabase } from '../../lib/supabase';
import { XIcon } from '../../components/icons';
import type { Auftraggeber, AuftraggeberKontakt } from '../../types/db';
import { RechnungsadressenEditor } from './RechnungsadressenEditor';
import { NiederlassungenEditor } from './NiederlassungenEditor';
import { niederlassungenVorhanden, standorteNeuLaden } from '../../lib/niederlassungen';
import { RechnungsformatEditor } from './RechnungsformatEditor';
import type { Rechnungsformat } from '../../lib/rechnungsformat';
import type { Json } from '../../types/supabase';
import { ERechnungFelder, type ERechnungFelderWert } from '../../components/erechnung/ERechnungFelder';
import { normLandCode } from '../../lib/erechnung/stammdaten';
import { useERechnungSchema } from '../../lib/erechnung/useERechnungSchema';

interface Props {
  initial: Auftraggeber | null;
  onClose: () => void;
  onSaved: () => void;
  /** Nächste freie Kundennummer — bei Neuanlage vorbelegt, bleibt
   *  editierbar. */
  kundennummerVorschlag?: string;
  /** Bereits vergebene Nummern — für den Duplikat-Hinweis. */
  vergebeneNummern?: string[];
}

interface KontaktDraft {
  key: string;
  id: string | null;
  name: string;
  telefon: string;
  email: string;
  position: string;
}

function newKontakt(): KontaktDraft {
  return {
    key: `new-${Math.random().toString(36).slice(2, 10)}`,
    id: null,
    name: '',
    telefon: '',
    email: '',
    position: '',
  };
}

function fromServer(k: AuftraggeberKontakt): KontaktDraft {
  return {
    key: k.id,
    id: k.id,
    name: k.name,
    telefon: k.telefon ?? '',
    email: k.email ?? '',
    position: k.position ?? '',
  };
}

export function AuftraggeberEditDialog({ initial, onClose, onSaved, kundennummerVorschlag, vergebeneNummern }: Props) {
  const isNew = !initial;
  const [name, setName]       = useState(initial?.name ?? '');
  const [strasse, setStrasse] = useState(initial?.strasse ?? '');
  const [plz, setPlz]         = useState(initial?.plz ?? '');
  const [ort, setOrt]         = useState(initial?.ort ?? '');
  // Niederlassungen (Migration 118): Bezeichnung des Hauptsitzes (leer = Ort)
  const [hauptsitzBez, setHauptsitzBez] = useState(initial?.hauptsitz_bezeichnung ?? '');
  const [nlSchema, setNlSchema] = useState(false);
  useEffect(() => { void niederlassungenVorhanden().then(setNlSchema); }, []);
  // Anlagen-PDF zur Rechnung (Migration 123) — Niederlassungen erben.
  const [anlagenSchema, setAnlagenSchema] = useState(false);
  useEffect(() => { void anlagenSchemaVorhanden().then(setAnlagenSchema); }, []);
  const initialAnlagen = initial as { anlagen_mit_rechnung?: boolean; anlagen_umfang?: unknown; anlagen_modus?: string | null; anlagen_grenze_mb?: number | null } | null | undefined;
  // Migration 125: Auswahl keine | separat | einbetten (+ Warngrenze der Rechnungsdatei)
  const [modus125, setModus125] = useState(false);
  useEffect(() => {
    void supabase.from('auftraggeber').select('anlagen_modus').limit(1).then(({ error }) => setModus125(!error));
  }, []);
  const [anlagenModus, setAnlagenModus] = useState<AnlagenModus>(anlagenModusAus(initialAnlagen));
  const anlagenAktiv = anlagenModus !== 'keine';
  const [anlagenGrenze, setAnlagenGrenze] = useState<string>(initialAnlagen?.anlagen_grenze_mb ? String(initialAnlagen.anlagen_grenze_mb).replace('.', ',') : '');
  const [anlagenUmfang, setAnlagenUmfang] = useState<AnlagenUmfang>(() => parseUmfang(initialAnlagen?.anlagen_umfang));
  const [email1, setEmail1]   = useState(initial?.email1 ?? '');
  const [email2, setEmail2]   = useState(initial?.email2 ?? '');
  const [externeAppName, setExterneAppName] = useState(initial?.externe_app_name ?? '');
  const [externeAppUrl,  setExterneAppUrl]  = useState(initial?.externe_app_url  ?? '');

  // Rechnungs-Metadaten
  // Neuanlage: nächste freie Nummer vorbelegen (editierbar).
  const [kundennummer,   setKundennummer]   = useState(
    initial?.kundennummer ?? (initial ? '' : (kundennummerVorschlag ?? '')),
  );
  const kundennummerDuplikat = useMemo(() => {
    const v = kundennummer.trim();
    if (!v) return false;
    return (vergebeneNummern ?? [])
      .filter((x) => x.trim() !== (initial?.kundennummer ?? '').trim())
      .some((x) => x.trim() === v);
  }, [kundennummer, vergebeneNummern, initial]);

  const [sachbearbeiter, setSachbearbeiter] = useState(initial?.sachbearbeiter ?? '');
  const [kundenUid,      setKundenUid]      = useState(initial?.kunden_uid ?? '');
  const [zahlungsziel,   setZahlungsziel]   = useState<string>(
    initial?.zahlungsziel_tage != null ? String(initial.zahlungsziel_tage) : '',
  );
  // E-Rechnung (Migration 115) — nur sichtbar/gespeichert, wenn das
  // Schema da ist. Neuer Auftraggeber: Ländercode DE vorbelegt;
  // Bestand ohne Ländercode bleibt leer (Vorschlag aus dem Probelauf).
  const schemaOk = useERechnungSchema();
  const [eRechnung, setERechnung] = useState<ERechnungFelderWert>({
    landCode: initial ? (initial.land_code ?? '') : 'DE',
    format: initial?.erechnung_format ?? 'pdf',
    email: initial?.erechnung_email ?? '',
    referenz: initial?.kaeufer_referenz ?? '',
  });
  const [rechnungsformat, setRechnungsformat] = useState<Rechnungsformat | null>(
    (initial?.rechnungsformat as Rechnungsformat | null) ?? null,
  );

  // Erst nach dem Speichern eines NEUEN Auftraggebers haben wir eine ID
  // für die rechnungsadressen — bis dahin disabelen wir den Bereich.
  const [auftraggeberIdLive, setAuftraggeberIdLive] = useState<string | null>(initial?.id ?? null);

  // Kontakte
  const [serverKontakte, setServerKontakte] = useState<AuftraggeberKontakt[]>([]);
  const [kontakte, setKontakte]             = useState<KontaktDraft[]>([]);

  const [saving, setSaving] = useState(false);
  const [error, setError]   = useState<string | null>(null);

  useEffect(() => {
    if (!initial) {
      // Neuer Auftraggeber → leere Liste, ggf. legacy `kontakt` als ersten Eintrag.
      setKontakte([]);
      setServerKontakte([]);
      return;
    }
    void (async () => {
      const { data } = await supabase
        .from('auftraggeber_kontakte')
        .select('*')
        .eq('auftraggeber_id', initial.id)
        .order('created_at', { ascending: true });
      const list = Array.isArray(data) ? data : [];
      setServerKontakte(list);
      if (list.length > 0) {
        setKontakte(list.map(fromServer));
      } else if (initial.kontakt && initial.kontakt.trim()) {
        // Legacy single-kontakt-Feld als ersten Kontakt vorbelegen.
        const fresh = newKontakt();
        fresh.name = initial.kontakt.trim();
        setKontakte([fresh]);
      } else {
        setKontakte([]);
      }
    })();
  }, [initial]);

  function updateK(key: string, patch: Partial<KontaktDraft>) {
    setKontakte((ks) => ks.map((k) => (k.key === key ? { ...k, ...patch } : k)));
  }
  function removeK(key: string) {
    setKontakte((ks) => ks.filter((k) => k.key !== key));
  }
  function addK() {
    setKontakte((ks) => [...ks, newKontakt()]);
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!name.trim()) { setError('Name ist Pflicht.'); return; }
    if (schemaOk && eRechnung.landCode.trim() && !normLandCode(eRechnung.landCode)) {
      setError('Ländercode: bitte zwei Buchstaben angeben (z.B. DE).');
      return;
    }
    setError(null);
    setSaving(true);
    try {
      // Auftraggeber speichern (kontakt-Legacy-Feld auf primären Kontakt-Namen
      // synchronisieren, damit alte Anzeigen weiter sinnvolle Werte zeigen).
      const primaerKontaktName = kontakte[0]?.name.trim() || null;
      const zahlungszielN = zahlungsziel.trim() ? Number(zahlungsziel) : null;
      const payload = {
        name: name.trim(),
        kontakt: primaerKontaktName,
        strasse: strasse.trim() || null,
        plz:     plz.trim() || null,
        ort:     ort.trim() || null,
        email1:  email1.trim() || null,
        email2:  email2.trim() || null,
        externe_app_name: externeAppName.trim() || null,
        externe_app_url:  externeAppUrl.trim()  || null,
        kundennummer:   kundennummer.trim()   || null,
        sachbearbeiter: sachbearbeiter.trim() || null,
        kunden_uid:     kundenUid.trim()      || null,
        zahlungsziel_tage: zahlungszielN != null && Number.isFinite(zahlungszielN) ? zahlungszielN : null,
        rechnungsformat: (rechnungsformat as unknown as Json | null) ?? null,
        ...(nlSchema ? { hauptsitz_bezeichnung: hauptsitzBez.trim() || null } : {}),
        ...(anlagenSchema ? { anlagen_mit_rechnung: anlagenAktiv, anlagen_umfang: anlagenUmfang as unknown as Json } : {}),
        ...(modus125 ? {
          anlagen_modus: anlagenModus,
          anlagen_grenze_mb: Number(anlagenGrenze.replace(',', '.')) > 0 ? Number(anlagenGrenze.replace(',', '.')) : null,
        } : {}),
        ...(schemaOk ? {
          land_code: normLandCode(eRechnung.landCode),
          erechnung_format: eRechnung.format,
          erechnung_email: eRechnung.email.trim() || null,
          kaeufer_referenz: eRechnung.referenz.trim() || null,
        } : {}),
      };
      let auftraggeberId: string;
      if (isNew) {
        const { data, error: err } = await supabase
          .from('auftraggeber').insert(payload).select('id').single();
        if (err) throw err;
        auftraggeberId = data.id;
        setAuftraggeberIdLive(auftraggeberId);
      } else {
        const { error: err } = await supabase
          .from('auftraggeber').update(payload).eq('id', initial!.id);
        if (err) throw err;
        auftraggeberId = initial!.id;
      }

      // Kontakte diffen
      const draftIds = new Set(kontakte.map((k) => k.id).filter((id): id is string => !!id));
      const toDelete = serverKontakte.filter((s) => !draftIds.has(s.id)).map((s) => s.id);
      const toInsert = kontakte
        .filter((k) => k.id === null && k.name.trim())
        .map((k) => ({
          auftraggeber_id: auftraggeberId,
          name: k.name.trim(),
          telefon: k.telefon.trim() || null,
          email: k.email.trim() || null,
          position: k.position.trim() || null,
        }));
      const toUpdate = kontakte.filter((k) => k.id !== null && k.name.trim());

      if (toDelete.length > 0) {
        const { error: err } = await supabase
          .from('auftraggeber_kontakte').delete().in('id', toDelete);
        if (err) throw err;
      }
      if (toInsert.length > 0) {
        const { error: err } = await supabase
          .from('auftraggeber_kontakte').insert(toInsert);
        if (err) throw err;
      }
      for (const u of toUpdate) {
        const { error: err } = await supabase
          .from('auftraggeber_kontakte').update({
            name: u.name.trim(),
            telefon: u.telefon.trim() || null,
            email: u.email.trim() || null,
            position: u.position.trim() || null,
          }).eq('id', u.id!);
        if (err) throw err;
      }

      standorteNeuLaden();
      onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Speichern fehlgeschlagen');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="fixed inset-0 z-20 flex items-start justify-center bg-maja-ink/40 px-4 py-6 overflow-auto">
      <div className="card w-full max-w-2xl p-6">
        <h2 className="mb-4 text-lg font-semibold text-maja-navy">
          {isNew ? 'Neuen Auftraggeber anlegen' : 'Auftraggeber bearbeiten'}
        </h2>

        <form onSubmit={handleSubmit} className="space-y-4" noValidate>
          <div>
            <label htmlFor="ag-name" className="label">Name *</label>
            <input id="ag-name" className="input" required
                   value={name} onChange={(e) => setName(e.target.value)} />
          </div>

          <div className="grid gap-3 sm:grid-cols-[2fr_1fr_2fr]">
            <div>
              <label htmlFor="ag-strasse" className="label">Straße</label>
              <input id="ag-strasse" className="input"
                     value={strasse} onChange={(e) => setStrasse(e.target.value)} />
            </div>
            <div>
              <label htmlFor="ag-plz" className="label">PLZ</label>
              <input id="ag-plz" className="input"
                     value={plz} onChange={(e) => setPlz(e.target.value)} />
            </div>
            <div>
              <label htmlFor="ag-ort" className="label">Ort</label>
              <input id="ag-ort" className="input"
                     value={ort} onChange={(e) => setOrt(e.target.value)} />
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="ag-email1" className="label">E-Mail 1</label>
              <input id="ag-email1" type="email" className="input"
                     value={email1} onChange={(e) => setEmail1(e.target.value)} />
            </div>
            <div>
              <label htmlFor="ag-email2" className="label">E-Mail 2</label>
              <input id="ag-email2" type="email" className="input"
                     value={email2} onChange={(e) => setEmail2(e.target.value)} />
            </div>
          </div>

          {/* Externe Protokollierungs-App */}
          <div className="space-y-3 rounded-lg border border-maja-navy/10 p-4">
            <h3 className="text-sm font-semibold text-maja-navy">Externe Protokollierungs-App</h3>
            <p className="text-xs text-maja-muted">
              Wenn gesetzt, wird bei Touren dieses Auftraggebers mit Protokollart
              „App" ein Button zur externen App angezeigt.
            </p>
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label htmlFor="ag-extname" className="label">App-Name</label>
                <input id="ag-extname" className="input" placeholder="z.B. FleetBoard App"
                       value={externeAppName}
                       onChange={(e) => setExterneAppName(e.target.value)} />
              </div>
              <div>
                <label htmlFor="ag-exturl" className="label">App-URL</label>
                <input id="ag-exturl" className="input" type="url"
                       placeholder="https://app.fleetboard.de oder fleetboard://"
                       value={externeAppUrl}
                       onChange={(e) => setExterneAppUrl(e.target.value)} />
              </div>
            </div>
          </div>

          {/* Rechnungs-Stammdaten */}
          <div className="space-y-3 rounded-lg border border-maja-navy/10 p-4">
            <h3 className="text-sm font-semibold text-maja-navy">Rechnungs-Stammdaten</h3>
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label htmlFor="ag-kdnr" className="label">Kundennummer</label>
                <input id="ag-kdnr" className="input"
                       value={kundennummer} onChange={(e) => setKundennummer(e.target.value)} />
                {!initial && kundennummerVorschlag && kundennummer === kundennummerVorschlag && (
                  <p className="mt-1 text-xs text-maja-muted">
                    Automatisch vorbelegt (nächste freie Nummer) — änderbar.
                  </p>
                )}
                {kundennummerDuplikat && (
                  <p className="mt-1 text-xs font-medium text-amber-700">
                    Achtung: Diese Kundennummer ist bereits vergeben.
                  </p>
                )}
              </div>
              <div>
                <label htmlFor="ag-sb" className="label">Sachbearbeiter</label>
                <input id="ag-sb" className="input"
                       value={sachbearbeiter} onChange={(e) => setSachbearbeiter(e.target.value)} />
              </div>
              <div>
                <label htmlFor="ag-uid" className="label">Kunden-UID</label>
                <input id="ag-uid" className="input"
                       value={kundenUid} onChange={(e) => setKundenUid(e.target.value)} />
              </div>
              <div>
                <label htmlFor="ag-zz" className="label">Zahlungsziel (Tage)</label>
                <input id="ag-zz" className="input" type="number" min={0}
                       value={zahlungsziel} onChange={(e) => setZahlungsziel(e.target.value)} />
              </div>
            </div>
          </div>

          {schemaOk && (
            <ERechnungFelder idPrefix="ag" wert={eRechnung} onChange={setERechnung} />
          )}

          {anlagenSchema && (
            <div className="space-y-2 rounded-lg border border-maja-navy/10 p-4" data-testid="ag-anlagen">
              <fieldset className="space-y-1 text-sm">
                <legend className="font-semibold text-maja-navy">Anlagen zur Rechnung</legend>
                <p className="text-xs text-maja-muted">Protokoll und Belege der Touren. Gilt auch für die Niederlassungen; je Rechnung ab- oder anwählbar. Fahrzeugfotos nie.</p>
                {([
                  ['keine', 'Keine', null],
                  ['separat', 'Separate PDF in derselben Mail', 'Die Rechnungsdatei bleibt unverändert; die Anlagen-PDF geht als eigene Datei mit.'],
                  ['einbetten', 'In die Rechnungsdatei einbetten', 'Für Empfänger, deren System nur die Rechnungsdatei übernimmt: ZUGFeRD mit Anlage-Seiten und Anlagen im XML (BG-24), XRechnung mit Anlagen im XML, PDF mit angehängten Seiten. Wird beim Erstellen geprüft; danach ist die E-Rechnung gesperrt.'],
                ] as const).filter(([k]) => k !== 'einbetten' || modus125).map(([k, l, h]) => (
                  <label key={k} className="flex items-start gap-2">
                    <input type="radio" name="ag-anlagen-modus" className="mt-0.5 h-4 w-4" checked={anlagenModus === k} onChange={() => setAnlagenModus(k)} />
                    <span>{l}{h && <span className="block text-xs text-maja-muted">{h}</span>}</span>
                  </label>
                ))}
              </fieldset>
              {anlagenAktiv && (
                <div className="flex flex-col gap-1 pl-6 text-sm sm:flex-row sm:flex-wrap sm:gap-4">
                  {([['protokoll', 'Protokoll-PDF der verknüpften Formulare'], ['belege', 'Belege (Zusätze)'], ['weitere', 'weitere Dokumente der Tour']] as const)
                    .filter(([k]) => k !== 'weitere' || anlagenModus === 'separat').map(([k, l]) => (
                    <label key={k} className="flex items-center gap-2">
                      <input type="checkbox" className="h-4 w-4" checked={anlagenUmfang[k]}
                             onChange={(e) => setAnlagenUmfang((u) => ({ ...u, [k]: e.target.checked }))} />
                      {l}
                    </label>
                  ))}
                </div>
              )}
              {anlagenModus === 'einbetten' && (
                <div className="pl-6">
                  <label htmlFor="ag-anlagen-grenze" className="label">Warngrenze der Rechnungsdatei (MB)</label>
                  <input id="ag-anlagen-grenze" className="input w-32" inputMode="decimal" placeholder={String(STANDARD_GRENZE_MB)}
                         value={anlagenGrenze} onChange={(e) => setAnlagenGrenze(e.target.value)} />
                  <p className="mt-0.5 text-xs text-maja-muted">Vor dem Erstellen wird gewarnt, wenn die Datei größer wird (leer = {STANDARD_GRENZE_MB} MB).</p>
                </div>
              )}
            </div>
          )}

          {/* Niederlassungen (weitere Standorte) */}
          <NiederlassungenEditor auftraggeberId={auftraggeberIdLive}
                                 hauptsitzBezeichnung={hauptsitzBez} onHauptsitzBezeichnung={setHauptsitzBez}
                                 hauptsitzAdresse={{ strasse, plz, ort }} />

          {/* Rechnungsadressen */}
          <RechnungsadressenEditor auftraggeberId={auftraggeberIdLive} />

          {/* Rechnungsformat */}
          <RechnungsformatEditor value={rechnungsformat} onChange={setRechnungsformat} />

          {/* Kontakte */}
          <div className="space-y-3 rounded-lg border border-maja-navy/10 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-maja-navy">Kontakte</h3>
              <button type="button" className="btn-secondary px-3 py-1 text-sm" onClick={addK}>
                + Kontakt hinzufügen
              </button>
            </div>
            {kontakte.length === 0 ? (
              <p className="text-xs text-maja-muted">Noch keine Kontakte hinterlegt.</p>
            ) : (
              <ul className="space-y-3">
                {kontakte.map((k, idx) => (
                  <li key={k.key} className="rounded-md border border-maja-navy/10 p-3">
                    <div className="mb-2 flex items-center justify-between">
                      <span className="text-xs font-medium text-maja-muted">Kontakt {idx + 1}</span>
                      <button
                        type="button"
                        onClick={() => removeK(k.key)}
                        aria-label="Kontakt entfernen"
                        className="rounded-md px-2 py-1 text-red-600 hover:bg-red-50"
                      >
                        <XIcon className="h-4 w-4" />
                      </button>
                    </div>
                    <div className="grid gap-2 sm:grid-cols-2">
                      <div>
                        <label className="label">Name *</label>
                        <input className="input" value={k.name}
                               onChange={(e) => updateK(k.key, { name: e.target.value })} />
                      </div>
                      <div>
                        <label className="label">Position / Rolle</label>
                        <input className="input" value={k.position}
                               onChange={(e) => updateK(k.key, { position: e.target.value })} />
                      </div>
                      <div>
                        <label className="label">Telefon</label>
                        <input className="input" type="tel" value={k.telefon}
                               onChange={(e) => updateK(k.key, { telefon: e.target.value })} />
                      </div>
                      <div>
                        <label className="label">E-Mail</label>
                        <input className="input" type="email" value={k.email}
                               onChange={(e) => updateK(k.key, { email: e.target.value })} />
                      </div>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>

          {error && (
            <div role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
              {error}
            </div>
          )}

          <div className="flex justify-end gap-2">
            <button type="button" onClick={onClose} className="btn-secondary">Abbrechen</button>
            <button type="submit" className="btn-primary" disabled={saving || !name.trim()}>
              {saving ? 'Speichern …' : 'Speichern'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
