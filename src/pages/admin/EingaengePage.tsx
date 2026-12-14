import { verweigerteUnterschriften } from '../../lib/unterschrift';
import { BelegeSendenDialog } from './BelegeSendenDialog';
import { OhneTourDialog, OhneTourHinweis } from './OhneTourDialog';
import { FormularKorrekturDialog } from './FormularKorrekturDialog';
import { KorrekturVerlaufDialog } from './KorrekturVerlaufDialog';
import { korrigierbareFelder, ladeKorrekturen } from '../../lib/formularKorrektur';
import { ladeOhneTour, suchText, type OhneTourInfo } from '../../lib/formularOhneTour';
import { abschlussZeit, ladeOffeneEingaenge } from '../../lib/eingaengeOffen';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { supabase } from '../../lib/supabase';
import { displayName } from '../../lib/names';
import { Spinner } from '../../components/Spinner';
import { useAuth } from '../../auth/AuthContext';
import { useTestMode } from '../../auth/TestModeContext';
import { useEingaengeNotifications } from '../../sync/EingaengeContext';
import {
  asPdfPathList, deleteFormPdf, downloadFormPdf,
  generateAndUploadZwischenprotokoll,
  previewFormPdf, zwischenprotokollFilename, zwischenprotokollPdfIds,
} from '../../lib/pdfGenerate';
import {
  DownloadIcon, EyeIcon, FileTextIcon, MailIcon, RefreshIcon, XIcon,
} from '../../components/icons';
import { formatGermanDate, summarizeEingang } from '../../lib/eingangData';
import { formatDateTime } from '../../lib/touren';
import { EingangLinkDialog } from './EingangLinkDialog';
import { FormularVersionenDialog } from './FormularVersionenDialog';
import { FormularZuweisenDialog } from './FormularZuweisenDialog';
import { EingangSendEmailDialog } from './EingangSendEmailDialog';
import { BelegeErgaenzenDialog } from './BelegeErgaenzenDialog';
import { belegFelder, belegeAusDaten, ergaenztNachVersand } from '../../lib/belegeErgaenzen';
import { EingangFormularViewDialog } from './EingangFormularViewDialog';
import { FormularUebertragenDialog } from './FormularUebertragenDialog';
import { UebertragungVerlauf } from './UebertragungVerlauf';
import { PdfJobHinweis } from './PdfJobHinweis';
import {
  AuftragBelegtError, automatischFortsetzen, ladeLetzteJobs, laeuftHier, pdfJobStarten,
} from '../../lib/pdfJobs';
import { beanspruchungAbgelaufen, type PdfJob } from '../../lib/pdfJobLogik';
import type {
  AppUser, AusgefuelltesFormular, EmailSendLogEntry,
  FormularTemplate, TemplatePdf,
} from '../../types/db';

interface Row extends AusgefuelltesFormular {
  fahrer?: {
    user_id: string;
    user?: Pick<AppUser, 'email' | 'vorname' | 'nachname'> | null;
  } | null;
  template?:
    & Pick<FormularTemplate, 'id' | 'name' | 'email_config' | 'pdfs_zusammenfuehren'>
    & { pdfs: TemplatePdf[]; schema: unknown }
    | null;
  /** Verknüpfte Tour (oder null). */
  tour?: { id: string; tour_id: string | null } | null;
  /** „Ohne Tour erledigt" (Migration 127) oder null. */
  ohneTour?: OhneTourInfo | null;
  /** Anzahl nachträglicher Korrekturen (Migration 127). */
  korrekturen?: number;
  zwischenprotokoll_url: string | null;
  zwischenprotokoll_erstellt_am: string | null;
}

// Performance: nicht alle Eingänge auf einmal laden. Initial nur eine
// Seite, ältere via "Mehr laden". Default-Zeitfenster begrenzt zusätzlich
// die Datenmenge. Filter (Status, Zeitraum) laufen server-seitig im Query.
const PAGE_SIZE = 25;
/** Spalten der Liste (ohne Template — das kommt je nach Weg dazu). */
const LISTEN_SPALTEN = `
  id, fahrer_id, template_id, daten, status, created_at, gesehen_am, daten_geaendert_am,
  uebertragen_von_id, uebertragen_auf_id,
  zwischenprotokoll_url, zwischenprotokoll_erstellt_am,
  pdf_paths, pdf_status, pdf_fehler, email_send_log, email_versendet_am,
  zwischenprotokoll_status, zwischenprotokoll_fehler,
  zwischenprotokoll_versendet_am,
  fahrer:fahrer_id (user_id, user:user_id (email, vorname, nachname))`;
const DATE_WINDOW_DAYS = 90;

interface EingangCounts { alle: number; submitted: number; draft: number }

