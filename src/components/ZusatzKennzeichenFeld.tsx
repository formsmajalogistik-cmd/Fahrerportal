// Auswahl, zu welchem Kennzeichen der Tour ein Zusatz gehört (Migration 121):
// Hin / Rück (folgen dem Kennzeichen der Tour, auch wenn es erst später
// eingetragen oder korrigiert wird) oder „anderes Kennzeichen" (freier Text,
// wird nie automatisch angepasst).
import { istZweiKennzeichen, kennzeichenImSlot, type KzSlot } from '../lib/zusatzKennzeichen';

interface Props {
  id: string;
  tourenart: string | null | undefined;
  tourKennzeichen: string[] | null | undefined;
  slot: KzSlot | '';
  freierText: string;
  onSlot: (s: KzSlot | '') => void;
  onFreierText: (t: string) => void;
  /** Bezeichnung der Abschnitte (z.B. „A → B" / „B → C"), sonst Hin/Rück. */
  hinLabel?: string;
  rueckLabel?: string;
  label?: string;
  labelClassName?: string;
  selectClassName?: string;
}

export function ZusatzKennzeichenFeld({
  id, tourenart, tourKennzeichen, slot, freierText, onSlot, onFreierText,
  hinLabel = 'Hin', rueckLabel = 'Rück', label = 'Kennzeichen', labelClassName = 'label', selectClassName = 'input',
}: Props) {
  const zwei = istZweiKennzeichen(tourenart);
  const hin = kennzeichenImSlot(tourKennzeichen, 'hin');
  const rueck = kennzeichenImSlot(tourKennzeichen, 'rueck');
  return (
    <div>
      <label htmlFor={id} className={labelClassName}>{label}{zwei ? ' *' : ''}</label>
      <select id={id} className={selectClassName} value={slot}
              onChange={(e) => onSlot(e.target.value as KzSlot | '')}>
        {zwei && <option value="">— wählen —</option>}
        <option value="hin">{zwei ? `${hin ?? 'noch offen'} (${hinLabel})` : `${hin ?? 'noch offen'} (Kennzeichen der Tour)`}</option>
        {zwei && <option value="rueck">{`${rueck ?? 'noch offen'} (${rueckLabel})`}</option>}
        <option value="frei">Anderes Kennzeichen …</option>
      </select>
      {slot === 'frei' && (
        <input id={`${id}-frei`} className={`${selectClassName} mt-1`} value={freierText} maxLength={20}
               placeholder="Kennzeichen eingeben" aria-label="Anderes Kennzeichen"
               onChange={(e) => onFreierText(e.target.value.toUpperCase())} />
      )}
      {slot !== 'frei' && slot !== '' && !kennzeichenImSlot(tourKennzeichen, slot) && (
        <p className="mt-0.5 text-[11px] text-maja-muted">Wird übernommen, sobald das Kennzeichen an der Tour eingetragen ist.</p>
      )}
    </div>
  );
}

/**
 * Kleiner Hinweis an einem Zusatz in der Liste:
 *   * Slot 'frei' → „anderes Kennzeichen" (wird nicht angepasst)
 *   * kein Slot (Bestand vor Migration 121, „manuell prüfen") → Auswahl zum Zuordnen
 * `kennzeichen_slot === undefined` heißt: Spalte gibt es nicht (Migration fehlt) → nichts.
 */
export function ZusatzSlotHinweis({ zusatzId, slot, tourenart, tourKennzeichen, bearbeitbar, onZuordnen }: {
  zusatzId: string;
  slot: KzSlot | null | undefined;
  tourenart: string | null | undefined;
  tourKennzeichen: string[] | null | undefined;
  bearbeitbar: boolean;
  onZuordnen: (slot: KzSlot) => void;
}) {
  if (slot === undefined) return null;
  if (slot === 'frei') {
    return <span className="ml-1 text-[10px] uppercase tracking-wide text-maja-muted" title="Anderes Kennzeichen — wird bei Änderungen an der Tour nicht angepasst">anderes</span>;
  }
  if (slot !== null || !bearbeitbar) return null;
  const zwei = istZweiKennzeichen(tourenart);
  return (
    <select aria-label="Kennzeichen zuordnen" data-zusatz-zuordnen={zusatzId}
            className="ml-2 rounded-md border border-amber-300 bg-amber-50 px-1 py-0.5 text-[11px] text-amber-900 dark:!border-amber-500/50 dark:!bg-amber-950/40 dark:!text-amber-100"
            value="" onChange={(e) => { if (e.target.value) onZuordnen(e.target.value as KzSlot); }}
            title="Noch keinem Kennzeichen der Tour zugeordnet — bitte zuordnen, damit der Zusatz Änderungen folgt">
      <option value="">Kennzeichen zuordnen …</option>
      <option value="hin">{kennzeichenImSlot(tourKennzeichen, 'hin') ?? 'Hin (noch offen)'}{zwei ? ' (Hin)' : ''}</option>
      {zwei && <option value="rueck">{kennzeichenImSlot(tourKennzeichen, 'rueck') ?? 'Rück (noch offen)'} (Rück)</option>}
      <option value="frei">anderes (Text behalten)</option>
    </select>
  );
}
