// Anlagen-PDF zur Rechnung: Status laden (Hook) und ansehen.
import { useEffect, useState } from 'react';
import { holeDirektUrls, previewOneDrivePdf } from '../../../lib/onedrive';
import { ladeAnlagenStatus, type AnlagenStatus, type AnlagenVersion } from '../../../lib/rechnungAnlagen';

/** Status laden und bei Bedarf neu laden. */
export function useRechnungAnlagen(r: { id: string; auftraggeber_id: string | null } | null) {
  const [status, setStatus] = useState<AnlagenStatus | null>(null);
  /** Laden fehlgeschlagen — wird angezeigt, nie als „keine Anlagen" gewertet. */
  const [fehler, setFehler] = useState<string | null>(null);
  const [stand, setStand] = useState(0);
  const id = r?.id ?? null;
  const ag = r?.auftraggeber_id ?? null;
  useEffect(() => {
    if (!id) return;
    let ab = false;
    void ladeAnlagenStatus({ id, auftraggeber_id: ag })
      .then((s) => { if (!ab) { setStatus(s); setFehler(null); } })
      .catch((e: unknown) => { if (!ab) { setStatus(null); setFehler(e instanceof Error ? e.message : String(e)); } });
    return () => { ab = true; };
  }, [id, ag, stand]);
  return { status, fehler, neuLaden: () => setStand((n) => n + 1) };
}

export async function anlagenAnsehen(v: AnlagenVersion): Promise<void> {
  const name = v.pdf_pfad.split('/').pop() ?? 'Anlagen.pdf';
  // Groß: direkt von OneDrive (läuft nicht durch die Function).
  if (v.groesse_bytes > 3_500_000) {
    const u = (await holeDirektUrls([v.pdf_pfad]))[v.pdf_pfad];
    if (!u) { alert('Anlagen-PDF in OneDrive nicht gefunden.'); return; }
    window.open(u.url, '_blank', 'noopener');
    return;
  }
  const ok = await previewOneDrivePdf(v.pdf_pfad, { filename: name });
  if (!ok) alert('Vorschau fehlgeschlagen.');
}

