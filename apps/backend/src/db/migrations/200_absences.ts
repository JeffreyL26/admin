import type { Migration } from './types.js';

/**
 * Namen, die Migration 209 als Home Office liest: eingefroren mit Stand 1.1.5
 * (damals gleich shared looksLikeHomeOffice). Bewusst eine Kopie, damit eine
 * spaetere Aenderung der Laufzeitregel diese ausgelieferte Migration nicht
 * nachtraeglich anders rechnen laesst. Getestet in longAbsenceTest.
 */
export const HOME_OFFICE_NAME_209 = /home.*office|work.*from.*home|(^|\s)mobil|remote|telearbeit/i;

// Nummernkreis 2xx: Abwesenheitsmanagement.
export const absencesMigrations: Migration[] = [
  {
    name: '200_absences_core',
    sql: `
      -- Konfigurierbare Abwesenheitsarten (Urlaub, Krankheit, Sonderformen).
      CREATE TABLE absence_types (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL UNIQUE,
        category TEXT NOT NULL CHECK (category IN ('urlaub', 'krankheit', 'sonder')),
        paid INTEGER NOT NULL DEFAULT 1,              -- bezahlt
        affects_balance INTEGER NOT NULL DEFAULT 0,   -- zählt gegen den Urlaubssaldo
        requires_proof INTEGER NOT NULL DEFAULT 0,    -- Nachweis (z. B. AU) erforderlich
        requires_approval INTEGER NOT NULL DEFAULT 1, -- Genehmigungsworkflow
        color TEXT NOT NULL DEFAULT '#0864C6',
        max_days_per_year REAL,                       -- NULL = unbegrenzt
        active INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      -- Abwesenheitsanträge (HR erfasst heute stellvertretend; Self-Service folgt).
      CREATE TABLE absence_requests (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        employee_id INTEGER NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
        type_id INTEGER NOT NULL REFERENCES absence_types(id),
        date_from TEXT NOT NULL,                      -- ISO YYYY-MM-DD
        date_to TEXT NOT NULL,
        half_day_start INTEGER NOT NULL DEFAULT 0,    -- erster Tag nur halb
        half_day_end INTEGER NOT NULL DEFAULT 0,      -- letzter Tag nur halb
        days_counted REAL NOT NULL,                   -- berechnete Arbeitstage
        status TEXT NOT NULL DEFAULT 'beantragt'
          CHECK (status IN ('beantragt', 'genehmigt', 'abgelehnt', 'storniert')),
        comment TEXT,
        rejection_reason TEXT,
        decided_by_user_id INTEGER REFERENCES users(id),
        decided_at TEXT,
        created_by_user_id INTEGER REFERENCES users(id),
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE INDEX idx_absence_requests_employee ON absence_requests(employee_id, date_from);
      CREATE INDEX idx_absence_requests_status ON absence_requests(status);
      CREATE INDEX idx_absence_requests_range ON absence_requests(date_from, date_to);

      -- Krankmeldungen: AU-Pflicht ab dem 3. Kalendertag, Folgebescheinigungen.
      CREATE TABLE sick_notes (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        absence_request_id INTEGER NOT NULL REFERENCES absence_requests(id) ON DELETE CASCADE,
        certificate_file_id INTEGER REFERENCES files(id),
        certificate_due_date TEXT NOT NULL,           -- 3. Kalendertag der Erkrankung
        received_date TEXT,                           -- Eingang der Bescheinigung
        follow_up_of_id INTEGER REFERENCES sick_notes(id) ON DELETE SET NULL,
        child_sick INTEGER NOT NULL DEFAULT 0,        -- Kind-krank (getrennt ausweisbar)
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE INDEX idx_sick_notes_request ON sick_notes(absence_request_id);

      -- Betriebsruhe (z. B. zwischen den Jahren) — reduziert gezählte Tage.
      CREATE TABLE company_closures (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        date_from TEXT NOT NULL,
        date_to TEXT NOT NULL,
        name TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      -- Standard-Abwesenheitsarten (per Verwaltung anpassbar).
      INSERT INTO absence_types
        (name, category, paid, affects_balance, requires_proof, requires_approval, color, max_days_per_year) VALUES
        ('Urlaub',                 'urlaub',    1, 1, 0, 1, '#0864C6', NULL),
        ('Krankheit',              'krankheit', 1, 0, 1, 0, '#C4453C', NULL),
        ('Kind krank',             'krankheit', 1, 0, 1, 0, '#E08A2E', NULL),
        ('Elternzeit',             'sonder',    0, 0, 0, 1, '#7A5EA6', NULL),
        ('Mutterschutz',           'sonder',    1, 0, 0, 0, '#C95D9E', NULL),
        ('Sabbatical',             'sonder',    0, 0, 0, 1, '#4A8F7B', NULL),
        ('Unbezahlter Urlaub',     'sonder',    0, 0, 0, 1, '#8A93A6', NULL),
        ('Bildungsurlaub',         'sonder',    1, 0, 1, 1, '#2E8FA3', 5),
        ('Sonderurlaub Umzug',     'sonder',    1, 0, 0, 1, '#5B7FCC', 1),
        ('Sonderurlaub Hochzeit',  'sonder',    1, 0, 0, 1, '#B08E3E', 1),
        ('Sonderurlaub Todesfall', 'sonder',    1, 0, 0, 1, '#5F6B7A', 2);
    `,
  },
  {
    // Setzt '102_employee_roles' voraus (Tabelle roles) — läuft alphabetisch
    // danach, deshalb liegen die Rollen im 1xx-Kreis.
    name: '201_absence_type_eligibility',
    sql: `
      -- Rollen-Allowlist je Art. KEINE Zeile für eine Art ⇒ alle Rollen dürfen.
      CREATE TABLE absence_type_roles (
        type_id INTEGER NOT NULL REFERENCES absence_types(id) ON DELETE CASCADE,
        role_id INTEGER NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
        PRIMARY KEY (type_id, role_id)
      );

      -- Personenregel, schlägt die Rollenregel.
      CREATE TABLE absence_type_employee_rules (
        type_id INTEGER NOT NULL REFERENCES absence_types(id) ON DELETE CASCADE,
        employee_id INTEGER NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
        effect TEXT NOT NULL CHECK (effect IN ('allow','deny')),
        PRIMARY KEY (type_id, employee_id)
      );

      -- Sichtbarkeit im Portal-Firmenkalender.
      ALTER TABLE absence_types ADD COLUMN portal_visibility TEXT NOT NULL DEFAULT 'name'
        CHECK (portal_visibility IN ('name','neutral'));

      -- Neue Art "Home Office" (Beispiel des Auftraggebers; keine Saldowirkung).
      INSERT INTO absence_types
        (name, category, paid, affects_balance, requires_proof, requires_approval, color, max_days_per_year)
      VALUES ('Home Office', 'sonder', 1, 0, 0, 1, '#3E8E7E', NULL);
    `,
  },
  {
    name: '202_krankheit_neutral',
    // BITTE NICHT ZURÜCKDREHEN — Gesundheitsdaten, Art. 9 DSGVO.
    //
    // Der Portal-Firmenkalender (modules/me/calendarRoutes.ts) zeigt Namen und
    // Abwesenheitsart firmenweit an und maskiert nur Arten mit
    // portal_visibility = 'neutral'. Die Spalte wurde in 201 mit
    // DEFAULT 'name' angelegt — NACHDEM 200 'Krankheit', 'Kind krank' und
    // 'Mutterschutz' eingefügt hat. Alle drei haben requires_approval = 0,
    // werden also sofort selbst genehmigt und erfüllen damit den
    // Kalenderfilter. Ergebnis im Auslieferungszustand: jede Krankmeldung
    // steht namentlich im Kalender der gesamten Belegschaft.
    //
    // Gesundheitsdaten sind besondere Kategorien personenbezogener Daten
    // (Art. 9 Abs. 1 DSGVO) — die Kolleg:innen dürfen sehen, DASS jemand
    // abwesend ist, nicht WARUM. Mutterschutz gehört fachlich zwar in die
    // Kategorie 'sonder', lässt aber ebenso unmittelbar auf Gesundheits- und
    // Schwangerschaftsdaten schließen und wird deshalb gleich behandelt.
    //
    // Neue Arten fangen die Route-Defaults in modules/absences/routes.ts ab
    // (kategorieabhängiger Default); diese Migration räumt den Bestand auf.
    sql: `
      UPDATE absence_types SET portal_visibility = 'neutral'
        WHERE category = 'krankheit' OR name = 'Mutterschutz';
    `,
  },
  {
    // Urlaub bekommt die Signalfarbe von "genehmigt"/Erfolg (--success, siehe
    // design/tokens.css), damit sie sofort als "positiv/gebucht" lesbar ist.
    // Sabbatical trug bislang fast dieselbe Grün-/Petrol-Nuance wie Home
    // Office (#4A8F7B vs. #3E8E7E) — im Kalenderbalken kaum zu unterscheiden.
    // Es übernimmt deshalb Urlaubs bisheriges Blau: ein Farbtausch statt einer
    // neu erfundenen Farbe, damit die Palette in sich stimmig bleibt.
    name: '203_absence_type_colors',
    sql: `
      UPDATE absence_types SET color = '#178A4C' WHERE name = 'Urlaub';
      UPDATE absence_types SET color = '#0864C6' WHERE name = 'Sabbatical';
    `,
  },
  {
    // Ob eine 0 bei days_counted von einer Betriebsruhe kommt, entscheidet
    // der Server beim Zaehlen (absences/service.ts#closureCoveredFlag) und
    // speichert es hier; per SQL waere nur „beruehrt eine Betriebsruhe“
    // pruefbar, nicht, ob sie die Ursache ist (Wochenende, Feiertage).
    // Bestand: 0 Tage und ueberlappende Betriebsruhe; die naechste
    // Neuberechnung (Anlegen oder Loeschen einer Betriebsruhe) praezisiert.
    name: '204_absence_closure_covered',
    sql: `
      ALTER TABLE absence_requests ADD COLUMN closure_covered INTEGER NOT NULL DEFAULT 0;
      UPDATE absence_requests SET closure_covered = 1
        WHERE days_counted = 0 AND EXISTS (
          SELECT 1 FROM company_closures c
          WHERE c.date_from <= absence_requests.date_to AND c.date_to >= absence_requests.date_from
        );
    `,
  },
  {
    // Kalender, Dashboard und Portal fragen "status = ? AND date_from <= ?
    // AND date_to >= ?". Mit dem reinen Statusindex las SQLite dafuer alle
    // genehmigten Antraege seit Inbetriebnahme, der Aufwand wuchs mit jedem
    // Jahr (gemessen bei 6 Jahren: Portal-Kalender vorher 33 ms ohne und
    // 170 ms mit Verschluesselung, mit diesem Index 6,5 ms ohne).
    // (status, date_to) begrenzt auf die Antraege, die nicht vor dem Zeitraum
    // enden, und deckt als Praefix alle reinen Statusabfragen weiter ab; der
    // alte Index faellt deshalb weg,
    // damit der Planer ihn nicht weiter waehlt. Es wird nichts geloescht oder
    // gefiltert, die ganze Historie bleibt abfragbar.
    // Dazu die Verweise auf Konten (Kontoloeschung, siehe
    // 006_user_reference_indexes), die AU-Datei (FILE_REFERENCES) und die
    // Folgebescheinigung (ON DELETE SET NULL prueft die Kinder).
    name: '205_absence_query_indexes',
    sql: `
      CREATE INDEX IF NOT EXISTS idx_absence_requests_status_to ON absence_requests(status, date_to);
      DROP INDEX IF EXISTS idx_absence_requests_status;
      CREATE INDEX IF NOT EXISTS idx_absence_requests_type ON absence_requests(type_id);
      CREATE INDEX IF NOT EXISTS idx_absence_requests_created_by ON absence_requests(created_by_user_id) WHERE created_by_user_id IS NOT NULL;
      CREATE INDEX IF NOT EXISTS idx_absence_requests_decided_by ON absence_requests(decided_by_user_id) WHERE decided_by_user_id IS NOT NULL;
      CREATE INDEX IF NOT EXISTS idx_sick_notes_certificate_file ON sick_notes(certificate_file_id) WHERE certificate_file_id IS NOT NULL;
      CREATE INDEX IF NOT EXISTS idx_sick_notes_follow_up ON sick_notes(follow_up_of_id) WHERE follow_up_of_id IS NOT NULL;
    `,
  },
  {
    // Arbeitstage eines Antrags von Hand (flexible Arbeitswoche ohne feste
    // Tage, shared/workSchedule.ts): Die Person oder die HR nennt, wie viele
    // ihrer Arbeitstage im Zeitraum liegen. days_counted traegt dann diese
    // Zahl, und das Neuzaehlen nach einer Betriebsruhe laesst sie stehen.
    name: '206_absence_days_manual',
    sql: `
      ALTER TABLE absence_requests ADD COLUMN days_manual INTEGER NOT NULL DEFAULT 0;
    `,
  },
  {
    // Home Office als Arbeitsort (shared/homeOffice.ts): Muster je Person
    // ("1,3,5", Mo = 1) und abweichende Tage ('buero' an einem Home-Office-Tag,
    // 'homeoffice' an einem Buerotag). Keine Abwesenheit, der Saldo bleibt
    // unberuehrt; der Kalender zeichnet die Tage. Kontospalte mit Teilindex
    // (Regel Indizes in CLAUDE.md), die Person loescht ihre Ausnahmen mit.
    name: '207_home_office',
    sql: `
      ALTER TABLE employees ADD COLUMN home_office_weekdays TEXT;
      CREATE TABLE home_office_exceptions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        employee_id INTEGER NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
        date TEXT NOT NULL,
        kind TEXT NOT NULL CHECK (kind IN ('buero', 'homeoffice')),
        created_by_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        UNIQUE (employee_id, date)
      );
      CREATE INDEX IF NOT EXISTS idx_home_office_exceptions_date ON home_office_exceptions(date);
      CREATE INDEX IF NOT EXISTS idx_home_office_exceptions_created_by
        ON home_office_exceptions(created_by_user_id) WHERE created_by_user_id IS NOT NULL;
    `,
  },
  {
    // Fingerabdruck der Feiertagsregeln (core/holidays.ts), mit dem die
    // Antraege zuletzt gezaehlt wurden. Aendert ein Update die Regeln, zaehlt
    // der Start des Moduls die kommenden Antraege neu
    // (absences/service.ts#recountAfterHolidayRuleChange). Eine Zeile.
    name: '208_holiday_rules_state',
    sql: `
      CREATE TABLE _holiday_rules_state (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        fingerprint TEXT NOT NULL
      );
    `,
  },
  {
    // Zusatz zum Status bei langer Abwesenheit (shared longAbsenceFor): je
    // Art, ob ein genehmigter Antrag ab sechs Wochen im Status erscheint. Die
    // Arten sind nur am aenderbaren Namen erkennbar, deshalb steht die Wahl
    // an der Art. Ab Werk alle Sonderabwesenheiten ausser Home Office, das
    // ein Arbeitsort ist und keine Abwesenheit (207_home_office), erkannt auch
    // unter anderen Namen (HOME_OFFICE_NAME_209 oben, eingefroren, getestet
    // in longAbsenceTest). Was danach noch falsch steht, korrigiert die HR am
    // Haken der Art. Mit 1.1.5 ausgeliefert: ab dann nicht mehr aendern, eine
    // Korrektur ist eine neue Migration (eine schon gelaufene laeuft nie
    // wieder). Fruehere Entwicklungsstaende dieser Migration unterschieden
    // sich nur bei umbenannten Arten.
    name: '209_absence_type_long_absence',
    sql: `
      ALTER TABLE absence_types ADD COLUMN long_absence_hint INTEGER NOT NULL DEFAULT 0;
    `,
    run: (db) => {
      const types = db.prepare("SELECT id, name FROM absence_types WHERE category = 'sonder'").all() as {
        id: number;
        name: string;
      }[];
      const flag = db.prepare('UPDATE absence_types SET long_absence_hint = 1 WHERE id = ?');
      for (const type of types) if (!HOME_OFFICE_NAME_209.test(type.name)) flag.run(type.id);
    },
  },
  {
    // Nachweispflicht der Krankmeldungen nach der Regel der Art (shared
    // sickNoteCertificateDue): ab welchem Krankheitstag der AU-Kette eine Art
    // mit Nachweispflicht die AU verlangt (gesetzlich ab dem vierten, § 5 EFZG;
    // der Arbeitgeber darf frueher). Bisher verlangte jede Krankmeldung die AU
    // am dritten Tag, auch nach einem einzigen Krankheitstag. Dazu ein Vermerk
    // der HR ohne Datei: 'vorliegend' (eAU abgerufen oder Papier liegt vor)
    // oder 'nicht_noetig'. certificate_due_date bleibt als Erstwert stehen,
    // die API rechnet die wirksame Frist.
    name: '210_sick_note_certificate_rule',
    sql: `
      ALTER TABLE absence_types ADD COLUMN proof_from_day INTEGER;
      UPDATE absence_types SET proof_from_day = 4 WHERE category = 'krankheit';
      ALTER TABLE sick_notes ADD COLUMN certificate_status TEXT
        CHECK (certificate_status IS NULL OR certificate_status IN ('vorliegend', 'nicht_noetig'));
    `,
  },
  {
    // Regel der Art an der Krankmeldung, festgehalten beim Anlegen
    // (SICK_NOTE_RULE_SQL in absences/service.ts): Eine spaetere Aenderung der
    // Art ordnet abgeschlossene Krankmeldungen nicht mehr um (aus kurzen
    // wuerden sonst nachtraeglich ueberfaellige, aus rechtzeitig
    // eingereichten verspaetete). Laufende folgen ihr (followSickNoteRule).
    // Bestand: die heutige Regel seiner Art.
    name: '211_sick_note_rule_snapshot',
    sql: `
      ALTER TABLE sick_notes ADD COLUMN rule_requires_proof INTEGER;
      ALTER TABLE sick_notes ADD COLUMN rule_proof_from_day INTEGER;
      UPDATE sick_notes SET
        rule_requires_proof = (SELECT t.requires_proof FROM absence_requests r
                               JOIN absence_types t ON t.id = r.type_id WHERE r.id = sick_notes.absence_request_id),
        rule_proof_from_day = (SELECT t.proof_from_day FROM absence_requests r
                               JOIN absence_types t ON t.id = r.type_id WHERE r.id = sick_notes.absence_request_id);
    `,
  },
  {
    // Land und Region der Person beim Anlegen der Krankmeldung: Die Frist des
    // Nachweises rueckt ueber die Feiertage DIESER Region
    // (withSickNoteCertificate in absences/service.ts), ein spaeterer
    // Standortwechsel ordnet abgeschlossene Meldungen nicht um. Bestand ohne
    // Vermerk: der heutige Ort der Person.
    name: '212_sick_note_place_snapshot',
    sql: `
      ALTER TABLE sick_notes ADD COLUMN place_country TEXT;
      ALTER TABLE sick_notes ADD COLUMN place_region TEXT;
    `,
  },
  {
    // Bestand vor 212: Ort aus dem heutigen Standort der Person festhalten,
    // damit auch diese Meldungen ein spaeterer Standortwechsel nicht umordnet.
    // Ohne Standort (oder ohne Land oder Region am Standort) bleibt der
    // Vermerk leer: Dann gilt die Firmenvorgabe, die nur in den Einstellungen
    // steht.
    name: '213_sick_note_place_backfill',
    sql: `
      UPDATE sick_notes SET
        place_country = (SELECT l.country FROM absence_requests r
                         JOIN employees e ON e.id = r.employee_id
                         JOIN locations l ON l.id = e.location_id
                         WHERE r.id = sick_notes.absence_request_id),
        place_region = (SELECT l.bundesland FROM absence_requests r
                        JOIN employees e ON e.id = r.employee_id
                        JOIN locations l ON l.id = e.location_id
                        WHERE r.id = sick_notes.absence_request_id)
      WHERE place_country IS NULL
        AND EXISTS (SELECT 1 FROM absence_requests r
                    JOIN employees e ON e.id = r.employee_id
                    JOIN locations l ON l.id = e.location_id
                    WHERE r.id = sick_notes.absence_request_id
                      AND l.country IS NOT NULL AND l.bundesland IS NOT NULL);
    `,
  },
  {
    // Arbeitswoche der Person beim Anlegen der Krankmeldung: Ein Samstag oder
    // Sonntag ihrer Woche ist ein Arbeitstag des Betriebs und haelt die Frist
    // des Nachweises (withSickNoteCertificate); eine spaeter geaenderte Woche
    // ordnet abgeschlossene Meldungen nicht um. Bestand: die Woche, die die
    // Person beim Update hat; die beim Anlegen ist nicht mehr bekannt. Nur
    // Meldungen ohne festgehaltene Woche (beim Update alle), eine neue
    // Meldung traegt immer die Zahl der Tage.
    name: '214_sick_note_work_week',
    sql: `
      ALTER TABLE sick_notes ADD COLUMN work_weekdays TEXT;
      ALTER TABLE sick_notes ADD COLUMN work_days_per_week REAL;
      UPDATE sick_notes SET
        work_weekdays = (SELECT e.work_weekdays FROM absence_requests r
                         JOIN employees e ON e.id = r.employee_id
                         WHERE r.id = sick_notes.absence_request_id),
        work_days_per_week = (SELECT e.work_days_per_week FROM absence_requests r
                              JOIN employees e ON e.id = r.employee_id
                              WHERE r.id = sick_notes.absence_request_id)
      WHERE work_weekdays IS NULL AND work_days_per_week IS NULL;
    `,
  },
  {
    // Uebertrag des Resturlaubs (computeBalance): Vor dem ersten Jahr der
    // Urlaubskonten kennt oHRganize keine Antraege; ohne diese Grenze galt das
    // Vorjahr als ganz ungenutzt, und bis zum Verfallsstichtag genommene Tage
    // verrechneten sich mit einem Uebertrag, den es nie gab. Das erste Jahr
    // ist die Einstellung leaveAccountsFromYear, im Bestand das Jahr der
    // Inbetriebnahme (installation.created_at). Den tatsaechlichen Resturlaub
    // aus der Zeit davor, und jede andere Korrektur, traegt die HR je Person
    // und Jahr ein (leave_carryovers: Uebertrag aus dem Vorjahr in dieses Jahr,
    // vor dem Verfall; ersetzt den gerechneten Wert). Wer und wann steht im
    // Audit-Log, deshalb keine Kontospalte.
    name: '215_leave_carryovers',
    sql: `
      CREATE TABLE leave_carryovers (
        employee_id INTEGER NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
        year INTEGER NOT NULL,
        days REAL NOT NULL CHECK (days >= 0),
        updated_at TEXT NOT NULL DEFAULT (datetime('now')),
        PRIMARY KEY (employee_id, year)
      );
      INSERT OR IGNORE INTO app_settings (key, value)
        SELECT 'leaveAccountsFromYear', CAST(CAST(strftime('%Y', created_at, 'localtime') AS INTEGER) AS TEXT)
        FROM installation WHERE id = 1;
    `,
  },
];