export function EingaengePage() {
  const { profile } = useAuth();
  const { isTestUser, effectiveRole, scopedFahrerIds: testScopedFahrerIds } = useTestMode();
  const isAdmin = profile?.role === 'admin';
  // Test+Fahrer-Sicht: zeigt nur Eingänge des im Banner gewählten Fahrers
  // (+ Unterkonten). RLS erlaubt Test alle Eingänge zu lesen; der
  // Filter macht die Sicht realistisch wie bei einem echten Fahrer.
  const testFahrerScope = isTestUser && effectiveRole === 'fahrer'
    ? testScopedFahrerIds : null;
  const { markEingangSeen, aktualisieren: zaehlerAktualisieren } = useEingaengeNotifications();
  const [rows, setRows] = useState<Row[]>([]);
  const rowsRef = useRef<Row[]>([]);
  /** Anzahl der seitenweise geladenen Zeilen (Offset für „Mehr laden“). */
  const seitenZahlRef = useRef(0);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [counts, setCounts] = useState<EingangCounts | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [regen, setRegen] = useState<string | null>(null);
  const [linking, setLinking] = useState<Row | null>(null);
  const [resending, setResending] = useState<Row | null>(null);
  /** Welche Vorlage der Versand-Dialog nutzt (final vs. Zwischenprotokoll). */
  const [resendModus, setResendModus] = useState<'final' | 'zwischenprotokoll'>('final');
  /** „Korrigiertes Protokoll senden": Empfänger wie beim ursprünglichen Versand, Betreff mit Hinweis. */
  const [resendKorrigiert, setResendKorrigiert] = useState<null | { an: string[] }>(null);
  /** Ansicht der eingereichten: nicht verknüpft (Standard) | ohne Tour erledigt | alle. */
  const [ansicht, setAnsicht] = useState<'offen' | 'ohne_tour' | 'alle'>('offen');
  const hideLinked = ansicht !== 'alle';
  /** Freitext-Suche über die geladenen Eingänge (Kennzeichen, Kunde, Fahrer, Template, Tour, Notiz …). */
  const [suche, setSuche] = useState('');
  /** Mehrfachauswahl „ohne Tour erledigen" (nicht verknüpfte eingereichte). */
  const [selectedOffen, setSelectedOffen] = useState<Set<string>>(new Set());
  const [ohneTourDialog, setOhneTourDialog] = useState<null | { ids: string[]; titel: string | null }>(null);
  /** Migration 127 eingespielt? */
  const [ohneTourVerfuegbar, setOhneTourVerfuegbar] = useState(false);
  /** Formular-Korrektur (Migration 127) */
  const [korrekturVerfuegbar, setKorrekturVerfuegbar] = useState(false);
  const [korrigierenFuer, setKorrigierenFuer] = useState<null | { id: string; vorbelegung?: Record<string, unknown>; rueckgaengigVon?: number }>(null);
  const [verlaufFuer, setVerlaufFuer] = useState<string | null>(null);
  /** Kurzmeldung unten; mit `hinweise` als Kasten mit Schließen-Knopf. */
  const [linkToastRoh, setLinkToast] = useState<string | { kopf: string; hinweise: string[] } | null>(null);
  const linkToast = typeof linkToastRoh === 'string' ? { kopf: linkToastRoh, hinweise: [] } : linkToastRoh;
  const linkToastTimer = useRef<number | null>(null);
  /** Status-Filter (Aufgabe 2B). Default "submitted" = wie bisher. */
  const [statusFilter, setStatusFilter] = useState<'submitted' | 'draft' | 'alle'>('submitted');
  /** Zeitfenster: standardmäßig die letzten 90 Tage; "all" = ohne Limit. */
  const [dateRange, setDateRange] = useState<'recent' | 'all'>('recent');
  /** Welcher Eingang/Entwurf ist im Read-Only-Viewer offen (Aufgabe 2A)? */
  const [viewing, setViewing] = useState<string | null>(null);
  /** Auswahl für Bulk-Löschen bei Entwürfen. */
  const [selectedDrafts, setSelectedDrafts] = useState<Set<string>>(new Set());
  const [bulkBusy, setBulkBusy] = useState(false);
  const [bulkConfirm, setBulkConfirm] = useState<null | { ids: string[]; mode: 'selected' | 'empty' }>(null);

  useEffect(() => { rowsRef.current = rows; }, [rows]);

  // Zeitfenster-Grenze als ISO (oder null für "alle"). Wird in Query +
  // Count-Query genutzt.
  const cutoffIso = useMemo(() => {
    if (dateRange === 'all') return null;
    const d = new Date();
    d.setDate(d.getDate() - DATE_WINDOW_DAYS);
    return d.toISOString();
  }, [dateRange]);

  /**
   * Lädt eine Seite Eingänge. `reset=true` ersetzt die Liste (erste Seite
   * / Filter-Wechsel), sonst werden ältere angehängt ("Mehr laden").
   * NUR die in der Übersicht benötigten Spalten werden selektiert; die
   * großen Bild-/Signatur-Inhalte in `daten` werden nur für die jeweils
   * sichtbare Seite (PAGE_SIZE) geladen, nicht für alle Eingänge.
   * Status + Zeitfenster filtern server-seitig.
   */
  const load = useCallback(async (reset: boolean) => {
    // Offset nur über die seitenweise geladenen Zeilen (die vollständige
    // Gruppe „nicht verknüpft" zählt nicht mit).
    const offset = reset ? 0 : seitenZahlRef.current;
    if (reset) setLoading(true); else setLoadingMore(true);
    setError(null);
    let q = supabase
      .from('ausgefuellte_formulare')
      .select(`${LISTEN_SPALTEN},
        template:template_id (id, name, pdfs, schema, email_config, pdfs_zusammenfuehren)
      `)
      // Auf ein anderes Template übertragene Originale nicht in der Liste —
      // sie bleiben über das neue Formular einsehbar (Migration 101).
      .is('uebertragen_auf_id', null)
      .order('created_at', { ascending: false })
      .range(offset, offset + PAGE_SIZE - 1);
    if (statusFilter !== 'alle') q = q.eq('status', statusFilter);
    if (cutoffIso) q = q.gte('created_at', cutoffIso);
    if (testFahrerScope) {
      if (testFahrerScope.length === 0) {
        // Kein Fahrer gewählt → leere Liste statt aller Eingänge.
        setRows([]); setHasMore(false);
        if (reset) setLoading(false); else setLoadingMore(false);
        return;
      }
      q = q.in('fahrer_id', testFahrerScope);
    }
    const { data, error: err } = await q;
    if (err) {
      setError(err.message);
      if (reset) setLoading(false); else setLoadingMore(false);
      return;
    }
    const seitenRows = (data as unknown as Row[]) ?? [];
    seitenZahlRef.current = offset + seitenRows.length;
    // Admin: ALLE abgeschlossenen, nicht verknüpften Formulare zusätzlich —
    // serverseitig gefiltert, unabhängig von Alter/Seite (lib/eingaengeOffen).
    let gruppe: Row[] = [];
    if (reset && isAdmin && !testFahrerScope && statusFilter !== 'draft') {
      try {
        gruppe = (await ladeOffeneEingaenge<Row>(LISTEN_SPALTEN)).rows;
      } catch (e) {
        setError(`Nicht verknüpfte Formulare konnten nicht vollständig geladen werden: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
    const seitenIds = new Set(seitenRows.map((r) => r.id));
    const pageRows = [...gruppe.filter((r) => !seitenIds.has(r.id)), ...seitenRows];
    // Verknüpfte Touren je Eingang nachladen (nur für die geladene Seite).
    const ids = pageRows.map((r) => r.id);
    const tourMap = new Map<string, { id: string; tour_id: string | null }>();
    if (ids.length > 0) {
      // In Blöcken — die vollständige Gruppe kann viele IDs enthalten (URL-Länge).
      const tdata: Array<{ id: string; tour_id: string | null; eingang_id: string | null; eingang_id_bc: string | null }> = [];
      for (let i = 0; i < ids.length; i += 100) {
        const idList = ids.slice(i, i + 100).map((id) => `"${id}"`).join(',');
        const { data: td } = await supabase
          .from('touren')
          .select('id, tour_id, eingang_id, eingang_id_bc')
          .or(`eingang_id.in.(${idList}),eingang_id_bc.in.(${idList})`);
        tdata.push(...(td ?? []));
      }
      for (const t of tdata) {
        if (t.eingang_id && ids.includes(t.eingang_id)) {
          tourMap.set(t.eingang_id, { id: t.id, tour_id: t.tour_id });
        }
        if (t.eingang_id_bc && ids.includes(t.eingang_id_bc)) {
          tourMap.set(t.eingang_id_bc, { id: t.id, tour_id: t.tour_id });
        }
      }
    }
    // „Ohne Tour erledigt" (Migration 127) — fehlt die Migration, bleibt alles wie bisher.
    let ohneTour = new Map<string, OhneTourInfo>();
    const korrZahl = new Map<string, number>();
    if (isAdmin) {
      try {
        const o = await ladeOhneTour(ids);
        setOhneTourVerfuegbar(o.verfuegbar);
        ohneTour = o.map;
        const k = await ladeKorrekturen(ids);
        setKorrekturVerfuegbar(k !== null);
        for (const x of k ?? []) korrZahl.set(x.formular_id, (korrZahl.get(x.formular_id) ?? 0) + 1);
      } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    }
    const withTours = pageRows.map((r) => ({ ...r, tour: tourMap.get(r.id) ?? null, ohneTour: ohneTour.get(r.id) ?? null, korrekturen: korrZahl.get(r.id) ?? 0 }));
    setRows((prev) => {
      if (reset) return withTours;
      const da = new Set(prev.map((r) => r.id));
      return [...prev, ...withTours.filter((r) => !da.has(r.id))];
    });
    setHasMore(seitenRows.length === PAGE_SIZE);
    if (reset) setLoading(false); else setLoadingMore(false);
  }, [statusFilter, cutoffIso, testFahrerScope, isAdmin]);

  // Gesamtzahlen für die Tab-Badges — via COUNT (head), nicht durch
  // Laden aller Zeilen. Respektiert das Zeitfenster.
  const refreshCounts = useCallback(async () => {
    const mk = () => {
      let q = supabase
        .from('ausgefuellte_formulare')
        .select('id', { count: 'exact', head: true })
        .is('uebertragen_auf_id', null);
      if (cutoffIso) q = q.gte('created_at', cutoffIso);
      if (testFahrerScope) {
        if (testFahrerScope.length === 0) return null;
        q = q.in('fahrer_id', testFahrerScope);
      }
      return q;
    };
    try {
      const qa = mk(); const qs = mk()?.eq('status', 'submitted');
      const qd = mk()?.eq('status', 'draft');
      if (!qa || !qs || !qd) {
        setCounts({ alle: 0, submitted: 0, draft: 0 });
        return;
      }
      const [a, s, d] = await Promise.all([qa, qs, qd]);
      setCounts({ alle: a.count ?? 0, submitted: s.count ?? 0, draft: d.count ?? 0 });
    } catch { /* Count nicht kritisch */ }
  }, [cutoffIso, testFahrerScope]);

  /** Liste + Zähler frisch laden (nach Mutationen / Filter-Wechsel). */
  const reload = useCallback(() => {
    void load(true);
    void refreshCounts();
  }, [load, refreshCounts]);

  // Bei Filter-/Zeitraum-Wechsel neu von vorn laden.
  useEffect(() => { void load(true); }, [load]);
  // Counts deferred, damit setState nicht synchron im Effect läuft.
  useEffect(() => {
    const t = window.setTimeout(() => { void refreshCounts(); }, 0);
    return () => window.clearTimeout(t);
  }, [refreshCounts]);

  // Markiert den Eingang als gesehen (für Badge-Update) und patcht den
  // lokalen State, damit die Hervorhebung sofort verschwindet. Wird bei
  // jeder echten Admin-Interaktion (Klick aufs Eingangs-Detail, E-Mail
  // versenden, PDFs neu erzeugen, Tour verknüpfen, Zwischenprotokoll
  // erstellen) aufgerufen — NICHT beim bloßen Öffnen des Reiters.
  const handleSeen = useCallback(async (r: Row) => {
    if (!isAdmin) return;
    if (r.gesehen_am) return;
    await markEingangSeen(r.id);
    setRows((prev) => prev.map((x) => (x.id === r.id ? { ...x, gesehen_am: new Date().toISOString() } : x)));
  }, [isAdmin, markEingangSeen]);

  const visibleRows = useMemo(() => {
    const q = suche.trim().toLowerCase();
    return rows.filter((r) => {
      // Status-Filter: bei "submitted" zusätzlich die Ansicht
      // (nicht verknüpft / ohne Tour erledigt / alle).
      if (statusFilter !== 'alle' && r.status !== statusFilter) return false;
      if (statusFilter === 'submitted' && ansicht === 'offen' && (r.tour || r.ohneTour)) return false;
      if (statusFilter === 'submitted' && ansicht === 'ohne_tour' && !r.ohneTour) return false;
      if (q) {
        const sm = summarizeEingang(r);
        const text = suchText([sm.kennzeichen, sm.kundenname, sm.fin, sm.adresseUebernahme, sm.adresseUebergabe,
          displayName(r.fahrer?.user ?? null), r.template?.name, r.tour?.tour_id, r.ohneTour ? `ohne tour erledigt ${r.ohneTour.notiz ?? ''}` : null]);
        if (!text.includes(q)) return false;
      }
      return true;
    }).sort((a, b) => (statusFilter === 'submitted' && ansicht === 'offen'
      // „Nicht verknüpft": zuletzt abgeschlossen zuerst
      ? abschlussZeit(b).localeCompare(abschlussZeit(a))
      : b.created_at.localeCompare(a.created_at)));
  }, [rows, ansicht, statusFilter, suche]);
  const offenRows = useMemo(() => rows.filter((r) => r.status === 'submitted' && !r.tour && !r.ohneTour), [rows]);
  const ohneTourCount = useMemo(() => rows.filter((r) => r.status === 'submitted' && r.ohneTour).length, [rows]);
  function toggleOffenSelected(id: string) {
    setSelectedOffen((prev) => { const n = new Set(prev); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  }

  const draftRows = useMemo(() => rows.filter((r) => r.status === 'draft'), [rows]);

  /**
   * "Leerer Entwurf": daten ist leer oder enthält nur leere/false-y
   * Werte. Wird für den "Alle leeren Entwürfe löschen"-Pfad genutzt
   * (Aufgabe 2B Massenauswahl).
   */
  function isEmptyDraft(r: Row): boolean {
    if (r.status !== 'draft') return false;
    const d = (r.daten ?? {}) as Record<string, unknown>;
    for (const v of Object.values(d)) {
      if (v == null) continue;
      if (typeof v === 'string' && v.trim() === '') continue;
      if (typeof v === 'boolean' && !v) continue;
      if (Array.isArray(v) && v.length === 0) continue;
      if (typeof v === 'object' && v !== null && Object.keys(v as Record<string, unknown>).length === 0) continue;
      // Ein nicht-trivialer Wert → Entwurf nicht leer.
      return false;
    }
    return true;
  }

  function toggleDraftSelected(id: string) {
    setSelectedDrafts((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  async function performBulkDelete(ids: string[]) {
    if (ids.length === 0) return;
    setBulkBusy(true);
    try {
      const { error: err } = await supabase
        .from('ausgefuellte_formulare')
        .delete()
        .in('id', ids);
      if (err) { setError(err.message); return; }
      setRows((prev) => prev.filter((r) => !ids.includes(r.id)));
      setSelectedDrafts((prev) => {
        const next = new Set(prev);
        for (const id of ids) next.delete(id);
        return next;
      });
      setLinkToast(`${ids.length} ${ids.length === 1 ? 'Entwurf' : 'Entwürfe'} gelöscht.`);
      window.setTimeout(() => setLinkToast(null), 4000);
      void refreshCounts();
    } finally {
      setBulkBusy(false);
      setBulkConfirm(null);
    }
  }

  // ---- PDF-Erzeugung als fortsetzbarer Auftrag (Migration 104) ----
  // Je Formular der neueste Auftrag — für Fortschritt und
  // „unvollständig — fortsetzen".
  const [pdfJobs, setPdfJobs] = useState<Record<string, PdfJob>>({});
  const [, setTick] = useState(0);
  const sichtbareIds = useMemo(() => rows.map((r) => r.id).join(','), [rows]);
  useEffect(() => {
    if (!isAdmin || !sichtbareIds) return;
    let aktiv = true;
    void ladeLetzteJobs(sichtbareIds.split(',')).then((m) => {
      if (aktiv) setPdfJobs((alt) => ({ ...m, ...Object.fromEntries(Object.entries(alt).filter(([id]) => laeuftHier(id))) }));
    });
    return () => { aktiv = false; };
  }, [isAdmin, sichtbareIds]);

  /**
   * „PDFs neu erzeugen": setzt einen offenen Auftrag fort (nur die
   * fehlenden Teile) oder beginnt einen neuen. `neu: true` verwirft einen
   * offenen Auftrag und erzeugt alles von vorn.
   */
  async function regeneratePdfs(r: Row, neu = false) {
    if (!r.template) return;
    setRegen(r.id);
    try {
      // WICHTIG: `daten` FRISCH aus der Datenbank holen. Der Zeilen-State
      // stammt vom letzten Laden der Seite — wurden gerade Belege
      // ergänzt, fehlen sie sonst in der neuen PDF.
      const { data: frisch, error: frischErr } = await supabase
        .from('ausgefuellte_formulare')
        .select('daten')
        .eq('id', r.id)
        .single();
      if (frischErr) throw new Error(frischErr.message);
      const formularFrisch: Row = { ...r, daten: (frisch?.daten ?? r.daten) as Row['daten'] };
      const tpl: FormularTemplate = {
        id: r.template_id,
        name: r.template.name ?? '',
        schema: (r.template.schema as FormularTemplate['schema']) ?? { sections: [] },
        pdfs: r.template.pdfs ?? [],
        email_config: null,
        sichtbar: true,
        ist_einmalig: false,
        archiviert: false,
        archiviert_am: null,
        pdfs_zusammenfuehren: r.template.pdfs_zusammenfuehren ?? false,
      };
      const job = await pdfJobStarten({
        template: tpl, formular: formularFrisch, neu,
        onUpdate: (j) => setPdfJobs((m) => ({ ...m, [r.id]: j })),
      });
      if (job.status === 'fertig') {
        // pdf_paths hat der Auftrag erst bei Vollständigkeit geschrieben —
        // frisch holen statt nachzubauen.
        const { data: neuZeile } = await supabase.from('ausgefuellte_formulare')
          .select('pdf_paths, pdf_status, pdf_fehler').eq('id', r.id).maybeSingle();
        await patchRowInState(r.id, {
          daten: formularFrisch.daten,
          pdf_paths: (neuZeile?.pdf_paths ?? r.pdf_paths) as AusgefuelltesFormular['pdf_paths'],
          pdf_status: neuZeile?.pdf_status ?? 'ok',
          pdf_fehler: neuZeile?.pdf_fehler ?? null,
        });
      }
    } catch (err) {
      setError(err instanceof AuftragBelegtError || err instanceof Error ? err.message : 'PDF-Generierung fehlgeschlagen');
    } finally {
      setRegen(null);
      setTick((t) => t + 1);
    }
  }

  // Zurück im Tab (oder App wieder im Vordergrund): Aufträge, die in
  // DIESEM Tab gestartet und durch die Drosselung im Hintergrund
  // unterbrochen wurden, automatisch fortsetzen — nur die fehlenden Teile.
  const rowsFuerFortsetzen = useRef<Row[]>([]);
  useEffect(() => { rowsFuerFortsetzen.current = rows; }, [rows]);
  useEffect(() => {
    function onSichtbar() {
      if (document.hidden) return;
      for (const r of rowsFuerFortsetzen.current) {
        if (automatischFortsetzen(r.id)) void regeneratePdfs(r, false);
      }
    }
    document.addEventListener('visibilitychange', onSichtbar);
    window.addEventListener('pageshow', onSichtbar);
    return () => {
      document.removeEventListener('visibilitychange', onSichtbar);
      window.removeEventListener('pageshow', onSichtbar);
    };
  // regeneratePdfs liest nur Refs/Setter — bewusst nicht als Abhängigkeit.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const [belegeFuer, setBelegeFuer] = useState<Row | null>(null);
  const [belegeSendenFuer, setBelegeSendenFuer] = useState<string | null>(null);
  const [uebertragenFuer, setUebertragenFuer] = useState<Row | null>(null);
  /** „Versionen / Wiederherstellen" (Migration 107). */
  const [versionenFuer, setVersionenFuer] = useState<Row | null>(null);
  /** „Anderem Fahrer zuweisen" (Migration 108). */
  const [zuweisenFuer, setZuweisenFuer] = useState<Row | null>(null);

  async function patchRowInState(id: string, patch: Partial<Row>) {
    setRows((prev) => prev.map((r) => (r.id === id ? { ...r, ...patch } : r)));
  }

  /** Eine Zeile frisch aus der Datenbank nachziehen (z.B. nach dem
   *  Ergänzen von Belegen — `daten` hat sich geändert). */
  async function reloadRow(id: string) {
    const { data } = await supabase
      .from('ausgefuellte_formulare')
      .select('daten, pdf_paths, email_versendet_am')
      .eq('id', id)
      .maybeSingle();
    if (!data) return;
    await patchRowInState(id, {
      daten: data.daten as Row['daten'],
      pdf_paths: data.pdf_paths as Row['pdf_paths'],
      email_versendet_am: data.email_versendet_am as Row['email_versendet_am'],
    });
  }

  if (loading) return <Spinner label="Eingänge werden geladen …" />;
  if (error) {
    return <div role="alert" className="rounded-lg bg-red-50 p-4 text-sm text-red-700">{error}</div>;
  }

  const linkedCount = rows.filter((r) => !!r.tour).length;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold text-maja-navy">Eingänge</h1>
          <p className="text-sm text-maja-muted">
            {isAdmin
              ? 'Alle Protokolle. Mit Tour verknüpfen oder PDFs herunterladen.'
              : 'Deine Protokolle. PDFs als Vorschau öffnen oder herunterladen.'}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          {isAdmin && (
            <input
              id="eingang-suche" type="search" className="input w-56 py-1.5 text-sm" placeholder="Suchen (Kennzeichen, Kunde, Fahrer …)"
              aria-label="Eingänge durchsuchen" value={suche} onChange={(e) => setSuche(e.target.value)}
            />
          )}
          <button
            type="button"
            onClick={reload}
            disabled={loading}
            className="btn-secondary inline-flex items-center gap-1.5 text-sm"
            title="Eingänge neu laden"
          >
            <RefreshIcon className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
            Aktualisieren
          </button>
        </div>
      </div>

      {/* Zeitraum-Filter (server-seitig). Default: letzte 90 Tage. */}
      {isAdmin && (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span className="text-xs font-medium uppercase tracking-wide text-maja-muted">
            Zeitraum
          </span>
          {([
            { id: 'recent' as const, label: `Letzte ${DATE_WINDOW_DAYS} Tage` },
            { id: 'all' as const, label: 'Alle' },
          ]).map((opt) => (
            <button
              key={opt.id}
              type="button"
              onClick={() => setDateRange(opt.id)}
              className={`rounded-full px-3 py-1 text-sm font-medium transition ${
                dateRange === opt.id
                  ? 'bg-maja-navy text-white'
                  : 'bg-white text-maja-navy border border-maja-navy/15 hover:bg-maja-light'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>
      )}

      {/* Status-Filter (Aufgabe 2B) */}
      {isAdmin && (
        <div className="flex flex-wrap items-center gap-1">
          {([
            { id: 'submitted' as const, label: 'Eingereicht', cnt: counts?.submitted },
            { id: 'draft' as const,     label: 'Entwürfe',    cnt: counts?.draft },
            { id: 'alle' as const,      label: 'Alle',        cnt: counts?.alle },
          ]).map((opt) => {
            const active = statusFilter === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => {
                  setStatusFilter(opt.id);
                  setSelectedDrafts(new Set());
                }}
                className={`rounded-full px-3 py-1.5 text-sm font-medium transition ${
                  active
                    ? 'bg-maja-navy text-white'
                    : 'bg-white text-maja-navy border border-maja-navy/15 hover:bg-maja-light'
                }`}
              >
                {opt.label}{opt.cnt != null ? ` (${opt.cnt})` : ''}
              </button>
            );
          })}
        </div>
      )}

      {/* Ansicht der eingereichten Formulare */}
      {isAdmin && statusFilter === 'submitted' && (
        <div className="flex flex-wrap items-center gap-1" data-testid="eingang-ansicht">
          {([
            { id: 'offen' as const, label: 'Nicht verknüpft', cnt: offenRows.length },
            ...(ohneTourVerfuegbar ? [{ id: 'ohne_tour' as const, label: 'Ohne Tour erledigt', cnt: ohneTourCount }] : []),
            { id: 'alle' as const, label: 'Alle eingereichten', cnt: rows.filter((r) => r.status === 'submitted').length },
          ]).map((opt) => (
            <button
              key={opt.id} type="button" aria-pressed={ansicht === opt.id}
              onClick={() => { setAnsicht(opt.id); setSelectedOffen(new Set()); }}
              className={`rounded-full px-3 py-1 text-xs font-medium transition ${
                ansicht === opt.id ? 'bg-maja-accent text-white' : 'border border-maja-navy/15 bg-white text-maja-navy hover:bg-maja-light dark:bg-slate-800 dark:text-slate-100'
              }`}
            >
              {opt.label} ({opt.cnt}){opt.id === 'alle' && linkedCount > 0 ? ` · ${linkedCount} verknüpft` : ''}
            </button>
          ))}
        </div>
      )}

      {/* Mehrfachauswahl: ohne Tour erledigen */}
      {isAdmin && ohneTourVerfuegbar && statusFilter === 'submitted' && ansicht === 'offen' && offenRows.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-maja-navy/10 bg-maja-light/40 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-800/60">
          <span className="text-maja-muted">
            {selectedOffen.size > 0 ? `${selectedOffen.size} ausgewählt` : 'Formulare ohne Tour (Tests, Sonderfälle) auswählen und erledigen'}
          </span>
          <button
            type="button" data-testid="bulk-ohne-tour"
            disabled={selectedOffen.size === 0}
            onClick={() => setOhneTourDialog({ ids: [...selectedOffen], titel: null })}
            className="rounded-md border border-maja-navy/20 bg-white px-3 py-1 text-xs font-medium text-maja-navy hover:bg-maja-light disabled:cursor-not-allowed disabled:opacity-50 dark:bg-slate-800 dark:text-slate-100"
          >
            Ausgewählte ohne Tour erledigen
          </button>
        </div>
      )}

      {/* Bulk-Aktionen für Entwürfe */}
      {isAdmin && statusFilter === 'draft' && draftRows.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-maja-navy/10 bg-maja-light/40 px-3 py-2 text-sm">
          <span className="text-maja-muted">
            {selectedDrafts.size > 0
              ? `${selectedDrafts.size} ausgewählt`
              : `${draftRows.length} Entwurf${draftRows.length === 1 ? '' : 'e'} in der Liste`}
          </span>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={selectedDrafts.size === 0 || bulkBusy}
              onClick={() => setBulkConfirm({ ids: [...selectedDrafts], mode: 'selected' })}
              className="rounded-md border border-red-200 bg-white px-3 py-1 text-xs font-medium text-red-700 hover:bg-red-50 disabled:cursor-not-allowed disabled:opacity-50"
            >
              Ausgewählte löschen
            </button>
            <button
              type="button"
              disabled={bulkBusy}
              onClick={() => {
                const emptyIds = draftRows.filter(isEmptyDraft).map((r) => r.id);
                setBulkConfirm({ ids: emptyIds, mode: 'empty' });
              }}
              className="rounded-md border border-maja-navy/20 bg-white px-3 py-1 text-xs font-medium text-maja-navy hover:bg-maja-light disabled:cursor-not-allowed disabled:opacity-50"
            >
              Alle leeren Entwürfe löschen
            </button>
          </div>
        </div>
      )}

      {visibleRows.length === 0 ? (
        <div className="card p-6 text-sm text-maja-muted">
          {suche.trim()
            ? 'Keine Treffer für die Suche (in den geladenen Eingängen — ggf. Zeitraum „Alle" wählen).'
            : statusFilter === 'submitted' && ansicht === 'ohne_tour'
              ? 'Keine Formulare „ohne Tour erledigt".'
              : hideLinked && rows.length > 0
                ? 'Alle Eingänge sind verknüpft oder ohne Tour erledigt.'
                : 'Noch keine Formulare erfasst.'}
        </div>
      ) : (
        <ul className="space-y-3">
          {visibleRows.map((r) => (
            <EingangCard
              key={r.id}
              row={r}
              isAdmin={isAdmin}
              regenBusy={regen === r.id || laeuftHier(r.id)
                || (pdfJobs[r.id]?.status === 'laeuft' && !beanspruchungAbgelaufen(pdfJobs[r.id]))}
              pdfJob={pdfJobs[r.id] ?? null}
              onPdfFortsetzen={(neu) => { void handleSeen(r); void regeneratePdfs(r, neu); }}
              selectable={(statusFilter === 'draft' && r.status === 'draft')
                || (ohneTourVerfuegbar && statusFilter === 'submitted' && ansicht === 'offen' && r.status === 'submitted' && !r.tour && !r.ohneTour)}
              selected={r.status === 'draft' ? selectedDrafts.has(r.id) : selectedOffen.has(r.id)}
              onToggleSelected={() => (r.status === 'draft' ? toggleDraftSelected(r.id) : toggleOffenSelected(r.id))}
              ohneTourVerfuegbar={ohneTourVerfuegbar}
              korrekturVerfuegbar={korrekturVerfuegbar}
              onKorrigieren={() => { void handleSeen(r); setKorrigierenFuer({ id: r.id }); }}
              onKorrekturVerlauf={() => setVerlaufFuer(r.id)}
              onOhneTour={() => setOhneTourDialog({ ids: [r.id], titel: summarizeEingang(r).kennzeichen ?? r.template?.name ?? null })}
              onOhneTourEntfernt={() => {
                setRows((prev) => prev.map((x) => (x.id === r.id ? { ...x, ohneTour: null } : x)));
                setLinkToast('Markierung entfernt — das Formular steht wieder unter „nicht verknüpft".');
                window.setTimeout(() => setLinkToast(null), 4000);
              }}
              onSeen={() => void handleSeen(r)}
              onView={() => setViewing(r.id)}
              onRegenerate={() => { void handleSeen(r); void regeneratePdfs(r); }}
              onBelege={() => { void handleSeen(r); setBelegeFuer(r); }}
              onBelegeSenden={r.tour ? () => { void handleSeen(r); setBelegeSendenFuer(r.tour!.id); } : undefined}
              onLink={() => { void handleSeen(r); setLinking(r); }}
              onResendEmail={() => {
                void handleSeen(r);
                setResendModus('final');
                setResending(r);
              }}
              onSendZwischen={() => {
                void handleSeen(r);
                setResendModus('zwischenprotokoll');
                setResending(r);
              }}
              onDelete={() => setBulkConfirm({ ids: [r.id], mode: 'selected' })}
              onZwischenChanged={(patch) => void patchRowInState(r.id, patch)}
              onUebertragen={() => { void handleSeen(r); setUebertragenFuer(r); }}
              onVersionen={() => setVersionenFuer(r)}
              onZuweisen={() => setZuweisenFuer(r)}
              onOriginal={(id) => setViewing(id)}
              onRueckgaengig={() => {
                setLinkToast('Übertragung rückgängig gemacht — das Original ist wieder aktiv.');
                window.setTimeout(() => setLinkToast(null), 5000);
                reload();
              }}
            />
          ))}
        </ul>
      )}

      {isAdmin && statusFilter === 'submitted' && ansicht === 'offen' && offenRows.length > 0 && !suche.trim() && (
        <p className="text-center text-xs text-maja-muted" data-testid="offen-vollstaendig">
          Alle {offenRows.length} nicht verknüpften Formulare — zuletzt abgeschlossen zuerst, unabhängig vom Zeitraum.
        </p>
      )}

      {hasMore && !(isAdmin && statusFilter === 'submitted' && ansicht === 'offen') && (
        <div className="flex justify-center pt-1">
          <button
            type="button"
            onClick={() => void load(false)}
            disabled={loadingMore}
            className="btn-secondary text-sm"
          >
            {loadingMore ? 'Lädt …' : 'Mehr laden'}
          </button>
        </div>
      )}

      {/* Belege nachträglich ergänzen. Nach dem Speichern die Zeile
          frisch nachladen, damit die Ergänzt-Warnung und die nächste
          PDF-Generierung den aktuellen Stand sehen. */}
      {belegeSendenFuer && isAdmin && (
        <BelegeSendenDialog
          tourId={belegeSendenFuer}
          onClose={() => setBelegeSendenFuer(null)}
          onGesendet={(m) => { setBelegeSendenFuer(null); setLinkToast(m); window.setTimeout(() => setLinkToast(null), 6000); }}
        />
      )}
      {belegeFuer && isAdmin && (
        <BelegeErgaenzenDialog
          formular={belegeFuer}
          templateName={belegeFuer.template?.name ?? ''}
          schema={(belegeFuer.template?.schema as FormularTemplate['schema']) ?? null}
          onClose={() => setBelegeFuer(null)}
          onSaved={() => { void reloadRow(belegeFuer.id); }}
        />
      )}

      {korrigierenFuer && isAdmin && (() => {
        const r = rows.find((x) => x.id === korrigierenFuer.id);
        const t = r?.template;
        if (!r || !t) return null;
        const tpl: FormularTemplate = {
          id: t.id, name: t.name ?? '', schema: (t.schema as FormularTemplate['schema']) ?? { sections: [] }, pdfs: t.pdfs ?? [],
          email_config: t.email_config ?? null, sichtbar: true, ist_einmalig: false, archiviert: false, archiviert_am: null,
          pdfs_zusammenfuehren: t.pdfs_zusammenfuehren ?? false,
        };
        return (
          <FormularKorrekturDialog
            formular={r} template={tpl} vorbelegung={korrigierenFuer.vorbelegung ?? null} rueckgaengigVon={korrigierenFuer.rueckgaengigVon ?? null}
            onClose={() => { setKorrigierenFuer(null); reload(); }}
            onDone={(frisch) => setRows((prev) => prev.map((x) => (x.id === r.id ? { ...x, ...frisch, korrekturen: (x.korrekturen ?? 0) + 1 } : x)))}
            onMailSenden={(frisch) => {
              const log = ((r.email_send_log ?? []) as unknown as EmailSendLogEntry[]).filter((e) => e.success && e.type !== 'zwischenprotokoll');
              setKorrigierenFuer(null); setResendModus('final');
              setResendKorrigiert({ an: log.at(-1)?.recipients ?? [] });
              setResending({ ...r, ...frisch });
            }}
          />
        );
      })()}

      {verlaufFuer && isAdmin && (() => {
        const r = rows.find((x) => x.id === verlaufFuer);
        if (!r) return null;
        return (
          <KorrekturVerlaufDialog
            formularId={r.id} titel={summarizeEingang(r).kennzeichen ?? r.template?.name ?? 'Formular'}
            schema={(r.template?.schema as FormularTemplate['schema']) ?? { sections: [] }}
            onClose={() => setVerlaufFuer(null)}
            onRueckgaengig={(werte, version) => { setVerlaufFuer(null); setKorrigierenFuer({ id: r.id, vorbelegung: werte, rueckgaengigVon: version }); }}
          />
        );
      })()}

      {ohneTourDialog && isAdmin && (
        <OhneTourDialog
          ids={ohneTourDialog.ids}
          titel={ohneTourDialog.titel}
          onClose={() => setOhneTourDialog(null)}
          onDone={(n) => {
            setOhneTourDialog(null);
            setSelectedOffen(new Set());
            setLinkToast(n === 0 ? 'Nichts markiert (bereits verknüpft oder erledigt).' : `${n} Formular${n === 1 ? '' : 'e'} ohne Tour erledigt.`);
            window.setTimeout(() => setLinkToast(null), 4000);
            void zaehlerAktualisieren();
            reload();
          }}
        />
      )}

      {linking && isAdmin && (
        <EingangLinkDialog
          formular={linking}
          template={linking.template ? {
            id: linking.template.id,
            name: linking.template.name,
          } : null}
          onClose={() => setLinking(null)}
          onLinked={(filled, hinweise) => {
            setLinking(null);
            reload();
            const kopf = filled.length > 0
              ? `${filled.join(' & ')} aus Protokoll übernommen.`
              : 'Tour verknüpft.';
            setLinkToast({ kopf, hinweise });
            // Mit km-/Preis-/Rechnungs-Hinweisen länger stehen lassen —
            // die muss man lesen können. Schließen geht jederzeit per ×.
            if (linkToastTimer.current) window.clearTimeout(linkToastTimer.current);
            linkToastTimer.current = window.setTimeout(
              () => setLinkToast(null), hinweise.length > 0 ? 15000 : 4000,
            );
          }}
        />
      )}

      {resending && isAdmin && resending.template && (() => {
        const t = resending.template;
        const tpl: FormularTemplate = {
          id: t.id,
          name: t.name ?? '',
          schema: (t.schema as FormularTemplate['schema']) ?? { sections: [] },
          pdfs: t.pdfs ?? [],
          email_config: t.email_config ?? null,
          sichtbar: true,
          ist_einmalig: false,
          archiviert: false,
          archiviert_am: null,
          pdfs_zusammenfuehren: t.pdfs_zusammenfuehren ?? false,
        };
        return (
          <EingangSendEmailDialog
            formular={resending}
            template={tpl}
            modus={resendModus}
            vorbelegtAn={resendKorrigiert?.an}
            betreffPraefix={resendKorrigiert ? 'Korrigiert: ' : undefined}
            onClose={() => { setResending(null); setResendKorrigiert(null); }}
            onSent={() => {
              setResending(null);
              setResendKorrigiert(null);
              setLinkToast(resendModus === 'zwischenprotokoll'
                ? 'Zwischenprotokoll versendet.'
                : 'E-Mail versendet.');
              window.setTimeout(() => setLinkToast(null), 4000);
              // Liste neu laden, damit der Versand-Zeitpunkt erscheint.
              reload();
            }}
          />
        );
      })()}

      {linkToast && (linkToast.hinweise.length === 0 ? (
        <div role="status" className="fixed bottom-6 left-1/2 z-40 -translate-x-1/2 rounded-full bg-maja-navy px-4 py-2 text-sm font-medium text-white shadow-lg">
          {linkToast.kopf}
        </div>
      ) : (
        <div role="status" className="fixed bottom-6 left-1/2 z-40 w-[calc(100%-2rem)] max-w-lg -translate-x-1/2 rounded-xl bg-maja-navy px-4 py-3 text-sm text-white shadow-lg">
          <div className="flex items-start justify-between gap-3">
            <div className="font-medium">{linkToast.kopf}</div>
            <button type="button" aria-label="Meldung schließen" className="-mr-1 rounded p-0.5 text-white/70 hover:text-white" onClick={() => setLinkToast(null)}>
              <XIcon className="h-4 w-4" />
            </button>
          </div>
          <ul className="mt-1 space-y-1 text-white/90">
            {linkToast.hinweise.map((h, i) => <li key={i}>{h}</li>)}
          </ul>
        </div>
      ))}

      {uebertragenFuer && uebertragenFuer.template && (
        <FormularUebertragenDialog
          formular={{
            id: uebertragenFuer.id,
            template_id: uebertragenFuer.template_id,
            status: uebertragenFuer.status,
            daten: (uebertragenFuer.daten as Record<string, unknown>) ?? {},
          }}
          quellTemplate={{
            id: uebertragenFuer.template_id,
            name: uebertragenFuer.template.name ?? '',
            schema: (uebertragenFuer.template.schema as FormularTemplate['schema']) ?? { sections: [] },
          }}
          onClose={() => setUebertragenFuer(null)}
          onDone={() => {
            setUebertragenFuer(null);
            setLinkToast('Übertragen — das neue Formular steht in der Liste, das Original bleibt einsehbar.');
            window.setTimeout(() => setLinkToast(null), 6000);
            reload();
          }}
        />
      )}

      {zuweisenFuer && zuweisenFuer.template && (
        <FormularZuweisenDialog
          formular={{
            id: zuweisenFuer.id,
            created_at: zuweisenFuer.created_at,
            daten: (zuweisenFuer.daten as Record<string, unknown>) ?? {},
            templateName: zuweisenFuer.template.name ?? '',
            schema: (zuweisenFuer.template.schema as FormularTemplate['schema']) ?? { sections: [] },
            fahrerName: displayName(zuweisenFuer.fahrer?.user ?? null) || 'dem bisherigen Fahrer',
          }}
          onClose={() => setZuweisenFuer(null)}
          onDone={(text) => {
            setZuweisenFuer(null);
            setLinkToast(text);
            window.setTimeout(() => setLinkToast(null), 8000);
            reload();
          }}
        />
      )}

      {versionenFuer && versionenFuer.template && (
        <FormularVersionenDialog
          formular={{
            id: versionenFuer.id,
            status: versionenFuer.status,
            created_at: versionenFuer.created_at,
            daten: (versionenFuer.daten as Record<string, unknown>) ?? {},
            templateName: versionenFuer.template.name ?? '',
            schema: (versionenFuer.template.schema as FormularTemplate['schema']) ?? { sections: [] },
          }}
          onClose={() => setVersionenFuer(null)}
          onDone={(text) => {
            setVersionenFuer(null);
            setLinkToast(text);
            window.setTimeout(() => setLinkToast(null), 8000);
            reload();
          }}
        />
      )}

      {viewing && (
        <EingangFormularViewDialog
          formularId={viewing}
          onClose={() => setViewing(null)}
        />
      )}

      {bulkConfirm && (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-maja-ink/40 px-4">
          <div className="card w-full max-w-md p-5">
            <h3 className="text-base font-semibold text-maja-navy">
              {bulkConfirm.mode === 'empty'
                ? `${bulkConfirm.ids.length} leere Entwürfe löschen?`
                : `${bulkConfirm.ids.length === 1
                    ? 'Entwurf löschen?'
                    : `${bulkConfirm.ids.length} Entwürfe löschen?`}`}
            </h3>
            <p className="mt-2 text-sm text-maja-muted">
              {bulkConfirm.mode === 'empty' && bulkConfirm.ids.length === 0
                ? 'Keine leeren Entwürfe gefunden — nichts zu löschen.'
                : 'Dies kann nicht rückgängig gemacht werden. Die Datensätze werden aus der Datenbank entfernt.'}
            </p>
            <div className="mt-4 flex justify-end gap-2">
              <button type="button" className="btn-secondary"
                      onClick={() => setBulkConfirm(null)}
                      disabled={bulkBusy}>
                Abbrechen
              </button>
              <button type="button"
                      className="rounded-md bg-red-600 px-4 py-1.5 text-sm font-medium text-white hover:bg-red-700 disabled:opacity-50"
                      onClick={() => void performBulkDelete(bulkConfirm.ids)}
                      disabled={bulkBusy || bulkConfirm.ids.length === 0}>
                {bulkBusy ? 'Löscht …' : 'Löschen'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

interface CardProps {
  row: Row;
  isAdmin: boolean;
  regenBusy: boolean;
  /** Bulk-Select-Modus (nur Entwürfe): wenn !== null, ist die Card
   *  im Auswahl-Modus mit Checkbox; sonst klassisch. */
  selectable: boolean;
  selected: boolean;
  onToggleSelected: () => void;
  onSeen: () => void;
  onView: () => void;
  onRegenerate: () => void;
  /** Dialog „Belege ergänzen" öffnen. */
  onBelege: () => void;
  /** „Belege senden" für die verknüpfte Tour (alle Belege der Tour, Migration 124). */
  onBelegeSenden?: () => void;
  onLink: () => void;
  onResendEmail: () => void;
  /** Zwischenprotokoll-Mail manuell nachholen. */
  onSendZwischen: () => void;
  onDelete: () => void;
  onZwischenChanged: (patch: Partial<Row>) => void;
  /** Neuester PDF-Auftrag dieses Formulars (Migration 104). */
  pdfJob: PdfJob | null;
  /** Auftrag fortsetzen (neu = komplett von vorn). */
  onPdfFortsetzen: (neu: boolean) => void;
  /** Dialog „Auf anderes Template übertragen". */
  onUebertragen: () => void;
  /** Dialog „Versionen / Wiederherstellen". */
  onVersionen: () => void;
  /** Dialog „Anderem Fahrer zuweisen" (nur offene Entwürfe). */
  onZuweisen: () => void;
  /** Ursprüngliches (übertragenes) Formular ansehen. */
  onOriginal: (id: string) => void;
  onRueckgaengig: () => void;
  /** Migration 127 eingespielt? */
  ohneTourVerfuegbar: boolean;
  onOhneTour: () => void;
  onOhneTourEntfernt: () => void;
  korrekturVerfuegbar: boolean;
  onKorrigieren: () => void;
  onKorrekturVerlauf: () => void;
}

function EingangCard({
  row, isAdmin, regenBusy,
  selectable, selected, onToggleSelected,
  onSeen, onView, onRegenerate, onBelege, onBelegeSenden, onLink, onResendEmail, onSendZwischen,
  onDelete, onZwischenChanged, onUebertragen, onVersionen, onZuweisen, onOriginal, onRueckgaengig,
  pdfJob, onPdfFortsetzen, ohneTourVerfuegbar, onOhneTour, onOhneTourEntfernt,
  korrekturVerfuegbar, onKorrigieren, onKorrekturVerlauf,
}: CardProps) {
  const kannKorrigieren = useMemo(() => korrekturVerfuegbar && row.status === 'submitted'
    && korrigierbareFelder((row.template?.schema as FormularTemplate['schema']) ?? null).length > 0, [korrekturVerfuegbar, row.status, row.template?.schema]);
  const summary = useMemo(() => summarizeEingang(row), [row]);
  // Über ALLE Beleg-Sektionen des Templates prüfen — ein Template kann
  // mehrere dynamic_photos-Felder haben.
  const belegeNachVersand = useMemo(() => {
    const daten = row.daten as Record<string, unknown> | null;
    const schema = (row.template?.schema as FormularTemplate['schema']) ?? null;
    return belegFelder(schema).some((f) =>
      ergaenztNachVersand(belegeAusDaten(daten, f.id), row.email_versendet_am));
  }, [row.daten, row.template?.schema, row.email_versendet_am]);
  // „Unterschrift verweigert" (lib/unterschrift) — fällt in der Liste auf.
  const verweigert = useMemo(() => verweigerteUnterschriften(
    (row.template?.schema as FormularTemplate['schema']) ?? null, row.daten as Record<string, unknown> | null,
  ), [row.daten, row.template?.schema]);
  const fahrer = displayName(row.fahrer?.user ?? null) || summary.fahrername || '—';
  const tpl: FormularTemplate | null = row.template ? {
    id: row.template_id,
    name: row.template.name ?? '',
    schema: (row.template.schema as FormularTemplate['schema']) ?? { sections: [] },
    pdfs: row.template.pdfs ?? [],
    email_config: row.template.email_config ?? null,
    sichtbar: true,
    ist_einmalig: false,
    archiviert: false,
    archiviert_am: null,
    pdfs_zusammenfuehren: row.template.pdfs_zusammenfuehren ?? false,
  } : null;

  const ungesehen = isAdmin && !row.gesehen_am;
  return (
    <li
      className={
        'card p-4 transition ' +
        (ungesehen
          ? 'border-l-4 border-l-maja-accent bg-maja-light/40'
          : '')
      }
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div
          role={ungesehen ? 'button' : undefined}
          tabIndex={ungesehen ? 0 : undefined}
          onClick={ungesehen ? onSeen : undefined}
          onKeyDown={ungesehen ? (e) => {
            if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onSeen(); }
          } : undefined}
          className={'min-w-0 flex-1 ' + (ungesehen ? 'cursor-pointer' : '')}
          aria-label={ungesehen ? 'Als gesehen markieren' : undefined}
        >
          <div className="flex flex-wrap items-center gap-2">
            {ungesehen && (
              <span
                className="inline-block h-2 w-2 rounded-full bg-maja-accent"
                aria-label="Neu"
                title="Neu — noch nicht gesehen"
              />
            )}
            <h3 className="text-base font-semibold text-maja-navy">
              {summary.kennzeichen ?? row.template?.name ?? 'Eingang'}
            </h3>
            <span className={
              'inline-flex rounded-full px-2 py-0.5 text-xs font-medium ' +
              (row.status === 'submitted'
                ? 'bg-emerald-100 text-emerald-800'
                : 'bg-amber-100 text-amber-800')
            }>
              {row.status === 'submitted' ? 'eingereicht' : 'Entwurf'}
            </span>
            {/* Entwürfe, die den Übernahme-Teil schon abgeschlossen haben,
                sind klar als solche erkennbar — sie sind KEINE fertigen
                Aufträge, aber bereits bedienbar. */}
            {(row.zwischenprotokoll_erstellt_am || row.zwischenprotokoll_status) && (
              <span className="inline-flex rounded-full bg-amber-200 px-2 py-0.5 text-xs font-semibold text-amber-900">
                Zwischenprotokoll
              </span>
            )}
            {row.tour && (
              <span className="inline-flex rounded-full bg-blue-100 px-2 py-0.5 text-xs font-medium text-blue-700">
                Verknüpft{row.tour.tour_id ? ` · ${row.tour.tour_id}` : ''}
              </span>
            )}
            {isAdmin && (row.korrekturen ?? 0) > 0 && (
              <button type="button" data-testid="badge-korrigiert" onClick={onKorrekturVerlauf}
                      className="inline-flex rounded-full bg-violet-100 px-2 py-0.5 text-xs font-medium text-violet-800 dark:!bg-violet-900/50 dark:!text-violet-100"
                      title="Angaben nachträglich korrigiert — Verlauf anzeigen">
                korrigiert{(row.korrekturen ?? 0) > 1 ? ` (${row.korrekturen})` : ''}
              </button>
            )}
            {isAdmin && row.ohneTour && !row.tour && (
              <span data-testid="badge-ohne-tour" title={row.ohneTour.notiz ?? undefined}
                    className="inline-flex rounded-full bg-slate-200 px-2 py-0.5 text-xs font-medium text-slate-700 dark:!bg-slate-700 dark:!text-slate-100">
                Ohne Tour erledigt
              </span>
            )}
            {verweigert.length > 0 && (
              <span data-testid="badge-unterschrift-verweigert"
                    title={verweigert.map((x) => `${x.label}${x.wert.anmerkung ? ` (${x.wert.anmerkung})` : ''}`).join(', ')}
                    className="inline-flex rounded-full bg-red-100 px-2 py-0.5 text-xs font-semibold text-red-800 dark:!bg-red-900/50 dark:!text-red-100">
                Unterschrift verweigert{verweigert.length > 1 ? ` (${verweigert.length})` : ''}
              </span>
            )}
          </div>
          <div className="mt-1 text-xs text-maja-muted">
            {row.template?.name ?? '—'}
            {' · '}{formatGermanDate(summary.datum) || formatGermanDate(row.created_at)}
          </div>
          {row.zwischenprotokoll_versendet_am && (
            <div className="mt-1 text-xs font-medium text-amber-800">
              Zwischenprotokoll versendet: {formatDateTime(row.zwischenprotokoll_versendet_am)}
            </div>
          )}
          {row.zwischenprotokoll_status === 'fehler' && (
            <div className="mt-1 rounded-md bg-red-50 px-2 py-1 text-xs text-red-700">
              Zwischenprotokoll fehlgeschlagen: {row.zwischenprotokoll_fehler ?? 'unbekannter Fehler'}
            </div>
          )}
          {row.email_versendet_am && (
            <div className="mt-1 text-xs font-medium text-emerald-700">
              E-Mail versendet: {formatDateTime(row.email_versendet_am)}
            </div>
          )}
          {/* Belege kamen NACH dem Versand dazu — die verschickte PDF ist
              damit nicht mehr der aktuelle Stand. Bewusst nur ein
              Hinweis: erneutes Versenden bleibt jederzeit möglich. */}
          {belegeNachVersand && (
            <div className="mt-1 rounded-md bg-amber-50 px-2 py-1 text-xs font-medium text-amber-900">
              Belege wurden nach dem Versand ergänzt — PDF neu erzeugen und
              ggf. erneut versenden.
            </div>
          )}

          <dl className="mt-3 grid gap-x-4 gap-y-1 text-sm sm:grid-cols-2">
            <Detail label="Fahrer">{fahrer}</Detail>
            {summary.kundenname && <Detail label="Kunde">{summary.kundenname}</Detail>}
            {summary.fin && <Detail label="FIN" mono>{summary.fin}</Detail>}
            {summary.adresseUebernahme && (
              <Detail label="Übernahme" full>{summary.adresseUebernahme}</Detail>
            )}
            {summary.adresseUebergabe && (
              <Detail label="Übergabe" full>{summary.adresseUebergabe}</Detail>
            )}
          </dl>

          {isAdmin && row.ohneTour && !row.tour && (
            <OhneTourHinweis info={row.ohneTour} formularId={row.id} onEntfernt={onOhneTourEntfernt} />
          )}

          {isAdmin && row.pdf_status === 'fehlgeschlagen' && (
            <div role="alert" className="mt-3 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900">
              <strong>PDFs konnten nicht automatisch generiert werden.</strong>{' '}
              Bitte unten „PDFs neu erzeugen" nutzen.
              {row.pdf_fehler && (
                <span className="mt-1 block text-[11px] text-amber-700">
                  Fehler: {row.pdf_fehler}
                </span>
              )}
            </div>
          )}

          {isAdmin && pdfJob && (
            <PdfJobHinweis job={pdfJob} laeuftHier={laeuftHier(row.id)} onFortsetzen={onPdfFortsetzen} />
          )}

          {isAdmin && row.uebertragen_von_id && (
            <UebertragungVerlauf formular={row} onOriginal={onOriginal} onRueckgaengig={onRueckgaengig} />
          )}

          {isAdmin && row.status === 'submitted' && (
            <EmailSendLog log={row.email_send_log as unknown as EmailSendLogEntry[] | null | undefined} />
          )}
        </div>

        <div className="flex flex-col items-end gap-2">
          {selectable && (
            <label className="flex items-center gap-2 text-xs text-maja-muted">
              <input
                type="checkbox"
                className="h-4 w-4 rounded border-maja-navy/30 text-maja-navy"
                checked={selected}
                onChange={onToggleSelected}
                aria-label={row.status === 'draft' ? 'Entwurf auswählen' : 'Formular auswählen'}
              />
              Auswählen
            </label>
          )}
          {isAdmin && (
            <button
              type="button"
              onClick={onView}
              className="text-xs font-medium text-maja-accent hover:underline"
            >
              Formular ansehen
            </button>
          )}
          {isAdmin && (
            <button
              type="button"
              onClick={onUebertragen}
              className="text-xs font-medium text-maja-accent hover:underline"
              title="Falsches Template ausgefüllt? Werte in ein anderes Template übernehmen."
            >
              Auf anderes Template übertragen
            </button>
          )}
          {isAdmin && (
            <button
              type="button"
              onClick={onVersionen}
              className="text-xs font-medium text-maja-accent hover:underline"
              title="Gespeicherte Stände ansehen und wiederherstellen; Fotos aus OneDrive zuordnen."
            >
              Versionen / Wiederherstellen
            </button>
          )}
          {isAdmin && row.status === 'draft' && !row.uebertragen_auf_id && (
            <button
              type="button"
              onClick={onZuweisen}
              className="text-xs font-medium text-maja-accent hover:underline"
              title="Begonnenes Formular an einen anderen Fahrer übergeben, der es fortsetzt."
            >
              Anderem Fahrer zuweisen
            </button>
          )}
          {isAdmin && row.status === 'draft' && (
            <button
              type="button"
              onClick={onDelete}
              className="rounded-md border border-red-200 bg-white px-2.5 py-1 text-xs font-medium text-red-700 hover:bg-red-50"
            >
              Entwurf löschen
            </button>
          )}
          {isAdmin && row.status === 'submitted' && !row.tour && (
            <button type="button" onClick={onLink} className="btn-primary text-sm">
              Mit Tour verknüpfen
            </button>
          )}
          {isAdmin && kannKorrigieren && (
            <button type="button" onClick={onKorrigieren} className="text-xs font-medium text-maja-accent hover:underline"
                    title="Adressen oder Kundenname nachträglich korrigieren (im Einverständnis der Beteiligten)">
              Angaben korrigieren
            </button>
          )}
          {isAdmin && (row.korrekturen ?? 0) > 0 && (
            <button type="button" onClick={onKorrekturVerlauf} className="text-xs font-medium text-maja-accent hover:underline">
              Korrektur-Verlauf ({row.korrekturen})
            </button>
          )}
          {isAdmin && ohneTourVerfuegbar && row.status === 'submitted' && !row.tour && !row.ohneTour && (
            <button type="button" onClick={onOhneTour} className="text-xs font-medium text-maja-accent hover:underline"
                    title={'Gehört zu keiner Tour (Test, Sonderfall) — aus „nicht verknüpft“ nehmen'}>
              Ohne Tour erledigt
            </button>
          )}
          {isAdmin && tpl
            && (row.status === 'draft'
                || row.zwischenprotokoll_url
                || row.zwischenprotokoll_status === 'fehler') && (
            <ZwischenprotokollSection
              template={tpl}
              formular={row}
              onChanged={onZwischenChanged}
              onCreate={onSeen}
            />
          )}
          {/* Zwischenprotokoll-Mail manuell nachholen — für Entwürfe mit
              abgeschlossenem Übernahme-Teil UND für bereits eingereichte
              Aufträge, falls der automatische Versand fehlschlug. */}
          {isAdmin && tpl?.email_config?.zwischenprotokoll?.enabled
            && (row.zwischenprotokoll_erstellt_am || row.zwischenprotokoll_status) && (
            <button
              type="button"
              onClick={onSendZwischen}
              className="inline-flex items-center gap-1 rounded-full bg-amber-600 px-3 py-1 text-xs font-medium text-white hover:bg-amber-700"
              title="Zwischenprotokoll mit der Zwischenprotokoll-Vorlage versenden"
            >
              <MailIcon className="h-3.5 w-3.5" /> Zwischenprotokoll senden
            </button>
          )}
          {isAdmin && row.status === 'submitted' && tpl && (tpl.pdfs?.length ?? 0) > 0 && (
            <button
              type="button"
              onClick={onResendEmail}
              className="inline-flex items-center gap-1 rounded-full bg-maja-navy px-3 py-1 text-xs font-medium text-white hover:bg-maja-accent"
              title="E-Mail mit PDFs versenden"
            >
              <MailIcon className="h-3.5 w-3.5" /> E-Mail versenden
            </button>
          )}
          {isAdmin && row.status === 'submitted' && (
            <button
              type="button"
              onClick={onBelege}
              className="text-xs font-medium text-maja-accent hover:underline"
              title="Belege nachträglich hinzufügen — z.B. per E-Mail nachgereichte"
            >
              Belege ergänzen
            </button>
          )}
          {isAdmin && row.tour && onBelegeSenden && (
            <button
              type="button"
              onClick={onBelegeSenden}
              data-testid="eingang-belege-senden"
              className="text-xs font-medium text-maja-accent hover:underline"
              title="Alle Belege der verknüpften Tour in einer Mail an den Auftraggeber senden"
            >
              Belege senden
            </button>
          )}
          {isAdmin && row.status === 'submitted' && (row.template?.pdfs ?? []).some((p) => p.path) && (
            <button
              type="button"
              onClick={onRegenerate}
              disabled={regenBusy}
              className="text-xs font-medium text-maja-accent hover:underline"
            >
              {regenBusy ? 'PDFs werden erzeugt …' : 'PDFs neu erzeugen'}
            </button>
          )}
        </div>
      </div>

      {/* Protokoll-PDFs in eigenem, voll-breitem Block UNTER den
          Fahrzeugdaten — sonst überlappen sie bei mehreren PDFs mit der
          FIN-Zeile der linken Spalte. Der Container wächst frei mit
          (umbrechende Buttons, keine feste Höhe). */}
      {row.status === 'submitted' && tpl && (
        <div className="mt-3 border-t border-maja-navy/10 pt-3">
          <PdfDownloads template={tpl} formular={row} />
        </div>
      )}
    </li>
  );
}

function Detail({
  label, children, mono, full,
}: { label: string; children: React.ReactNode; mono?: boolean; full?: boolean }) {
  return (
    <div className={full ? 'sm:col-span-2' : ''}>
      <dt className="text-xs font-medium uppercase tracking-wide text-maja-muted">{label}</dt>
      <dd className={'text-sm text-maja-ink' + (mono ? ' font-mono' : '')}>{children}</dd>
    </div>
  );
}

/**
 * Liefert die Liste der TATSÄCHLICH generierten PDFs eines Eingangs —
 * ausschließlich aus dem persistierten pdf_paths-Feld (Migration 037).
 * Der frühere Fallback auf die Template-Konfiguration (welche PDFs es
 * geben KÖNNTE) zeigte Buttons für nie erzeugte Dateien; Klicks liefen
 * ins Leere. Eingänge ohne Einträge zeigen stattdessen den Hinweis +
 * „PDFs erzeugen" — das füllt pdf_paths und lässt die Buttons ohne
 * Refresh erscheinen (regeneratePdfs patcht den Zeilen-State).
 */
function effectivePdfList(
  _template: FormularTemplate, formular: Row,
): Array<{ id: string; name: string; filename: string; onedrive_path: string }> {
  const persisted = asPdfPathList((formular as unknown as { pdf_paths?: unknown }).pdf_paths);
  return persisted.map((p) => ({
    id: p.pdf_id, name: p.pdf_name, filename: p.filename, onedrive_path: p.onedrive_path,
  }));
}

function PdfDownloads({
  template, formular,
}: { template: FormularTemplate; formular: Row }) {
  const list = effectivePdfList(template, formular);
  if (list.length === 0) {
    return <span className="text-xs text-maja-muted">Noch keine PDFs generiert.</span>;
  }
  return (
    <div className="flex flex-wrap items-center gap-2">
      <span className="text-xs font-medium uppercase tracking-wide text-maja-muted">
        Protokoll-PDFs
      </span>
      {list.map((p) => (
        <PdfDownloadButton
          key={p.id}
          label={p.name}
          filename={p.filename}
          path={p.onedrive_path}
          formularId={formular.id}
        />
      ))}
    </div>
  );
}

function PdfDownloadButton({
  label, filename, path, formularId,
}: { label: string; filename: string; path: string; formularId: string }) {
  const [busy, setBusy] = useState<'download' | 'preview' | null>(null);
  async function download() {
    setBusy('download');
    const ok = await downloadFormPdf(path, filename, formularId);
    setBusy(null);
    if (!ok) alert('PDF noch nicht generiert oder nicht erreichbar. Beim Einreichen werden die PDFs automatisch erzeugt.');
  }
  async function preview() {
    setBusy('preview');
    const ok = await previewFormPdf(path, formularId);
    setBusy(null);
    if (!ok) alert('PDF konnte nicht geöffnet werden. Beim Einreichen werden die PDFs automatisch erzeugt.');
  }
  return (
    <span className="inline-flex items-stretch overflow-hidden rounded-full border border-slate-300 bg-maja-light text-xs text-maja-navy dark:border-slate-600 dark:bg-surface-700">
      <button
        type="button"
        onClick={preview}
        disabled={busy !== null}
        className="flex items-center px-2 py-1 hover:bg-maja-accent/20 dark:hover:bg-surface-600"
        title={`Vorschau: ${filename}`}
        aria-label="Vorschau"
      >
        {busy === 'preview' ? <span>…</span> : <EyeIcon className="h-4 w-4" />}
      </button>
      <button
        type="button"
        onClick={download}
        disabled={busy !== null}
        className="flex items-center gap-1 border-l border-slate-300 px-2 py-1 hover:bg-maja-accent/20 dark:border-slate-600 dark:hover:bg-surface-600"
        title={`Download: ${filename}\n${path}`}
      >
        {busy === 'download' ? <span>…</span> : <DownloadIcon className="h-4 w-4" />}
        {label}
      </button>
    </span>
  );
}

function ZwischenprotokollSection({
  template, formular, onChanged, onCreate,
}: {
  template: FormularTemplate;
  formular: Row;
  onChanged: (patch: Partial<Row>) => void;
  onCreate?: () => void;
}) {
  const [busy, setBusy] = useState<'create' | 'preview' | 'download' | 'delete' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const existing = formular.zwischenprotokoll_url;

  async function generate() {
    setBusy('create');
    setError(null);
    onCreate?.();
    try {
      // Gleiche Auswahl wie beim automatischen Versand: die in der
      // Zwischenprotokoll-Vorlage gewählten PDF-Teile → EINE Datei.
      const { path, erstellt_am } = await generateAndUploadZwischenprotokoll(
        template, formular, zwischenprotokollPdfIds(template),
      );
      const { error: err } = await supabase
        .from('ausgefuellte_formulare')
        .update({
          zwischenprotokoll_url: path,
          zwischenprotokoll_erstellt_am: erstellt_am,
          zwischenprotokoll_status: 'ok',
          zwischenprotokoll_fehler: null,
        })
        .eq('id', formular.id);
      if (err) throw err;
      onChanged({
        zwischenprotokoll_url: path,
        zwischenprotokoll_erstellt_am: erstellt_am,
        zwischenprotokoll_status: 'ok',
        zwischenprotokoll_fehler: null,
      });
    } catch (err) {
      // Fehler nicht nur anzeigen, sondern festhalten — sonst ist er nach
      // einem Reload wieder unsichtbar.
      const msg = err instanceof Error ? err.message : 'Erzeugung fehlgeschlagen';
      console.error('[ZP] manuelle Erzeugung fehlgeschlagen', err);
      setError(msg);
      await supabase
        .from('ausgefuellte_formulare')
        .update({ zwischenprotokoll_status: 'fehler', zwischenprotokoll_fehler: msg })
        .eq('id', formular.id)
        .then(undefined, () => { /* nicht kritisch */ });
      onChanged({ zwischenprotokoll_status: 'fehler', zwischenprotokoll_fehler: msg });
    } finally {
      setBusy(null);
    }
  }

  async function preview() {
    if (!existing) return;
    setBusy('preview');
    const ok = await previewFormPdf(existing, formular.id);
    setBusy(null);
    if (!ok) setError('Vorschau fehlgeschlagen.');
  }

  async function download() {
    if (!existing) return;
    setBusy('download');
    const ok = await downloadFormPdf(existing, zwischenprotokollFilename(formular), formular.id);
    setBusy(null);
    if (!ok) setError('Download fehlgeschlagen.');
  }

  async function remove() {
    if (!existing) return;
    if (!confirm('Zwischenprotokoll wirklich löschen?')) return;
    setBusy('delete');
    setError(null);
    try {
      await deleteFormPdf(existing, formular.id);
      const { error: err } = await supabase
        .from('ausgefuellte_formulare')
        .update({ zwischenprotokoll_url: null, zwischenprotokoll_erstellt_am: null })
        .eq('id', formular.id);
      if (err) throw err;
      onChanged({ zwischenprotokoll_url: null, zwischenprotokoll_erstellt_am: null });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Löschen fehlgeschlagen');
    } finally {
      setBusy(null);
    }
  }

  const erstelltLabel = formular.zwischenprotokoll_erstellt_am
    ? new Date(formular.zwischenprotokoll_erstellt_am).toLocaleString('de-DE', {
        day: '2-digit', month: '2-digit', year: 'numeric',
        hour: '2-digit', minute: '2-digit',
      })
    : null;

  return (
    <div className="flex flex-col items-end gap-1 text-xs">
      {!existing ? (
        <button
          type="button"
          onClick={generate}
          disabled={busy !== null}
          className="inline-flex items-center gap-1.5 rounded-full bg-amber-100 px-3 py-1 font-medium text-amber-900 hover:bg-amber-200"
          title="PDF mit aktuellem Bearbeitungsstand erzeugen"
        >
          {busy === 'create' ? 'Erzeuge …' : (
            <>
              <FileTextIcon className="h-3.5 w-3.5" />
              Zwischenprotokoll erstellen
            </>
          )}
        </button>
      ) : (
        <div className="flex flex-wrap items-center justify-end gap-2">
          <span className="text-maja-muted">
            Zwischenprotokoll vom {erstelltLabel ?? '?'}
          </span>
          <span className="inline-flex items-stretch overflow-hidden rounded-full bg-amber-50 text-amber-900">
            <button
              type="button"
              onClick={preview}
              disabled={busy !== null}
              className="flex items-center px-2 py-1 hover:bg-amber-100"
              title="Vorschau"
              aria-label="Vorschau"
            >{busy === 'preview' ? <span>…</span> : <EyeIcon className="h-4 w-4" />}</button>
            <button
              type="button"
              onClick={download}
              disabled={busy !== null}
              className="flex items-center gap-1 border-l border-amber-200 px-2 py-1 hover:bg-amber-100"
            >
              {busy === 'download' ? <span>…</span> : <DownloadIcon className="h-4 w-4" />}
              Download
            </button>
            <button
              type="button"
              onClick={generate}
              disabled={busy !== null}
              className="flex items-center gap-1 border-l border-amber-200 px-2 py-1 hover:bg-amber-100"
              title="Mit aktuellem Stand neu erzeugen"
            >
              {busy === 'create' ? <span>…</span> : <RefreshIcon className="h-4 w-4" />}
              Neu
            </button>
            <button
              type="button"
              onClick={remove}
              disabled={busy !== null}
              className="flex items-center px-2 py-1 text-red-700 hover:bg-red-50"
              aria-label="Löschen"
            >{busy === 'delete' ? <span>…</span> : <XIcon className="h-4 w-4" />}</button>
          </span>
        </div>
      )}
      {error && <span className="text-red-700">{error}</span>}
    </div>
  );
}

/**
 * Kompakte Anzeige des automatischen E-Mail-Versand-Logs nach Submit
 * (Bestätigung + Schieberegler). Pro Versuch eine Zeile mit Empfänger
 * und Status. Damit der Admin in Eingänge sieht, welche Mails rausgingen.
 */
function EmailSendLog({ log }: { log: EmailSendLogEntry[] | null | undefined }) {
  if (!Array.isArray(log) || log.length === 0) return null;
  return (
    <details className="mt-3 text-xs">
      <summary className="cursor-pointer text-maja-muted hover:text-maja-navy">
        Automatischer E-Mail-Versand ({log.length})
      </summary>
      <ul className="mt-1 space-y-1">
        {log.map((entry, i) => {
          const kind = entry.type === 'confirmation'
            ? 'Bestätigung'
            : entry.type === 'zwischenprotokoll'
              ? 'Zwischenprotokoll'
              : `Schieberegler ${typeof entry.slider_index === 'number' ? entry.slider_index + 1 : '?'}`;
          return (
            <li key={i} className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
              <span className={entry.success ? 'text-emerald-700' : 'text-red-700'}>
                {entry.success ? 'OK' : 'FEHLER'}
              </span>
              <span className="font-medium text-maja-ink">{kind}</span>
              <span className="text-maja-muted">→ {entry.recipients.join(', ') || '—'}</span>
              {entry.error && (
                <span className="block w-full text-[11px] text-red-700">{entry.error}</span>
              )}
            </li>
          );
        })}
      </ul>
    </details>
  );
}
