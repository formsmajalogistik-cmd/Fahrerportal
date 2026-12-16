// Supabase Database-Type im Format, das @supabase/supabase-js erwartet.
// Manuell gepflegt passend zu supabase/migrations/001_schema.sql.
// Kann später per `npx supabase gen types typescript --linked` regeneriert werden.

export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[];

export type UserRole = 'admin' | 'fahrer' | 'auftraggeber' | 'test';
export type FormularStatus = 'draft' | 'submitted';
export type TourStatus = 'geplant' | 'aktiv' | 'abgeschlossen';
export type TourenArt = 'AB' | 'ABC' | 'ABA';
export type ProtokollArt = 'app' | 'schriftlich';

export type Database = {
  public: {
    Tables: {
      app_users: {
        Row: {
          id: string;
          email: string;
          role: UserRole;
          vorname: string | null;
          nachname: string | null;
          telefon: string | null;
          position: string | null;
          strasse: string | null;
          plz: string | null;
          ort: string | null;
          auftraggeber_id: string | null;
        };
        Insert: {
          id: string;
          email: string;
          role?: UserRole;
          vorname?: string | null;
          nachname?: string | null;
          telefon?: string | null;
          position?: string | null;
          strasse?: string | null;
          plz?: string | null;
          ort?: string | null;
          auftraggeber_id?: string | null;
        };
        Update: {
          id?: string;
          email?: string;
          role?: UserRole;
          vorname?: string | null;
          nachname?: string | null;
          telefon?: string | null;
          position?: string | null;
          strasse?: string | null;
          plz?: string | null;
          ort?: string | null;
          auftraggeber_id?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: 'app_users_id_fkey';
            columns: ['id'];
            referencedRelation: 'users';
            referencedColumns: ['id'];
          },
        ];
      };
      auftraggeber: {
        Row: {
          id: string;
          name: string;
          kontakt: string | null;
          strasse: string | null;
          plz: string | null;
          ort: string | null;
          email1: string | null;
          email2: string | null;
          preisliste_pdf_url: string | null;
          aba_aufschlag_prozent: number | null;
          externe_app_name: string | null;
          externe_app_url: string | null;
          rechnungsformat: Json | null;
          kundennummer: string | null;
          sachbearbeiter: string | null;
          kunden_uid: string | null;
          zahlungsziel_tage: number | null;
          land_code: string | null;
          erechnung_format: 'pdf' | 'en16931_cii' | 'xrechnung_cii' | 'zugferd';
          erechnung_email: string | null;
          kaeufer_referenz: string | null;
          hauptsitz_bezeichnung: string | null;
          // Migration 123 (optional, bis die Migration eingespielt ist)
          anlagen_mit_rechnung?: boolean;
          anlagen_umfang?: Json;
          // Migration 125
          anlagen_modus?: 'keine' | 'separat' | 'einbetten' | null;
          anlagen_grenze_mb?: number | null;
        };
        Insert: {
          id?: string;
          name: string;
          kontakt?: string | null;
          strasse?: string | null;
          plz?: string | null;
          ort?: string | null;
          email1?: string | null;
          email2?: string | null;
          preisliste_pdf_url?: string | null;
          aba_aufschlag_prozent?: number | null;
          externe_app_name?: string | null;
          externe_app_url?: string | null;
          rechnungsformat?: Json | null;
          kundennummer?: string | null;
          sachbearbeiter?: string | null;
          kunden_uid?: string | null;
          zahlungsziel_tage?: number | null;
          land_code?: string | null;
          erechnung_format?: 'pdf' | 'en16931_cii' | 'xrechnung_cii' | 'zugferd';
          erechnung_email?: string | null;
          kaeufer_referenz?: string | null;
          hauptsitz_bezeichnung?: string | null;
          anlagen_mit_rechnung?: boolean;
          anlagen_umfang?: Json;
          // Migration 125
          anlagen_modus?: 'keine' | 'separat' | 'einbetten' | null;
          anlagen_grenze_mb?: number | null;
        };
        Update: {
          id?: string;
          name?: string;
          kontakt?: string | null;
          strasse?: string | null;
          plz?: string | null;
          ort?: string | null;
          email1?: string | null;
          email2?: string | null;
          preisliste_pdf_url?: string | null;
          aba_aufschlag_prozent?: number | null;
          externe_app_name?: string | null;
          externe_app_url?: string | null;
          rechnungsformat?: Json | null;
          kundennummer?: string | null;
          sachbearbeiter?: string | null;
          kunden_uid?: string | null;
          zahlungsziel_tage?: number | null;
          land_code?: string | null;
          erechnung_format?: 'pdf' | 'en16931_cii' | 'xrechnung_cii' | 'zugferd';
          erechnung_email?: string | null;
          kaeufer_referenz?: string | null;
          hauptsitz_bezeichnung?: string | null;
          anlagen_mit_rechnung?: boolean;
          anlagen_umfang?: Json;
          // Migration 125
          anlagen_modus?: 'keine' | 'separat' | 'einbetten' | null;
          anlagen_grenze_mb?: number | null;
        };
        Relationships: [];
      };
      auftraggeber_niederlassungen: {
        Row: {
          id: string;
          auftraggeber_id: string;
          bezeichnung: string;
          strasse: string | null;
          plz: string | null;
          ort: string | null;
          land_code: string | null;
          rechnungs_email: string | null;
          erechnung_email: string | null;
          kaeufer_referenz: string | null;
          kundennummer: string | null;
          ansprechpartner: string | null;
          aktiv: boolean;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          auftraggeber_id: string;
          bezeichnung: string;
          strasse?: string | null;
          plz?: string | null;
          ort?: string | null;
          land_code?: string | null;
          rechnungs_email?: string | null;
          erechnung_email?: string | null;
          kaeufer_referenz?: string | null;
          kundennummer?: string | null;
          ansprechpartner?: string | null;
          aktiv?: boolean;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          auftraggeber_id?: string;
          bezeichnung?: string;
          strasse?: string | null;
          plz?: string | null;
          ort?: string | null;
          land_code?: string | null;
          rechnungs_email?: string | null;
          erechnung_email?: string | null;
          kaeufer_referenz?: string | null;
          kundennummer?: string | null;
          ansprechpartner?: string | null;
          aktiv?: boolean;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'auftraggeber_niederlassungen_auftraggeber_id_fkey';
            columns: ['auftraggeber_id'];
            referencedRelation: 'auftraggeber';
            referencedColumns: ['id'];
          },
        ];
      };
      rechnungsadressen: {
        Row: {
          id: string;
          auftraggeber_id: string;
          firma: string;
          ansprechpartner: string | null;
          strasse: string | null;
          plz_ort: string | null;
          land: string | null;
          ist_standard: boolean;
          created_at: string;
          plz: string | null;
          ort: string | null;
          land_code: string | null;
        };
        Insert: {
          id?: string;
          auftraggeber_id: string;
          firma: string;
          ansprechpartner?: string | null;
          strasse?: string | null;
          plz_ort?: string | null;
          land?: string | null;
          ist_standard?: boolean;
          created_at?: string;
          plz?: string | null;
          ort?: string | null;
          land_code?: string | null;
        };
        Update: {
          id?: string;
          auftraggeber_id?: string;
          firma?: string;
          ansprechpartner?: string | null;
          strasse?: string | null;
          plz_ort?: string | null;
          land?: string | null;
          ist_standard?: boolean;
          created_at?: string;
          plz?: string | null;
          ort?: string | null;
          land_code?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: 'rechnungsadressen_auftraggeber_id_fkey';
            columns: ['auftraggeber_id'];
            referencedRelation: 'auftraggeber';
            referencedColumns: ['id'];
          },
        ];
      };
      preisstufen: {
        Row: {
          id: string;
          auftraggeber_id: string;
          km_von: number;
          km_bis: number;
          preis: number;
          e_fahrzeug_aufschlag: number;
          created_at: string;
        };
        Insert: {
          id?: string;
          auftraggeber_id: string;
          km_von: number;
          km_bis: number;
          preis?: number;
          e_fahrzeug_aufschlag?: number;
          created_at?: string;
        };
        Update: {
          id?: string;
          auftraggeber_id?: string;
          km_von?: number;
          km_bis?: number;
          preis?: number;
          e_fahrzeug_aufschlag?: number;
          created_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'preisstufen_auftraggeber_id_fkey';
            columns: ['auftraggeber_id'];
            referencedRelation: 'auftraggeber';
            referencedColumns: ['id'];
          },
        ];
      };
      sonderverguetungen: {
        Row: {
          id: string;
          auftraggeber_id: string;
          bezeichnung: string;
          preis: number;
          einheit: string;
          created_at: string;
          zusatz_kategorie: string | null;
          abrechnung: string | null;
          freiminuten: number;
        };
        Insert: {
          id?: string;
          auftraggeber_id: string;
          bezeichnung: string;
          preis?: number;
          einheit: string;
          created_at?: string;
          zusatz_kategorie?: string | null;
          abrechnung?: string | null;
          freiminuten?: number;
        };
        Update: {
          id?: string;
          auftraggeber_id?: string;
          bezeichnung?: string;
          preis?: number;
          einheit?: string;
          created_at?: string;
          zusatz_kategorie?: string | null;
          abrechnung?: string | null;
          freiminuten?: number;
        };
        Relationships: [
          {
            foreignKeyName: 'sonderverguetungen_auftraggeber_id_fkey';
            columns: ['auftraggeber_id'];
            referencedRelation: 'auftraggeber';
            referencedColumns: ['id'];
          },
        ];
      };
      touren: {
        Row: {
          id: string;
          tour_id: string | null;
          start_stadt: string;
          ziel_stadt: string;
          rueckfuehrung_stadt: string | null;
          km_hin: number | null;
          km_rueck: number | null;
          km_gesamt: number | null;
          adresse_start: string | null;
          adresse_ziel: string | null;
          adresse_rueckfuehrung: string | null;
          strasse_start: string | null;
          plz_start: string | null;
          strasse_ziel: string | null;
          plz_ziel: string | null;
          strasse_rueckfuehrung: string | null;
          plz_rueckfuehrung: string | null;
          auf_eis: boolean;
          auf_eis_notiz: string | null;
          auf_eis_seit: string | null;
          aufgeteilt_von_id: string | null;
          reaktiviert_von_id: string | null;
          kundenname: string | null;
          auftraggeber_id: string | null;
          fahrer_id: string | null;
          status: TourStatus;
          startdatum: string | null;
          enddatum: string | null;
          verguetung: number | null;
          tourenart: TourenArt | null;
          sondervereinbarung: string | null;
          ist_sondervereinbarung: boolean;
          kennzeichen: string[];
          barauslagen: number;
          fahrer_honorar: number;
          info: string | null;
          protokoll_art: ProtokollArt | null;
          schriftliches_protokoll_id: string | null;
          greimel_zugang_id: string | null;
          ist_e_fahrzeug: boolean;
          fin: string | null;
          fin_rueck: string | null;
          abgelehnt: boolean;
          ablehnungsgrund: string | null;
          abgelehnt_am: string | null;
          ablehnung_bestaetigt_am: string | null;
          zurueckgestellt: boolean;
          zurueckgestellt_am: string | null;
          kontakt_id: string | null;
          eingang_id: string | null;
          eingang_id_bc: string | null;
          kontakt_start: Json | null;
          kontakt_ziel: Json | null;
          kontakt_rueckfuehrung: Json | null;
          app_notiz: string | null;
          protokoll_daten_felder: string[];
          protokoll_daten_felder_bc: string[];
          rechnungsdatum_abweichend: boolean;
          rechnungsdatum: string | null;
          bearbeitet_markiert_am: string | null;
          bestaetigt: boolean;
          erstellt_von: string | null;
          erstellt_von_rolle: string | null;
          created_at: string;
          updated_at: string;
          vorgefuellte_daten: Json | null;
          fahrzeugmodell: string | null;
          fahrzeugmodell_rueck: string | null;
          aba_gesamt_km_berechnen: boolean;
          auftrag_versendet_am: string | null;
          zeit_start: string | null;
          zeit_ziel: string | null;
          zeit_rueckfuehrung: string | null;
          niederlassung_id: string | null;
        };
        Insert: {
          id?: string;
          tour_id?: string | null;
          start_stadt: string;
          ziel_stadt: string;
          rueckfuehrung_stadt?: string | null;
          km_hin?: number | null;
          km_rueck?: number | null;
          km_gesamt?: number | null;
          adresse_start?: string | null;
          adresse_ziel?: string | null;
          adresse_rueckfuehrung?: string | null;
          strasse_start?: string | null;
          plz_start?: string | null;
          strasse_ziel?: string | null;
          plz_ziel?: string | null;
          strasse_rueckfuehrung?: string | null;
          plz_rueckfuehrung?: string | null;
          auf_eis?: boolean;
          auf_eis_notiz?: string | null;
          auf_eis_seit?: string | null;
          aufgeteilt_von_id?: string | null;
          reaktiviert_von_id?: string | null;
          kundenname?: string | null;
          auftraggeber_id?: string | null;
          fahrer_id?: string | null;
          status?: TourStatus;
          startdatum?: string | null;
          enddatum?: string | null;
          verguetung?: number | null;
          tourenart?: TourenArt | null;
          sondervereinbarung?: string | null;
          ist_sondervereinbarung?: boolean;
          kennzeichen?: string[];
          barauslagen?: number;
          fahrer_honorar?: number;
          info?: string | null;
          protokoll_art?: ProtokollArt | null;
          schriftliches_protokoll_id?: string | null;
          greimel_zugang_id?: string | null;
          ist_e_fahrzeug?: boolean;
          fin?: string | null;
          fin_rueck?: string | null;
          abgelehnt?: boolean;
          ablehnungsgrund?: string | null;
          abgelehnt_am?: string | null;
          ablehnung_bestaetigt_am?: string | null;
          zurueckgestellt?: boolean;
          zurueckgestellt_am?: string | null;
          kontakt_id?: string | null;
          eingang_id?: string | null;
          eingang_id_bc?: string | null;
          kontakt_start?: Json | null;
          kontakt_ziel?: Json | null;
          kontakt_rueckfuehrung?: Json | null;
          app_notiz?: string | null;
          protokoll_daten_felder?: string[];
          protokoll_daten_felder_bc?: string[];
          rechnungsdatum_abweichend?: boolean;
          rechnungsdatum?: string | null;
          bearbeitet_markiert_am?: string | null;
          bestaetigt?: boolean;
          erstellt_von?: string | null;
          erstellt_von_rolle?: string | null;
          created_at?: string;
          updated_at?: string;
          vorgefuellte_daten?: Json | null;
          fahrzeugmodell?: string | null;
          fahrzeugmodell_rueck?: string | null;
          aba_gesamt_km_berechnen?: boolean;
          auftrag_versendet_am?: string | null;
          zeit_start?: string | null;
          zeit_ziel?: string | null;
          zeit_rueckfuehrung?: string | null;
          niederlassung_id?: string | null;
        };
        Update: {
          id?: string;
          tour_id?: string | null;
          start_stadt?: string;
          ziel_stadt?: string;
          rueckfuehrung_stadt?: string | null;
          km_hin?: number | null;
          km_rueck?: number | null;
          km_gesamt?: number | null;
          adresse_start?: string | null;
          adresse_ziel?: string | null;
          adresse_rueckfuehrung?: string | null;
          strasse_start?: string | null;
          plz_start?: string | null;
          strasse_ziel?: string | null;
          plz_ziel?: string | null;
          strasse_rueckfuehrung?: string | null;
          plz_rueckfuehrung?: string | null;
          auf_eis?: boolean;
          auf_eis_notiz?: string | null;
          auf_eis_seit?: string | null;
          aufgeteilt_von_id?: string | null;
          reaktiviert_von_id?: string | null;
          kundenname?: string | null;
          auftraggeber_id?: string | null;
          fahrer_id?: string | null;
          status?: TourStatus;
          startdatum?: string | null;
          enddatum?: string | null;
          verguetung?: number | null;
          tourenart?: TourenArt | null;
          sondervereinbarung?: string | null;
          ist_sondervereinbarung?: boolean;
          kennzeichen?: string[];
          barauslagen?: number;
          fahrer_honorar?: number;
          info?: string | null;
          protokoll_art?: ProtokollArt | null;
          schriftliches_protokoll_id?: string | null;
          greimel_zugang_id?: string | null;
          ist_e_fahrzeug?: boolean;
          fin?: string | null;
          fin_rueck?: string | null;
          abgelehnt?: boolean;
          ablehnungsgrund?: string | null;
          abgelehnt_am?: string | null;
          ablehnung_bestaetigt_am?: string | null;
          zurueckgestellt?: boolean;
          zurueckgestellt_am?: string | null;
          kontakt_id?: string | null;
          eingang_id?: string | null;
          eingang_id_bc?: string | null;
          kontakt_start?: Json | null;
          kontakt_ziel?: Json | null;
          kontakt_rueckfuehrung?: Json | null;
          app_notiz?: string | null;
          protokoll_daten_felder?: string[];
          protokoll_daten_felder_bc?: string[];
          rechnungsdatum_abweichend?: boolean;
          rechnungsdatum?: string | null;
          bearbeitet_markiert_am?: string | null;
          bestaetigt?: boolean;
          erstellt_von?: string | null;
          erstellt_von_rolle?: string | null;
          created_at?: string;
          updated_at?: string;
          vorgefuellte_daten?: Json | null;
          fahrzeugmodell?: string | null;
          fahrzeugmodell_rueck?: string | null;
          aba_gesamt_km_berechnen?: boolean;
          auftrag_versendet_am?: string | null;
          zeit_start?: string | null;
          zeit_ziel?: string | null;
          zeit_rueckfuehrung?: string | null;
          niederlassung_id?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: 'touren_auftraggeber_id_fkey';
            columns: ['auftraggeber_id'];
            referencedRelation: 'auftraggeber';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'touren_fahrer_id_fkey';
            columns: ['fahrer_id'];
            referencedRelation: 'fahrer';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'touren_kontakt_id_fkey';
            columns: ['kontakt_id'];
            referencedRelation: 'auftraggeber_kontakte';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'touren_eingang_id_fkey';
            columns: ['eingang_id'];
            referencedRelation: 'ausgefuellte_formulare';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'touren_eingang_id_bc_fkey';
            columns: ['eingang_id_bc'];
            referencedRelation: 'ausgefuellte_formulare';
            referencedColumns: ['id'];
          },
        ];
      };
      auftraggeber_kontakte: {
        Row: {
          id: string;
          auftraggeber_id: string;
          name: string;
          telefon: string | null;
          email: string | null;
          position: string | null;
          strasse: string | null;
          plz: string | null;
          ort: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          auftraggeber_id: string;
          name: string;
          telefon?: string | null;
          email?: string | null;
          position?: string | null;
          strasse?: string | null;
          plz?: string | null;
          ort?: string | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          auftraggeber_id?: string;
          name?: string;
          telefon?: string | null;
          email?: string | null;
          position?: string | null;
          strasse?: string | null;
          plz?: string | null;
          ort?: string | null;
          created_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'auftraggeber_kontakte_auftraggeber_id_fkey';
            columns: ['auftraggeber_id'];
            referencedRelation: 'auftraggeber';
            referencedColumns: ['id'];
          },
        ];
      };
      email_favoriten: {
        Row: {
          id: string;
          email: string;
          name: string | null;
          ist_favorit: boolean;
          created_at: string;
        };
        Insert: {
          id?: string;
          email: string;
          name?: string | null;
          ist_favorit?: boolean;
          created_at?: string;
        };
        Update: {
          id?: string;
          email?: string;
          name?: string | null;
          ist_favorit?: boolean;
          created_at?: string;
        };
        Relationships: [];
      };
      fuehrerschein_abfragen: {
        Row: {
          id: string;
          gestartet_von: string | null;
          gestartet_am: string;
          status: 'offen' | 'abgeschlossen';
          notiz: string | null;
        };
        Insert: {
          id?: string;
          gestartet_von?: string | null;
          gestartet_am?: string;
          status?: 'offen' | 'abgeschlossen';
          notiz?: string | null;
        };
        Update: {
          id?: string;
          gestartet_von?: string | null;
          gestartet_am?: string;
          status?: 'offen' | 'abgeschlossen';
          notiz?: string | null;
        };
        Relationships: [];
      };
      fuehrerschein_einreichungen: {
        Row: {
          id: string;
          abfrage_id: string;
          fahrer_id: string;
          name_eingetragen: string | null;
          bild_vorderseite_pfad: string | null;
          bild_rueckseite_pfad: string | null;
          eingereicht_am: string;
          geprueft: boolean;
          geprueft_am: string | null;
          geprueft_von: string | null;
          vorderseite_aufgenommen_am: string | null;
          rueckseite_aufgenommen_am: string | null;
          manuell_erledigt: boolean;
          manuell_grund: string | null;
        };
        Insert: {
          id?: string;
          abfrage_id: string;
          fahrer_id: string;
          name_eingetragen?: string | null;
          bild_vorderseite_pfad?: string | null;
          bild_rueckseite_pfad?: string | null;
          eingereicht_am?: string;
          geprueft?: boolean;
          geprueft_am?: string | null;
          geprueft_von?: string | null;
          vorderseite_aufgenommen_am?: string | null;
          rueckseite_aufgenommen_am?: string | null;
          manuell_erledigt?: boolean;
          manuell_grund?: string | null;
        };
        Update: {
          id?: string;
          abfrage_id?: string;
          fahrer_id?: string;
          name_eingetragen?: string | null;
          bild_vorderseite_pfad?: string | null;
          bild_rueckseite_pfad?: string | null;
          eingereicht_am?: string;
          geprueft?: boolean;
          geprueft_am?: string | null;
          geprueft_von?: string | null;
          vorderseite_aufgenommen_am?: string | null;
          rueckseite_aufgenommen_am?: string | null;
          manuell_erledigt?: boolean;
          manuell_grund?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: 'fuehrerschein_einreichungen_abfrage_id_fkey';
            columns: ['abfrage_id'];
            referencedRelation: 'fuehrerschein_abfragen';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'fuehrerschein_einreichungen_fahrer_id_fkey';
            columns: ['fahrer_id'];
            referencedRelation: 'fahrer';
            referencedColumns: ['id'];
          },
        ];
      };
      template_auftraggeber_freigaben: {
        Row: {
          template_id: string;
          auftraggeber_id: string;
          created_at: string;
        };
        Insert: {
          template_id: string;
          auftraggeber_id: string;
          created_at?: string;
        };
        Update: {
          template_id?: string;
          auftraggeber_id?: string;
          created_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'template_auftraggeber_freigaben_template_id_fkey';
            columns: ['template_id'];
            referencedRelation: 'formular_templates';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'template_auftraggeber_freigaben_auftraggeber_id_fkey';
            columns: ['auftraggeber_id'];
            referencedRelation: 'auftraggeber';
            referencedColumns: ['id'];
          },
        ];
      };
      formular_wuensche: {
        Row: {
          id: string;
          auftraggeber_id: string;
          eingereicht_von: string | null;
          pdf_url: string;
          notiz: string | null;
          status: 'offen' | 'erledigt';
          created_at: string;
        };
        Insert: {
          id?: string;
          auftraggeber_id: string;
          eingereicht_von?: string | null;
          pdf_url: string;
          notiz?: string | null;
          status?: 'offen' | 'erledigt';
          created_at?: string;
        };
        Update: {
          id?: string;
          auftraggeber_id?: string;
          eingereicht_von?: string | null;
          pdf_url?: string;
          notiz?: string | null;
          status?: 'offen' | 'erledigt';
          created_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'formular_wuensche_auftraggeber_id_fkey';
            columns: ['auftraggeber_id'];
            referencedRelation: 'auftraggeber';
            referencedColumns: ['id'];
          },
        ];
      };
      routen_cache: {
        Row: {
          id: string;
          origin_norm: string;
          destination_norm: string;
          routes: Json;
          created_at: string;
        };
        Insert: {
          id?: string;
          origin_norm: string;
          destination_norm: string;
          routes: Json;
          created_at?: string;
        };
        Update: {
          id?: string;
          origin_norm?: string;
          destination_norm?: string;
          routes?: Json;
          created_at?: string;
        };
        Relationships: [];
      };
      app_settings: {
        Row: {
          key: string;
          value: Json;
          updated_at: string;
          /** Migration 123 — setzt ein Trigger. */
          geaendert_von?: string | null;
        };
        Insert: {
          key: string;
          value: Json;
          updated_at?: string;
        };
        Update: {
          key?: string;
          value?: Json;
          updated_at?: string;
        };
        Relationships: [];
      };
      greimel_zugaenge: {
        Row: {
          id: string;
          titel: string;
          benutzername: string;
          passwort: string;
          link: string | null;
          fahrer_ids: string[];
          sichtbar_fuer_alle: boolean;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          titel: string;
          benutzername: string;
          passwort: string;
          link?: string | null;
          fahrer_ids?: string[];
          sichtbar_fuer_alle?: boolean;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          titel?: string;
          benutzername?: string;
          passwort?: string;
          link?: string | null;
          fahrer_ids?: string[];
          sichtbar_fuer_alle?: boolean;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      zusatz_arten: {
        Row: { schluessel: string; bezeichnung: string; zaehlt_als_auslage: boolean };
        Insert: { schluessel: string; bezeichnung: string; zaehlt_als_auslage?: boolean };
        Update: { schluessel?: string; bezeichnung?: string; zaehlt_als_auslage?: boolean };
        Relationships: [];
      };
      tour_leerfahrt: {
        Row: { tour_id: string; gesetzt_am: string; gesetzt_von: string | null; gesetzt_von_name: string | null };
        Insert: never;
        Update: never;
        Relationships: [];
      };
      // Migration 122 — Verlauf „Belege senden" (nur Admin).
      tour_belege_versand: {
        Row: {
          id: string; tour_id: string; gesendet_am: string; gesendet_von: string | null; gesendet_von_name: string | null;
          an: string[]; cc: string[]; betreff: string; pdf_pfad: string | null; anzahl_belege: number; quellen: string[]; kennzeichen: string[];
        };
        Insert: {
          tour_id: string; an: string[]; cc?: string[]; betreff: string; pdf_pfad?: string | null; anzahl_belege?: number; quellen?: string[]; kennzeichen?: string[];
        };
        Update: never;
        Relationships: [];
      };
      // Migration 124 — nur Admin (RLS).
      tour_beleg_quellen: {
        Row: {
          id: string; tour_id: string; quelle: string; mailbox: string; message_id: string; attachment_id: string;
          internet_message_id: string | null; name: string; content_type: string; groesse: number; mail_datum: string | null;
          absender: string | null; betreff: string | null; slot: 'hin' | 'rueck' | null; erfasst_am: string; erfasst_von: string | null;
        };
        Insert: {
          tour_id: string; quelle: string; mailbox: string; message_id: string; attachment_id: string; internet_message_id?: string | null;
          name: string; content_type: string; groesse?: number; mail_datum?: string | null; absender?: string | null; betreff?: string | null;
          slot?: 'hin' | 'rueck' | null;
        };
        Update: { slot?: 'hin' | 'rueck' | null; message_id?: string; attachment_id?: string };
        Relationships: [];
      };
      tour_belege_vermerk: {
        Row: { tour_id: string; gesetzt_am: string; gesetzt_von: string | null; hinweis: string | null };
        Insert: { tour_id: string; hinweis?: string | null };
        Update: { hinweis?: string | null };
        Relationships: [];
      };
      // Migration 123 — nur Admin (RLS), unveränderlich.
      rechnung_anlagen: {
        Row: {
          id: string; rechnung_id: string; version: number; pdf_pfad: string; pdf_sha256: string; groesse_bytes: number;
          dokumente: number; seiten: number; quellen: Json; ausgelassen: Json; erzeugt_am: string; erzeugt_von: string | null;
          /** Migration 125 */
          art?: 'separat' | 'eingebettet';
        };
        Insert: {
          rechnung_id: string; version: number; pdf_pfad: string; pdf_sha256: string; groesse_bytes: number;
          dokumente?: number; seiten?: number; quellen?: Json; ausgelassen?: Json;
          art?: 'separat' | 'eingebettet';
        };
        Update: never;
        Relationships: [];
      };
      rechnung_anlagen_wahl: {
        Row: { rechnung_id: string; senden: boolean; geaendert_am: string; geaendert_von: string | null };
        Insert: { rechnung_id: string; senden: boolean };
        Update: { senden?: boolean };
        Relationships: [];
      };
      // Migration 129 — manuelle Abrechnungszuordnung (nur Admin).
      abrechnung_zuordnungen: {
        Row: {
          id: string; tour_id: string | null; zusatz_id: string | null; rechnung_id: string | null; rechnungsposition_id: string | null;
          extern_nummer: string | null; notiz: string | null; erstellt_am: string; erstellt_von: string | null; erstellt_von_name: string | null;
        };
        Insert: {
          tour_id?: string | null; zusatz_id?: string | null; rechnung_id?: string | null; rechnungsposition_id?: string | null;
          extern_nummer?: string | null; notiz?: string | null;
        };
        Update: never;
        Relationships: [
          { foreignKeyName: 'abrechnung_zuordnungen_rechnung_id_fkey'; columns: ['rechnung_id']; isOneToOne: false; referencedRelation: 'rechnungen'; referencedColumns: ['id'] },
          { foreignKeyName: 'abrechnung_zuordnungen_zusatz_id_fkey'; columns: ['zusatz_id']; isOneToOne: false; referencedRelation: 'tour_zusaetze'; referencedColumns: ['id'] },
          { foreignKeyName: 'abrechnung_zuordnungen_tour_id_fkey'; columns: ['tour_id']; isOneToOne: false; referencedRelation: 'touren'; referencedColumns: ['id'] },
        ];
      };
      abrechnung_zuordnungen_protokoll: {
        Row: {
          id: string; zuordnung_id: string | null; tour_id: string | null; zusatz_id: string | null; aktion: 'gesetzt' | 'entfernt';
          rechnung_id: string | null; rechnungsnummer: string | null; extern_nummer: string | null; notiz: string | null; grund: string | null;
          wer: string | null; wer_name: string | null; wann: string;
        };
        Insert: never;
        Update: never;
        Relationships: [];
      };
      // Migration 127 — „ohne Tour erledigt" (nur Admin, Schreiben nur per RPC).
      formular_ohne_tour: {
        Row: { formular_id: string; notiz: string | null; gesetzt_am: string; gesetzt_von: string | null; gesetzt_von_name: string | null };
        Insert: never;
        Update: never;
        Relationships: [];
      };
      formular_ohne_tour_protokoll: {
        Row: { id: string; formular_id: string; aktion: 'erledigt' | 'entfernt' | 'verknuepft'; notiz: string | null; tour_id: string | null; wer: string | null; wer_name: string | null; wann: string };
        Insert: never;
        Update: never;
        Relationships: [];
      };
      // Migration 127 — Korrekturen abgeschickter Formulare (unveränderlich).
      formular_korrekturen: {
        Row: {
          id: string; formular_id: string; version: number; aenderungen: Json; felder: string[]; grund: string;
          einverstaendnis_von: string; einverstaendnis_datum: string; rueckgaengig_von: number | null;
          erzeugt_am: string; erzeugt_von: string | null; erzeugt_von_name: string | null;
        };
        Insert: never;
        Update: never;
        Relationships: [];
      };
      // Migration 126 — „ohne Anlagen erstellt" (unveränderlich, nur Admin).
      rechnung_anlagen_verzicht: {
        Row: { id: string; rechnung_id: string; grund: string; ausgelassen: Json; erzeugt_am: string; erzeugt_von: string | null };
        Insert: { rechnung_id: string; grund: string; ausgelassen?: Json };
        Update: never;
        Relationships: [];
      };
      // Migration 120 — nur Admin (RLS).
      touren_admin_info: {
        Row: {
          tour_id: string;
          interne_info: string | null;
          leerfahrt_grund: string | null;
          leerfahrt_text: string | null;
          leerfahrt_zeile: string | null;
          geaendert_am: string;
          geaendert_von: string | null;
        };
        Insert: { tour_id: string; interne_info?: string | null };
        Update: { interne_info?: string | null };
        Relationships: [];
      };
      tour_keine_auslagen: {
        Row: {
          tour_id: string;
          gesetzt_am: string;
          gesetzt_von: string | null;
          gesetzt_von_name: string | null;
        };
        Insert: never;
        Update: never;
        Relationships: [];
      };
      beleg_versand: {
        Row: {
          id: string;
          rechnung_id: string | null;
          gutschrift_id: string | null;
          art: 'app' | 'manuell' | 'fehlgeschlagen';
          weg: 'app' | 'post' | 'email_eigen' | 'kundenportal' | 'persoenlich' | 'sonstiges' | 'rueckwirkend';
          datum: string;
          zeitpunkt: string | null;
          empfaenger: string[];
          cc: string[];
          absender: string | null;
          betreff: string | null;
          notiz: string | null;
          fehler: string | null;
          quelle: 'app' | 'manuell' | 'rueckwirkend' | 'import_datenbank' | 'import_postfach';
          erstellt_von: string | null;
          erstellt_von_name: string | null;
          created_at: string;
          entfernt_am: string | null;
          entfernt_von: string | null;
          entfernt_von_name: string | null;
        };
        Insert: never;
        Update: never;
        Relationships: [];
      };
      tour_zusaetze: {
        Row: {
          id: string;
          tour_id: string;
          kategorie: string;
          anzahl: number;
          betrag: number;
          notiz: string | null;
          kennzeichen: string | null;
          dauer_min: number | null;
          preis_quelle: string | null;
          herkunft: 'leerfahrt' | null;
          created_at: string;
          /** Migration 121: Platz des Kennzeichens an der Tour (NULL = Bestand, nicht zugeordnet). */
          kennzeichen_slot?: 'hin' | 'rueck' | 'frei' | null;
        };
        Insert: {
          id?: string;
          tour_id: string;
          kategorie: string;
          anzahl?: number;
          betrag: number;
          notiz?: string | null;
          kennzeichen?: string | null;
          kennzeichen_slot?: 'hin' | 'rueck' | 'frei' | null;
          dauer_min?: number | null;
          preis_quelle?: string | null;
          herkunft?: 'leerfahrt' | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          tour_id?: string;
          kategorie?: string;
          anzahl?: number;
          betrag?: number;
          notiz?: string | null;
          kennzeichen?: string | null;
          kennzeichen_slot?: 'hin' | 'rueck' | 'frei' | null;
          dauer_min?: number | null;
          preis_quelle?: string | null;
          herkunft?: 'leerfahrt' | null;
          created_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'tour_zusaetze_tour_id_fkey';
            columns: ['tour_id'];
            referencedRelation: 'touren';
            referencedColumns: ['id'];
          },
        ];
      };
      tour_protokoll_zuweisungen: {
        Row: {
          id: string;
          tour_id: string;
          template_id: string;
          vorgefuellte_daten: Json | null;
          sort_order: number;
          created_at: string;
        };
        Insert: {
          id?: string;
          tour_id: string;
          template_id: string;
          vorgefuellte_daten?: Json | null;
          sort_order?: number;
          created_at?: string;
        };
        Update: {
          id?: string;
          tour_id?: string;
          template_id?: string;
          vorgefuellte_daten?: Json | null;
          sort_order?: number;
          created_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'tour_protokoll_zuweisungen_tour_id_fkey';
            columns: ['tour_id'];
            referencedRelation: 'touren';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'tour_protokoll_zuweisungen_template_id_fkey';
            columns: ['template_id'];
            referencedRelation: 'formular_templates';
            referencedColumns: ['id'];
          },
        ];
      };
      fahrer: {
        Row: {
          id: string;
          user_id: string;
          aktiv: boolean;
          vorname: string | null;
          nachname: string | null;
          haupt_user_id: string | null;
          ist_unterkonto: boolean;
          fs_ausgenommen: boolean;
        };
        Insert: {
          id?: string;
          user_id: string;
          aktiv?: boolean;
          vorname?: string | null;
          nachname?: string | null;
          haupt_user_id?: string | null;
          ist_unterkonto?: boolean;
          fs_ausgenommen?: boolean;
        };
        Update: {
          id?: string;
          user_id?: string;
          aktiv?: boolean;
          vorname?: string | null;
          nachname?: string | null;
          haupt_user_id?: string | null;
          ist_unterkonto?: boolean;
          fs_ausgenommen?: boolean;
        };
        Relationships: [
          {
            foreignKeyName: 'fahrer_user_id_fkey';
            columns: ['user_id'];
            referencedRelation: 'app_users';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'fahrer_haupt_user_id_fkey';
            columns: ['haupt_user_id'];
            referencedRelation: 'fahrer';
            referencedColumns: ['id'];
          },
        ];
      };
      formular_templates: {
        Row: {
          id: string;
          name: string;
          schema: Json;
          pdfs: Json;
          email_config: Json | null;
          sichtbar: boolean;
          ist_einmalig: boolean;
          archiviert: boolean;
          archiviert_am: string | null;
          pdfs_zusammenfuehren: boolean;
          /** Migration 123 — setzt ein Trigger, wenn sich email_config ändert. */
          email_config_geaendert_am?: string | null;
          email_config_geaendert_von?: string | null;
        };
        Insert: {
          id?: string;
          name: string;
          schema: Json;
          pdfs?: Json;
          email_config?: Json | null;
          sichtbar?: boolean;
          ist_einmalig?: boolean;
          archiviert?: boolean;
          archiviert_am?: string | null;
          pdfs_zusammenfuehren?: boolean;
        };
        Update: {
          id?: string;
          name?: string;
          schema?: Json;
          pdfs?: Json;
          email_config?: Json | null;
          sichtbar?: boolean;
          ist_einmalig?: boolean;
          archiviert?: boolean;
          archiviert_am?: string | null;
          pdfs_zusammenfuehren?: boolean;
        };
        Relationships: [];
      };
      ausgefuellte_formulare: {
        Row: {
          /** Migration 125: Einzel-PDFs (lib/pdfTeile). */
          pdf_teile?: Json | null;
          id: string;
          fahrer_id: string;
          template_id: string;
          daten: Json;
          status: FormularStatus;
          created_at: string;
          gesehen_am: string | null;
          zwischenprotokoll_url: string | null;
          zwischenprotokoll_erstellt_am: string | null;
          zwischenprotokoll_status: string | null;
          zwischenprotokoll_fehler: string | null;
          zwischenprotokoll_versendet_am: string | null;
          pdf_paths: Json;
          pdf_status: string | null;
          pdf_fehler: string | null;
          email_send_log: Json;
          email_versendet_am: string | null;
          uebertragen_auf_id: string | null;
          uebertragen_am: string | null;
          uebertragen_von: string | null;
          uebertragen_von_id: string | null;
          daten_geaendert_am: string | null;
          daten_vorgang: string | null;
          daten_original: Json | null;
          daten_app_modus: string | null;
          daten_client_stand: string | null;
          bearbeiter_version: number;
          zugewiesen_am: string | null;
          zugewiesen_von: string | null;
          zugewiesen_von_fahrer_id: string | null;
          zugewiesen_notiz: string | null;
        };
        Insert: {
          id?: string;
          fahrer_id: string;
          template_id: string;
          daten?: Json;
          status?: FormularStatus;
          created_at?: string;
          gesehen_am?: string | null;
          zwischenprotokoll_url?: string | null;
          zwischenprotokoll_erstellt_am?: string | null;
          zwischenprotokoll_status?: string | null;
          zwischenprotokoll_fehler?: string | null;
          zwischenprotokoll_versendet_am?: string | null;
          pdf_paths?: Json;
          pdf_status?: string | null;
          pdf_fehler?: string | null;
          email_send_log?: Json;
          email_versendet_am?: string | null;
          uebertragen_auf_id?: string | null;
          uebertragen_am?: string | null;
          uebertragen_von?: string | null;
          uebertragen_von_id?: string | null;
          daten_geaendert_am?: string | null;
          daten_vorgang?: string | null;
          daten_app_modus?: string | null;
          daten_client_stand?: string | null;
          bearbeiter_version?: number;
          zugewiesen_am?: string | null;
          zugewiesen_von?: string | null;
          zugewiesen_von_fahrer_id?: string | null;
          zugewiesen_notiz?: string | null;
        };
        Update: {
          pdf_teile?: Json | null;
          id?: string;
          fahrer_id?: string;
          template_id?: string;
          daten?: Json;
          status?: FormularStatus;
          created_at?: string;
          gesehen_am?: string | null;
          zwischenprotokoll_url?: string | null;
          zwischenprotokoll_erstellt_am?: string | null;
          zwischenprotokoll_status?: string | null;
          zwischenprotokoll_fehler?: string | null;
          zwischenprotokoll_versendet_am?: string | null;
          pdf_paths?: Json;
          pdf_status?: string | null;
          pdf_fehler?: string | null;
          email_send_log?: Json;
          email_versendet_am?: string | null;
          uebertragen_auf_id?: string | null;
          uebertragen_am?: string | null;
          uebertragen_von?: string | null;
          uebertragen_von_id?: string | null;
          daten_geaendert_am?: string | null;
          daten_vorgang?: string | null;
          daten_app_modus?: string | null;
          daten_client_stand?: string | null;
          bearbeiter_version?: number;
          zugewiesen_am?: string | null;
          zugewiesen_von?: string | null;
          zugewiesen_von_fahrer_id?: string | null;
          zugewiesen_notiz?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: 'ausgefuellte_formulare_fahrer_id_fkey';
            columns: ['fahrer_id'];
            referencedRelation: 'fahrer';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'ausgefuellte_formulare_template_id_fkey';
            columns: ['template_id'];
            referencedRelation: 'formular_templates';
            referencedColumns: ['id'];
          },
        ];
      };
      manuelle_empfaenger: {
        Row: {
          id: string;
          firma: string | null;
          anrede: string | null;
          vorname: string | null;
          nachname: string | null;
          strasse: string | null;
          plz: string | null;
          ort: string | null;
          land: string | null;
          email: string | null;
          ust_id: string | null;
          kundennummer: string | null;
          notiz: string | null;
          created_at: string;
          updated_at: string;
          land_code: string | null;
          zahlungsziel_tage: number | null;
          erechnung_format: 'pdf' | 'en16931_cii' | 'xrechnung_cii' | 'zugferd';
          erechnung_email: string | null;
          kaeufer_referenz: string | null;
        };
        Insert: {
          id?: string;
          firma?: string | null;
          anrede?: string | null;
          vorname?: string | null;
          nachname?: string | null;
          strasse?: string | null;
          plz?: string | null;
          ort?: string | null;
          land?: string | null;
          email?: string | null;
          ust_id?: string | null;
          kundennummer?: string | null;
          notiz?: string | null;
          created_at?: string;
          updated_at?: string;
          land_code?: string | null;
          zahlungsziel_tage?: number | null;
          erechnung_format?: 'pdf' | 'en16931_cii' | 'xrechnung_cii' | 'zugferd';
          erechnung_email?: string | null;
          kaeufer_referenz?: string | null;
        };
        Update: {
          id?: string;
          firma?: string | null;
          anrede?: string | null;
          vorname?: string | null;
          nachname?: string | null;
          strasse?: string | null;
          plz?: string | null;
          ort?: string | null;
          land?: string | null;
          email?: string | null;
          ust_id?: string | null;
          kundennummer?: string | null;
          notiz?: string | null;
          created_at?: string;
          updated_at?: string;
          land_code?: string | null;
          zahlungsziel_tage?: number | null;
          erechnung_format?: 'pdf' | 'en16931_cii' | 'xrechnung_cii' | 'zugferd';
          erechnung_email?: string | null;
          kaeufer_referenz?: string | null;
        };
        Relationships: [];
      };
      adressbuch: {
        Row: {
          id: string;
          bezeichnung: string | null;
          strasse: string | null;
          plz: string | null;
          ort: string | null;
          auftraggeber_id: string | null;
          notiz: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          bezeichnung?: string | null;
          strasse?: string | null;
          plz?: string | null;
          ort?: string | null;
          auftraggeber_id?: string | null;
          notiz?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          bezeichnung?: string | null;
          strasse?: string | null;
          plz?: string | null;
          ort?: string | null;
          auftraggeber_id?: string | null;
          notiz?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      briefe: {
        Row: {
          mit_unterschrift: boolean;
          mit_stempel: boolean;
          id: string;
          brief_nr: string;
          vorlage_id: string | null;
          empfaenger_typ: string;
          fahrer_id: string | null;
          adress_snapshot: Json | null;
          datum: string;
          betreff: string | null;
          inhalt: string | null;
          status: string;
          pdf_url: string | null;
          pdf_signiert_url: string | null;
          unterschrift_bild: string | null;
          an_fahrer_gesendet_am: string | null;
          unterschrieben_am: string | null;
          email_versendet_am: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          mit_unterschrift?: boolean;
          mit_stempel?: boolean;
          id?: string;
          brief_nr?: string;
          vorlage_id?: string | null;
          empfaenger_typ?: string;
          fahrer_id?: string | null;
          adress_snapshot?: Json | null;
          datum?: string;
          betreff?: string | null;
          inhalt?: string | null;
          status?: string;
          pdf_url?: string | null;
          pdf_signiert_url?: string | null;
          unterschrift_bild?: string | null;
          an_fahrer_gesendet_am?: string | null;
          unterschrieben_am?: string | null;
          email_versendet_am?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          mit_unterschrift?: boolean;
          mit_stempel?: boolean;
          id?: string;
          brief_nr?: string;
          vorlage_id?: string | null;
          empfaenger_typ?: string;
          fahrer_id?: string | null;
          adress_snapshot?: Json | null;
          datum?: string;
          betreff?: string | null;
          inhalt?: string | null;
          status?: string;
          pdf_url?: string | null;
          pdf_signiert_url?: string | null;
          unterschrift_bild?: string | null;
          an_fahrer_gesendet_am?: string | null;
          unterschrieben_am?: string | null;
          email_versendet_am?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      brief_vorlagen: {
        Row: {
          id: string;
          name: string;
          betreff: string | null;
          inhalt: string | null;
          typ: string;
          unterschrift_erforderlich: boolean;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          name?: string;
          betreff?: string | null;
          inhalt?: string | null;
          typ?: string;
          unterschrift_erforderlich?: boolean;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          name?: string;
          betreff?: string | null;
          inhalt?: string | null;
          typ?: string;
          unterschrift_erforderlich?: boolean;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      tankkarten: {
        Row: {
          id: string;
          anbieter: string | null;
          kartennummer: string;
          fahrer_id: string | null;
          brief_id: string | null;
          ausgegeben_am: string | null;
          zurueck_am: string | null;
          status: string;
          notiz: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          anbieter?: string | null;
          kartennummer?: string;
          fahrer_id?: string | null;
          brief_id?: string | null;
          ausgegeben_am?: string | null;
          zurueck_am?: string | null;
          status?: string;
          notiz?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          anbieter?: string | null;
          kartennummer?: string;
          fahrer_id?: string | null;
          brief_id?: string | null;
          ausgegeben_am?: string | null;
          zurueck_am?: string | null;
          status?: string;
          notiz?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      rechnungen: {
        Row: {
          /** Migration 125: NULL = bisheriges Layout, 2 = Netto/Brutto je Position. */
          pdf_layout?: number | null;
          mit_unterschrift: boolean;
          mit_stempel: boolean;
          id: string;
          rechnungsnummer: string;
          auftraggeber_id: string | null;
          rechnungsadresse_id: string | null;
          datum: string;
          leistungszeitraum_von: string;
          leistungszeitraum_bis: string;
          anrede: string | null;
          netto_summe: number;
          ust_satz: number;
          ust_betrag: number;
          brutto_summe: number;
          status: 'entwurf' | 'offen' | 'bezahlt' | 'storniert';
          bezahlt_am: string | null;
          pdf_url: string | null;
          belege_pdf_url: string | null;
          email_versendet_am: string | null;
          notizen: string | null;
          ist_auslagen_rechnung: boolean;
          ansprechpartner: string | null;
          sachbearbeiter: string | null;
          kundennummer: string | null;
          rechnungsadresse_firma: string | null;
          rechnungsadresse_strasse: string | null;
          rechnungsadresse_plz_ort: string | null;
          rechnungsadresse_land: string | null;
          empfaenger_typ: string;
          empfaenger_email: string | null;
          empfaenger_ust_id: string | null;
          rechnungsempfaenger_id: string | null;
          created_at: string;
          updated_at: string;
          faellig_am: string | null;
          zahlungsziel_tage: number | null;
          rechnungsadresse_plz: string | null;
          rechnungsadresse_ort: string | null;
          rechnungsadresse_land_code: string | null;
          erechnung_format: 'pdf' | 'en16931_cii' | 'xrechnung_cii' | 'zugferd' | null;
          erechnung_email: string | null;
          kaeufer_referenz: string | null;
          storniert_am: string | null;
          absender_snapshot: Json | null;
          niederlassung_id: string | null;
        };
        Insert: {
          pdf_layout?: number | null;
          mit_unterschrift?: boolean;
          mit_stempel?: boolean;
          id?: string;
          rechnungsnummer?: string;
          auftraggeber_id: string | null;
          rechnungsadresse_id?: string | null;
          datum?: string;
          leistungszeitraum_von: string;
          leistungszeitraum_bis: string;
          anrede?: string | null;
          netto_summe?: number;
          ust_satz?: number;
          ust_betrag?: number;
          brutto_summe?: number;
          status?: 'entwurf' | 'offen' | 'bezahlt' | 'storniert';
          bezahlt_am?: string | null;
          pdf_url?: string | null;
          belege_pdf_url?: string | null;
          email_versendet_am?: string | null;
          notizen?: string | null;
          ist_auslagen_rechnung?: boolean;
          ansprechpartner?: string | null;
          sachbearbeiter?: string | null;
          kundennummer?: string | null;
          rechnungsadresse_firma?: string | null;
          rechnungsadresse_strasse?: string | null;
          rechnungsadresse_plz_ort?: string | null;
          rechnungsadresse_land?: string | null;
          empfaenger_typ?: string;
          empfaenger_email?: string | null;
          empfaenger_ust_id?: string | null;
          rechnungsempfaenger_id?: string | null;
          created_at?: string;
          updated_at?: string;
          faellig_am?: string | null;
          zahlungsziel_tage?: number | null;
          rechnungsadresse_plz?: string | null;
          rechnungsadresse_ort?: string | null;
          rechnungsadresse_land_code?: string | null;
          erechnung_format?: 'pdf' | 'en16931_cii' | 'xrechnung_cii' | 'zugferd' | null;
          erechnung_email?: string | null;
          kaeufer_referenz?: string | null;
          storniert_am?: string | null;
          absender_snapshot?: Json | null;
          niederlassung_id?: string | null;
        };
        Update: {
          pdf_layout?: number | null;
          mit_unterschrift?: boolean;
          mit_stempel?: boolean;
          id?: string;
          rechnungsnummer?: string;
          auftraggeber_id?: string | null;
          rechnungsadresse_id?: string | null;
          datum?: string;
          leistungszeitraum_von?: string;
          leistungszeitraum_bis?: string;
          anrede?: string | null;
          netto_summe?: number;
          ust_satz?: number;
          ust_betrag?: number;
          brutto_summe?: number;
          status?: 'entwurf' | 'offen' | 'bezahlt' | 'storniert';
          bezahlt_am?: string | null;
          pdf_url?: string | null;
          belege_pdf_url?: string | null;
          email_versendet_am?: string | null;
          notizen?: string | null;
          ist_auslagen_rechnung?: boolean;
          ansprechpartner?: string | null;
          sachbearbeiter?: string | null;
          kundennummer?: string | null;
          rechnungsadresse_firma?: string | null;
          rechnungsadresse_strasse?: string | null;
          rechnungsadresse_plz_ort?: string | null;
          rechnungsadresse_land?: string | null;
          empfaenger_typ?: string;
          empfaenger_email?: string | null;
          empfaenger_ust_id?: string | null;
          rechnungsempfaenger_id?: string | null;
          created_at?: string;
          updated_at?: string;
          faellig_am?: string | null;
          zahlungsziel_tage?: number | null;
          rechnungsadresse_plz?: string | null;
          rechnungsadresse_ort?: string | null;
          rechnungsadresse_land_code?: string | null;
          erechnung_format?: 'pdf' | 'en16931_cii' | 'xrechnung_cii' | 'zugferd' | null;
          erechnung_email?: string | null;
          kaeufer_referenz?: string | null;
          storniert_am?: string | null;
          absender_snapshot?: Json | null;
          niederlassung_id?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: 'rechnungen_auftraggeber_id_fkey';
            columns: ['auftraggeber_id'];
            referencedRelation: 'auftraggeber';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'rechnungen_rechnungsadresse_id_fkey';
            columns: ['rechnungsadresse_id'];
            referencedRelation: 'rechnungsadressen';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'rechnungen_rechnungsempfaenger_id_fkey';
            columns: ['rechnungsempfaenger_id'];
            referencedRelation: 'auftraggeber_kontakte';
            referencedColumns: ['id'];
          },
        ];
      };
      rechnungspositionen: {
        Row: {
          id: string;
          rechnung_id: string;
          position_nr: number;
          bezeichnung: string;
          unterzeilen: string[];
          menge: number;
          einzelpreis: number;
          gesamtpreis: number;
          tour_id: string | null;
          zusatz_id: string | null;
          ist_manuell: boolean;
          ust_satz: number | null;
          created_at: string;
          einheit_code: string | null;
          steuerkategorie: string | null;
          befreiungsgrund_code: string | null;
          befreiungsgrund_text: string | null;
          leistungsdatum: string | null;
        };
        Insert: {
          id?: string;
          rechnung_id: string;
          position_nr: number;
          bezeichnung: string;
          unterzeilen?: string[];
          menge?: number;
          einzelpreis: number;
          gesamtpreis: number;
          tour_id?: string | null;
          zusatz_id?: string | null;
          ist_manuell?: boolean;
          ust_satz?: number | null;
          created_at?: string;
          einheit_code?: string | null;
          steuerkategorie?: string | null;
          befreiungsgrund_code?: string | null;
          befreiungsgrund_text?: string | null;
          leistungsdatum?: string | null;
        };
        Update: {
          id?: string;
          rechnung_id?: string;
          position_nr?: number;
          bezeichnung?: string;
          unterzeilen?: string[];
          menge?: number;
          einzelpreis?: number;
          gesamtpreis?: number;
          tour_id?: string | null;
          zusatz_id?: string | null;
          ist_manuell?: boolean;
          ust_satz?: number | null;
          created_at?: string;
          einheit_code?: string | null;
          steuerkategorie?: string | null;
          befreiungsgrund_code?: string | null;
          befreiungsgrund_text?: string | null;
          leistungsdatum?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: 'rechnungspositionen_rechnung_id_fkey';
            columns: ['rechnung_id'];
            referencedRelation: 'rechnungen';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'rechnungspositionen_tour_id_fkey';
            columns: ['tour_id'];
            referencedRelation: 'touren';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'rechnungspositionen_zusatz_id_fkey';
            columns: ['zusatz_id'];
            referencedRelation: 'tour_zusaetze';
            referencedColumns: ['id'];
          },
        ];
      };
      tour_dokumente: {
        Row: {
          id: string;
          tour_id: string;
          bezeichnung: string | null;
          onedrive_path: string;
          dateiname: string;
          content_type: string | null;
          hochgeladen_von: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          tour_id: string;
          bezeichnung?: string | null;
          onedrive_path: string;
          dateiname: string;
          content_type?: string | null;
          hochgeladen_von?: string | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          tour_id?: string;
          bezeichnung?: string | null;
          onedrive_path?: string;
          dateiname?: string;
          content_type?: string | null;
          hochgeladen_von?: string | null;
          created_at?: string;
        };
        Relationships: [];
      };
      tour_notizen_auftraggeber: {
        Row: {
          id: string;
          tour_id: string;
          auftraggeber_id: string;
          notiz: string | null;
          erstellt_von: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          tour_id: string;
          auftraggeber_id: string;
          notiz?: string | null;
          erstellt_von?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          tour_id?: string;
          auftraggeber_id?: string;
          notiz?: string | null;
          erstellt_von?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'tour_notizen_auftraggeber_tour_id_fkey';
            columns: ['tour_id'];
            referencedRelation: 'touren';
            referencedColumns: ['id'];
          },
        ];
      };
      tour_ansprechpartner: {
        Row: {
          id: string;
          tour_id: string;
          station: 'start' | 'ziel' | 'rueckfuehrung';
          name: string | null;
          telefon: string | null;
          email: string | null;
          sortierung: number;
          created_at: string;
        };
        Insert: {
          id?: string;
          tour_id: string;
          station: 'start' | 'ziel' | 'rueckfuehrung';
          name?: string | null;
          telefon?: string | null;
          email?: string | null;
          sortierung?: number;
          created_at?: string;
        };
        Update: {
          id?: string;
          tour_id?: string;
          station?: 'start' | 'ziel' | 'rueckfuehrung';
          name?: string | null;
          telefon?: string | null;
          email?: string | null;
          sortierung?: number;
          created_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'tour_ansprechpartner_tour_id_fkey';
            columns: ['tour_id'];
            referencedRelation: 'touren';
            referencedColumns: ['id'];
          },
        ];
      };
      formular_zuweisungen: {
        Row: {
          id: string;
          formular_id: string;
          von_fahrer_id: string | null;
          an_fahrer_id: string | null;
          von_name: string | null;
          an_name: string | null;
          zugewiesen_am: string;
          zugewiesen_von: string | null;
          notiz: string | null;
          felder_anzahl: number | null;
          tour_id: string | null;
          tour_mitgenommen: boolean;
          bearbeiter_version: number;
        };
        Insert: never;
        Update: never;
        Relationships: [];
      };
      formular_entwurf_versionen: {
        Row: {
          id: string;
          formular_id: string;
          erstellt_am: string;
          aktualisiert_am: string;
          erstellt_von: string | null;
          vorgang: string | null;
          app_modus: string | null;
          felder_anzahl: number;
          daten: Json;
        };
        Insert: never;
        Update: never;
        Relationships: [];
      };
      // Migration 130
      tour_reaktivierungen: {
        Row: {
          id: string;
          leerfahrt_id: string | null;
          neue_tour_id: string | null;
          leerfahrt_nr: string | null;
          neue_tour_nr: string | null;
          leerfahrt_datum: string | null;
          grund: string | null;
          reaktiviert_am: string;
          reaktiviert_von: string | null;
          reaktiviert_von_name: string | null;
          rueckgaengig_am: string | null;
          rueckgaengig_von: string | null;
          rueckgaengig_von_name: string | null;
        };
        Insert: never;
        Update: never;
        Relationships: [];
      };
      tour_aufteilungen: {
        Row: {
          id: string;
          tour_id: string | null;
          neue_tour_id: string | null;
          tour_nr: string | null;
          neue_tour_nr: string | null;
          aufgeteilt_am: string;
          aufgeteilt_von: string | null;
          snapshot: Json;
          stand_tour: Json;
          stand_neue_tour: Json;
          rueckgaengig_am: string | null;
          rueckgaengig_von: string | null;
        };
        Insert: never;
        Update: never;
        Relationships: [];
      };
      tour_aenderungen: {
        Row: {
          id: string;
          tour_id: string;
          geaendert_von: string | null;
          geaendert_am: string;
          feld: string;
          wert_alt: string | null;
          wert_neu: string | null;
          gesehen_am: string | null;
          gesehen_von: string | null;
          quelle: string;
          vor_bestaetigung: boolean | null;
        };
        Insert: {
          id?: string;
          tour_id: string;
          geaendert_von?: string | null;
          geaendert_am?: string;
          feld: string;
          wert_alt?: string | null;
          wert_neu?: string | null;
          gesehen_am?: string | null;
          gesehen_von?: string | null;
          quelle?: string;
          vor_bestaetigung?: boolean | null;
        };
        Update: {
          id?: string;
          tour_id?: string;
          geaendert_von?: string | null;
          geaendert_am?: string;
          feld?: string;
          wert_alt?: string | null;
          wert_neu?: string | null;
          gesehen_am?: string | null;
          gesehen_von?: string | null;
          quelle?: string;
          vor_bestaetigung?: boolean | null;
        };
        Relationships: [
          {
            foreignKeyName: 'tour_aenderungen_tour_id_fkey';
            columns: ['tour_id'];
            referencedRelation: 'touren';
            referencedColumns: ['id'];
          },
        ];
      };
      erechnung_dokumente: {
        Row: {
          id: string;
          rechnung_id: string | null;
          gutschrift_id: string | null;
          version: number;
          format: 'en16931_cii' | 'xrechnung_cii' | 'zugferd';
          typ_code: string;
          belegnummer: string;
          xml_pfad: string | null;
          pdf_pfad: string;
          protokoll: string | null;
          bucket_pfad: string;
          sha256_xml: string;
          sha256_pdf: string;
          xml_bytes: number;
          pdf_bytes: number;
          erzeugt_am: string;
          erzeugt_von: string | null;
          erzeugt_von_name: string | null;
        };
        Insert: { [k: string]: never };
        Update: { [k: string]: never };
        Relationships: [];
      };
      erechnung_exporte: {
        Row: {
          id: string;
          dokument_id: string;
          exportiert_am: string;
          exportiert_von: string | null;
          exportiert_von_name: string | null;
          hash_ok: boolean;
          hinweis: string | null;
        };
        Insert: {
          id?: string;
          dokument_id: string;
          exportiert_am?: string;
          exportiert_von?: string | null;
          exportiert_von_name?: string | null;
          hash_ok: boolean;
          hinweis?: string | null;
        };
        Update: { [k: string]: never };
        Relationships: [];
      };
      gutschriften: {
        Row: {
          /** Migration 125: NULL = bisheriges Layout, 2 = Netto/Brutto je Position. */
          pdf_layout?: number | null;
          mit_unterschrift: boolean;
          mit_stempel: boolean;
          id: string;
          gutschrift_nr: string;
          auftraggeber_id: string | null;
          rechnungsempfaenger_id: string | null;
          rechnung_id: string | null;
          datum: string;
          leistungszeitraum_von: string | null;
          leistungszeitraum_bis: string | null;
          anrede: string | null;
          einleitungstext: string | null;
          schlusstext: string | null;
          interne_notizen: string | null;
          adress_snapshot: Json | null;
          empfaenger_typ: string;
          empfaenger_email: string | null;
          empfaenger_ust_id: string | null;
          kundennummer: string | null;
          sachbearbeiter: string | null;
          ust_satz: number;
          netto_summe: number;
          ust_summe: number;
          brutto_summe: number;
          status: 'entwurf' | 'final';
          pdf_url: string | null;
          email_versendet_am: string | null;
          created_at: string;
          updated_at: string;
          absender_snapshot: Json | null;
          art: 'gutschrift' | 'storno' | 'teilgutschrift';
          bezug_rechnungsnummer: string | null;
          bezug_rechnungsdatum: string | null;
          erechnung_format: 'pdf' | 'en16931_cii' | 'xrechnung_cii' | 'zugferd' | null;
          erechnung_email: string | null;
          kaeufer_referenz: string | null;
          niederlassung_id: string | null;
        };
        Insert: {
          pdf_layout?: number | null;
          mit_unterschrift?: boolean;
          mit_stempel?: boolean;
          id?: string;
          gutschrift_nr?: string;
          auftraggeber_id?: string | null;
          rechnungsempfaenger_id?: string | null;
          rechnung_id?: string | null;
          datum?: string;
          leistungszeitraum_von?: string | null;
          leistungszeitraum_bis?: string | null;
          anrede?: string | null;
          einleitungstext?: string | null;
          schlusstext?: string | null;
          interne_notizen?: string | null;
          adress_snapshot?: Json | null;
          empfaenger_typ?: string;
          empfaenger_email?: string | null;
          empfaenger_ust_id?: string | null;
          kundennummer?: string | null;
          sachbearbeiter?: string | null;
          ust_satz?: number;
          netto_summe?: number;
          ust_summe?: number;
          brutto_summe?: number;
          status?: 'entwurf' | 'final';
          pdf_url?: string | null;
          email_versendet_am?: string | null;
          created_at?: string;
          updated_at?: string;
          absender_snapshot?: Json | null;
          art?: 'gutschrift' | 'storno' | 'teilgutschrift';
          bezug_rechnungsnummer?: string | null;
          bezug_rechnungsdatum?: string | null;
          erechnung_format?: 'pdf' | 'en16931_cii' | 'xrechnung_cii' | 'zugferd' | null;
          erechnung_email?: string | null;
          kaeufer_referenz?: string | null;
          niederlassung_id?: string | null;
        };
        Update: {
          pdf_layout?: number | null;
          mit_unterschrift?: boolean;
          mit_stempel?: boolean;
          id?: string;
          gutschrift_nr?: string;
          auftraggeber_id?: string | null;
          rechnungsempfaenger_id?: string | null;
          rechnung_id?: string | null;
          datum?: string;
          leistungszeitraum_von?: string | null;
          leistungszeitraum_bis?: string | null;
          anrede?: string | null;
          einleitungstext?: string | null;
          schlusstext?: string | null;
          interne_notizen?: string | null;
          adress_snapshot?: Json | null;
          empfaenger_typ?: string;
          empfaenger_email?: string | null;
          empfaenger_ust_id?: string | null;
          kundennummer?: string | null;
          sachbearbeiter?: string | null;
          ust_satz?: number;
          netto_summe?: number;
          ust_summe?: number;
          brutto_summe?: number;
          status?: 'entwurf' | 'final';
          pdf_url?: string | null;
          email_versendet_am?: string | null;
          created_at?: string;
          updated_at?: string;
          absender_snapshot?: Json | null;
          art?: 'gutschrift' | 'storno' | 'teilgutschrift';
          bezug_rechnungsnummer?: string | null;
          bezug_rechnungsdatum?: string | null;
          erechnung_format?: 'pdf' | 'en16931_cii' | 'xrechnung_cii' | 'zugferd' | null;
          erechnung_email?: string | null;
          kaeufer_referenz?: string | null;
          niederlassung_id?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: 'gutschriften_rechnung_id_fkey';
            columns: ['rechnung_id'];
            referencedRelation: 'rechnungen';
            referencedColumns: ['id'];
          },
        ];
      };
      gutschriftspositionen: {
        Row: {
          id: string;
          gutschrift_id: string;
          position_nr: number;
          bezeichnung: string;
          unterzeilen: Json;
          menge: number;
          einzelpreis: number;
          gesamtpreis: number;
          ust_satz: number | null;
          tour_id: string | null;
          ist_manuell: boolean;
          created_at: string;
          leistungsdatum: string | null;
        };
        Insert: {
          id?: string;
          gutschrift_id: string;
          position_nr?: number;
          bezeichnung?: string;
          unterzeilen?: Json;
          menge?: number;
          einzelpreis?: number;
          gesamtpreis?: number;
          ust_satz?: number | null;
          tour_id?: string | null;
          ist_manuell?: boolean;
          created_at?: string;
          leistungsdatum?: string | null;
        };
        Update: {
          id?: string;
          gutschrift_id?: string;
          position_nr?: number;
          bezeichnung?: string;
          unterzeilen?: Json;
          menge?: number;
          einzelpreis?: number;
          gesamtpreis?: number;
          ust_satz?: number | null;
          tour_id?: string | null;
          ist_manuell?: boolean;
          created_at?: string;
          leistungsdatum?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: 'gutschriftspositionen_gutschrift_id_fkey';
            columns: ['gutschrift_id'];
            referencedRelation: 'gutschriften';
            referencedColumns: ['id'];
          },
        ];
      };
      feld_vorschlaege: {
        Row: {
          id: string;
          feld_typ: string;
          wert: string;
          anzahl: number;
          letzte_nutzung: string;
          ist_manuell: boolean;
          created_at: string;
        };
        Insert: {
          id?: string;
          feld_typ: string;
          wert: string;
          anzahl?: number;
          letzte_nutzung?: string;
          ist_manuell?: boolean;
          created_at?: string;
        };
        Update: {
          id?: string;
          feld_typ?: string;
          wert?: string;
          anzahl?: number;
          letzte_nutzung?: string;
          ist_manuell?: boolean;
          created_at?: string;
        };
        Relationships: [];
      };
      // Zuordnung Straße → PLZ → Ort (Migration 097). Ergänzt den
      // Vorschlags-Pool, damit die Auswahl einer Straße alle drei
      // Adressfelder gemeinsam füllt.
      adress_kombinationen: {
        Row: {
          id: string;
          strasse: string;
          plz: string | null;
          ort: string | null;
          anzahl: number | null;
          letzte_nutzung: string | null;
          created_at: string | null;
        };
        Insert: {
          id?: string;
          strasse: string;
          plz?: string | null;
          ort?: string | null;
          anzahl?: number | null;
          letzte_nutzung?: string | null;
          created_at?: string | null;
        };
        Update: {
          id?: string;
          strasse?: string;
          plz?: string | null;
          ort?: string | null;
          anzahl?: number | null;
          letzte_nutzung?: string | null;
          created_at?: string | null;
        };
        Relationships: [];
      };
      // PDF-Erzeugung als Auftrag mit Teilstatus (Migration 104).
      pdf_jobs: {
        Row: {
          id: string;
          formular_id: string;
          gestartet_am: string;
          aktualisiert_am: string;
          gestartet_von: string | null;
          status: string;
          teile: Json;
          zusammenfuehren: boolean;
          gesamt: Json | null;
          halter: string | null;
          lease_bis: string | null;
          fehler: string | null;
        };
        Insert: {
          id?: string;
          formular_id: string;
          status?: string;
          teile?: Json;
          zusammenfuehren?: boolean;
          gesamt?: Json | null;
          halter?: string | null;
          lease_bis?: string | null;
          fehler?: string | null;
        };
        Update: {
          status?: string;
          teile?: Json;
          gesamt?: Json | null;
          halter?: string | null;
          lease_bis?: string | null;
          fehler?: string | null;
          aktualisiert_am?: string;
        };
        Relationships: [];
      };
      // Protokoll der E-Mail-Änderungen durch den Admin (Migration 102).
      konto_email_aenderungen: {
        Row: {
          id: number;
          user_id: string;
          alte_email: string;
          neue_email: string;
          geaendert_von: string;
          geaendert_von_name: string | null;
          am: string;
          info_mail: string | null;
          adressbuch_eintraege: number;
        };
        Insert: { id?: never; user_id: string; alte_email: string; neue_email: string; geaendert_von: string };
        Update: { info_mail?: string | null };
        Relationships: [];
      };
      // Verlauf der Übertragungen auf ein anderes Template (Migration 101).
      // Nur lesbar (Admin/Test); geschrieben wird über die RPCs.
      formular_uebertragungen: {
        Row: {
          id: number;
          quelle_id: string;
          ziel_id: string | null;
          quelle_template_id: string | null;
          ziel_template_id: string | null;
          quelle_template_name: string | null;
          ziel_template_name: string | null;
          von: string;
          von_name: string | null;
          am: string;
          anzahl_uebernommen: number;
          anzahl_verworfen: number;
          verworfen: Json;
          unterschriften: Json;
          hinweise: Json;
          zuordnung: Json;
          daten_bei_uebertragung: Json | null;
          status_bei_uebertragung: string | null;
          umgestellt: Json;
          rueckgaengig_am: string | null;
          rueckgaengig_von: string | null;
        };
        Insert: { id?: never; quelle_id: string; von: string };
        Update: { rueckgaengig_am?: string | null };
        Relationships: [];
      };
      // Gemerkte Zuordnung Template A → B (Migration 101).
      template_zuordnungen: {
        Row: {
          quelle_template_id: string;
          ziel_template_id: string;
          zuordnung: Json;
          aktualisiert_am: string;
          aktualisiert_von: string | null;
        };
        Insert: { quelle_template_id: string; ziel_template_id: string; zuordnung: Json };
        Update: { zuordnung?: Json };
        Relationships: [];
      };
      // Diagnose-Protokoll technischer Ereignisse (Migration 100).
      // Fahrer schreiben eigene Einträge, nur Admins lesen.
      diagnose_log: {
        Row: {
          id: number;
          created_at: string;
          user_id: string;
          fahrer_id: string | null;
          formular_id: string | null;
          bereich: string;
          ereignis: string;
          geraet: string | null;
          details: Json;
        };
        Insert: {
          id?: never;
          created_at?: string;
          user_id?: string;
          fahrer_id?: string | null;
          formular_id?: string | null;
          bereich?: string;
          ereignis: string;
          geraet?: string | null;
          details?: Json;
        };
        Update: {
          fahrer_id?: string | null;
          formular_id?: string | null;
          bereich?: string;
          ereignis?: string;
          geraet?: string | null;
          details?: Json;
        };
        Relationships: [];
      };
      // Unterschrift + Firmenstempel des Absenders (Migration 092).
      // Die Spalten halten Pfade im privaten Bucket „absender", keine
      // Bilddaten.
      absender_signaturen: {
        Row: {
          user_id: string;
          unterschrift_pfad: string | null;
          stempel_pfad: string | null;
          aktualisiert_am: string;
        };
        Insert: {
          user_id: string;
          unterschrift_pfad?: string | null;
          stempel_pfad?: string | null;
          aktualisiert_am?: string;
        };
        Update: {
          user_id?: string;
          unterschrift_pfad?: string | null;
          stempel_pfad?: string | null;
          aktualisiert_am?: string;
        };
        Relationships: [];
      };
    };
    Views: {
      // Migration 119: anzuzeigende offene Änderungen (nur bestätigte Touren).
      tour_aenderungen_offen: {
        Row: Database['public']['Tables']['tour_aenderungen']['Row'];
        Relationships: [];
      };
      touren_kundensicht: {
        Row: {
          id: string;
          tour_id: string | null;
          start_stadt: string;
          ziel_stadt: string;
          rueckfuehrung_stadt: string | null;
          kundenname: string | null;
          auftraggeber_id: string | null;
          startdatum: string;
          enddatum: string;
          tourenart: TourenArt | null;
          kennzeichen: string[];
          ist_e_fahrzeug: boolean;
          fin: string | null;
          fin_rueck: string | null;
          fahrzeugmodell: string | null;
          fahrzeugmodell_rueck: string | null;
          auftrag_versendet_am: string | null;
          zeit_start: string | null;
          zeit_ziel: string | null;
          zeit_rueckfuehrung: string | null;
          km_hin: number | null;
          km_rueck: number | null;
          km_gesamt: number | null;
          abgelehnt: boolean;
          ablehnungsgrund: string | null;
          abgelehnt_am: string | null;
          ablehnung_bestaetigt_am: string | null;
          adresse_start: string | null;
          adresse_ziel: string | null;
          adresse_rueckfuehrung: string | null;
          strasse_start: string | null;
          plz_start: string | null;
          strasse_ziel: string | null;
          plz_ziel: string | null;
          strasse_rueckfuehrung: string | null;
          plz_rueckfuehrung: string | null;
          auf_eis: boolean;
          auf_eis_notiz: string | null;
          auf_eis_seit: string | null;
          kontakt_start: Json | null;
          kontakt_ziel: Json | null;
          kontakt_rueckfuehrung: Json | null;
          protokoll_art: ProtokollArt | null;
          info: string | null;
          bestaetigt: boolean;
          erstellt_von: string | null;
          created_at: string;
          eingang_id: string | null;
          eingang_id_bc: string | null;
          /** Tour steht auf einer Rechnung/Gutschrift → nicht mehr
           *  vom Auftraggeber bearbeitbar (Migration 079). */
          abgerechnet: boolean;
          niederlassung_id: string | null;
        };
        Relationships: [];
      };
    };
    Functions: {
      is_admin: {
        Args: Record<PropertyKey, never>;
        Returns: boolean;
      };
      is_auftraggeber: {
        Args: Record<PropertyKey, never>;
        Returns: boolean;
      };
      is_test: {
        Args: Record<PropertyKey, never>;
        Returns: boolean;
      };
      current_auftraggeber_id: {
        Args: Record<PropertyKey, never>;
        Returns: string | null;
      };
      ag_tour_anlegen: {
        Args: { p_daten: Json };
        Returns: Json;
      };
      brief_unterschreiben: {
        Args: { p_brief_id: string; p_unterschrift: string };
        Returns: Json;
      };
      next_brief_nr: {
        Args: { p_year?: number };
        Returns: string;
      };
      tour_uebergeben: {
        Args: { p_tour_id: string; p_neuer_fahrer_id: string };
        Returns: Json;
      };
      fahrer_anzeigename: {
        Args: { p_fahrer_id: string };
        Returns: string;
      };
      ag_tour_ansprechpartner_setzen: {
        Args: { p_tour_id: string; p_station: string; p_liste: Json };
        Returns: Json;
      };
      ag_tour_aktualisieren: {
        Args: { p_tour_id: string; p_daten: Json };
        Returns: Json;
      };
      tour_ist_abgerechnet: {
        Args: { p_tour_id: string };
        Returns: boolean;
      };
      next_gutschrift_nr: {
        Args: { p_year?: number };
        Returns: string;
      };
      feld_vorschlaege_merken: {
        Args: { p_eintraege: Json };
        Returns: number;
      };
      // Bestandsbereinigung des Adress-Pools (Migration 094). Beide
      // liefern GENAU EINE Zeile — Supabase typisiert set-returning
      // Funktionen als Array.
      adress_kombination_merken: {
        Args: { p_kombis: Json };
        Returns: number;
      };
      adress_pool_status: {
        Args: Record<string, never>;
        Returns: Array<{
          eintraege_gesamt: number;
          offen_schreibweise: number;
          duplikat_gruppen: number;
          duplikat_ueberzaehlig: number;
          adressbuch_offen: number;
          // Aufräum-Kandidaten (Migration 095) — werden NICHT von der
          // Bereinigung angefasst, sondern in der Liste gelöscht.
          fremde_toepfe: number;
          gesamtadressen: number;
        }>;
      };
      adress_pool_bereinigen: {
        Args: { p_limit?: number };
        Returns: Array<{
          zusammengefuehrt: number;
          umbenannt: number;
          adressbuch: number;
          offen: number;
        }>;
      };
      auftraggeber_formular_zuweisen: {
        Args: { p_tour_id: string; p_template_id: string };
        Returns: void;
      };
      next_rechnungsnummer: {
        Args: { p_year?: number };
        Returns: string;
      };
      beleg_versand_eintragen: {
        Args: {
          p_typ: string; p_id: string; p_art: string; p_weg?: string | null; p_datum?: string | null;
          p_empfaenger?: string[]; p_cc?: string[]; p_absender?: string | null; p_betreff?: string | null;
          p_notiz?: string | null; p_fehler?: string | null;
        };
        Returns: string;
      };
      rechnung_stornieren: {
        Args: { p_rechnung_id: string };
        Returns: string;
      };
      rechnung_hat_erechnung: {
        Args: { p_id: string };
        Returns: boolean;
      };
      gutschrift_hat_erechnung: {
        Args: { p_id: string };
        Returns: boolean;
      };
      beleg_versand_markieren: {
        Args: { p_typ: string; p_ids: string[]; p_weg: string; p_datum: string; p_notiz?: string | null };
        Returns: Json;
      };
      beleg_versand_entfernen: {
        Args: { p_versand_id: string };
        Returns: undefined;
      };
      beleg_versand_rueckwirkend: {
        Args: { p_typ: string; p_bis: string; p_ausfuehren?: boolean };
        Returns: Array<{ beleg_id: string; nummer: string; datum: string; status: string }>;
      };
      beleg_versand_import: {
        Args: { p_eintraege: Json };
        Returns: Json;
      };
      tour_leerfahrt_setzen: {
        Args: { p_tour_id: string; p_an: boolean };
        Returns: Json;
      };
      // Migration 121
      tour_kennzeichen_vorschau: {
        Args: { p_tour_id: string; p_kennzeichen: string[] };
        Returns: Json;
      };
      // Migration 120
      tour_leerfahrt_mit_grund: {
        Args: { p_tour_id: string; p_an: boolean; p_grund?: string | null; p_text?: string | null; p_zeile?: string | null };
        Returns: Json;
      };
      // Migration 119
      tour_bestaetigen: {
        Args: { p_tour_id: string; p_stand: string | null };
        Returns: Json;
      };
      tour_keine_auslagen_setzen: {
        Args: { p_tour_ids: string[]; p_an: boolean };
        Returns: Json;
      };
      formular_zuweisen: {
        Args: { p_formular_id: string; p_an_fahrer_id: string; p_tour_mitnehmen?: boolean; p_notiz?: string | null };
        Returns: Json;
      };
      formular_eingang_nach_zuweisung: {
        Args: { p_formular_id: string; p_daten: Json };
        Returns: Json;
      };
      formular_zuweisung_hinweis: {
        Args: { p_formular_id: string };
        Returns: Json;
      };
      formular_version_sichern: {
        Args: { p_formular_id: string; p_daten: Json; p_vorgang: string; p_app_modus?: string | null };
        Returns: undefined;
      };
      formular_daten_admin_setzen: {
        Args: { p_formular_id: string; p_daten: Json; p_vorgang: string; p_als_entwurf?: boolean };
        Returns: Json;
      };
      // Migration 127
      formular_ohne_tour_setzen: {
        Args: { p_ids: string[]; p_notiz?: string | null };
        Returns: number;
      };
      formular_ohne_tour_entfernen: {
        Args: { p_id: string };
        Returns: boolean;
      };
      formular_korrigieren: {
        Args: { p_formular_id: string; p_werte: Json; p_grund: string; p_einverstaendnis_von: string; p_einverstaendnis_datum: string; p_rueckgaengig_von?: number | null };
        Returns: Json;
      };
      formular_feld_korrigierbar: {
        Args: { p_schema: Json; p_feld: string };
        Returns: boolean;
      };
      // Migration 130
      tour_leerfahrt_reaktivieren: {
        Args: { p_tour_id: string; p_optionen: Json };
        Returns: Json;
      };
      tour_reaktivierung_sperrgrund: {
        Args: { p_reaktivierung_id: string };
        Returns: string | null;
      };
      tour_reaktivierung_zuruecknehmen: {
        Args: { p_reaktivierung_id: string };
        Returns: Json;
      };
      tour_reaktivierung_kette: {
        Args: { p_tour_id: string };
        Returns: Array<{ tour_id: string; tour_nr: string | null; startdatum: string | null; enddatum: string | null; ist_leerfahrt: boolean; vorgaenger_id: string | null; reaktivierung_id: string | null; tiefe: number }>;
      };
      tour_aufteilen: {
        Args: { p_tour_id: string; p_optionen: Json };
        Returns: Json;
      };
      tour_aufteilung_rueckgaengig: {
        Args: { p_aufteilung_id: string; p_tour1_aenderungen_verwerfen?: boolean };
        Returns: Json;
      };
      tour_aufteilung_sperrgrund: {
        Args: { p_tour_id: string };
        Returns: string | null;
      };
      calculate_tour_price: {
        Args: {
          p_auftraggeber_id: string | null;
          p_km: number | null;
          p_tourenart?: string | null;
          p_ist_e_fahrzeug?: boolean | null;
        };
        Returns: number | null;
      };
      update_my_profile: {
        Args: {
          p_vorname: string | null;
          p_nachname: string | null;
          p_telefon?: string | null;
          p_position?: string | null;
        };
        Returns: void;
      };
      release_completed_greimel_zugaenge: {
        Args: Record<PropertyKey, never>;
        Returns: number;
      };
      release_orphaned_greimel_zugaenge: {
        Args: Record<PropertyKey, never>;
        Returns: number;
      };
      ag_ablehnung_bestaetigen: {
        Args: { p_tour_id: string };
        Returns: boolean;
      };
      expand_fahrer_with_subaccounts: {
        Args: { p_ids: string[] };
        Returns: string[];
      };
      formular_uebertragen: {
        Args: {
          p_quelle_id: string; p_ziel_template_id: string; p_daten: Json; p_protokoll: Json;
          p_vorgefuellt?: Json | null; p_merken?: boolean;
        };
        Returns: string;
      };
      formular_uebertragung_rueckgaengig: {
        Args: { p_ziel_id: string };
        Returns: string;
      };
      pdf_job_beanspruchen: {
        Args: { p_job: string; p_halter: string };
        Returns: boolean;
      };
      pdf_job_puls: {
        Args: { p_job: string; p_halter: string };
        Returns: boolean;
      };
      touren_suche: {
        Args: { p_suche: string; p_fahrer_ids?: string[] | null; p_limit?: number; p_offset?: number };
        Returns: Array<{ id: string; gesamt: number }>;
      };
      touren_picker_suche: {
        Args: { p_suche: string; p_limit?: number };
        Returns: string[];
      };
    };
    Enums: {
      user_role: UserRole;
      formular_status: FormularStatus;
      tour_status: TourStatus;
      tourenart: TourenArt;
    };
    CompositeTypes: {
      [_ in never]: never;
    };
  };
};
