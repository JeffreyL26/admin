# oHRganize — Systemwissen

HR-Verwaltungssoftware für den deutschsprachigen Markt. Desktop-App (Electron) für
HR-Administrator:innen und Mitarbeitenden-Web-Portal (Self-Service) auf demselben
client-agnostischen Backend.

## Kundenbranch dronivo (gilt nur auf diesem Branch)

Auf ausdruecklichen Wunsch des Anbieters (21.10.2026) entsteht die Ausgabe
fuer den Kunden Dronivo als eigener Branch `dronivo`, abweichend von der
Regel "Kundenfunktionen als Feature, nie als Branch" weiter unten. Er bleibt
dauerhaft bestehen; main wird hineingemergt, nie umgekehrt. Version
`1.1.4-dronivo` (angezeigt als "Version de-1.1.4-dronivo"), Ausgabe
(Variante) `de-dronivo`. Was den Branch von main unterscheidet:

- **Ein Schalter, kein entfernter Code:** `PORTAL_ABSENCE_CAPTURE = false` in
  `packages/shared/src/dronivo.ts`. Mitarbeitende erfassen im Portal keine
  Abwesenheiten (Antrag, Rueckzug, Krankmeldung). Gesperrt an zwei Stellen:
  `createRequest` (absences/service.ts, der eine Punkt jeder Neuanlage) weist
  jede Anfrage einer `/api/me`-Route ab (`assertNoPortalCapture`, an der Route
  der Anfrage; die HR-Erfassung unter `/api/absences` bleibt offen), und der
  globale Hook in server.ts laesst unter `/api/me` nur die geprueften
  schreibenden Routen in `PORTAL_OPEN_WRITES` durch und weist jede andere ab
  (`portalWriteBlocked`, eine Freigabeliste: auch den Rueckzug, der
  createRequest nicht durchlaeuft, und jede neue Portalroute aus main, bis
  sie eingeordnet ist). Die Abwesenheitserfassung steht zusaetzlich in
  `PORTAL_ABSENCE_WRITES`, damit sie nicht in die offene Liste rutscht. Die
  Seiten unter `PORTAL_ABSENCE_PATHS` samt allem darunter fehlen in Navigation
  und Router (`portalPathOpen`), die Uebersicht zeigt die Kachel "Stammdaten
  aendern" statt des Urlaubskontos und keine Karte "Offene Antraege"; das
  Desktop-Dashboard schreibt an keinen Antrag "Aus dem Portal beantragt.".
  Release-Dateien tragen das Kennzeichen `de-1.1.4-dronivo` (`releaseLabel`
  in scripts/dronivo-guard.mjs): `oHRganize-Setup-de-1.1.4-dronivo.exe`,
  `ohrganize-server-de-1.1.4-dronivo.zip`. Jede abweichende
  Stelle nennt den Schalter; `git grep PORTAL_ABSENCE_CAPTURE` findet alle.
- **Eigene Ausgabe `de-dronivo` als Trennung von main:** Das Register auf
  diesem Branch kennt NUR `de-dronivo` (Edition `dronivo`, Label
  "Deutschland Dronivo"); `de-vollversion` laesst sich hier nicht bauen und
  `de-dronivo` auf main nicht. Damit greifen die Verwechslungssperren, die
  es auch auf main schon gibt: Update-Skripte vergleichen VARIANTE.txt mit
  env-Datei und /api/health, das Backend startet nicht mit fremder
  `OHRGANIZE_VARIANT`, die Desktop-App bricht an einem Server fremder
  Ausgabe ab, eine Lizenz gilt nur fuer ihre Edition. Lizenzen fuer Dronivo
  tragen `edition: dronivo` (conspectus leitet sie aus der Instanz ab).
  Windows (wortgleich auch fuer main vorbereitet, Branch
  `windows-ausgabe-env`; ein Merge von main bleibt dort konfliktfrei, bis auf
  die Zeile mit dem Archivnamen in der Hilfe von `update-server.ps1`, die hier
  `ohrganize-server-de-<version>.zip` nennt):
  `setup-server.ps1` prueft die Ausgabe des Archivs vor dem Anhalten des
  Dienstes und schreibt sie in die env-Datei (vorher fehlte sie dort);
  `update-server.ps1` vergleicht ohne env-Eintrag mit dem installierten
  VARIANTE.txt, traegt die Zeile nach, gleicht `OHRGANIZE_VARIANT` in der
  Dienstumgebung (NSSM) bei jedem Update ab und nimmt beides bei einem
  Fehlstart zurueck; beide vertragen Archive auf UNC-Pfaden.
- **Eingebauter Server der Desktop-App (seit 1.1.3-dronivo):**
  `CUSTOMER_SERVER` und `CUSTOMER_SERVER_KEY_PINS` in
  `packages/shared/src/dronivo.ts`, eingehaengt als `BUILT_IN_SERVER`
  (`packages/shared/src/builtInServer.ts`, auf main `null`). Die Regeln
  stehen auf main in `apps/desktop/src/desktopConfig.ts` (Test
  `desktopConfigTest.ts`): Ohne `OHRGANIZE_API_BASE` und config.json
  verbindet sich die App mit diesem Server (Pins nur fuer seine Herkunft,
  Quelle `build`) und startet nie das eingebettete Backend; vorher lief sie
  ohne Konfiguration still mit leerer Datenbank auf dem Rechner und meldete
  "E-Mail oder Passwort ist falsch". Variable und Datei gehen weiterhin
  vor, eine defekte config.json fuehrt zum eingebauten Server. Bei einem
  Merge von main bleibt die Zeile `BUILT_IN_SERVER` in builtInServer.ts
  (Konflikt: die des Branches behalten); check-dronivo prueft sie.
  Offen: nur ein Pin, kein Ersatzschluessel; verliert die VM den
  Caddy-Schluessel, braucht jeder Arbeitsplatz `OHRGANIZE_SERVER_KEY_PINS`
  oder ein neues Release.
- **Fuenftes Theme `dronivo` (Anzeige "DRONIVO"):** Farben der Website
  dronivo.de (Schiefer `#323f48`, Stahlblau `#435a6b`, Nebelblau `#9baebc`),
  Block `:root[data-theme='dronivo']` am Ende BEIDER tokens.css und Eintrag in
  `THEMES` beider theme.ts. Kein Schalter: Auf main gibt es das Theme nicht,
  ein Merge bringt es nicht dorthin. Aendert main die Token-Liste (neue
  Variable in den Themes), bekommt der Block sie mit.
- **Version:** Jede Version ist genau `<x.y.z>-dronivo` (`CUSTOMER_TAG`); einen
  Testkanal gibt es auf dem Branch nicht (`1.1.0-dronivo.beta.1` waere nach
  Semver neuer als das fertige Release und gaelte als stable).
  `MIN_CLIENT_VERSION`/`MIN_SERVER_VERSION` tragen die Kennung (nach Semver ist
  x.y.z neuer als x.y.z-dronivo, sonst sperrten sich App und Server aus) und
  liegen nicht unter denen von main. Kanal beta nur fuer alpha, beta und rc
  (`CHANNEL_PRE_PATTERN` in packages/shared/src/version.ts, JavaScript-Gegenstueck
  `CHANNEL_PRE` einmal in scripts/dronivo-guard.mjs, von release.mjs,
  release-server.mjs und check-dronivo.mjs importiert). In
  conspectus ist die Kundenkennung zusaetzlich eine eigene Release-Linie
  (`customerTagOf`, `--linie-wechseln`), die Ausgabe trennt aber schon.
- **Waechter (`scripts/dronivo-guard.mjs`, `scripts/check-dronivo.mjs`):**
  `release.mjs`, `release-server.mjs` und `apps/desktop/scripts/dist.mjs` bauen
  nur die eigene Ausgabe in der Form `<x.y.z>-dronivo`; die beiden
  Release-Skripte fuehren vor jedem Schritt mit Wirkung `check-dronivo` aus
  (`release.mjs` gegen die Zielversion), und `release-server.mjs` prueft auch
  das mitgepackte Portal auf die Ausgabe. `check-dronivo` laeuft ausserdem als
  `posttest` nach `npm test` und prueft: Register und Verdrahtung, Versionen
  aller package.json und des Lockfiles (auch dessen Workspace-Eintraege),
  Mindestversionen (Kennung, nicht ueber
  der Version, nicht unter main an der Merge-Basis, waehrend eines Merges
  nicht unter dem hereinkommenden Stand), CHANGELOG-Abschnitt,
  Schalter, globalen Hook, die Sperre in `createRequest`, dass jede
  schreibende `/api/me`-Route im Quelltext offen oder als
  Abwesenheitserfassung eingeordnet ist und keine offene Abwesenheiten direkt
  per SQL schreibt, JEDE Schalterstelle in Portal, Desktop, Windows-Skripten
  und Release-Skripten, jeden Portalpfad (als fester Text, gesperrt oder in
  `OPEN_PORTAL_PATHS`) und dass kein anderer Teil des Portals auf die
  gesperrten Seiten zeigt oder die Abwesenheitserfassung schreibend nutzt,
  dazu die Dateinamen der Release-Dateien (`releaseLabel` in dist.mjs,
  release.mjs, release-server.mjs) und dass Doku, README und
  setup-workstation.ps1 den Installer nicht mit Variante nennen (Schreibweise
  von main, die ein Merge zurueckbraechte).
  Zusaetzlich prueft src/test/smoke.ts im Lauf die drei gesperrten Routen,
  eine offene und die Einordnung aller registrierten schreibenden
  Portalrouten (auch aus Plugins mit Praefix; erfasst ueber
  `core/routeRegistry.ts`, nur im Quelltextbetrieb, gebuendelt entfaellt es).
- **Merge von main:** `git merge main` auf `dronivo`. Konflikte: Versionen in
  den package.json und im Lockfile bleiben `<x.y.z>-dronivo`; erzeugte
  Dateien `src/variants/de-vollversion.*` bleiben geloescht, danach
  `npm run variants:gen`; das Register bleibt bei `de-dronivo` allein (neue
  Module von main in dessen `modules` uebernehmen); Mindestversionen von main
  mit Kennung uebernehmen; an jeder Schalterstelle die Abfrage behalten. Eine
  neue Portalseite von main kommt in `OPEN_PORTAL_PATHS` (check-dronivo.mjs)
  oder, wenn sie Abwesenheiten erfasst, unter `PORTAL_ABSENCE_PATHS`; eine
  neue schreibende Portalroute nach Pruefung in `PORTAL_OPEN_WRITES`, sonst
  in `PORTAL_ABSENCE_WRITES` (bis dahin antwortet sie 403). Danach
  `npm test` (mit posttest) und `npx tsx apps/backend/src/modules/me/smoke.ts`;
  neue Texte, die einen Urlaubsantrag oder eine Krankmeldung im Portal
  versprechen, ueber den Schalter kuerzen. Ein Release baut `npm run release --
  --version <x.y.z>-dronivo --issues "#9"` auf diesem Branch (Variante ist
  die Vorgabe; `--issues` nennt die Kategorien des Release-Commits, bei
  neuen Funktionen dazu `#1`, bei Korrekturen `#2`).
- **Bestehende Installation der Ausgabe de-vollversion umstellen** (nur falls
  Dronivo vorher das Hauptprodukt hatte): siehe docs/betrieb-anbieter.md,
  Abschnitt "Kundenausgabe (Branch dronivo)".

## Unverhandelbare Prinzipien

Jede Änderung (von Menschen, Claude oder anderen LLMs) wird gegen diese drei
Regeln geprüft, bevor sie fertig ist. Sie stehen nicht zur Diskussion; wer
von einer abweichen will, fragt vorher den Anbieter.
`scripts/check-principles.mjs` (Teil von `npm test`) prüft, was sich
statisch prüfen lässt.

1. **Keine en- oder em-dashes (U+2013, U+2014) in neuem Text** (UI, Doku,
   Kommentare, Skriptausgaben, Commit-Texte). Bestehende Stellen bleiben und
   werden nicht aufgeräumt. Erzwungen von `scripts/check-dashes.mjs`, das nur
   NEU hinzugekommene Zeilen prüft: der Git-Hook `.githooks/pre-commit`
   (`--staged`; `npm install` aktiviert ihn über `core.hooksPath`) und
   `npm test` (`--base HEAD`). Vor jedem Commit von Hand:
   `node scripts/check-dashes.mjs --base HEAD`. Kein Kommentar-Opt-out;
   erlaubte Ausnahmen (Leerwert, Datumsspanne, Auswahlfeld-Klammer) stehen im
   Kopf des Skripts. Statt des Strichs: Doppelpunkt, Komma, Klammer oder zwei
   Sätze.
2. **Die Portal-Adresse ist immer `<kunde>.ohrganize.com`**, egal ob der
   Server beim Anbieter oder beim Kunden steht. Alles andere (eigene Domain)
   muss der Kunde ausdrücklich anfordern und ist ein Umbau extra für ihn;
   Produkt, Skripte, Doku und Beispiele werden mit der Subdomain entworfen,
   nie mit einer anderen. Beispieldomain in Doku und Konfiguration ist
   `musterfirma.ohrganize.com`, nie `portal.firma.de`.
   `setup-server.ps1` lehnt andere Domains ohne `-EigeneDomain` ab
   (docs/kunden-subdomain.md).
3. **Die Daten sind synchron.** Legt jemand auf Gerät A etwas an
   (Mitarbeiter, Antrag, Rolle, Abteilung), sieht es ein anderer auf Gerät B
   ohne Neustart der Software: nach Neuladen oder einem Menüwechsel hin und
   zurück, im Hintergrund wirkt er wie Neuladen. Dafür stehen im QueryClient
   beider Clients (`renderer/src/App.tsx`, `web/src/App.tsx`)
   `refetchOnWindowFocus`, `refetchOnReconnect` und `staleTime` 500 ms;
   die Begründung steht im Kommentar dort. Kein Dauer-Polling als Ersatz.
   „Fokus“ heißt auch Rückkehr per Alt+Tab: React Query hört nur auf
   `visibilitychange`, deshalb löst `RefetchOnWindowFocus` (beide App.tsx)
   beim Fensterfokus dasselbe aus. Das gilt auch für die eigenen Rechte: Der
   Auth-Kontext der Desktop-App gleicht Konto, Rechte und Lizenz über die
   Query `AUTH_ME_KEY` (`/api/auth/me`) ab, bei Fokus, Neuverbindung und
   Menüwechsel (AppShell); eine geänderte eigene Rolle wirkt ohne Neustart.
   **Eine Abfrage mit eigenem `staleTime` oder abgeschaltetem Neuladen ist
   eine Ausnahme** und braucht direkt darüber einen Kommentar
   `// sync-ausnahme: <Grund>`; sonst scheitert `npm test`. Zulässig nur
   für Daten, die kein anderer Arbeitsplatz ändern kann (Variante des Builds,
   unveränderliche Bildinhalte je Datei-ID, signierte Links, Feldlisten der
   Backend-Version). Auswahllisten, Konfiguration und Zuständigkeiten
   gehören nicht dazu. Zwischengespeichertes im Backend (Prozess, Modul)
   gilt dasselbe: nie über den Moment hinaus, in dem ein anderer Client es
   ändern kann.

## Architektur

```
apps/backend    Fastify 5 + better-sqlite3, REST-API, eingebettet ODER standalone
apps/renderer   React 18 + Vite, lädt im Prod-Betrieb über file:// (daher HashRouter)
apps/desktop    Electron: Main-Prozess startet das Backend-Bundle in-process
apps/web        Mitarbeitenden-Portal: React 18 + Vite, BrowserRouter, Port 5174
                (Details + Deploy unter <kunde>.ohrganize.com: docs/web-portal.md)
packages/shared Gemeinsame TS-Typen/Konstanten (kein Laufzeit-Code mit Abhängigkeiten)
packages/fonts  Schriftdateien der Clients (Creato Display: 14 WOFF2 + @font-face-CSS), kein Code
```

- **Backend ist die einzige Sicherheitsgrenze.** Jede Route läuft durch den
  globalen JWT-Hook in `server.ts`; öffentlich ist nur, was explizit
  `config: { public: true }` setzt (Login, signierte Downloads, Health).
  Rollenmodell im selben Hook: `users.role` `mitarbeiter` (Portal-Konten,
  via `users.employee_id` mit dem Personalprofil verknüpft) erreicht nur
  `/api/auth/*` und `/api/me/*`, alles andere verlangt `admin` (403 sonst).
  Self-Service-Routen liefern strikt eigene Daten (`modules/me/`).
- **Abgestufte Admin-Rechte (zweite Stufe im selben Hook).** `users.role`
  entscheidet, WELCHER Client offensteht; die **Admin-Rolle**
  (`users.admin_role_id` → `admin_roles` + `admin_role_permissions`,
  Migrationseintrag `002_admin_roles` — **keine eigene Datei**, sondern ein
  benannter Eintrag im Array in `db/migrations/000_core.ts`) entscheidet, WAS
  ein Admin darin darf: je Bereich
  (personal, abwesenheit, leistung, verguetung, recruiting, kommunikation,
  verwaltung, einstellungen, benutzer) `kein` / `lesen` / `bearbeiten`.
  Durchgesetzt in `core/permissions.ts`, aufgerufen aus dem globalen Hook —
  GET/HEAD verlangt `lesen`, alles andere `bearbeiten`.
  **Wichtig:** Die Zuordnung Route → Bereich steht dort in `ROUTE_AREAS`. Eine
  Route ohne Eintrag ist gesperrt (fail closed) — neue Module tragen ihren
  Präfix dort ein, sonst antworten sie mit 403.
  `admin_role_id = NULL` heißt **Vollzugriff**, nicht „keine Rechte“: So bleiben
  bestehende Installationen nach dem Update benutzbar und neue Konten sperren
  sich nicht selbst aus. Prüft ein Handler ein Bereichsrecht selbst, dann über
  `mayArea(req, bereich, stufe)` (`core/permissions.ts`): Es verlangt
  zusätzlich `users.role = 'admin'`, denn Portal-Konten haben ebenfalls
  `admin_role_id = NULL`. Selbstschutz in `modules/admin/userRoutes.ts`: niemand
  ändert die eigene Zuweisung, hebt in der eigenen Rolle Rechte an oder entzieht
  sich die Benutzerverwaltung; das letzte Konto mit `benutzer: bearbeiten` bleibt
  erhalten, und eine Rolle mit Mitgliedern ist nicht löschbar (sonst hätten
  deren Konten schlagartig Vollzugriff). Rang und Aussteller der Zugangsdaten
  (wer mehr Rechte bekommt, braucht ein Passwort von jemandem, der sie hatte):
  `core/accountRights.ts`, Einzelheiten unter „Rang eines Kontos“ bei Führung.
- **Rechtebereich `leitung` ist ein Recht je Person (Chief-HR)** (Migrationen
  `011_admin_roles_leitung`, `115_employee_executive`): Personen mit
  `employees.executive = 1` (Leitungsebene, C-Level) sehen Konten ohne
  `leitung: lesen` nur mit Verzeichnisdaten; Lesen ihrer Stammdaten,
  Verträge, Dokumente und Vergütung verlangt zusätzlich zum Fachbereich
  `leitung: lesen`, Schreiben `leitung: bearbeiten`. Kein Eintrag in
  `ROUTE_AREAS`: Das Gate `core/executiveGate.ts` ruft jede Route mit
  Personenbezug in Personal und Vergütung selbst (`assertExecutiveAccess`
  am Datensatz, `executiveFilterSql` in Listen, `projectDirectory` für die
  Personalakte, die ohne das Recht gekürzt mit `restricted: true` kommt
  statt mit 403). Die Suche durchsucht Leitungspersonen ohne das Recht nur
  in Verzeichnisfeldern, sonst verriete ein IBAN-Treffer die Person; aus
  demselben Grund sortieren sie nach Feldern außerhalb des Verzeichnisses
  wie ein leerer Wert (`SORT_COLUMNS.field` in `employeeRoutes.ts`).
  Dateien an Leitungspersonen (Vertrag, Dokument, Bescheinigung, Rechnung)
  signiert `assertMayReadFile` nur mit dem Recht; ein Lohnlauf mit
  Leitungsperson gibt Prüfbericht, DATEV- und CSV-Export nur mit dem Recht
  heraus (403 statt stillem Auslassen), seine Positionen sind ohne es
  maskiert. Das Kennzeichen setzt und entfernt nur `leitung: bearbeiten`
  (Selbstschutz). Verzeichnis, Organigramm, `fields=lite`,
  `/api/lookup/employees` und Abwesenheiten bleiben für alle; bewusst offen
  sind auch Leistung, Krankmeldungen und "Mein Team" (Kunde nannte nur
  Stammdaten, Verträge, Dokumente, Vergütung). Eine neue Route mit
  Personenbezug in diesen Modulen ruft das Gate.
- **Rechtebereich `schwerbehinderung` ist ein Feldrecht** (Migrationen
  `010_admin_roles_schwerbehinderung`, `114_employee_disability`): Grad,
  Gleichstellung, Ausweis und Notiz in der Personalakte sind Gesundheitsdaten
  (Art. 9 DSGVO). Kein Eintrag in `ROUTE_AREAS`; `modules/employees/disability.ts`
  entfernt die Felder aus jeder Antwort der Personal-Routen ohne
  `schwerbehinderung: lesen` (`stripDisability`) und weist das Ändern eines
  Wertes ohne `bearbeiten` mit 403 ab (`assertDisabilityWrite`; leere und
  unveränderte Werte gehen durch, damit Formulare ohne das Recht speichern).
  Der Saldo benennt den Zusatzurlaub (§ 208 SGB IX) nur mit dem Recht, sonst
  steckt er im vertraglichen Teil (`maskDisabilityEntitlement`); das Portal
  bekommt die Felder nie. Eine neue Route, die Personalzeilen ausliefert,
  ruft `stripDisability`. In `/api/lookup` (`ANY_AREA_ROUTES`) zählt der
  Bereich nicht als Fachbereich.
- **Zwei getrennte Rollenbegriffe — nicht verwechseln.** `users.role` ist der
  **Systemzugang** und bleibt zweiwertig (`admin`/`mitarbeiter`); wer daran dreht,
  sperrt Konten aus. Die **Admin-Rolle** oben regelt Rechte innerhalb der
  Administration. Davon wiederum unabhängig sind **Fachrollen** (Tabellen `roles` +
  `employee_roles`, Migration `102_employee_roles`): frei anleg- und zuweisbar,
  verwaltet unter `/verwaltung/rollen`. Sie steuern ausschließlich, wer welche
  Abwesenheitsart beantragen darf. Beim ersten Start erzeugt die Migration je
  Beschäftigungsart (`employees.employee_type`) eine gleichnamige Fachrolle und
  weist sie zu; danach driften beide bewusst auseinander — `employee_type` mit
  seinen Pflichtfeld-Regeln bleibt unangetastet.
- **Antragsberechtigung** je Abwesenheitsart: Rollen-Allowlist
  (`absence_type_roles`, **leer ⇒ alle dürfen**) plus Personen-Ausnahmen
  (`absence_type_employee_rules`, `allow`/`deny`), die die Rollenregel schlagen.
  Durchgesetzt wird sie in `absences/service.ts#assertTypeAllowed`, aufgerufen in
  **`createRequest`** — dem einzigen Punkt, durch den alle vier Erfassungswege
  laufen. Eine Prüfung in den Routen würde die HR-Erfassung auslassen.
  Kategorie `krankheit` ist ausgenommen: Krankmeldungen finden ihre Art über den
  festen Namen, eine Sperre dort legte die gesamte Erfassung lahm.
  Lesefilter (`GET /api/me/leave-types`) nutzt `allowedTypeIdsFor` — Lese- und
  Schreibseite müssen sich decken, sonst bietet das Portal Arten an, die der POST
  ablehnt.
- **Arbeitswoche und Urlaubsanspruch nach BUrlG** (Migrationen
  `113_work_schedule`, `206_absence_days_manual`). Die Arbeitswoche einer
  Person steht in `employees.work_weekdays` ("1,2,4", Mo = 1; feste Tage) und
  `work_days_per_week` (ohne feste Tage: flexibel); Regeln DOM-frei in
  `packages/shared/src/workSchedule.ts`. Sie reist mit dem Ort: `EmployeeRegion`
  trägt `schedule`, `REGION_SELECT_SQL` lädt die Spalten mit, und jede
  Sammelabfrage baut den Ort über `placeFromRow` (sonst zählte sie still Mo
  bis Fr). `countAbsenceDays` zählt nur Tage der Arbeitswoche; bei
  flexibler Woche liefert sie den Vorschlag `flexibleDays`, und ein Antrag
  darf die tatsächlichen Arbeitstage von Hand tragen (`days_override` in
  HR-Erfassung und Portal, gespeichert als `days_counted` mit
  `days_manual = 1`; nur bei flexibler Woche, höchstens die Werktage Mo bis
  Fr; `recountRequestsOverlapping` lässt solche Anträge stehen, Saldo und
  Saldoprüfung lesen sie über `requestDaysIn`). Der Saldo liest für JEDEN
  Antrag die gespeicherte Zahl `days_counted` und teilt sie für Ausschnitte
  (Jahreswechsel, bis heute) anteilig auf (`shareOf` in
  `absences/service.ts`: die Teile ergeben zusammen genau die Zahl, auch der
  flexible Vorschlag rundet nur einmal für den ganzen Zeitraum). Eine neue
  Arbeitswoche, ein anderer Standort oder eine andere Region zählen nur noch
  nicht begonnene Anträge neu (`recountUpcomingRequests`, aufgerufen aus
  Personal-PATCH, Sammeländerung, Standort und Firmenvorgabe), vergangene
  bleiben, wie sie gezählt wurden; eine neue Stelle, die Woche oder Ort einer
  Person ändert, ruft es in ihrer Transaktion (statisch geprüft von
  `src/test/placeChangeCheck.ts`, Zählspalten `COUNTING_EMPLOYEE_COLUMNS`).
  Tage von Hand bleiben dabei nur bei flexibler Woche stehen, bei festen
  Tagen wird gezählt und `days_manual` fällt weg. Ändert ein Update die
  Feiertagsregeln, zählt der Start des Moduls die kommenden Anträge neu
  (`recountAfterHolidayRuleChange`, Fingerabdruck in `_holiday_rules_state`,
  Migration `208_holiday_rules_state`, Protokoll ohne Konto). **Anspruch je
  Vertragsversion:** Arbeitswoche (`contracts.work_weekdays`/
  `work_days_per_week`, Migration `118_contract_work_schedule`) und
  Jahresurlaub stehen an der Version; der Saldo rechnet jedes Jahr je
  Zeitabschnitt mit den Werten der jeweils geltenden Version
  (`entitlementPeriods` in `absences/service.ts`, gewichtet in
  `leaveEntitlementForPeriods`: Anteil am Jahr in Monaten, ein Wechsel zum
  Monatsersten ergibt genau 9/12 und 3/12), damit ein Wechsel in Teilzeit
  frühere Jahre und den Übertrag nicht ändert. Was eine Version offen lässt
  und was keine Version abdeckt, rechnet mit den Werten der Personalakte;
  bevor sich Beschäftigungsart, Jahresurlaub oder Arbeitswoche der Akte
  ändern, hält `freezeEntitlementInputs` (`absences/service.ts`) die
  bisherigen Werte fest: Jahresurlaub und Arbeitswoche in den leeren Feldern
  ABGELAUFENER Versionen, nicht die Art (sie ist die Historie der
  Beschäftigungsart und wäre hier nur geschätzt; Art und Stunden bekommt
  eine Version nur beim Ablösen, siehe unten; vermerkt in
  `contracts.entitlement_frozen`, Migration
  `120_contract_entitlement_frozen`, der Tab Vertrag nennt sie,
  `entitlementFrozenNote`) und für jeden vergangenen Zeitraum ohne Version
  (vor der ersten, dazwischen, nach der letzten) in `contract_gap_values`
  (Migration `119_contract_gap_values`, geladen über `CONTRACT_PERIODS_SQL`;
  Versionen gehen vor; schließt ein Zeitraum an eine Zeile mit denselben
  Werten an, wächst diese). Die heute geltende Version bleibt frei, sie
  korrigiert syncCurrentContract für ihren ganzen Zeitraum (die Woche als
  Paar aus der Akte; Personal-PATCH und Sammeländerung übernehmen vorher,
  nach Existenz-, Rechte- und Standprüfung, eine heute begonnene Version,
  `mirrorDueContracts`, damit die Korrektur die Version trifft, die die Akte
  zeigt; ein Formular von davor bekommt nur 409, wenn es einen von der
  Übernahme geänderten Wert mit einem anderen überschriebe, verglichen nach
  `settleWorkSchedule`, und die Meldung nennt die Version samt diesen
  Feldern statt „jemand anderem“, `versionMirroredSince`,
  `contractMirroredFields`; der Stand ist nur sekundengenau, offener Punkt
  PERF-3). Verschiebt der PATCH einer
  Version ihren Beginn, wandert das Ende der Vorversion nur mit, wenn sie
  direkt anschloss (eine Lücke bleibt, gekürzt wird nur bei
  Überschneidung). Gilt eine angrenzende abgelaufene Version dadurch
  wieder, spiegelt die Akte sie bis zum neuen Beginn; passt sie nicht zu den
  heutigen Stammdaten, lehnt der PATCH ab (409, nichts geändert). Eine nur
  aus der Art abgeleitete Woche (Vermerk `work_week_default`) geht dabei
  als „nicht hinterlegt“ zurück. Danach werden festgehaltene Urlaubstage
  und Woche gleich der Akte wieder leer (`unfreezeReopenedContract`, Audit
  `reopened`); Art und Stunden behalten Wert und Vermerk. Eine Korrektur
  (Vertrags-PATCH für wirklich geänderte Felder, syncCurrentContract)
  entfernt den Vermerk der Felder, die sie setzt, und protokolliert das als
  `entitlement_frozen` von alt nach neu. Damit die Akte sie
  vollständig zurückbekommt, erhält eine Version beim Ablösen (POST einer
  neuen) ihre offene Art und Wochenstunden aus der Akte, die in diesem
  Moment genau sie spiegelt (`fillClosedVersion`, Audit `closed_filled`,
  vermerkt wie die festgehaltenen Felder);
  fehlen sie bei einer früher abgelösten Version, lehnt das Verschieben mit
  409 ab, statt Art oder Stunden der verschobenen Version stehen zu lassen. Sonst änderte
  ein Wechsel in Teilzeit rückwirkend den Anspruch. Jede Schreibstelle dieser
  Spalten der Akte ruft es in ihrer Transaktion vor der Ausführung des UPDATE
  und nennt das Ergebnis im Audit (`frozen`); statisch geprüft von
  `src/test/placeChangeCheck.ts` (`ENTITLEMENT_EMPLOYEE_COLUMNS`, samt
  Reihenfolge). Ohne Versionen gelten die Werte der Akte für alle Jahre (so
  sagt es der Hinweis).
  Mit
  mehreren Abschnitten trägt `entitlement_detail.periods` den Beitrag je
  Abschnitt (Hinweis `entitlementPeriodNote` im Abwesenheit-Tab; benachbarte
  Abschnitte mit gleicher Woche und gleichem Urlaub zählen als einer, den
  Rundungsrest zur Summe trägt der größte Beitrag; ohne Recht
  `schwerbehinderung` bleiben die Abschnitte für JEDE Person, aber ohne
  Urlaubstage, `maskDisabilityEntitlement`: Ihre Beiträge enthalten den
  Zusatzurlaub ungenannt wie die Summe, und ein Unterschied nur bei
  Zusatzurlaub verriete den Grad; errechenbar bleibt er aus Summe und
  Vertragsdaten, bewusste Grenze in docs/entscheidungen.md). Kommt beim PATCH nur die Zahl der
  Arbeitstage und passt sie nicht zu den festen Tagen, fallen diese weg
  (`settleWorkSchedule` mit Bestand), in Akte und Version gleich. Die
  Arbeitswoche einer Version wird wie Stunden und Urlaub gespiegelt (und
  zählt kommende Anträge neu); eine neue Version ohne Arbeitswoche oder
  Urlaub im Rumpf übernimmt die der Akte. Vertragsdialog und Stammdaten
  erklären das mit Hinweistexten (Stammdaten je nachdem, ob heute eine
  Version gilt: `contractNoteFor` in `shared/employees.ts`, Test
  `src/test/masterDataTest.ts`). Der Anspruch kommt allein
  aus `leaveEntitlementFor` (`packages/shared/src/leaveEntitlement.ts`, Test
  `src/test/leaveEntitlementTest.ts`): Mindesturlaub 4 × Arbeitstage je Woche
  (§ 3 BUrlG), voll nach erfüllter Wartezeit, Zwölftel nur in den Fällen von
  § 5 Abs. 1 mit Aufrundung ab einem halben Tag; vertraglicher Mehrurlaub
  (`annual_leave_days` über dem Minimum) wird bei unterjährigem Ein- oder
  Austritt immer gezwölftelt. Ohne bekannte Arbeitswoche (Teilzeit ohne
  Angabe) gibt es keinen gesetzlichen Teil, und alles rechnet wie früher;
  Vollzeit und Ausbildung gelten ohne Angabe als fünf Tage, freie Mitarbeit
  hat keinen Anspruch. Der Saldo liefert die Aufteilung als
  `entitlement_detail`; Salden tragen seither zwei Nachkommastellen.
- **Übertrag: Urlaubskonten ab einem Jahr, Wert von Hand, Verfall in der
  Saldoprüfung** (Migration `215_leave_carryovers`). Die Kette in
  `computeBalance` beginnt im spätesten von Eintrittsjahr, fünf Jahren
  zurück und `leaveAccountsFromYear()` (Einstellung, von 215 auf das Jahr
  der Inbetriebnahme gesetzt, ohne Eintrag dasselbe): Davor kennt oHRganize
  keine Anträge, ein gerechneter Übertrag ins erste Jahr wäre der volle
  Anspruch als „nicht genommen“. Einen Übertrag dorthinein gibt es nur von
  Hand (`leave_carryovers`, `PUT`/`DELETE
  /api/absences/carryovers/:employeeId/:year`, Bereich `abwesenheit`,
  Audit `leave_carryover`); er ersetzt in jedem Jahr den gerechneten Wert
  (`carryover_computed` zeigt ihn weiter) und verfällt wie dieser zum
  Stichtag, soweit bis dahin nicht genommen. Sammelabfragen laden
  `accountsFrom` und die Werte von Hand einmal und reichen sie im
  `BalanceContext` durch. `carryover_expiring` ist der Teil, der zum
  Stichtag verfällt, wenn bis dahin nichts weiter genommen oder beantragt
  wird. Ins Folgejahr trägt der Rest den Übertrag nur so weit, wie
  genehmigte Tage bis zum Stichtag ihn nutzen (`lasting`).
  `assertBalanceCovers` rechnet den Saldo mit dem Antrag als genehmigter
  Zeile (auch seine Wirkung auf den Übertrag) und lehnt ab (409 mit
  `usable_after_deadline`), wenn der Rest ohne den verfallenden Teil dadurch
  unter null fällt und kleiner wird. Den eigenen Übertrag setzt nie das
  eigene Konto (`assertNotOwnEmployee`, 403), vor dem ersten Jahr der Konten
  keiner (400); die Saldenübersicht liefert dafür `accounts_from`. Die Rechnung hinter dem Rest
  steht EINMAL als `balanceCalculation` (shared/absences.ts) und erscheint
  nur im Tooltip am Rest (Saldenübersicht, Personalakte, Portal).
- **Home Office ist ein Arbeitsort, keine Abwesenheit** (Migration
  `207_home_office`, `packages/shared/src/homeOffice.ts`): Muster je Person
  in `employees.home_office_weekdays` (Personalakte), abweichende Tage in
  `home_office_exceptions` ('buero' an einem Muster-Tag, 'homeoffice'
  zusätzlich). Der Saldo bleibt unberührt. Gesetzt über
  `POST /api/absences/home-office` (Bereich `abwesenheit`; gleicht der Tag
  wieder dem Muster, fällt die Ausnahme weg), geliefert in beiden Kalendern
  (`home_office_weekdays`, `home_office`); das Portal zeigt die Markierung
  nur lesend und bekommt die Arbeitswoche der anderen nicht. Die
  Abwesenheitsart "Home Office" bleibt für Einzelfälle ohne Muster.
- **Zusatz zum Status bei langer Abwesenheit** (`longAbsenceFor` in
  `packages/shared/src/absences.ts`, Test `src/test/longAbsenceTest.ts`):
  kein eigener Status, sondern aus den Abwesenheiten abgeleitet. Eine
  genehmigte Sonderabwesenheit (Kategorie `sonder`) einer Art mit „im Status
  zeigen“ (`absence_types.long_absence_hint`, Migration
  `209_absence_type_long_absence`, Haken in der Arten-Verwaltung, andere
  Kategorien speichern immer 0; ab Werk und beim Anlegen ohne Angabe alle
  außer Home Office, das ein Arbeitsort ist, auch unter den üblichen anderen
  Namen wie Mobiles Arbeiten (`looksLikeHomeOffice` in shared, getestet; der
  Arten-Dialog setzt den Haken beim Anlegen danach vor, Migration 209 nutzt
  eine eingefrorene Kopie `HOME_OFFICE_NAME_209`):
  die Arten sind nur am änderbaren Namen erkennbar, deshalb die Wahl an der
  Art), die heute
  andauert und mindestens sechs Wochen dauert; aneinandergereihte Anträge
  derselben Art (Beginn spätestens am Tag nach dem Ende) zählen als ein
  Zeitraum, weil eine Verlängerung ein neuer Antrag ist. Sonst eine eigene
  AU-Kette, die heute andauert und seit mehr als 42 Kalendertagen läuft
  (`sickChainSpans` und `sickPayDaysUsed`, dieselbe Zählung wie
  `sick_pay_exceeded` der Krankmeldungen, geladen über dieselbe Abfrage
  in `sickChainNotesFor` und `sickChainNotesOfSickOn`; Kind krank nie). Geliefert als `long_absence` von
  `GET /api/employees` (nicht `fields=lite`, gerechnet nur für die aktiven
  Treffer), `GET /api/employees/:id` und der Gehaltsübersicht, nur mit
  `abwesenheit: lesen` (`longAbsencesToday` in `absences/service.ts`, zwei
  Abfragen für alle; dahinter stehen Krankmeldungen), sonst null; das Portal
  bekommt ihn nie. Die Personalliste zeigt ihn in der Spalte Status, ohne sie
  beim Namen; alle drei Seiten über `components/LongAbsenceBadge.tsx`.
- **AU-Nachweis nach der Regel der Art** (Migration
  `210_sick_note_certificate_rule`): Eine Art der Kategorie `krankheit` mit
  `requires_proof` trägt `proof_from_day` (Nachweis ab diesem Krankheitstag,
  ab Werk und ohne Angabe `DEFAULT_PROOF_FROM_DAY` = 4 nach § 5 EFZG; andere
  Kategorien speichern null). Erforderlich ist der Nachweis, wenn die
  AU-Kette mindestens so viele Kalendertage umfasst; die Frist ist dieser
  Tag der Kette, frühestens der Beginn der Bescheinigung, und fällt sie auf
  einen Tag, an dem im Betrieb nicht gearbeitet wird (Wochenende, Feiertag
  der Region, Betriebsruhe), der Arbeitstag danach (`sickNoteCertificateDue`
  in shared mit `isOff`, gebaut in `withSickNoteCertificate`). Gemeint ist
  der Arbeitstag im Betrieb, nicht der persönliche: Freie Wochentage einer
  Teilzeitkraft verschieben die Frist bewusst nicht, ein Samstag oder
  Sonntag ihrer Arbeitswoche gilt als Arbeitstag (`worksWeekendDay` in
  shared; ohne feste Tage der Samstag ab mehr als fünf Tagen je Woche, der
  Sonntag ab mehr als sechs). **Regel und Ort trägt die
  Meldung** (`sick_notes.rule_requires_proof`/`rule_proof_from_day`,
  Migration `211_sick_note_rule_snapshot`, beim Anlegen aus der Art
  übernommen, gelesen über `SICK_NOTE_RULE_SQL`; Land und Region der Person
  in `place_country`/`place_region`, Migration
  `212_sick_note_place_snapshot`, `sickNotePlaceOf`; Bestand aus dem
  Standort, `213_sick_note_place_backfill`, ohne Standort der heutige Ort;
  die Arbeitswoche in `work_weekdays`/`work_days_per_week`, Migration
  `214_sick_note_work_week`, Bestand die beim Update): Eine spätere Änderung der Art gilt nur für Meldungen, die heute noch
  laufen (`followSickNoteRule` im PUT der Art, Audit
  `sick_notes_following_rule`; eine Meldung, die durch ein späteres Ende
  wieder läuft, übernimmt sie in `changeSickNoteEnd`, Audit
  `end_changed.rule`), sonst schriebe sie abgeschlossene Fälle um; ein
  Standortwechsel oder eine neue Arbeitswoche verschiebt keine alte Frist,
  auch nicht die einer laufenden Meldung (bewusste Grenze in
  docs/entscheidungen.md). Eine Folgebescheinigung (`follow_up_of_id`) muss
  zu derselben Person und derselben Art (Kind krank oder nicht) gehören und
  darf nicht storniert sein (400). Ohne Datei vermerkt die HR
  `sick_notes.certificate_status` (`vorliegend` für eine eAU, oder
  `nicht_noetig`); ein Eingangsdatum verlangt Datei oder `vorliegend`. Frist,
  Pflicht und Stand (`certificate_state`) rechnet allein
  `withSickNoteCertificate` (`absences/service.ts`, über
  `sickNoteCertificate` in shared) für HR-Liste, Portal, Dashboard und die
  Liste fehlender Nachweise; die gespeicherte Spalte
  `certificate_due_date` ist nur noch der erste Wert beim Anlegen.
- **Vier-Augen-Prinzip:** `approve` und `reject` in `absences/routes.ts` weisen
  den eigenen Antrag mit 403 ab (Vergleich `req.user.employee_id` gegen
  `absence_requests.employee_id`). `cancel` bleibt erlaubt (Rückzug, kein
  Entscheid), ebenso die Auto-Genehmigung bei `requires_approval = 0` — die
  genehmigt technisch immer „selbst". Die HR-Erfassung kennt zusaetzlich
  `approve: true` (nachtraegliche Erfassung: vergessener Antrag, Person ohne
  Portalzugang) und genehmigt dann sofort; geprueft in `createRequest`, die
  eigene Abwesenheit wird auch dort mit 403 abgewiesen (gemeinsamer Helfer
  `assertNotOwnEmployee`, auch von `assertNotOwnRequest` genutzt). Beide
  Listen liefern `created_by_name`/`created_by_proxy` (`CREATED_BY_PROXY_SQL`:
  anlegendes Konto gehoert nicht der betroffenen Person), damit Portal und
  Desktop zeigen, dass die HR stellvertretend erfasst hat; ein Admin, der im
  Portal fuer sich selbst beantragt, zaehlt nicht als stellvertretend. **Achtung Einzelbetrieb:** Eine
  Frischinstallation hat nur `admin@ohrganize.de`; dessen eigener Antrag ist dann
  von niemandem entscheidbar. Ein zweites Admin-Konto ist Voraussetzung.
- **Stammdaten ändern Mitarbeitende nie selbst** (Migration
  `106_employee_change_requests`). Das Portal stellt einen **Änderungsantrag**
  (`POST /api/me/change-requests`), die Personalabteilung entscheidet
  (`POST /api/employees/change-requests/:id/decide`) — erst dann schreibt der
  Server in `employees`. Die Personalakte ist Grundlage für Abrechnung und
  Meldungen; eine zweite Person und eine Spur sind Teil des Vorgangs.
  **Die Feld-Allowlist `EMPLOYEE_SELF_EDITABLE_FIELDS`
  (`packages/shared/src/employees.ts`) ist die einzige Quelle:** Aus ihr
  entstehen die Prüfung im Backend, die SET-Klausel des UPDATE, das Formular
  im Portal und die Gegenüberstellung in der Personalabteilung. Die Feldnamen
  landen im SQL — eine zweite Liste wäre eine Einladung zum Auseinanderlaufen,
  und ein Feld, das dort nicht steht, ist weder beantragbar noch schreibbar.
  Beantragbar sind Privatanschrift, private Erreichbarkeit, Krankenkasse samt
  Krankenversicherungsnummer (`health_insurance_number`, Migration 124,
  Prüfziffer `isValidKvnr` in shared/datev.ts, dieselbe Regel in der
  Personalakte) und Bankverbindung; bewusst NICHT Name, Geburtsdatum, dienstliche Kontaktdaten,
  Steuermerkmale und alles zur Beschäftigung. Die **Bankverbindung ist
  vertraulich** (`confidential`): Das Portal bekommt Werte nur gekürzt
  (`maskConfidential`) und sieht den aktuellen Stand gar nicht — sie steht
  weiterhin nicht in `GET /api/me/profile`. Es gibt **höchstens einen offenen
  Antrag je Person** (409) — zugleich die einzige Bremse gegen das Fluten der
  HR-Warteschlange, denn das Backend hat kein Rate-Limiting. Vier-Augen wie
  bei Abwesenheiten und Gehalt: Wer den Antrag gestellt hat ODER wessen
  eigenes Profil betroffen ist, genehmigt ihn nicht (400); Ablehnen bleibt
  erlaubt und verlangt eine Begründung, die im Portal erscheint. Die
  gemeinsame Logik beider Seiten steht in
  `modules/employees/changeRequestService.ts` (Vorbild:
  `absences/service.ts`). Benachrichtigt wird niemand: HR sieht offene
  Anträge im Dashboard (Bereich Personal, Widget Stammdaten-Anträge) und unter Personal → Änderungsanträge.
- **Stammdaten zu Herkunft, Abschluss und Fristen** (Migration
  `112_employee_master_data`): Staatsangehörigkeit als ISO-2
  (`packages/shared/src/nationality.ts`, Namen über `Intl.DisplayNames`,
  keine zweite Länderliste), weitere Staatsangehörigkeiten in
  `further_nationalities` ("TR,US", Migration
  `121_employee_further_nationalities`, höchstens
  `MAX_FURTHER_NATIONALITIES`; `settleNationalities` ordnet sie in Backend
  und Formular gleich: ohne Doppel, ohne die erste, nach Ländercode
  sortiert, ohne erste rückt die erste weitere nach; das Formular setzt beim
  Wechsel der ersten nur diese, weil der Select jeden Tastaturschritt meldet),
  Aufenthaltstitel nur, wenn keine davon aus EU, EWR oder Schweiz ist
  (`needsResidencePermit` mit allen; geleert wird ein gespeicherter Titel in
  Formular und Backend nach derselben Regel `hasFreeMovement`: sobald eine
  aus EU, EWR oder Schweiz dabei ist; ohne erfasste Staatsangehörigkeit
  bleibt er, und das Formular zeigt ihn dann, wenn einer eingetragen ist;
  die Regeln stehen DOM-frei als `residencePermitFields` (Formular und
  Backend) und `residencePermitShown` (Formular) in shared, Test
  `src/test/masterDataTest.ts`),
  höchster Abschluss
  (`HIGHEST_DEGREES`). Die
  **Beschäftigungsart je Vertragsversion** (`contracts.employee_type`) ist die
  Historie „seit wann Vollzeit/Werkstudent“; die aktuelle Version spiegelt sie
  wie Stunden und Urlaub auf `employees` (`mirrorToEmployee`, Typregeln
  laufen dort; eine Korrektur der Version spiegelt nur, was sie ändert).
  Eine GEPLANTE Version (Beginn künftig) wird beim Anlegen nur geprüft und
  erst zum Beginn gespiegelt (`contracts.mirror_pending`, Migration
  `116_contract_mirror_pending`, `mirrorDueContracts` beim Start des Moduls
  und stündlich, Protokoll ohne Konto `contract.mirrored`); sonst rechneten
  Lohnlauf, FTE und Typregeln vorzeitig mit ihr. Scheitert die Übernahme an
  den Typregeln, bleibt die Version offen mit Grund (`mirror_error`,
  Migration `117_contract_mirror_backfill`), jeder Lauf versucht es erneut,
  auch gleich nach dem Speichern der Stammdaten (Personal-PATCH,
  Sammeländerung); protokolliert (`contract.mirror_failed`) wird nur ein
  neuer Grund; die Akte zeigt das im Kopf und im Tab Vertrag („Geplant“,
  „Gilt noch“; Zustand und Korrigierbarkeit stehen EINMAL als
  `contractState`/`contractCorrectable` in `shared/employees.ts`, Server und
  Oberfläche nutzen sie). Migration 117 setzt außerdem vor 116 angelegte
  geplante Versionen wieder auf offen und gibt der Akte die Werte der
  geltenden Version zurück (Schritt `run`, mit `updated_at` und
  Protokolleintrag `contract.mirror_backfill` ohne Konto). Umgekehrt gilt eine Änderung dieser Felder im
  Personalformular oder in der Sammeländerung als Korrektur der HEUTE
  geltenden Version (`syncCurrentContract`, eigener Audit-Eintrag `update`
  an `contract` mit altem und neuem Wert); eine geplante Version bleibt
  unangetastet, die Antwort nennt sie (`contract_notice`, bei der
  Sammeländerung `contracts_not_synced`). Eine Änderung ab einem Datum ist
  eine neue Version. Probezeit bleibt ein Datum am Vertrag; die Länge ist
  abgeleitet (`probationEndFor`/`probationMonths`, Fristende nach §§ 187,
  188 BGB, Test `src/test/masterDataTest.ts`). Das Dashboard-Widget
  „Fristen der Personalakte“ liest `personnel_deadlines` aus
  `GET /api/dashboard` (Probezeitende acht Wochen voraus,
  Aufenthaltstitel 90 Tage voraus und abgelaufen); dieselben Grenzen zeigt
  der Kopf der Personalakte. Im Portal lesend über `GET /api/me/profile`,
  nicht in `EMPLOYEE_SELF_EDITABLE_FIELDS`.
- **Qualifikationen und Arbeitsmittel** (Migrationen
  `122_employee_qualifications`, `123_employee_equipment`, Routen
  `modules/employees/recordRoutes.ts`, Regeln in
  `packages/shared/src/qualifications.ts`): Tabs der Personalakte, Bereich
  `personal`, Gate der Leitungsebene wie bei Verträgen (Stammdaten). Der
  Name einer Qualifikation ist frei, aber ohne Komma (der Filter der
  Personalliste übergibt Namen kommagetrennt); schon vergebene schlägt
  `GET /api/employees/qualification-names` vor, damit dieselbe überall
  gleich heißt. Spalte und Filter der Personalliste lesen nur heute gültige
  (`VALID_QUALIFICATION_SQL` in recordRoutes.ts), und dieselbe Bedingung
  zählt `count` der Namensliste (Personen; ohne `leitung: lesen` ohne
  Leitungspersonen, sonst verriete der Unterschied zum Filter deren
  Qualifikationen). Der Nachweis steht in
  `FILE_REFERENCES` und `EXECUTIVE_FILE_SQL`. Arbeitsmittel haben eine feste
  Art (`EQUIPMENT_KINDS`); zurückgegeben heißt `returned_on`, gelöscht wird
  nur ein Fehleintrag. Das Widget „Fristen der Personalakte“ nennt
  Qualifikationen 90 Tage vor Ablauf (`QUALIFICATION_WARN_DAYS`; erneuert
  heißt ein später erworbener Eintrag mit genau demselben Namen, der länger
  gilt, und löst den alten dort ab; fehlt einem der beiden das
  Erwerbsdatum, zählt nur ein länger gültiger befristeter, denn ein
  unbefristeter kann dann ebenso eine andere Klasse sein) und
  Arbeitsmittel, die 30 Tage vor dem Austritt
  (`EQUIPMENT_RETURN_NOTICE_DAYS`) noch bei der Person sind. Das Portal
  bekommt beides nur lesend über `GET /api/me/profile`, ohne Notizen und
  Nachweise, Arbeitsmittel nur, solange sie bei der Person sind; ein
  Dienstwagen als geldwerter Vorteil bleibt eine Komponente der Vergütung.
- **Führung & Bewertung — zwei Gates (Migration `310_leadership_ratings` im
  3xx-Kreis).** Die **Verwaltung** (Freischaltung, Zuständigkeit, Skala und
  Kategorien, Satisfaction-Report; alles unter `/api/leadership/*` außer `/me`)
  hängt am Rechtebereich `fuehrung` wie jeder andere Bereich. Die
  **Führungsfunktion** (`/api/leadership/me/*`, „Mein Team“) hängt dagegen an
  der PERSON: Der globale Hook überspringt dort die Bereichsprüfung
  (`SELF_GATED` in `core/permissions.ts`); stattdessen verlangt der
  Plugin-preHandler `requireLeader` in `modules/leadership/routes.ts`, dass
  `users.employee_id` in `leadership_leaders` steht und das Profil aktiv ist —
  unabhängig von der Admin-Rolle. Die ausgelieferte Rolle „Führungskraft“ hat
  deshalb **alle Bereiche auf `kein`** und sieht trotzdem ihr Team; ein
  Profil ohne Konto darf bereits freigeschaltet sein. „Mein Team“
  (`service.myTeam`) liefert dafür alles in EINER Antwort — die Seite darf
  `/api/employees` nicht anfassen: Bereichskopf (`scope`: Abteilungen und Teams
  mit Kopfzahl aus den Personalprofilen), Spalten der Verlaufsleiste
  (`history_periods`, folgen dem gewählten Zeitraum) und je Person Stammdaten,
  Eintrittsdatum und `history`. Die Seite teilt danach in „Ausstehend“ und
  „Bereits bewertet“; **bewertet heißt mindestens eine Kategorie** im Zeitraum,
  nicht zwingend die Gesamtbewertung. Wer zuständig ist,
  bestimmt **ausschließlich** `service.scopeFor` (Routen, Report, Status
  fragen alle dort nach): automatisch aus `manager_id`, Abteilungsleitung
  inkl. Unterabteilungen und Teamleitung — je Quelle abschaltbar —, dazu
  manuelle `include`/`exclude`-Zuweisungen (Person, Abteilung, Team,
  Fachrolle; optional befristet). Nie sich selbst, nie Ausgeschiedene, und
  eine Ausnahme schlägt jede Quelle. Gegenseitige Verantwortung (A bewertet
  B und B bewertet A) wird erkannt und nur mit `allow_mutual` zugelassen —
  geprüft an JEDER Stelle, die Zuständigkeit verändert (Freischalten,
  Zuweisen, Ausnahme entfernen, Automatik umschalten, Einstellungen), jeweils
  in der Transaktion (409 + Rollback, `service.assertMutualAllowed`).
  Ein DESKTOP-Konto mit freigeschaltetem Profil zählt in der
  Benutzerverwaltung mit den Rechten seiner Führungsfunktion (Rang, siehe
  „Rang eines Kontos“ unten), sonst verschaffte sich `benutzer: bearbeiten`
  über ein Zweitkonto fremde Teams; Portal-Konten öffnen „Mein Team“ nie und
  sind ausgenommen. Die Einrichtung
  holt ihre Auswahllisten über `GET /api/leadership/lookup` (Bereich
  `fuehrung`), nicht über `/api/employees` (`personal`). Organisationsänderungen
  (Vorgesetzte, Abteilungs-/Teamleitung) laufen NICHT durch dieses Modul und
  können bei `allow_mutual = 0` still Paare erzeugen — `GET
  /api/leadership/settings` liefert deshalb `mutual_pairs`, die Einrichtung
  warnt. Löschregeln: bewertete Person gelöscht ⇒ Bewertungen samt Protokoll
  weg (CASCADE); Führungskraft gelöscht ⇒ Bewertungen bleiben ohne Zuordnung
  (`leader_employee_id` SET NULL, Anzeige „(gelöschte Führungskraft)“). Bewertungen tragen Skala und
  Rohwert **je Zeile** (ein späterer Skalenwechsel deutet Altes nicht um);
  Speichern ist ein Upsert je (Führungskraft, Person, Kategorie, Zeitraum) mit
  unveränderlichem Protokoll `leadership_rating_history`: Trigger gegen UPDATE,
  keine Löschroute — die einzige Löschung ist die Kaskade beim Entfernen eines
  Personalprofils. Keine der Tabellen referenziert `files`; beim
  Dateiaufräumen ist hier nichts nachzuziehen. Im **Satisfaction-Report**
  klappt ein Klick auf ein Widget die Aufschlüsselung auf:
  `GET …/leaders/:employeeId/breakdown` liefert die verantworteten Personen
  (heutiger Bereich PLUS früher Bewertete als `former`) mit ihrer
  Gesamtbewertung je Zeitraum — bewusst OHNE Kommentare; die holt erst
  `GET …/leaders/:employeeId/employees/:memberId/ratings` für genau eine
  Zelle (Detail-Pop-up). Der zweite Pfadparameter heißt `memberId`, weil
  find-my-way an derselben Baumposition denselben Parameternamen verlangt wie
  `/leaders/:employeeId/team`. **Jede Route unter `/api/leadership/me/*`**
  (außer `/me/status`) wird über `registerLeaderRoutes` (leadership/routes.ts)
  registriert: eingekapseltes Plugin, preHandler `requireLeader`, Handler holen
  die ID mit `leaderIdOf`, das außerhalb des Gates 403 wirft. Nie eine
  `/me`-Route direkt auf `app`, sonst fehlt wegen SELF_GATED jede Prüfung.
  **Selbstschutz der Verwaltung:** Niemand ERWEITERT den eigenen Bereich
  (eigenes Profil freischalten, eigene Automatik einschalten, eigene Ergänzung
  anlegen, eigene Ausnahme entfernen), 403 aus `service.assertNotOwnLeadership`;
  was nur verkleinert (Entziehen, Automatik aus, Notiz, Ausnahme anlegen,
  Ergänzung entfernen), bleibt erlaubt, und die Einrichtung bietet genau das an. Grund: Die Führungsfunktion öffnet Daten anderer Bereiche
  (Gesprächsprotokolle), `fuehrung: bearbeiten` darf nicht der Weg sein, sie
  sich selbst zu geben. Weil `scopeFor` aber auch aus Organisationsdaten und
  Einstellungen gespeist wird, die keine dieser Sperren kennt, gilt für die
  Protokolle zusätzlich ein **Selbstschutz beim Lesen**
  (`mayReadProtocols` und `SCOPE_SHAPING_AREAS` in `core/accountRights.ts`):
  Ein Konto, das die Zuständigkeit selbst formen oder die eigenen
  Rechte danach senken kann (`personal`, `verwaltung`, `fuehrung`,
  `recruiting` oder `benutzer` auf `bearbeiten`), liest sie über „Mein Team“
  nur mit `kommunikation: lesen`, sonst 403; `/me/status` meldet das als
  `protocols_readable`, die Oberfläche fragt dann gar nicht erst. Die Rolle
  „Führungskraft“ (alles `kein`) ist nicht betroffen, das Bewerten auch nicht.
  **Rang eines Kontos** (`core/accountRights.ts`, gilt für die ganze
  Benutzerverwaltung, nicht nur für Führung): `effectiveRights` ist die
  Admin-Rolle plus, bei freigeschaltetem Profil eines Desktop-Kontos,
  `fuehrung: bearbeiten` und (solange es Protokolle lesen darf)
  `kommunikation: lesen`. Wer ein Konto anlegt, zurücksetzt, verknüpft,
  löst, dessen Rolle ändert oder es löscht, braucht mindestens diese Rechte
  (`assertWithinOwnRights`, 403). Der Vergleich „mehr Rechte als“ steht EINMAL
  als `levelsBeyond` in `packages/shared/src/admin.ts` (Test
  `src/test/rightsRulesTest.ts`): Backend-Rangprüfung, Selbstschutz der
  eigenen Rolle und die Sperren der Rollenverwaltung in der Desktop-App
  benutzen ihn; eine Änderung der Regel gehört dorthin, nicht in eine Kopie.
  Rechte auf Module, die die Ausgabe nicht enthält, zählen dabei bewusst mit
  (sie werden nach einem Wechsel auf eine größere Ausgabe wirksam).
  Außerdem merkt sich jedes Konto die Rechte
  der Person, die sein Passwort zuletzt im Klartext ausgegeben hat
  (`users.credentials_issuer_rights`, Migration `005_credentials_issuer`,
  NULL = Vollzugriff bzw. Betreiber; geschrieben NUR über
  `core/credentials.ts#storeIssuedPassword`, auch von `admin-reset`). Steigen
  die Rechte eines bestehenden Kontos (Rolle zuweisen, Rolle erweitern für
  jedes Mitglied, Profil verknüpfen, Profil freischalten, eine Herabstufung,
  die das Lesen der Protokolle öffnet), muss die handelnde Person jeden
  gestiegenen Bereich haben (403) und die ausgebende ihn gehabt haben
  (`assertMayRaise`, 409 mit der Bitte, das Passwort zuerst neu ausgeben zu
  lassen). Ein eigener Passwortwechsel ändert daran nichts, sonst hülfe er
  jedem Strohmann; die Freischaltung gibt nie ein Passwort heraus. Eine neue
  Stelle, an der Rechte steigen, ruft `assertMayRaise` auf;
  `leadership/smoke.ts` prüft, dass jede Passwort ausgebende Route
  `storeIssuedPassword` und `effectiveRights` nutzt und kein anderer Code
  `password_hash` schreibt. Neue Bereiche, deren Rechte Eingaben von
  `scopeFor` verändern, gehören in `SCOPE_SHAPING_AREAS`. **Gesprächsprotokolle in „Mein Team“:**
  Welche Stufe wen erreicht, steht allein in `MEETING_VISIBILITY_READERS`
  (packages/shared/src/communication.ts); Portal- und Führungsrouten filtern
  über `meetingVisibilitySql` (communication/meetingVisibility.ts), Badges und
  Hinweise der HR leiten sich daraus ab. Heute erreichen `hr_vorgesetzte` und
  `hr_vorgesetzte_mitarbeiter` die zuständige Führungskraft über
  `GET /api/leadership/me/employees/:id/meetings` (Parametername `:id`, siehe
  oben) und `GET /api/leadership/me/meetings/follow-ups` (fällige
  Wiedervorlagen, nur die Felder der Karte); `nur_hr` nie. Beides sind
  bewusst eigene Abfragen neben der EINEN Antwort von `service.myTeam`.
  Nur lesen, ohne Autor und Zeitstempel; `released_to_employee` heißt für die
  Person freigegeben, `visible_to_employee` zusätzlich mit Konto, also
  tatsächlich im Portal lesbar. Zuständig ist wie überall allein `scopeFor`
  (heutiger Bereich, nur aktive Profile, nie die eigene Person; außerhalb
  403): Es gibt keinen Verlauf, eine neue Führungskraft sieht also auch ältere
  freigegebene Protokolle ihrer Leute, und wer nicht mehr zuständig ist, sieht
  nichts mehr. Die HR steuert das je Protokoll über die Stufe; der Editor nennt
  dafür die derzeit erreichten Führungskräfte
  (`GET /api/communication/meetings/recipients?employee_id=`, Bereich
  `kommunikation`, Umkehrung `service.responsibleLeaders`) und warnt, wenn
  keine davon die Protokolle lesen kann (`can_read`: Desktop-Konto und
  Selbstschutz beim Lesen). Die QUELLEN der
  Zuständigkeit liefert diese Route nur Konten mit `fuehrung: lesen`, sonst
  weitete `kommunikation` still auf die Zuweisungen aus. In einer Variante ohne
  Führung bietet der Editor keine reine Führungsstufe neu an und sagt, dass
  niemand außer der HR liest. Die Routen liegen in `leadership/meetingRoutes.ts`
  und hängen an BEIDEN Modulen: Verdrahtung mit `requires: 'communication'` in
  `variant-wiring.mjs`. **Zwischenspeicher nur je Berechnung:** Aufrufe
  innerhalb EINER Berechnung (Report, Teamansicht, Mein Team, Aufschlüsselung,
  Umkehrung) teilen sich einen `ScopeCache` (`service.scopeCache`) für
  `scopeFor` und `leadersPossiblyResponsibleFor`. Nie modulweit, nie über den
  Request hinaus; in Schreibtransaktionen entsteht er erst nach der letzten
  Änderung, und `mutualPairs` legt je Aufruf einen eigenen an (sonst prüfte
  `assertMutualAllowed` einen Stand von vor der Änderung). „Gegenseitig“ in
  der Teamansicht grenzt die Vorauswahl ein; eine neue Quelle in `scopeFor`
  gehört deshalb zwingend auch in `leadersPossiblyResponsibleFor` (der
  Smoke-Test gleicht beide ab).
- **Zielgruppen der Kommunikation (Ankuendigungen, Umfragen) loest NUR
  `modules/communication/audience.ts` auf.** `audience_type` ist `alle`,
  `abteilung` (schliesst Unterabteilungen ueber `departments.parent_id`
  ein), `team`, `standort` oder `verteiler`; `audience_id` zeigt auf die
  Einheit. Ein **Verteiler** (`distribution_lists` +
  `distribution_list_members`, Migration `501_distribution_lists`,
  Verwaltung unter Kommunikation → Verteiler, Routen
  `distributionListRoutes.ts`) buendelt Abteilungen (samt Unterabteilungen),
  Teams, Standorte und einzelne Personen; eine Person, die ueber eine Einheit
  desselben Verteilers erreicht wird, ist nicht zusaetzlich einzeln zulaessig
  (400, die Seite bietet sie nicht an), ein Verteiler in Verwendung ist nicht
  loeschbar (409). `audience_id` hat KEINEN Fremdschluessel; `checkAudience`
  weist beim Speichern eine fehlende Einheit ab, spaeter geloeschte Einheiten
  erreichen niemanden mehr. HR-Seite (`countAudience`, `audienceResolver` in
  den Listen) und Portalseite (`audienceOfEmployeeSql`) lesen dieselbe
  Mitgliedslogik; wer nur eine Seite aendert, laesst Empfaengerzahl und
  Sichtbarkeit auseinanderlaufen. **Empfaenger sind die Dashboards:**
  `modules/me/communicationRoutes.ts` (`GET /api/me/announcements`,
  `POST …/:id/ack`, `POST …/:id/attachments/:fileId/sign` (Anhang erst beim
  Klick signieren, in `LICENSE_OPEN_ROUTES`), `GET /api/me/surveys[/:id]`
  (Status `laufend` UND `date_to` nicht ueberschritten), `POST …/:id/responses`;
  haengt am Modul `communication`, deshalb ueber die Variantenverdrahtung
  registriert wie `meSalaryRoutes`) liefert nur, was sich an die Person
  richtet, alles andere ist 404. Portal-Uebersicht (`NoticeCards.tsx`) und
  Desktop-Dashboard (`personalWidgets.tsx`, auch fuer Admin-Konten mit
  verknuepftem Profil) zeigen daraus Karten, die NUR mit Inhalt erscheinen:
  keine feste Kachel, kein „keine Ankuendigungen“. Umfrageteilnahme laeuft
  fuer Portal und HR-Testerfassung durch `surveyService.recordParticipation`
  (eine Pruefung, ein Schreibpfad, Antworten ohne Personenbezug, kein Audit).
  Anonym heisst auch gegenueber der Datenbank: Antworten tragen keinen
  Zeitstempel und eine ZUFAELLIGE ID in [1, 2^48)
  (`surveyService.RESPONSE_ID_LIMIT`; derselbe Bereich in Migration
  `503_survey_response_ids` und im Seed: an einer abweichenden Groesse liessen
  sich Antworten verschiedener Herkunft trennen), Teilnahmen keinen
  Zeitstempel. Beide Zeilen entstehen in derselben Transaktion; mit
  fortlaufender ID waere die n-te Teilnahme die n-te Antwort. Weil SQLite neue
  Zellen einer Seite in Einfuegereihenfolge ablegt, verriete auch deren LAGE
  die Reihenfolge (gemessen): `storeAnonymousResponse` loescht deshalb die
  NACHBARN der neuen Antwort (jede Zeile, die mit ihr auf einer Tabellenseite
  liegen kann; gesammelt nach ID zu beiden Seiten, bis eine Untergrenze der
  belegten Bytes eine Seite uebersteigt) und fuegt sie samt der neuen in
  zufaelliger Reihenfolge wieder ein, mit `secure_delete` fuer die
  geloeschten Zellen. `survey_responses` hat deshalb KEINEN Index (seit 503):
  Jeder Index braeuchte dieselbe Behandlung seiner Seiten. Wer daran dreht,
  prueft mit `src/test/pageOrder.ts` (Abschnitt 12 in encryptionSmoke.ts).
  Beim Verschieben von Zellen zwischen Seiten bleiben vereinzelt Kopien in
  Seitenluecken stehen (secure_delete erfasst sie nicht); das Beenden einer
  Umfrage baut deshalb die Tabelle neu auf (`rebuildResponseTable` ueber
  `db/rebuildTable.ts#rebuildTableInKeyOrder`: in einer Transaktion alle
  Zeilen in eine temporaere Tabelle, die Tabelle mit DROP TABLE entfernen,
  mit ihrer gespeicherten Definition neu anlegen und in Schluesselreihenfolge
  befuellen; `secure_delete` nullt dabei jede ihrer Seiten; gemessen: keine
  Kopie mehr). NICHT mit DELETE FROM: Bei eingeschalteten Fremdschluesseln
  (im Dienst immer, in diesem SQLite-Build sogar die Vorgabe) loescht SQLite
  Zeile fuer Zeile, die Wurzelseite wird nie frei, und ein Rest in ihrer
  Luecke blieb stehen (gemessen). Seiten, die schon vorher frei waren, tragen keine Umfragedaten:
  **Jede Verbindung ueber `openDatabase` hat `secure_delete = ON`**
  (`configureConnection`), also loescht jeder Weg mit Nullen, auch Kaskaden
  (geloeschte Umfrage, geloeschtes Personalprofil) und kuenftige Loeschwege;
  `storeAnonymousResponse` prueft es (`assertSecureDelete`) und weist eine
  Verbindung ohne es ab; Funktionen fuer beliebige Verbindungen
  (`migrateDatabase`, `rebuildTableInKeyOrder`) setzen es selbst
  (`withSecureDelete`). Bewusst
  KEIN VACUUM: Es blockierte die ganze Datei und hielte eine Kopie der
  ganzen Datenbank im Arbeitsspeicher. Vermerkt ist der Neuaufbau im Commit
  des Umfrageendes (Zeile `pending` in `_survey_rebuild_state`, Migration 504: je Vermerk eine Zeile ohne Zeitstempel, damit keine Teilnahme das Schema aendert); scheitert er,
  holt ihn der Start des Moduls nach. Er laeuft nur, wenn seit dem letzten
  Antworten hinzukamen (Zeile `written`, im Commit jeder Antwort
  gesetzt, vom Neuaufbau entfernt), und auch fuer Umfragen, die die HR nicht
  beendet, die aber ueber `date_to` hinaus sind (`rebuildForExpiredSurveys`,
  geprueft beim Start des Moduls und stuendlich, je Umfrage einmal nach
  ihrem Ablauf (Zeile `expired:<id>`); der Status bleibt unveraendert).
  Der Neuaufbau kopiert bewusst die ganze Tabelle (die
  Umfragen teilen sich Seiten); gemessen 204 ms fuer 60 000 Antworten zu
  rund 60 Byte, rund 1,5 s bei rund 500 Byte,
  verschluesselt mit vollem Durchschreiben. Die Mindestteilnehmerpruefung
  der Ergebnisse zaehlt die Antworten per COUNT (nicht die Teilnahmen, die
  mit dem Personalprofil wegfallen) und laedt sie erst danach; ihre Reihenfolge ist die der zufaelligen
  IDs, auch fuer Freitexte (bewusst: die Abgabereihenfolge waere die Luecke,
  die die zufaelligen IDs schliessen). Danach leert `clearWalSoon`
  (db.ts; Bausteine in `db/walIndex.ts`, nur ueber `clearWalSoon` benutzen,
  das die offene Fuellung fuehrt)
  das `-wal`, dessen Frames sonst Vorher und Nachher festhielten: ohne Warten
  auf Leser (ein TRUNCATE mit busy_timeout hielt die ganze Instanz an,
  solange die Sicherung las), zehn Minuten sekuendlich, danach eine Stunde minuetlich
  nachgeholt, und danach die
  Seitenliste der `-shm`, die der Checkpoint stehen liess (gemessen: die
  Seiten der Teilnahme). Ein Abschnitt dieser Liste beginnt neu, sobald sein
  erster Frame geschrieben wird. Wie weit die Frames des Commits reichen,
  misst `clearWalSoon` sofort danach (fasst die -wal-Datei hoechstens 4062
  Frames, nur ein stat; sonst ein PASSIVE-Checkpoint, Feld `log`, bei
  `log = -1` (Checkpoint-Sperre bei einer anderen Verbindung) die Laenge der
  Datei; es wirft nie, die Teilnahme ist da schon gespeichert);
  lagen sie im ersten Abschnitt (bis Frame 4062), genuegt nach dem Leeren
  ein Schreibvorgang auf Seite 1 (`user_version` auf seinen eigenen Wert,
  unter `synchronous = OFF`, weil er nichts traegt und sonst zwei fsyncs je
  Teilnahme kostete; danach stehen in `-shm` und `-wal` nur Seite 1); lagen sie weiter hinten
  (ein Leser hielt das Leeren auf), schreibt `fillWalIndex` so viele neue
  Seiten, dass jeder Abschnitt bis dorthin neu beginnt, und leert erneut.
  Diese Fuellung bleibt offen (`walIndexFillOwed`), bis sie gelungen ist.
  Was offen ist (Leeren oder Fuellung), steht zusaetzlich im Vermerk
  `<dataDir>/.shm-fuellung-offen` (die offene Fuellung als Zahl, 0 = nur
  Leeren; geschrieben, sobald ein Leeren scheitert oder eine Fuellung offen
  wird, entfernt, sobald das Leeren gelungen ist): Endet der Dienst, waehrend
  die Sicherung liest, ist seine Verbindung nicht die letzte und schreibt das
  `-wal` nicht zurueck (nachgestellt). `restartStaleWalIndex` leert beim
  Dienststart, sobald ein Vermerk liegt, und fuellt nur, wenn SQLite die
  `-shm` beim Oeffnen nicht zurueckgesetzt hat (eine andere Verbindung, etwa
  die Sicherung, hielt sie offen); das misst `getDb` direkt beim Oeffnen an
  ihrer Groesse, denn spaeter waechst sie schon durch ein VACUUM dieses
  Prozesses (SQLite verkleinert die `-shm` nie, gemessen). Ohne Vermerk
  loest auch eine grosse `-shm` nichts aus.
  Nach dem Neuaufbau beim Umfrageende leert `clearWalSoon({ measure: false })`
  ohne Messung: Dessen Frames nennen nur frisch geschriebene Seiten, und als
  offene Fuellung waeren sie so gross wie die Tabelle. Die Teilnahme prueft
  die Antworten VOR der Doppelteilnahme, sonst verriete 409 gegen 400 ohne
  Schreiben, wer schon teilgenommen hat. Die Auswertung einer BEENDETEN
  Umfrage haelt der Prozess je Datenbankverbindung (`finishedSurveyResults`
  in `communication/routes.ts`, hoechstens 20): Sie aendert sich nicht mehr
  (kein Statuswechsel zurueck, keine Teilnahme, Bearbeiten und Loeschen nur
  im Entwurf, der Neuaufbau behaelt die IDs). Gehalten werden nur Zaehlung
  und Auswertung, keine Rohantworten; die Mindestteilnehmerzahl wird bei
  jedem Abruf neu geprueft. Wer eine beendete Umfrage je wieder veraenderbar
  macht, muss diesen Speicher verwerfen.
  Die frueheren Kanaele sind entfernt (Sender ohne Empfaenger, Doppel zu
  Ankuendigungen; Hintergrund docs/entscheidungen.md).
- **Was die HR pflegt, muss einen Empfaenger haben.** Der Abgleich
  „Backend-Route ohne Aufrufer“ (alle `app.<verb>('/api/...')` gegen alle
  `/api/...`-Literale in Renderer, Web und Desktop) gehoert zu jeder
  Abnahme; die Kanaele und die Entwicklungsplaene (Migration
  `330_drop_development_plans`) waren genau solche Sackgassen. Portal-Sicht
  auf Fachdaten der Person: `me/performanceRoutes.ts` (`GET
  /api/me/development`: Ziele, Trainings, Gespraeche mit Massnahmen,
  Skills; Seite `/entwicklung`. Bewusst NICHT: Vorgesetztenbewertungen samt
  Kommentaren und die HR-Notiz zur Trainingsanmeldung, beide bleiben HR und
  Fuehrung vorbehalten),
  `me/communicationRoutes.ts` (`/api/me/meetings` nur Protokolle mit
  `visibility = hr_vorgesetzte_mitarbeiter`, Seite `/gespraeche`; die Stufe
  `hr_vorgesetzte` geht nicht ans Portal, sondern an die Führung, siehe oben;
  `/api/me/directory` mit derselben Feldsichtbarkeit wie das
  HR-Verzeichnis, Seite `/kollegen`; das Portal-Organigramm filtert
  dieselben Felder), Bescheinigungen landen beim Aushaendigen als
  `documents`-Zeile mit `visibility = portal`. `GET /api/lookup/employees`
  (Core, `ANY_AREA_ROUTES` in `core/permissions.ts`: mindestens ein
  Fachbereich lesend, sonst 403) ist die bereichsneutrale Personenliste fuer
  Auswahlfelder aller Module; `EmployeeSelect` liest nur daraus, damit eine
  Rolle ohne `personal` keine leeren Picker sieht. Konto-Einstellungen
  (Passwort, Darstellung, Seitenleiste) liegen auf `/einstellungen/konto`
  ohne Bereichsbindung, weil jede Admin-Rolle ihr Passwort aendern koennen
  muss.
- **Leistung & Führung sind verzahnt, nicht verschmolzen.** Beurteilungen
  (`modules/performance`) kennen nur Selbstbewertung und 360°-Feedback;
  `kind: 'vorgesetzt'` wird mit 400 und Verweis abgewiesen, weil die
  Vorgesetztenbewertung ausschließlich unter „Mein Team“ entsteht
  (`leadership_ratings`). Bögen tragen je Kriterium eine zentrale Skala
  (`scale`) und binden Kriterien optional an zentrale Kategorien
  (`category_id`, Snapshot beim Speichern). Ergebnis eines Bogens ist
  `overall_percent` (Anteil der Bestnote, skalenübergreifend); das Aggregat
  liefert die Führungsbewertungen des Zyklus-Zeitraums als `supervisor`.
  Endgültiges Schema: Migration `321_reviews_final_schema`. Ein
  Navigationsabschnitt „Leistung & Führung“, Rechtebereiche bleiben getrennt;
  als Baustein der Variante sind beide aber EIN Modul `performance` (siehe
  Varianten).
  Deep-Links: `/leistung/beurteilungen?tab=conduct&employee=<id>`,
  `/leistung/feedback?employee=<id>`. Hintergrund: docs/entscheidungen.md.
- **Einrichtungs-Assistent** (`apps/renderer/src/features/setup/`). Sieben
  Schritte in Datenreihenfolge; **der Fortschritt kommt aus den Daten**
  (`GET /api/setup/status` in `core/setupRoutes.ts`, Rechte je Block im
  Handler wie beim Dashboard, gesperrte Bloecke FEHLEN statt 0 zu sein),
  die Rechnung steht DOM-frei in `packages/shared/src/setup.ts`
  (`deriveSetupProgress`, Test `src/test/setupSmoke.ts`). Auf dem Geraet liegt
  nur Pause und Ausblenden
  (`ohrganize.setup.<Installation>.<user.id>`, `store.ts`; die Installation kommt als Hash aus dem Status, sonst erbte Konto 1 nach einem Datenbank-Reset den alten Stand).
  "Abwesenheit bestaetigt" (der einzige Schritt ohne Datengrundlage) gilt fuer
  die Installation: Tabelle `setup_confirmations` (Eintrag
  `007_setup_confirmations` in `000_core.ts`), `POST /api/setup/absence-confirmed`
  (`abwesenheit: bearbeiten`, im Handler geprueft), Statusfeld
  `absence_confirmed`; der lokale Merker zaehlt nur bis dahin, `useSetup.ts`
  traegt ihn nach. Sonst fragte jeder weitere Arbeitsplatz erneut. **Wer die
  Einrichtung uebernommen hat**, haelt der Server je Konto: Zeile `assistent`
  mit `user_id` (Migration `008_setup_owner`), `POST /api/setup/started`,
  Statusfelder `assistant_owner` (`none`/`self`/`other` aus Sicht des Kontos)
  und `assistant_claimable`. Uebernommen hat das erste Konto, das den
  Assistenten kennenlernt (lokaler Merker `welcomed`: Willkommen gesehen oder
  geoeffnet), NICHT das Ausblenden der Karte (gilt nur fuer das Geraet).
  Karte, Willkommen und Launcher erscheinen danach nur dem Eigentuemer, dafuer
  auf jedem seiner Arbeitsplaetze. Wieder frei ist die Einrichtung, wenn sein
  Konto geloescht wird oder keinen Assistentenschritt mehr hat (geprueft gegen
  das aktuelle Konto, `ownerFor` in `setupRoutes.ts`; die Rechte des
  abfragenden Kontos kommen aus `req.user`, das der globale Hook frisch
  liest). Das Startkonto (Kennzeichen `users.is_start_account` aus
  `ensureDefaultAdmin`, bestehende Installationen `markStartAccount` in
  Migration `009_start_account`, hoechstens eins per eindeutigem Teilindex;
  NICHT die Adresse `admin@ohrganize.de`, die nach dem Loeschen neu vergeben
  werden kann, auch der Seed behaelt es am Kennzeichen und bricht ohne es
  vor dem Leeren ab; wird
  nach der Inbetriebnahme geloescht) haelt sie nur vorlaeufig, solange es mit
  keinem Personalprofil verknuepft ist: Fuer jedes andere Konto gilt sie dann
  als frei. `assistant_claimable` ist im Nur-Lese-Betrieb falsch, wie der
  POST (403). Die Regeln stehen DOM-frei in `shared/setup.ts`
  (`setupCardStep`, `setupLauncherVisible`, `setupWelcomeDue`,
  `setupClaimOwed`, `setupStatusWatched`, `setupDialogYields`: ein Dialog,
  der noch das Willkommen zeigt, tritt zurueck, sobald ein anderes Konto
  uebernimmt, ein laufender Schritt bleibt stehen; der Status wird beim
  Menuewechsel auch fuer Nicht-Eigentuemer nachgeladen, Prinzip 3). Der Seed
  (`--force`, Schritte in `seed/forceReset.ts`, vom Setup-Test gegen einen
  Eigentuemer geprueft) loest den Eigentuemer vor dem Loeschen der Konten,
  sonst scheiterte er am Fremdschluessel. Welche Schritte ein Konto sieht in
  `visibleSetupStepKeys` (Client und Backend gleich). **Alle Texte stehen in
  `features/setup/copy.ts`** (Schluessel wie im abgestimmten Textartefakt,
  `t()` fuellt Platzhalter); neue Schritte tragen sich in `SETUP_STEPS`
  (shared), `STEP_COMPONENTS` (`steps.tsx`) und `copy.ts` ein. Die Schritte
  rufen die bestehenden Endpunkte und Dialoge der Fachseiten (kein eigener
  Schreibweg) und invalidieren deren Query-Keys. Zwei Regeln: Das
  Erstpasswort bleibt im `InitialPasswordDialog`, nie im Store; Abwesenheitsart
  der Kategorie `krankheit` laesst der Schritt unangetastet.
- **Seiten-Einfuehrungen** (`apps/renderer/src/features/tours/`): Mini-Onboardings je
  Seite, Start beim ersten Besuch (`TourLayer`, Stand `ohrganize.tours.<Installation>.<user.id>`,
  gebunden wie der Assistent). Texte NUR in `tours/copy.ts`, Segmentfarben als `--tour-N` in `design/tokens.css`, Schritte in `registry.ts`
  (`target`/`altTarget` = Namen in `data-tour` im DOM, mehrere je Element durch Leerzeichen
  getrennt, `event` = was die Seite per `tourEvent()` meldet; die Fortschrittsregel `tourStepHit`
  steht DOM-frei in `packages/shared/src/tours.ts`, Test `apps/backend/src/test/tourProgressTest.ts`).
  Eine neue Einfuehrung braucht: Eintrag in `TOURS`, Texte
  `<id>.step<N>.title|text|todo`, `data-tour`-Attribute und `tourEvent`-Aufrufe an der
  Seite. Ueberspringen ruft `announceSkip()` (gruene Meldung mit Link zur Dokumentation).
  Eine Einfuehrung kann ueber mehrere Seiten laufen (`pages`, je Schritt `page`,
  `enter` fuer den Wechselhinweis `<id>.step<N>.enter`): Sie startet nur auf der
  Einstiegsseite (`pages[0]`), laeuft auf den anderen aber weiter und wechselt
  nach einem Schritt selbst die Seite. `done` bleibt ein zusammenhaengender
  Anfang, deshalb stehen Seiten mit moeglicherweise fehlendem Bereichsrecht am
  Ende der Schritte (`visibleStepCount`). `emptyTarget` zeigt bei fehlenden
  Daten den Hinweis `<id>.step<N>.empty`, und der Schritt wartet.
- **Desktop-Embedding:** `desktop/src/main.ts` ruft `startServer(0)` aus dem
  esbuild-Bundle `server.cjs` auf (zufälliger Port) und reicht die Basis-URL via
  `additionalArguments` an das Preload-Skript → `window.ohrganize.apiBaseUrl`.
  Im Dev-Betrieb läuft das Backend separat auf 3001 (`npm run dev`).
  Offener Punkt **PERF-1** (docs/offene-punkte.md): Das Backend läuft im
  Electron-Hauptprozess, jede synchrone Arbeit hält auch das Fenster an;
  Vorschlag `utilityProcess` plus Ladefenster, bewusst zurückgestellt.
  **Woher die App ihren Server nimmt**, entscheidet allein
  `desktop/src/desktopConfig.ts` (ohne Electron, Test
  `desktop/src/test/desktopConfigTest.ts`, `npm test -w apps/desktop`):
  `OHRGANIZE_API_BASE`, dann config.json, dann `BUILT_IN_SERVER`
  (`packages/shared/src/builtInServer.ts`), sonst das eingebettete Backend;
  Pins in derselben Reihenfolge, die eingebauten nur für dessen Herkunft.
  Auf main ist `BUILT_IN_SERVER` `null`; Test und Desktop-Build
  (`desktop/scripts/builtInServerGuard.mjs`, Test daneben) brechen sonst ab:
  ohne Kundenkennung in der Version (eine Kundenausgabe heißt
  `<x.y.z>-<edition>`, die Edition jeder Variante ihres Registers), auf dem
  Branch main, für jeden Commit aus der Geschichte von main (Build von einem
  Tag, neuer Kundenbranch ohne eigenen Commit) und, wenn sich die Herkunft
  nicht prüfen lässt (kein main, flacher Klon, kein git), auch dann. Nur
  eine Kundenausgabe setzt ihn; eine nicht verwendbare config.json
  (unlesbar, kein JSON, falsch befüllt, auch eine ungültige Adresse:
  `normalizeApiBase` steht deshalb in desktopConfig.ts) führt dann zu ihm,
  mit sichtbarem Hinweis beim Start und in der Fehlermeldung, falls danach
  die Verbindungsprüfung scheitert (`skippedConfigNotice`). Mit
  `OHRGANIZE_API_BASE` wird nie übersprungen (die App verbände sich sonst
  ohne die Pins der Datei): Eine unbrauchbare Datei bricht ab, ihre dann
  unbenutzte Adresse bleibt ungeprüft. main.ts ruft `loadDesktopConfig`: Es
  wartet asynchron (`waitUntilReadable`, kein `Atomics.wait` im
  Hauptprozess), bis eine kurz gesperrte Datei lesbar ist, höchstens rund
  eine Sekunde, und liest dann. Jede Adresse, auch die eingebaute, geht
  durch `normalizeApiBase` (Herkunft in der Meldung). Die Umgebungsvariablen
  werden vor der Datei gelesen und brechen bei Fehlern immer ab. `release.mjs` prüft die
  Sperre vor Commit und Tag; der Test der Sperre lässt eine nicht prüfbare
  Herkunft (Klon ohne main) mit Hinweis durch, Build und Release nicht.
  Die Anmeldeseite nennt das Backend
  (`backendLabel`; ob eingebettet, meldet der Main-Prozess über den Preload
  `embeddedBackend`), weil eine App ohne Serveradresse still mit leerer
  Datenbank lief und die HR-Konten dort „E-Mail oder Passwort ist falsch“
  hießen.
- **Sitzungen: Desktop bis zum Schließen, Portal bis 60 Minuten Leerlauf,
  beide höchstens bis zur Höchstdauer.**
  Der Login nimmt `client: 'desktop' | 'portal'`; `desktop` gilt nur für
  `users.role = 'admin'` (`sessionFor` in `core/auth.ts`) und steht als
  Claim `session` im Token, den der globale Hook unverändert übernimmt.
  Laufzeit je Art in Sekunden (`config.ts`): Portal `OHRGANIZE_TOKEN_TTL`
  (Vorgabe 1h), Desktop `OHRGANIZE_DESKTOP_TOKEN_TTL` (Vorgabe 3d; zählt nur,
  solange der Rechner schläft). `POST /api/auth/refresh` stellt aus der
  frischen users-Zeile ein Token derselben Art aus; steht in
  `LICENSE_OPEN_ROUTES`, NICHT in `PASSWORD_CHANGE_ROUTES`, und schreibt
  bewusst kein Audit (Dutzende Zeilen je Sitzung ohne Aussage). Der Desktop
  hält das Token in sessionStorage und verlängert nach 10 Minuten; das Portal
  verlängert nur nach echter Eingabe und meldet nach 60 Minuten ohne Eingabe
  in allen Tabs ab (docs/web-portal.md). Beide verlängern spätestens nach der
  halben Laufzeit, die sie aus `exp - iat` des Tokens lesen; die Regeln
  stehen DOM-frei in `packages/shared/src/session.ts` (Test
  `src/test/sessionPolicyTest.ts`), die Clients halten nur Zeitgeber und
  Ereignisse. **Höchstdauer** je Sitzungsart ab der Anmeldung (`config.ts`:
  Portal `OHRGANIZE_SESSION_MAX`, Vorgabe 6h; Desktop
  `OHRGANIZE_DESKTOP_SESSION_MAX`, Vorgabe 5d): Der Beginn steht als Claim
  `auth_time` im Token (Anmeldung, Passwortwechsel), der globale Hook reicht
  ihn durch, die Verlängerung übernimmt ihn und gibt nach der Höchstdauer der
  FRISCH bestimmten Sitzungsart kein Token mehr (401); jedes Token läuft
  spätestens am Ende ab (`signToken`). Ohne die Grenze hielte ein
  abgegriffenes Token die Sitzung beliebig lange offen, denn die Abmeldung nach
  Leerlauf geschieht nur im Browser. Der Claim `session_end` ist nur Auskunft
  für die Clients: Reicht das Token bis dorthin, verlängern sie nicht mehr und
  melden nach seinem Ablauf mit Hinweis ab (`tokenSessionInfo`,
  `sessionEndReached`, Text `SESSION_END_NOTICE` für beide Clients); zehn
  Minuten vorher warnt ein Banner (`sessionEndWarningMs`,
  `layout/SessionEndBanner.tsx`, im Portal `components/SessionEndNotice.tsx`),
  damit niemand mitten in einer Eingabe abgemeldet wird. Ein 401 beendet die
  Sitzung nur, wenn die Anfrage ein Token trug (ein falsches Passwort auf der
  Anmeldeseite nicht). Das
  Portal nennt den Grund einer Abmeldung mit Hinweis allen Tabs
  (`ohrganize.portal.logout-reason`, vor dem Entfernen des Tokens geschrieben). bcrypt läuft in Request-Pfaden nur
  über `core/passwordHashing.ts` (Worker-Pool, Rückfall synchron, eine
  Anmeldung scheitert nie am Worker). **Drosselung:** Seit dem Worker liegt
  ein `await` zwischen Prüfung und Ergebnis; Login und Passwortwechsel zählen
  einen Versuch deshalb schon im preHandler als Fehlversuch des KONTOS und
  nehmen ihn bei Erfolg zurück (`pendingAttemptAt`), sonst kämen parallele
  Versuche an der Schwelle vorbei (gemessen: 15 von 15 statt 10). Die IP
  zählt Fehlversuche erst mit dem Ergebnis, ihre laufenden Anmeldungen
  (`loginsInFlight`) aber gegen dieselbe Schwelle: Fehlversuche plus laufende
  bleiben unter 50, sonst 429: Überwiegen die laufenden, mit der Bitte um
  einen neuen Versuch gleich danach, überwiegen die Fehlversuche, mit „in
  einigen Minuten“. So rechnet auch ein Bündel paralleler Anfragen höchstens 50
  Vergleiche (eine reine Obergrenze von 100 gleichzeitigen ließ rund 150
  Rateversuche je Fenster zu), und ein Erfolg hinterlässt nichts: Hinter
  einem Firmen-NAT trifft das erst mehr als 50 GLEICHZEITIG laufende
  Anmeldungen.
- **Varianten-Bundles:** `npm run build` baut die Variante aus `OHRGANIZE_VARIANT`
  (Vorgabe: `default` im Register); Backend ueber `apps/backend/scripts/build.mjs`,
  Desktop ueber `scripts/build.mjs` mit Marker-Abgleich. Nach dem Wechsel der
  Variable alle Workspaces neu bauen, sonst bricht der Desktop-Build ab.
- **Kein natives Menü:** Das Fenster ist rahmenlos (`titleBarStyle: 'hidden'`,
  auf macOS `hiddenInset`), `Menu.setApplicationMenu(null)`. Die eigene
  Titelleiste (`renderer/src/layout/TitleBar.tsx`) bringt App-Menü und
  Fenster-Controls mit; Aktionen laufen über IPC (`window.ohrganize.window` /
  `.app`, definiert im Preload). Tastaturkürzel (Strg+K/1–6/±/0, F11) sind in
  `AppShell.tsx` im Renderer registriert, da es kein Menü mehr für Accelerators
  gibt. Datei-Uploads nutzen die Dropzone `components/FilePicker.tsx`
  (`FilePicker`/`PhotoPicker`) statt nacktem `<input type=file>`. Farbfelder
  nutzen `components/ColorPicker.tsx` statt `<input type=color>` (das
  Chromium-Pop-up ist nicht themebar); die Komponente liefert immer
  `#rrggbb` in Kleinbuchstaben, toleriert im `value` Kurzform, fehlendes `#`
  und Grossschreibung, die Farbmathematik (Hex/RGB/HSV) liegt rein in
  `packages/shared/src/color.ts`, geprueft von
  `apps/backend/src/test/colorTest.ts`. Panels im Popover, die in einem
  Modal stehen können (ColorPicker, MultiSelect), behandeln Tab, Escape und
  den Klick auf ein umgebendes Label über `components/panelKeys.ts`; die
  Fokusfalle des Modals sieht das Portal sonst als draußen.
- **Dateien** liegen ausschließlich im Backend-Storage (`files`-Tabelle + Ordner).
  Downloads laufen über kurzlebige HMAC-signierte URLs (`core/files.ts`) — für
  Desktop- und späteren Web-Client identisch.
  **Vorschau im Fenster** nur für Typen, die keinen Code ausführen
  (`filePreviewType` in `packages/shared/src/files.ts`: PDF, PNG, JPEG, GIF,
  WebP, Text; entschieden am gespeicherten Typ, ausgeliefert mit festem
  Content-Type). Die Signaturrouten liefern dafür `original_name` und
  `mime_type` mit. Die Desktop-App lädt die Datei über die signierte URL und
  zeigt sie als Blob im Fenster (`components/FilePreview.tsx`, Text in
  `<pre>`); das Portal öffnet sie mit `&inline=1` in einem neuen Tab
  (`openFilePreview` in `web/src/api/client.ts`), weil der Proxy auf allen
  Antworten Rahmen verbietet (`frame-ancestors 'none'`, `X-Frame-Options
  DENY`) und die CSP des Portals keinen Blob-Rahmen erlaubt; beides bleibt
  so. `inline=1` steht nicht in der Signatur und wirkt nur für diese Typen.
  **Verknüpfen verlangt Leserecht:** Jede Route, die eine Datei-ID aus dem
  Request an einen Datensatz hängt, ruft vorher `assertMayLinkFiles` (403,
  unbekannte ID 404); sonst läge die Datei danach auch im Bereich des neuen
  Datensatzes, und beim Signieren genügt ein Bereich. Was ein Konto lesen
  darf, darf es weiter an mehrere Datensätze hängen.
  `src/test/fileLinkCheck.ts` (Teil von `npm test`, TypeScript-AST wie
  `auditTransactionCheck.ts`) prüft das statisch je Route: Nennt eine Route
  (`<instanz>.<verb>('/…')` oder `.route({ url })`, auch in eingekapselten
  Plugins) ein Schema mit einem Feld `*file_id`/`*file_ids` (auf jeder
  Ebene deklariert, abgeleitet über `.partial()`, `.omit()`, `.pick()` oder
  eingebettet), muss sie es an `assertMayLinkFiles` geben
  (Mitarbeiterfotos: Wächter mit `assertUsableAsPhoto`). Ein Feld, das eine
  Datei-ID unter anderem Namen trägt, sieht die Prüfung nicht.
  **Mitarbeiterfotos** bestehen aus Original (`photo_file_id`, unverändert)
  und Vorschaubild (`photo_thumb_file_id`, Migration
  `111_employee_photo_thumbnails`, in `FILE_REFERENCES` Bereich `personal`),
  das der Client beim Hochladen per Canvas erzeugt (`lib/photoThumbnail.ts`,
  quadratisch `PHOTO_THUMB_EDGE` = 512 px, WebP; Rechnung für Organigramm-
  und App-Zoom samt dpr in `shared/employees.ts`). Wer einen Avatar
  vergrößert, rechnet dort nach. Listen und Karten signieren über
  `signPhotoUrl` (Vorschaubild, sonst Original): Ablauf auf ein
  Zehn-Minuten-Fenster aufgerundet, damit Refetches dieselbe URL liefern und
  nichts neu laden; NUR für Personenfotos, Dokumente bleiben bei 60 s
  (`signDownloadUrl`), `no-store` bleibt. Die Originale für hohen Zoom im
  Organigramm der HR-Administration kommen erst auf Anforderung aus
  `GET /api/org/chart/originals` (`signOriginalPhotoUrl`, nur wenn der Zoom
  über der Grenze des Vorschaubilds liegt): als Feld trüge jeder Abruf des
  Organigramms alle Originale mit, selbst signiert entstünde je Karte eine
  Audit-Zeile `file.sign`. Das Portal erreicht die Route nicht. Desktop-Avatare über
  `useAvatarPhoto` (lädt erst bei Sichtbarkeit, `lib/useSeenOnce.ts`), im
  Portal über `usePhotoSrc` (`lib/photo.ts`), nicht direkt über
  `usePhotoUrl(photo_file_id)`.
  Weil Listen die Fotospalten ohne `assertMayReadFile` für alle signieren,
  die die Person sehen, nimmt eine Fotospalte eine NEUE Datei-ID nur als
  eigenen, noch unverknüpften Bild-Upload an (`assertUsableAsPhoto` in
  `core/files.ts`, sonst 400); unveränderte IDs gehen durch, sonst ließe
  sich das Formular mit bestehendem Foto nicht mehr speichern.
- **Verschlüsselung im Ruhezustand: Datenbank, Dateiablage und damit jede
  Sicherung.** Die Datenbank liegt im SQLCipher-4-Format vor (Rohschlüssel,
  `cipher = 'sqlcipher'`, `legacy = 4`), die Blobs in `storage/` mit
  AES-256-GCM in Abschnitten (`core/fileCrypto.ts`, Fassung 2: Kennung
  `OHRGENC\x02`, Salz, Nonce-Präfix, dann je 64 KiB ein Abschnitt mit eigenem
  Prüfwert; Schlüssel je Datei per HKDF, Abschnittsnummer und
  Schlusskennzeichen in der Nonce). Fassung 1 (ein Prüfwert am Ende) bleibt
  lesbar, geschrieben wird nur Fassung 2. Der Schlüssel steht in
  `<dataDir>/data.key`: 64 Hex-Zeichen oder der Verweis
  `extern:<absoluter Pfad>` auf eine Datei außerhalb des Datenverzeichnisses.
  **`db/encryption.ts` ist die einzige Stelle, die eine Datenbankdatei
  öffnet** (`openDatabase`: liegengebliebenes Journal zuerst zurückspielen,
  dann Zustand an den ersten 16 Byte, Klartext ohne, verschlüsselt mit
  Schlüssel, neu verschlüsselt); `db.ts`, die Sicherung und
  die Betreiberwerkzeuge (`toolkit.ts#openInstanceDb`) gehen alle dort durch.
  Nie `new Database(pfad)` direkt, sonst scheitert es am verschlüsselten
  Bestand mit „file is not a database“. **POSIX-Falle:** Den Dateikopf (oder
  sonst die Datenbankdatei per `fs.openSync`/`closeSync`) nie lesen, während
  im selben Prozess eine Verbindung darauf offen ist; das `close()` hebt alle
  fcntl-Sperren des Prozesses auf die Datei auf, auch die von SQLite
  (gemessen). Regeln:
  **Für einen verschlüsselten Bestand entsteht nie ein neuer Schlüssel**
  (fehlt `data.key`, bricht der Start mit Klartextmeldung ab; ein Schlüssel
  wird nur für eine neue Datenbank und bei der Umstellung erzeugt,
  durchgeschrieben und per Hardlink eingehängt, damit nie eine halbe
  `data.key` entsteht; nur auf Dateisystemen ohne Hardlinks kopiert der
  Rückfall nicht atomar). **Einen Klartextbestand stellt nur der Dienststart
  um** (`encryptDatabaseAtRest` in `buildServer` → `convertDatabaseAtRest`
  → `encryptDatabaseFile`, alles in `db/encryption.ts` bis auf den ersten):
  Zustand erst NACH dem Zurückspielen eines Journals bestimmen
  (`settledDatabaseState`; nach einem Abbruch im Commit ist Seite 1 schon
  verschlüsselt, der Bestand aber Klartext), dann Journalmodus DELETE und die
  Datei exklusiv sperren (`locking_mode = EXCLUSIVE`, sonst stellte die
  Sicherung über getDb() zwischendurch auf WAL zurück und das Umschlüsseln
  landete im -wal; auf andere Verbindungen gewartet wird für beide Schritte
  zusammen höchstens 10 s), dann `quick_check` des KLARTEXTS (ein alter
  Schaden, mit dem die bisherige Fassung lief, hielte sonst nach dem
  Umschlüsseln den Dienst an; so bleibt der Bestand unverschlüsselt und der
  Dienst läuft wie bisher), dann `PRAGMA rekey` **an Ort und Stelle** in einer
  Transaktion mit Rollback-Journal, dann `quick_check`. NIE Kopie plus
  Umbenennen: Ein Prozess, der die alte Datei offen hatte, fand danach das
  WAL der neuen über den Pfad und beschädigte sie (gemessen unter Linux). An
  Ort und Stelle bleibt es dieselbe Datei; eine vorher geöffnete Verbindung
  scheitert mit SQLITE_NOTADB. Ein Abbruch hinterlässt den Klartextbestand
  oder ein Journal mit Klartextseiten, das `rollBackHotJournal` OHNE
  Schlüssel zurückspielt (mit Schlüssel spielt SQLite3MC es nicht zurück;
  gemessen). Das Journal eines schon verschlüsselten Bestands dagegen muss
  MIT Schlüssel zurück: Ohne ihn stimmen die Prüfsummen nicht (SQLite bildet
  sie über den Klartext), SQLite löscht das Journal und lässt die halbe
  Transaktion stehen (gemessen). `journalContent` entscheidet an den
  Prüfsummen über die rohen Bytes und an Seite 1 und liest die Segmente des
  Journals wie SQLite (Satzzahl 0 heisst leeres Segment, nicht Ende).
  Lesen bis zur vollen Länge über `core/fileRead.ts#readFullSync`. **Vermerk
  `umstellung-pruefung-gescheitert.txt`** (`CONVERSION_FAILED_FILE`): VOR dem
  Umschlüsseln angelegt und durchgeschrieben (lässt er sich nicht anlegen,
  wird nicht umgestellt), erst nach bestandener Prüfung entfernt; so
  hinterlässt jeder Abbruch dazwischen einen (ein erst nach dem Scheitern
  geschriebener fehlte genau bei voller Platte). Der Vermerk einer laufenden
  Umstellung wird nur unter ihrer exklusiven Sperre angelegt und entfernt
  (`encryptDatabaseFile`), sonst entfernte ein gleichzeitig startender
  zweiter Prozess ihn; ausserhalb entfernt ihn nur eine eigene bestandene
  Prüfung der verschlüsselten Datei oder das Fehlen jeder Datenbank (beides
  scheitert an einer laufenden Umstellung mit SQLITE_BUSY bzw. trifft sie
  nicht). Die Prüfung nach dem Umschlüsseln leert vorher den Seitencache
  (`shrink_memory`): Unter `locking_mode = EXCLUSIVE` behält die
  Verbindung ihn, und eine Datenbank unter etwa 16 MB prüfte sonst nur den
  Cache statt der Platte (nachgestellt). Über einen Fehler
  entscheidet der ZUSTAND der Datei danach, nicht die Art des Fehlers:
  Klartext heißt, der Dienst läuft unverändert weiter, und `status.cjs`/
  `provision.sh check` melden „NICHT verschluesselt“; verschlüsselt heißt
  `ConversionVerificationError`, der Dienst startet nicht. Ausnahme vom
  „unverändert weiterlaufen“: Ein SQLite-Modul, das gar nicht verschlüsseln
  kann, ist ein Startabbruch (`CipherUnavailableError`, geprüft VOR Schlüssel
  und Vermerk; die Lade-Proben der Deploy-Skripte prüfen `PRAGMA cipher`, nicht
  nur das Laden). Findet ein Start
  den Vermerk: bei verschlüsselter Datei läuft die Prüfung erneut (besteht
  sie, fällt er weg; sonst startet der Dienst nicht, auch kein Neustart durch
  systemd oder NSSM; fehlt der Schlüssel oder hält ein anderer Prozess die
  Datei, sagt die Meldung genau das statt „Sicherung zurückspielen“), bei
  Klartext (Umstellung nie committed, oder die Sicherung von vorher ist
  zurückgespielt, auch von Hand unter Windows) wird umgestellt, und die
  Umstellung entfernt ihn mit ihrem Erfolg. `status.cjs` meldet ihn
  (`encryption.conversion_marker`), `provision.sh check` neben einer
  verschlüsselten Datenbank als Befund. Die Rücknahme in
  `ohrganize-update.sh` entfernt ihn zusätzlich selbst. Sicherung
  und Werkzeuge stellen nie um. **Kopien entstehen mit `copyDatabaseTo`
  (`VACUUM INTO`), nicht mit `db.backup()`**: Die Online-Backup-Schnittstelle
  lehnt eine verschlüsselte Quelle ab. Weil `VACUUM INTO` die Kopie aus den
  Zeilen neu aufbaut, sieht ihre Prüfung keine Schäden der Quelle; die
  Sicherung prüft deshalb vorher die laufende Datenbank (`quick_check`).
  **SQLite-Hilfsdateien sind unverschlüsselt** (SQLite3MC verschlüsselt nur
  Datenbankdatei und -wal; ein VACUUM legte eine Klartextkopie des Inhalts
  ab, gemessen). Deshalb `configureConnection`: Eine Verbindung auf eine
  VERSCHLÜSSELTE Datenbank hält alles Temporäre im Arbeitsspeicher
  (`temp_store = MEMORY`); eine auf einen KLARTEXTBESTAND (nur noch die
  Umstellung und eine gescheiterte Umstellung) legt es in
  `<dataDir>/.sqlite-tmp` (`PRAGMA temp_store_directory`, prozessweit;
  Rückfall `temp_store = MEMORY`), weil das Umschlüsseln im Arbeitsspeicher
  die 1,3-fache Datenbankgrösse kostete und im System-Temp eine Klartextkopie
  lag. Das gilt nur für Verbindungen über `openDatabase` (die einzige
  erlaubte Art, siehe oben): Eine Verbindung, die an `configureConnection`
  vorbei entsteht, schreibt ihre Hilfsdateien unverschlüsselt in eine Datei
  (System-Temp, oder `.sqlite-tmp`, falls im Prozess schon gesetzt).
  **Verschlüsselt geschrieben wird erst, wenn die Datenbank verschlüsselt
  ist** (`isDatabaseEncrypted`, `writeStorageKey` in `core/files.ts`):
  Bleibt sie im Klartext, bleiben es auch neue Dateien, und eine ältere
  Fassung kann beides lesen. `encryptStoredFiles` stellt den Altbestand nach
  `listen` im Hintergrund um, mit Zwischendateien in
  `storage/.umstellung` (gleiches Dateisystem; ein eigenes Verzeichnis, weil
  jeder Dateiname in `storage/` einem Upload gehören kann; die Sicherung lässt
  es aus). Der Lauf schreibt auch Dateien der Fassung 1 auf Fassung 2 um.
  Für jede geprüfte Datei steht ein Fingerabdruck (Datei-ID, Grösse, mtime in
  Nanosekunden) in der Tabelle `_storage_checked` (in der Datenbank, damit er
  mit ihr zurückgespielt wird; geschrieben wird nur, was sich geändert hat);
  stimmt er, kostet die Datei beim nächsten Start
  nur ein stat. KEINE Zeitmarke auf ctime: Windows erhält beim Kopieren
  (Copy-Item, robocopy, CopyFile) die ctime der Quelle (gemessen), ein
  Umbenennen des Verzeichnisses tut es überall, und zurückgelegte
  Klartextdateien blieben liegen. Gescheiterte Dateien bekommen keinen
  Eintrag und kommen beim nächsten Start wieder dran, ebenso leere Dateien,
  die jünger als `UPLOAD_IN_FLIGHT_MS` sind (ein Upload, der gerade
  entsteht). Die Umstellung einer
  Datei läuft asynchron je Abschnitt (synchron blockierte eine grosse Datei
  den Dienst, in der Desktop-App samt Fenster); unmittelbar vor dem
  Umbenennen vergleicht sie die Datei synchron mit dem Stand beim Öffnen,
  sonst legte sie eine währenddessen gelöschte Datei wieder an
  (nachgestellt). `openBlob` gibt jeden Abschnitt erst nach seiner Prüfung ab und
  prüft den ersten, bevor die Download-Route Kopfzeilen setzt; scheitert ein
  späterer, bricht der Strom ab (Fassung 1: zwei Durchgänge, erst prüfen,
  dann senden). Die EINZIGE Einordnung einer Datei (`blobKind`: Klartext,
  Fassung 1 oder 2, beschädigt = Kennung, aber zu kurz) nutzen Download,
  Umstellung, `status.cjs` und Sicherung gemeinsam. Dateien ohne
  Kennung gelten als Klartext-Altbestand und gehen unverändert hinaus;
  `files.size_bytes` und `sha256` beschreiben immer den Klartext.
  `storageEncryptionState` (fileCrypto.ts) liefert `status.cjs` und dem
  MANIFEST den tatsächlichen Stand von `storage/` (gelöschte Dateien
  übersprungen, nicht zu öffnende gezählt statt abzubrechen, gerade
  entstehende Uploads nicht als beschädigt; die Sicherung kopiert deshalb mit
  `preserveTimestamps`, sonst trüge unter Linux jede Kopie die Uhrzeit des
  Kopierens und galt als gerade entstehend). Die Rücknahme in
  `ohrganize-update.sh` spielt Datenbank (erst daneben kopieren, dann
  tauschen) UND `storage/` aus der Sicherung zurück (jeder Schritt einzeln
  geprüft: `set -e` greift in Funktionen nicht, die links von `||`
  aufgerufen werden), und die Update-Skripte warten auf den ersten Start bis
  zu 15 Minuten gemessener Zeit (nicht Durchläufe), solange der Dienst läuft
  (`warte_auf_start`, `Wait-ForStart`; eine leere Antwort von systemctl zählt
  nicht als Neustart). `update-server.ps1` spielt die Sicherung nicht selbst
  zurück (den Zielordner kennt nur die geplante Aufgabe), seine Meldung nennt
  Migration UND Umstellung als Grund. Die Sicherung nimmt `data.key` mit
  und nennt im MANIFEST nur Dateien, die sie enthält; bei einem Verweis
  enthält sie nur den Verweis und kein `secret.key`. **Grenzen:** Liegt der
  Schlüssel neben den Daten (Vorgabe), schützt das einzelne Dateien, nicht
  den vollständig kopierten Ordner. Ein Umzug des Schlüssels nach außen
  wechselt ihn nicht; ältere Sicherungen mit Schlüssel öffnen weiterhin alle
  späteren. Einen Schlüsselwechsel gibt es nicht. Jede API-Antwort trägt
  `Cache-Control: no-store` (Hook in `server.ts`). Migrationen, die Daten
  entfernen, setzen `vacuumAfter: true`: `migrateDatabase` vermerkt das
  VACUUM im Commit (`_vacuum_pending`), führt es danach aus und entfernt den
  Vermerk erst nach einem vollständigen Checkpoint (im WAL-Modus landet das
  VACUUM sonst nur im -wal), warnt bei einem Fehlschlag statt den Start
  abzubrechen und holt es bei jedem späteren Start nach; ist nur der
  Checkpoint blockiert (ein Leser), steht danach nur er aus
  (`_vacuum_checkpoint_pending`), nicht ein zweites VACUUM. Bei verschlüsselter
  Datenbank entsteht die Kopie des VACUUM im Arbeitsspeicher (siehe
  Hilfsdateien oben; gemessen das 1,5-Fache der Nutzdaten); über 300 MB
  Nutzdaten wird es endgültig übersprungen (eine Warnung, Vermerk weg; an
  ihm hängt keine Zusicherung, siehe unten), statt die
  Hosting-Unit über MemoryHigh=512M zu treiben. Damit das VACUUM für die
  eigenen Daten einer Migration nicht nötig ist, läuft jede Migration unter
  `secure_delete`, und eine, die schutzwürdige Inhalte aus einer Tabelle
  entfernt, baut die Tabelle danach mit `rebuildTableInKeyOrder` neu auf,
  über den TypeScript-Schritt `run` der Migration (gleiche Transaktion,
  Vorbild `502_survey_anonymity`): Beim Umschreiben an Ort und Stelle (DROP
  COLUMN, UPDATE) bleiben Kopien in Seitenlücken, die `secure_delete` nicht
  erfasst, und ein DELETE FROM gibt die Wurzelseite nie frei (gemessen).
  Verwaiste Zeilen vorher löschen: Das Wiedereinfügen prüft die
  Fremdschlüssel, sonst bricht der Lauf ab. Der Probelauf (`migrate-check`) ruft `migrateDatabase` mit
  `{ vacuum: false }`, weil seine Kopie gleich gelöscht wird. Test:
  `src/test/encryptionSmoke.ts`; Hintergrund: docs/entscheidungen.md.
- **Lizenz: signierte Offline-Datei, Nur-Lese statt Sperre.** Die
  Nutzungsberechtigung ist `<dataDir>/lizenz.ohrganize` (eine Zeile
  `OHRG1.<payload>.<Ed25519-Signatur>`; Format und Prüfung `core/licenseCodec.ts`,
  Vertrauensanker `core/licenseKeys.ts`, reiner Zustandsautomat
  `core/licenseState.ts`, Cache, Datei und Durchsetzung `core/license.ts`,
  Routen `core/licenseRoutes.ts`; gemeinsamer Vertrag mit den Clients in
  `packages/shared/src/license.ts`, ALLE Lizenztexte aus `describeLicense` in
  `packages/shared/src/licenseText.ts`: Banner, Lizenzseite, Widget, 403-Meldung
  und Startlog stellen keine eigene Diagnose). Kein Rückkanal, keine
  Fernabschaltung. Zustände `entwicklung` · `trial` (30 Tage ab
  `installation.created_at`) · `valid` (`warning` ab `warn_days`, Vorgabe 30) ·
  `grace` (14 Tage, volle Funktion) · `expired` (**Nur-Lese**: GET/HEAD, Exporte
  und signierte Downloads offen, alles andere `403 LICENSE_EXPIRED`). Das Gate
  `assertLicenseAllows` sitzt im globalen Hook in `server.ts` **nach** dem
  `must_change_password`-Gate und **vor** der Rollenprüfung; offen bleiben die
  Routen in `LICENSE_OPEN_ROUTES` (`/api/auth/me`, `/api/auth/password`,
  `/api/license`, die drei `…/sign`- bzw. `…/download`-POSTs sowie der
  Konto-Widerruf `DELETE`/`PATCH /api/admin/users/:id` und
  `POST …/reset-password` — der Lesezugriff steht im Nur-Lese-Betrieb allen
  bestehenden Konten offen, also muss ein ausgeschiedenes oder
  kompromittiertes Konto entziehbar bleiben; Anlegen bleibt gesperrt;
  dazu `PUT /api/settings/datev`, weil der DATEV-Export offen bleibt und
  sein Prüfbericht sonst nicht zu beheben wäre).
  Die 403-Meldung ist kontoabhängig: Admins der Sachstand, Portal-Konten
  nur der neutrale Hinweis. `/api/license` hängt in `ROUTE_AREAS` am Bereich
  `einstellungen`; der Header `x-ohrganize-license` steht **nur auf
  angemeldeten Antworten** (Admins der Zustand, Portal nur `valid`/`expired`,
  öffentliche Routen ohne Header — `licenseHeaderValueFor`),
  Login/`/api/auth/me` liefern `license` (Admins alles, Portal nur
  `{ read_only, features }`), `/api/health` nur `license.read_only` und
  `license_format` (hoechste lesbare Payload-Fassung, heute 2). Einspielen
  ist monoton ueber den Ausstelltag (kein frueheres `issued_at`; eine
  spaeter ausgestellte Datei darf kuerzer laufen, gleichtaegig nicht),
  `valid_until` ≤ `LICENSE_MAX_DATE` (2999-12-31 =
  „unbefristet“), und eine bereits über die Kulanz hinaus abgelaufene Datei
  im Datenverzeichnis beendet die Testphase nicht. Platzgrenze `max_users` ⇒
  `assertSeatsAvailable` an genau den Stellen, an denen Profile aktiv werden
  (`employeeRoutes.ts`: POST, PATCH-Reaktivierung, Sammeländerung;
  `recruiting/routes.ts`: hire) → `409 LICENSE_SEATS_EXCEEDED`. Tabelle
  `installation` kommt aus dem Eintrag `004_license` in `000_core.ts`
  (`installation_id`, Testphasen-Anker, `licensed_at` gegen eine zweite
  Testphase, `last_seen_date` als Uhren-Stolperdraht — warnt, sperrt nie).
  **`licenseEnforced = Boolean(OHRGANIZE_DATA_DIR)`**: ohne die Variable (Dev-DB)
  keine Prüfung, mit ihr (Server, installierte App, Smoke-Tests) immer. Der
  private Schlüssel liegt nie im Repo/OneDrive/Mail; `npm run lizenz`
  (`scripts/license-tool.ts`) erzeugt, signiert, prüft. Tests:
  `src/test/licenseSmoke.ts` (eigenes Schlüsselpaar über
  `OHRGANIZE_LICENSE_PUBLIC_KEY`, nur dort — die Produktionsbundles
  kompilieren die Variable per `esbuild --define` heraus, `release-server.mjs`
  weist ein Bundle ab, das sie noch liest, und die Desktop-App löscht sie vor
  dem Laden des eingebetteten Backends). **Die Lizenzlogik löscht nie
  Daten** — Nur-Lese heißt lesbar und exportierbar, die Personalakte hat
  Aufbewahrungsfristen. Betreiberdoku: docs/lizenzierung.md.
  **Lizenz v2** (`v: 2`, Schema `licenseCodec.ts`) traegt `edition`,
  `country` (Pflicht), `features`, `terms`, `headline`; v1-Dateien bleiben
  gueltig, ein v1-Server lehnt v2 ab (Rollout Server vor Datei). Editionen
  sind KEINE feste Liste (nur ein Muster), der Anbieter legt sie im
  Variantenregister fest. Ausstellen ueber `core/licenseIssue.ts`
  (`issueLicense`, gemeinsam fuer `npm run lizenz` und conspectus); die
  Vorgaben je Art (`evaluation`: Kulanz 0, Warnung ab halber Laufzeit) und
  Laufzeiten (`3t`, `2w`, `6m`, `1j`) stehen dort. Ein Dateiwechsel im
  Datenverzeichnis ohne Upload schreibt `license.file_changed` mit
  `user_id NULL` ins Audit-Log (`loadLicenseFile`).
- **Edition gegen Feature.** Die Edition ist der Build-Inhalt (Varianten,
  `packages/shared/src/variants`); ein **Feature** ist ein Lizenzschalter
  innerhalb des Builds: Registry `FEATURES` in
  `packages/shared/src/features.ts` (`key`, `label`, `routes`, `navPaths`,
  `widgets`, `portalPaths`), Gate `core/featureGate.ts` im globalen Hook
  direkt hinter `assertLicenseAllows` und VOR dem Self-Service-Zweig. Fail
  open fuer Routen ohne Feature (die Bereichspruefung bleibt fail closed);
  alles an ohne einschraenkende Lizenz (`effectiveFeatures()` in
  `core/license.ts`: 'all' bei entwicklung, Testphase, v1, v2 ohne
  `features`). Fehlt das Feature: `403 LICENSE_FEATURE_MISSING`, den die
  Desktop-App als einzigen 403 als Toast zeigt. Kundenspezifische
  Funktionen werden als Feature im Hauptprodukt gebaut, nie als Branch.
  Beide Clients filtern Navigation und Widgets ueber `useAuth().features`
  bzw. `hasFeature(key)`. Test: `src/test/featureSmoke.ts` (Registry-Regeln:
  Praefixe beginnen mit `/api/`, treffen keine offene Lizenzroute und nie
  `/api/me` als Ganzes).

## Varianten (Land x Edition als eigener Build)

- **Register ist die einzige Quelle:** `packages/shared/src/variants/registry.json`
  (`default`, je Variante `id`, `country`, `edition`, `label`, `modules`).
  Editionen sind KEINE feste Liste im Code, nur ein Muster (`EDITION_PATTERN`);
  welche es gibt und wie sie heissen, legt der Anbieter dort fest. Heute gibt
  es genau `de-vollversion` (alle acht Module). Leistung und Fuehrung sind EIN
  Modul `performance` mit zwei Rechtebereichen (`AREA_MODULES` zeigt `leistung`
  und `fuehrung` darauf; die Backend-Ordner bleiben getrennt). Pflichtmodule
  `employees`, `admin`, `absences` und `me` (das Portal ist Teil jeder Ausgabe
  und stellt Abwesenheitsantraege), Abhaengigkeit `me` braucht `absences`
  (`variants/index.ts` prueft beim Import und wirft bei Fehlern). **`can()`
  der Desktop-App kennt die Variante** (`areaOpen` in `variants/index.ts`): Ein
  Bereich, dessen Modul fehlt, ist fuer niemanden offen, auch nicht bei
  Vollzugriff. Was ueber `can` entscheidet (Kuerzel, Palette, Einfuehrungen,
  Tabs der Personalakte, Eintraege der Seitenleiste mit Bereich), braucht
  deshalb keine eigene Modulpruefung. Wer ohne `can` filtert, behaelt
  `moduleEnabled`: `NAV_SECTIONS` (statisch beim Import; der Eintrag „Mein
  Team“ fragt nur nach der Fuehrungsfunktion, nicht nach `can`), Dashboard
  (Bereiche vom Server, `allowed_areas`) und Assistent (`useSetup.ts` prueft
  das Modul je Schritt; heute deckt `can` alle Schritte ab, die Pruefung
  bleibt fuer Schritte, deren Modul vom Bereich abweicht).
- **Verdrahtung wird erzeugt, nicht geschrieben:** `npm run variants:gen`
  (`scripts/variant-wiring.mjs`) schreibt je App `src/variants/<id>.ts`
  (Backend `backendModules`, Renderer `variantRoutes`, Portal
  `portalRoutes` als .tsx) plus `<id>.manifest.ts` (nur `VARIANT`,
  `VARIANT_ID`, `VARIANT_MARKER`) und `default.*` (Re-Export der Vorgabe).
  Die Dateien sind versioniert; `npm run variants:check` (Teil jeder
  Abnahme) meldet Abweichungen vom Register. **Neue Module** tragen sich in
  `MODULE_KEYS` (shared), in die Tabellen `BACKEND`/`RENDERER`/`WEB` des
  Generators UND in `ROUTE_AREAS` ein; `modules/index.ts` und
  `router.tsx` bleiben unangetastet.
- **Alias statt Schalter:** `@variant` und `@variant-manifest` zeigen per
  tsconfig `paths` (Typecheck, tsx, Dev-Betrieb) auf `default.*`; die Builds
  (`apps/backend/scripts/build.mjs`, Vite ueber `scripts/variant-alias.mjs`,
  Desktop per esbuild `define`) zeigen sie per `OHRGANIZE_VARIANT` auf die
  Datei der Variante. Nur importierte Module landen im Bundle (esbuild
  buendelt einen Import auch hinter totem Code, deshalb kein `if`).
  Dateien, die NUR das Manifest brauchen (nav.ts, dashboardConfig.ts,
  config.ts, backup.ts, main.tsx), importieren `@variant-manifest`, sonst
  entstuenden Importzyklen ueber die Routen. Ein Root-`tsconfig.json` mit
  denselben `paths` existiert nur, damit `npx tsx apps/backend/...` aus dem
  Repo-Root laeuft. Eine andere Variante im Dev-Betrieb heisst: `default` im
  Register umstellen, `variants:gen`, zurueckstellen vor dem Commit.
- **Schema variantenunabhaengig:** Alle Migrationen laufen in jeder
  Variante; Editionen entfernen Routen und Seiten, nie Tabellen. Ein
  Editionswechsel ist Installer plus Lizenz, ohne Migration.
- **Verwechslung wird technisch verhindert:** `/api/health` liefert
  `variant { id, country, edition, label }`; die Desktop-App bricht bei
  fremder Variante mit `StartupError` ab (main.ts `assertReachable`); das
  Backend verweigert den Start, wenn `OHRGANIZE_VARIANT` in der Umgebung
  nicht zur einkompilierten Variante passt (config.ts); eine v2-Lizenz
  fremder Ausgabe ist unbrauchbar wie eine Fremdbindung
  (`licenseState.ts` `variantMismatchReason`, Upload 400); der
  Desktop-Build prueft die Marker von server.cjs und Renderer-Assets vor dem
  Kopieren; `npm run check:variant -- --variant <id>` prueft alle Bundles
  (Marker vorhanden, keine fremden Marker, Signaturen ausgeschlossener
  Module fehlen). Der Installer heisst
  `oHRganize-Setup-<version>-<variante>.exe` (Branch dronivo:
  `oHRganize-Setup-<land>-<version>.exe`, siehe oben; `apps/desktop/scripts/dist.mjs`
  setzt `OHRGANIZE_VARIANT` fuer electron-builder); `appId` und
  `productName` bleiben gleich, sonst spaltete sich `%APPDATA%\oHRganize`.
- **Sichtbarkeit in den Clients:** `NAV_SECTIONS` ist die Sicht der
  Variante auf `ALL_NAV_SECTIONS` (`navSectionsForVariant`, Modul aus
  `AREA_MODULES` oder explizit `module`); Dashboard-Widgets und Kacheln
  filtern ueber `moduleEnabled(VARIANT, ...)`; das Portal ueber `module` an
  den NavItems. Test: `src/test/variantSmoke.ts`.

## Laender als Datendimension

- **Das Land kommt aus der Variante, nie aus einer Einstellung.**
  `VARIANT.country` (ISO-2, heute nur `DE`) entscheidet ueber Regionen,
  Feiertagsrecht, Kataloge, Formatierung und Exportadapter.
  `packages/shared/src/country.ts` ist die EINZIGE Quelle: `COUNTRY_CODES`,
  `COUNTRY_LABELS`, `REGIONS` (DE = die 16 Bundeslaender, AT und CH bewusst
  leer), `REGION_TERMS` (Bundesland bzw. Kanton), `regionCodesFor`,
  `regionsFor`, `isRegionOf`, `regionLabel`, `LOCALES`, `CURRENCIES`,
  `localeFor`, `currencyFor`. `BundeslandCode` und `BUNDESLAND_LABELS` in
  `common.ts` sind nur noch Aliasse auf `REGIONS.DE`.
  **Ein leerer Regionskatalog heisst "gibt es hier nicht":** `isRegionOf`
  laesst dann nur den Leerwert zu, und die Formulare blenden das Feld aus.
- **Region gegen Bundesland.** Datenbankspalte (`locations.bundesland`) und
  die bestehenden Antwortfelder heissen weiterhin `bundesland`; neue Felder
  heissen `region` und `country`. Die Kalender-APIs
  (`/api/absences/calendar`, `/api/me/calendar`) und die beiden
  Vorschauen (`/api/absences/preview`, `/api/me/leave-preview`) liefern
  beides, damit die Clients getrennt umgestellt werden koennen. Der
  `holidays`-Schluessel bleibt der Regionscode.
- **Land und Region einer Person** liefert ausschliesslich
  `regionForEmployee(employeeId)` (`modules/absences/service.ts`): Standort
  (`locations.country`/`locations.bundesland`), sonst `companyRegionDefaults()`
  (Land der Variante plus `defaultBundesland`). Sammelabfragen nutzen
  `REGION_SELECT_SQL` + `REGION_JOIN_SQL` + `regionSelectParams()` statt
  eigener COALESCE-Ausdruecke; die drei Duplikate von frueher sind damit weg.
- **Feiertage sind Daten, kein Code:** `HOLIDAY_RULES` in
  `core/holidays.ts` haelt je Land eine Regelliste (`date` | `easter` |
  `compute`, `regions`, Jahresfenster `from`/`to`).
  `holidaysForYear(year, country, region)` und
  `isHoliday(date, country, region)`; der Cache-Schluessel traegt das Land.
  Regressionsanker ist `src/test/fixtures/holidays-de.json` (8 Jahre mal 16
  Regionen, VOR dem Umbau erzeugt), geprueft von `src/test/holidaysTest.ts`.
  Eine leere Regelliste (AT, CH) ergibt ein Jahr ohne Feiertage.
- **Kataloge je Land** in `packages/shared/src/employees.ts`:
  `EMPLOYEE_TYPES_BY_COUNTRY`, `TAX_CLASSES_BY_COUNTRY`,
  `CHURCH_TAX_BY_COUNTRY` mit den Accessoren `employeeTypesFor`,
  `taxClassesFor`, `churchTaxOptionsFor` und `employeeTypeRulesFor`.
  Letztere streicht Pflichtfelder, fuer die das Land keinen Katalog hat
  (ohne Steuerklassen waere `tax_class` unerfuellbar). Backend
  (`modules/employees/validation.ts`) und Formular
  (`renderer/.../employeeForm.tsx`) lesen NUR ueber die Accessoren.
- **Adapter statt fester Formate:** Lohnexport
  (`modules/compensation/payrollExport/`, Registry `PAYROLL_EXPORTERS`,
  heute `lodas` und `lug` fuer DE) und Bescheinigungen
  (`modules/compensation/certificates/`, `CERTIFICATE_TEMPLATES` je Land,
  heute `de.ts`). Die Route `/export.datev` bleibt und schlaegt den Adapter
  aus der Einstellung `datevProgramm` nach; ein Land ohne Vorlage antwortet
  mit 501 statt mit deutschen Paragraphen.
- **DATEV-Lohnexport** (docs/datev-lohnexport.md): Alle Adapter lesen EINEN
  Kontext (`payrollExport/context.ts`: Snapshot des Laufs, Personalakte
  zum Exportzeitpunkt, genehmigte Fehltage des Monats gezaehlt wie
  `countAbsenceDays`, also ohne freie Tage der Arbeitswoche, Feiertage und Betriebsruhe, je
  Tag ein Eintrag mit Krankheit vor Urlaub; gelesen in Sammelabfragen) und
  EINEN Pruefbericht (`check.ts`). Was in welche Datei kommt, entscheidet
  allein `positions.ts` (Bewegungen, Festbezuege, Lohnarten je Datei);
  beide Adapter formatieren nur. Jede Meldung nennt mit `kinds` die
  Dateien, die sie betrifft, und `issuesForFile` (shared) filtert fuer
  Route (Sperre 409 `DATEV_EXPORT_BLOCKED`, Hinweisdaten) und Dialog
  gleich, auch nach den Personen in der Datei. Feldnamen
  (`LODAS_SATZ`), Wertelisten, Feldlaengen, Pruefziffern (IBAN,
  SV-Nummer, Steuer-ID) und die Einordnung jeder Position
  (`LODAS_POSITION_KIND`) stehen in `packages/shared/src/datev.ts`, nie in
  einem Adapter. Dateien sind Buffer in Windows-1252 (`cp1252.ts`, NFC),
  nie Strings. Wiederkehrende Bezuege gehen in der Vorgabe als
  Festbezuege mit den STAMMDATEN (`u_lod_psd_festbezuege`, feste
  `festbez_id` je Art, entfallene mit 0,00), nicht als monatliche Buchung;
  `datevFestbezuege` kehrt das nur fuer Lohnbueros um, die keine
  Festbezuege pflegen. Personengruppe nur beim Neueintritt (sonst
  ueberschriebe die Ableitung Korrekturen in LODAS). Berater- und
  Mandantennummer sind ab Werk LEER (Export gesperrt statt Demonummer;
  Migration `403_datev_demo_numbers` entfernt gespeicherte Demowerte).
  Schluesselfeld: `pnr` (Ziffern, verglichen als Zahl) oder mit
  `datevBetrieblichePnr` `pnr_betriebliche#psd` in ALLEN Saetzen, auch den
  Bewegungsdaten; Personalnummern werden auch gegen Profile ausserhalb des
  Laufs geprueft. **Rechte:** Pruefbericht und Export verlangen neben
  `verguetung` auch `personal: lesen` und `abwesenheit: lesen`
  (`assertDatevAccess` in payrollRoutes.ts), sonst waere der Export der
  Umweg an beiden Bereichen vorbei. Den Lauf auf „exportiert“ setzen nur
  Bewegungsdaten und CSV, und nur mit `verguetung: bearbeiten`
  (`markExported`). Kein HEAD auf beiden Exporten. Query `kind`/`scope`.
  Lohnartennummern gelten nur GESPEICHERT (`datevSettingsFrom` mischt keine
  Vorschlaege ein; die Seite belegt mit `DATEV_LOHNART_DEFAULTS` nur vor),
  die Art der Nummer bestimmt `lohnartNumberKind` (shared) fuer Seite,
  Positionsplan und Pruefbericht. Der Stundenlohn: `hourlyMonthCents`
  (shared) im Lauf, eingefrorene `hours` im Snapshot, dieselben Stunden im
  Export. Die Einstellungen schreibt nur `PUT /api/settings/datev` (in
  `LICENSE_OPEN_ROUTES`, Zuordnungen werden zusammengefuehrt, die Seite
  schickt nur Geaendertes). Jeder Export, auch CSV, schreibt
  `auditStandalone('payroll_run.export_file')` mit SHA-256. Tests:
  `src/test/datevTest.ts` (Dateien Zeile fuer Zeile) und
  `modules/compensation/smoke.ts`, beide in `npm test`.
- **Auswahllisten ueber die API:** `GET /api/regions[?country=]` liefert
  `{ country, country_label, regions }`; `GET /api/bundeslaender` bleibt als
  Alias. Beide stehen in `ALWAYS_ALLOWED` (`core/permissions.ts`), sonst
  saehe jede Rolle ohne `einstellungen` ein leeres Auswahlfeld.
  `defaultBundesland` wird gegen `isRegionOf(VARIANT.country, ...)` geprueft.
- **Formatierung:** `formatMoney(cents, locale, currency)` in `common.ts`,
  `formatEuro` ist die Huelle dafuer. Die Clients halten
  `apps/renderer/src/lib/locale.ts` und `apps/web/src/lib/locale.ts` mit
  `COUNTRY`, `LOCALE`, `CURRENCY`, `REGIONS`, `REGION_TERM`,
  `REGION_CODES`, `DEFAULT_REGION`. Neue oder angefasste Dateien nehmen
  `LOCALE` statt der Zeichenkette `'de-DE'`; die restlichen Fundstellen
  werden beim naechsten Anfassen umgestellt. `lang="de"` bleibt (UI-Sprache
  in allen drei Laendern Deutsch).
- **Schema bleibt variantenunabhaengig:** Migration `107_locations_country`
  ist additiv (`locations.country` mit Vorgabe `DE`,
  `employees.private_country`) und laeuft in jeder Variante.
  `private_country` ist bewusst NICHT in `EMPLOYEE_SELF_EDITABLE_FIELDS`:
  Ein Landeswechsel gehoert zur Meldung und damit in die Personalabteilung.

## Konventionen

- **Commits nennen ihre Kategorie-Issues:** am Ende der Betreffzeile als
  `#N`, mehrere erlaubt (Beispiel: `Portal Gehalt: ... #2 #11`), auch bei
  Merge-Commits. Die Issues im Repository sind Sammelkategorien, keine
  Einzelaufgaben: #1 Neue Features, #2 Bugfixes, #3 Performance-Fixes,
  #4 Design-Aenderungen, #5 Feature-Upgrades, #6 Feature-Downgrades,
  #7 Architektur, #8 Lizenzen, #9 Kundenverwaltung, #10 Test,
  #11 Textaenderungen. Gepushte Commits ohne Zuordnung bleiben, wie sie sind.
- **Sprache:** UI-Texte Deutsch, Code-Bezeichner Englisch. API-Fehlermeldungen
  Deutsch (sie werden dem Nutzer direkt angezeigt).
- **Datumswerte:** überall ISO-Strings `YYYY-MM-DD` (DB, API); Anzeige über
  `formatDate` aus `@ohrganize/shared` (TT.MM.JJJJ).
- **Geld:** Integer-Cent in DB und API; Anzeige über `formatEuro`.
- **Fehler:** einheitliches Schema `{ error: { code, message, details? } }`
  (`core/errors.ts`). Eingaben mit `parse(zodSchema, req.body)` validieren.
- **Audit:** Änderungen mit Begründungspflicht (z. B. Gehalt) schreiben über
  `core/audit.ts` ins zentrale `audit_log`. **Änderung und Audit-Eintrag
  stehen in EINER Transaktion** (`inTransaction`): Als getrennte Commits
  bliebe bei einem Absturz dazwischen eine Änderung ohne Protokoll, und das
  vollständige Protokoll ist ein Verkaufsargument. Im Callback kein `await`
  (bcrypt, Uploads davor). Was die Datenbank nicht zurückrollen kann, kommt
  NACH dem Commit: Dateien über `detachUnreferencedFile` (Datensatz, in der
  Transaktion, liefert, was der Audit-Eintrag als entfernt nennt) und
  `removeDetachedBlob` (Platte, danach); `deleteFileIfUnreferenced`
  löscht den Blob sofort und gehört deshalb nie in eine umgebende
  Transaktion. **Erzwungen:** `audit()` wirft außerhalb einer Transaktion,
  aber nur im Quelltextbetrieb (Entwicklung, alle Tests unter tsx); im
  gebündelten Betrieb setzt `apps/backend/scripts/build.mjs` per define
  `OHRGANIZE_BUNDLED`, und `audit()` schreibt den Eintrag trotzdem und meldet
  den Fehler im Log (die Änderung ist dort schon geschrieben, ein Wurf ließe
  sie ohne Eintrag). Beide Wege prüft `src/test/smoke.ts`
  (`setAuditThrowsOutsideTransaction`, nur für Tests). Einträge ohne Konto,
  die kein Request auslöst (Dienststart, getauschte Lizenzdatei), schreiben
  über `auditSystem()` (`user_id` NULL), bei einer Änderung in ihrem Commit.
  Einträge ohne fachliche Änderung (Anmeldung, Fehlversuch, Signatur,
  Lizenzdatei) schreiben ausdrücklich über `auditStandalone()`, und
  `src/test/auditTransactionCheck.ts` (Teil von `npm test`) prüft statisch,
  dass jeder `audit(`-Aufruf im Callback eines `inTransaction(` oder
  `.transaction(` steht. Die Smoke-Tests prüfen das Zurückrollen je Modul
  mit einem TEMP-Trigger `audit_kaputt` (5xx, nichts gespeichert).
- **Lange Listen blättern serverseitig** über `core/paging.ts` (`limit`
  höchstens 500, `offset`, `focus_id`; Antwort zusätzlich `total` und
  `offset`); im Client `components/Pagination.tsx` mit `usePageState`. Ohne
  `limit` bleibt eine Route ungeblättert, darauf verlassen sich Personalakte,
  Genehmigungsliste und Tests. Abwesenheitslisten zeigen als Vorgabe das
  laufende Jahr, `features/absences/YearSelect.tsx` bietet „Alle Jahre“:
  Die ganze Historie bleibt erreichbar, nichts wird ausgeblendet (das
  vollständige Protokoll ist ein Verkaufsargument). Regel samt Begründung:
  docs/modul-kontrakte.md, API-Stilregeln.
- **Indizes:** Jede neue Spalte mit `REFERENCES files(id)` oder
  `REFERENCES users(id)` bekommt einen (Teil-)Index `WHERE col IS NOT NULL`
  in der Migration ihres Moduls: Signatur und Aufräumer fragen alle
  `FILE_REFERENCES` je Datei ab, die Kontolöschung setzt jede Kontospalte
  per `UPDATE … WHERE col = ?` zurück, und ohne Index liest jede dieser
  Abfragen ihre ganze Tabelle (gemessen: Konto löschen 12 s bei 500 000
  Audit-Zeilen). Ausnahme ist `survey_responses` (bewusst ohne Index).
- **Mitarbeiterliste:** Spaltenauswahl und Format der Betriebszugehörigkeit
  liegen pro Gerät im localStorage (`ohrganize.employeeList`) — wie die
  Dashboard-Konfiguration eine Arbeitsplatz-, keine Firmeneinstellung. Die
  Spaltendefinition steht in `EMPLOYEE_LIST_COLUMNS` (`shared/employees.ts`);
  `fixed: true` (Name, Personalnummer) bleibt immer sichtbar. Alle Auswahlfilter
  sind **Listen** und werden kommagetrennt übergeben (`employee_type=vollzeit,werkstudent`);
  mehrere Werte eines Filters verodern, verschiedene Filter verunden.
  Sortierfelder sind eine Whitelist in `employeeRoutes.ts` (`SORT_COLUMNS`) —
  der Wert geht direkt ins SQL. `personnel_number` ist bewusst **nicht** Teil
  von `fields=lite`: Diese schlanke Form ist Kontrakt für andere Module.
  Filter und Sortierung (ohne Suchbegriff) liegen ebenfalls je Gerät
  (`ohrganize.employeeList.filters`), damit sie Zurück aus der Akte und einen
  Neustart überleben; gespeicherte IDs, die es nicht mehr gibt, fallen beim
  Laden der Auswahllisten weg.
- **Gehaltsübersicht** (`GET /api/compensation/salaries`): Spalten je Gerät
  wählbar (`ohrganize.salaryList`, `SALARY_COLUMNS` in `SalariesPage.tsx`):
  Wochenstunden, FTE (Einstellung `fullTimeWeeklyHours`, Vorgabe 40),
  Vollzeitgehalt (`fullTimeBasePayCents` in `shared/compensation.ts`: nur
  Grundgehalt und Stundenlohn, auf die Vollzeit-Wochenstunden hochgerechnet),
  Stundenlohn (vereinbart oder aus Monatsbrutto und `contractMonthHours`
  gerechnet), Jahresbrutto (12 × Monatsbrutto, ohne variable Vergütung),
  Extras (Bonusarten des laufenden Jahres, Link auf
  `/verguetung/boni?person=`), letzte Gehaltsanpassung (jüngster gültiger
  Beginn einer Komponente aus `BASE_PAY_KINDS`) und letzte Änderung (jede
  Komponente). Reiter Aktiv, Ausgeschieden und Alle filtern im Client
  (`ohrganize.salaryList.status`, Vorgabe Aktiv).
- **Tabellen sortieren und verschieben (alle Hauptlisten):** Spaltenköpfe über
  `components/SortableTh.tsx`, Stand je Gerät unter
  `ohrganize.tableSort.<tabelle>`. Clientseitig sortierte Listen nutzen
  `lib/useTableSort.ts` mit einer Konstanten `{ spalte: (zeile) => wert }`
  außerhalb der Komponente; die Regeln (deutsche Reihenfolge, Ziffern als
  Zahl, leere Werte immer am Ende, Klickfolge, Prüfen gespeicherter Stände)
  stehen DOM-frei in `packages/shared/src/tableSort.ts` (Test
  `src/test/tableSortTest.ts`). Serverseitig geblätterte Listen (Alle
  Anträge, Ablage) sortieren im Backend über `sort`/`dir` mit Whitelist; ein
  `focus_id`-Absprung unter anderer als der Vorgabesortierung ermittelt die
  Seite per `ROW_NUMBER()`. Breite Tabellen stehen in
  `components/TableScroller.tsx` statt `<div className="hm-table-wrap">`:
  Ziehen mit der Maus verschiebt waagerecht (der Klick danach öffnet keine
  Zeile), die Scrollleiste klebt am unteren Fensterrand. Die Karte drumherum
  schneidet dafür mit `overflow: clip` (`.hm-card:has(.hm-table-scroll)`),
  und der Abstand stammt aus `--page-pad-bottom` (layout.css).
- **Seitenleiste ist je Gerät sortierbar** (Einstellungen → Seitenleiste):
  Reihenfolge der Abschnitte im localStorage (`ohrganize.sidebar`,
  `layout/sidebarConfig.ts`), Dashboard immer ganz oben, System/Einstellungen
  immer ganz unten. Abschnitte tragen dafür einen stabilen `key` in
  `layout/nav.ts`; ein neuer Abschnitt braucht einen und hängt sich bei
  bestehenden Konfigurationen hinten an.
- **Dashboard aus Sicht der HR** (`renderer/src/features/dashboard/`): Oben die
  Bereichsleiste (`AreaBand.tsx`, horizontale Scroll-Leiste, ein Eintrag je
  Bereich genügt): je Bereich die Zahl, die die HR zuerst wissen will
  (Abwesenheit: heute abwesend, nicht die Anträge), dazu ein
  Benachrichtigungs-Quadrat, rot mit Zahl für offene Punkte, grau mit Sanduhr,
  wenn nur etwas läuft. Die Rangfolge, Datumstexte und das Umsortieren stehen
  DOM-frei in `packages/shared/src/dashboard.ts` (Test
  `src/test/dashboardLogicTest.ts`). Ein Klick auf einen Bereich filtert die
  Widgets, „Anpassen“ bietet dann nur dessen Widgets an. Widgets sind pro Gerät
  wählbar, per Ziehen oder Pfeiltasten anordbar (`SortableGrid.tsx`, ohne
  Fremdbibliothek) und halb oder ganz breit; Registry samt Bereich und
  localStorage `ohrganize.dashboard` (Fassung 2; Fassung 1 mit Kennzahlen wird
  übernommen) in `dashboardConfig.ts`. Neue Module registrieren ihre Widgets in
  `WIDGET_DEFS`. Die Daten liefert `dashboardModel.ts` aus den Endpunkten der
  Fachseiten, meist unter deren Query-Keys; eigene Keys liegen unter dem Präfix
  der Fachseite (Invalidierung per Präfix trifft sie mit, nie per exaktem Key
  oder setQueryData darauf verlassen), jede Abfrage nur mit Leserecht aus `allowed_areas` (sonst
  403 mit Toast), und gelesen wird `data` nur mit diesem Recht (eine
  abgeschaltete Abfrage liefert sonst ihren alten Cache). Rot und „Aufgaben für
  Sie“ zählen nur Erledigbares (`actionable`: Recht `bearbeiten` und keine
  Entscheidung, die das Backend nach Vier-Augen abweist; beim Gehalt zählt der
  Antragsteller `requested_by_user_id`, sonst die eigene Person). Diese Regeln
  stehen EINMAL in `packages/shared/src/fourEyes.ts`, Backend-Prüfung und
  Dashboard rufen dieselben Funktionen. Heute
  Abwesende samt Rückkehrtag (Feiertage, Betriebsruhe, anschließende
  Abwesenheiten) kommen aus `GET /api/absences/today`. Den Spinner gibt es nur
  beim ersten Aufbau; danach lädt eine neue Abfrage nur in ihrem Widget. Fehlt
  einer Quelle die Antwort (Fehler, ohne Netz pausiert), sagt das Widget es und
  die Leiste meldet „Daten unvollständig“ (`dashboardSourceStatus` in shared). Genehmigen geht direkt, Ablehnen
  (Begründung) und alles andere öffnet die Fachseite beim Vorgang
  (`?antrag=`, `?employee=`). Was nur nicht gewählte Widgets an Offenem
  zeigen, trägt der „Anpassen“-Knopf (und je Widget die Galerie); abgeglichen
  wird über Aufgabenschlüssel: Jedes Widget mit offenen Punkten nennt sie in
  `widgetOpenKeys` (Anträge nur über `requestTaskKey`), gerechnet wird in
  `uncoveredBreakdown` (shared/dashboard.ts). Fließtext schreibt den Monat aus
  (`formatDateInText`), kompakte Spalten bleiben numerisch.
- **Schrift:** Creato Display (Hausschrift der Website) aus dem Workspace-Paket
  `packages/fonts`; beide Clients importieren `@ohrganize/fonts/creato-display.css`
  in `main.tsx`, die Familie steht in `--font-sans` beider tokens.css. Drei
  Stellen können die Variable nicht lesen und nennen die Familie deshalb
  selbst (bei einem Wechsel mitziehen): der SVG-Export in
  `features/employees/OrgChart.tsx`, das Inline-SVG in `OrgPage.tsx` und
  `ABSENCE_BAR_LABEL_FONT` in `packages/shared/src/absences.ts` (Canvas-Textmaß
  für die Kalenderbalken, muss `.hm-cal__bar-label`/`.pt-cal__bar-label`
  spiegeln). Zweitschrift ist Plus Jakarta Sans Variable
  (`@fontsource-variable/plus-jakarta-sans`, wie auf der Website): erste
  Rückfallschrift in `--font-sans` für Zeichen, die Creato nicht hat, und
  über `--font-numeric` die Familie an JEDER Stelle mit
  `font-variant-numeric: tabular-nums` (Creato hat keine Tabellenziffern,
  Jakarta schon). Wer `tabular-nums` setzt, setzt auch
  `font-family: var(--font-numeric)`. Die Familie ist statisch (7 Schnitte, kein SemiBold); die
  Oberfläche nutzt weiterhin Zwischengewichte (550, 600, 650 usw.), und die
  `font-weight`-BEREICHE in der Stildatei entscheiden, welcher Schnitt sie
  trägt (bis 479 Regular, 480 bis 599 Medium, 600 bis 749 Bold). Gewichte im
  Code deshalb NICHT auf 500/700 „normalisieren“: Die Stufen der Oberfläche
  hängen an den Bereichen. Hintergrund: docs/entscheidungen.md.
- **Themes:** Vier Farbschemata (Hell/Dunkel/Rosé/Silber) leben ausschließlich
  als CSS-Variablen-Blöcke in `design/tokens.css` (`:root[data-theme='…']`),
  Umschaltung über `design/theme.ts` (localStorage `ohrganize.theme`). Neue
  UI-Farben deshalb NIE hartkodieren, sondern immer über bestehende Variablen —
  im Dunkel-Theme ist die Grau-Rampe invertiert (gray-25 = dunkelste Fläche).
  SVG-Exporte (Organigramm) lösen Variablen zur Renderzeit über
  `getComputedStyle` in konkrete Werte auf. Das Web-Portal führt dieselben
  vier Themes: `apps/web/src/design/tokens.css` + `theme.ts` spiegeln die
  Renderer-Werte 1:1 (Wahl im Portal unter Profil → Darstellung) —
  Token-Änderungen immer in BEIDEN tokens.css nachziehen.
- **Tooltips:** nie das native `title`-Attribut (OS-Optik, nicht themebar,
  träge, unstrukturiert), sondern `components/Tooltip.tsx`. Es rendert per
  Portal an `<body>` mit `position: fixed` und wird deshalb — wie `Popover` —
  von keinem `overflow: hidden` abgeschnitten. Farben ausschließlich über
  `--tooltip-bg`/`--tooltip-text` (je Theme, in beiden tokens.css). Inhalt
  strukturiert statt Fließtext: `.hm-tooltip__title` (Was) + `.hm-tooltip__line`
  (Details), Werte mit „·“ getrennt, keine Sätze. Nur dort einsetzen, wo er
  etwas sagt, was die Fläche nicht schon zeigt (kein Datums-Tooltip auf jeder
  Kalenderzelle). `title` bleibt allein für Nicht-React-Ausgaben (SVG-Export).
  Bestehende `title`-Attribute werden beim nächsten Anfassen der Datei migriert.
- **Organigramm:** zwei Darstellungen unter Personal → Organisation. Das
  **Personen-Organigramm** (`features/employees/OrgChart.tsx`; Baum, Layout
  und Suche ohne DOM in `packages/shared/src/orgChart.ts`, weil das Portal
  dieselbe Ansicht zeichnet: `apps/web/src/pages/OrgPage.tsx` über
  `GET /api/me/org-chart`, projiziert auf Name, Titel, Zuordnung und Foto)
  hängt jede aktive Person unter ihren Vorgesetzten; Geschwister stehen
  Zweige vor Blättern, darin nach Abteilung gruppiert (die der leitenden
  Person zuerst, dann alphabetisch) und je Abteilung nach Nachnamen
  (`buildOrgModel`, Test `src/test/orgChartTest.ts`);
  `GET /api/org/chart` (`buildOrgChart` in `orgRoutes.ts`) liefert dafür
  `parent_id` fertig aufgelöst: `manager_id`, sonst Teamleitung, sonst die
  nächste Abteilungsleitung aufwärts (`parent_source`), Ringe aufgetrennt,
  Fotos signiert. Die Abteilungsfarben sind die Tokens `--org-1…6` (in
  BEIDEN tokens.css). Der **Abteilungsbaum** (`GET /api/org/tree`) bleibt
  in der Desktop-App als zweite Ansicht und speist den Struktur-Tab. Karten
  sind HTML auf einer
  per Transform bewegten Fläche mit `overflow: clip` (nicht `hidden`: der
  Browser scrollt einen hidden-Container beim Fokussieren still mit); der
  SVG-Export zeichnet die Karten getrennt nach. Deep-Link aus der
  Personalakte: `/personal/organisation?tab=organigramm&person=<id>`.

## Modul-Erweiterungspunkte (parallel konfliktfrei)

Jedes Fachmodul fasst **nur eigene Dateien** an; die Verdrahtung existiert bereits:

| Was | Wo | Hinweis |
|---|---|---|
| SQL-Migrationen | `backend/src/db/migrations/<NNN>_<modul>.ts` | Nummernkreise: 0xx Core, 1xx Personal, 2xx Abwesenheit, 3xx Leistung (inkl. 310 Führung), 4xx Vergütung, 5xx Kommunikation, 6xx Recruiting, 7xx Verwaltung. Array in der Moduldatei füllen, `index.ts` nicht anfassen. Wer schutzwürdige Daten entfernt: optionaler TypeScript-Schritt `run` (gleiche Transaktion) mit `rebuildTableInKeyOrder` statt DROP COLUMN/DELETE allein, Regel unter „Verschlüsselung im Ruhezustand“. |
| API-Routen | `backend/src/modules/<modul>/` | `routes.ts` exportiert das Fastify-Plugin (bereits registriert). |
| OpenAPI | `backend/openapi/<modul>.paths.yaml` | Nur ein top-level `paths:`-Block; Merge via `npm run openapi -w apps/backend`. Text mit `: ` oder ` #` immer in Anführungszeichen (sonst Parserfehler bzw. still abgeschnitten), innerhalb von `{ ... }` auch Text mit `,`. `npm test` prüft mit `merge-openapi.mjs --check` (js-yaml, kommt NUR über electron-builder mit; fällt es dort weg, scheitert `npm test`, dann js-yaml als devDependency abstimmen). |
| Shared-Typen | `packages/shared/src/<modul>.ts` | Bereits aus `index.ts` re-exportiert. |
| Seiten | `renderer/src/features/<modul>/` | `routes.tsx` exportiert `RouteObject[]` — Pfad-Kontrakt steht in `layout/nav.ts`, exakt diese Pfade implementieren. |

Verbindliche Schnittstellen zwischen den Modulen (Kerntabellen-Schema,
API-Stilregeln, Renderer-Bausteine): **`docs/modul-kontrakte.md`**. Kurzfassung:
API-Felder sind snake_case wie in der DB, Antworten benannte Objekte
(`{ employees: [...] }`), keine neuen npm-Abhängigkeiten ohne Abstimmung.

## Fallstricke (bereits erlebt oder bewusst umschifft)

- **`vite.config.ts` braucht `base: './'`** — ohne das zeigen Asset-Pfade im
  file://-Betrieb der Desktop-App ins Leere. Aus demselben Grund `createHashRouter`,
  nicht `createBrowserRouter`.
- **Migrationen sind TS-Module mit SQL-Strings, keine .sql-Dateien** — das Backend
  wird für die Desktop-App zu einer einzigen `server.cjs` gebündelt; Datei-Globs
  über ein Migrationsverzeichnis würden dort nicht existieren.
- **better-sqlite3 ist die einzige native Abhängigkeit.** Sie steht bewusst auch in
  den Dependencies von `apps/desktop`, damit electron-builder sie für die
  Electron-ABI neu baut/prebuildet. Im esbuild-Bundle als `--external` markiert.
- **`better-sqlite3` ist ein npm-Alias auf `better-sqlite3-multiple-ciphers`**
  (dieselbe Versionsnummer, dieselbe Schnittstelle, dazu die Verschlüsselung;
  Spec `npm:better-sqlite3-multiple-ciphers@<version>` in den drei
  Workspaces, Lockfile-Eintrag `node_modules/better-sqlite3` mit `name`).
  Importe, `--external`, `npm rebuild better-sqlite3`, `reset-native.mjs` und
  die Ladeproben der Deploy-Skripte nennen deshalb weiter `better-sqlite3`.
  Vier Folgen: Der Eintrag in `allowScripts` trägt den ECHTEN Paketnamen;
  Fertigpakete für eine Electron-ABI stehen im GitHub-Release des Forks, nicht
  des Originals; **`npm install` tauscht ein vorhandenes Modul nicht aus**,
  weil npm bei einem Alias nur die Versionsnummer vergleicht (das Original
  gleicher Version gilt als passend, und dann kann die Datenbank nicht
  verschlüsselt werden; `applyKey` in `db/encryption.ts` bricht mit Erklärung
  ab) und **`npm dedupe` hebt nebenbei fremde Pakete an**. Eine
  Versionsanhebung deshalb so: Spec in den drei `package.json`, Eintrag in
  `allowScripts`, im Lockfile `version`, `resolved` und `integrity` des einen
  Eintrags von Hand, dann `npm ci`. `scripts/release-server.mjs` schreibt den
  Alias in das gekürzte Manifest des Server-Archivs.
- **`allowScripts` in der Root-`package.json` ist ein echtes npm-Feld (ab 12)
  und hängt am Lockfile.** npm sperrt seit dieser Fassung die
  Installationsskripte von Abhängigkeiten; freigegeben ist, was dort als
  `paket@version` steht. Festnageln kann npm einen Eintrag aber nur, wenn der
  `package-lock.json` eine `resolved`-URL dazu mitbringt. Genau das fehlte
  lange (Lockfile ohne Registry-Zugriff erzeugt), und damit passte **kein**
  Eintrag: better-sqlite3 bekam seine native Bibliothek nicht, `npm ci` meldete
  trotzdem Erfolg, der Build lief durch, und erst der erste `new Database`
  brach mit „Could not locate the bindings file" ab. Zwei Folgerungen für
  jeden, der hier etwas ändert: **Ein Paket mit Installationsskript neu
  aufnehmen heißt, es in `allowScripts` einzutragen** (sonst läuft es nicht),
  und **eine Versionsanhebung macht den Eintrag ungültig** — das ist Absicht,
  will aber nachgezogen werden. Prüfen lässt sich der Zustand mit
  `npm install-scripts ls`. Als Kontrolle nach `npm ci` taugt nur
  `node -e "new (require('better-sqlite3'))(':memory:')"` — ein blosses
  `require()` lädt die Bindung noch nicht. Hintergrund:
  docs/entscheidungen.md.
- **CORS `origin: true` ist Absicht:** Prod-Renderer lädt über file:// (Origin
  `null`). Das Backend bindet dafür ausschließlich an 127.0.0.1.
- **OneDrive-Arbeitsverzeichnis:** `node_modules`/Builds können durch die
  Synchronisierung gebremst oder gesperrt werden. Bei ERR_EPERM/EBUSY zuerst an
  OneDrive denken.
- **SQLite-Präzedenz:** `||` bindet stärker als `+`. Arithmetik in
  Konkatenationen immer klammern, sonst kommen Zahlen statt Strings zurück
  (Details in docs/entscheidungen.md).
- **better-sqlite3-Typings:** bei mehreren Bind-Parametern Array-Binding
  verwenden (`.all([a, b])`), die variadische Form scheitert am Typecheck.
- **Die Electron-Version steht an ZWEI Stellen.** Neben der Range in
  `apps/desktop/package.json` gibt es die feste Zahl `electronVersion:` in
  `apps/desktop/electron-builder.yml` (electron-builder kann die Range wegen
  des Workspace-Hoistings nicht auflösen). Wer nur eine anhebt, baut still
  weiter mit der alten Fassung — beim Sicherheitsupdate hieße das: `npm audit`
  gibt Entwarnung, der Installer trägt die Lücke aus. `scripts/build.mjs`
  bricht deshalb bei Abweichung ab. **Und vor jedem Electron-Sprung zuerst
  prüfen, bis zu welcher Electron-ABI `better-sqlite3` Fertigpakete
  veröffentlicht** (GitHub-Release der jeweiligen Fassung) — darüber hinaus
  müsste jede Baumaschine die native Bibliothek übersetzen.
- **Nach `npm run dist:win`: `npm rebuild better-sqlite3` ausführen** —
  electron-builder baut das Modul in-place auf die Electron-ABI um, danach
  scheitern tsx/Smoke-Tests mit ABI-Fehlern, bis die Node-Variante
  wiederhergestellt ist. Die Gegenrichtung ist abgesichert: `dist:*` löscht
  vorher `better-sqlite3/build` (reset-native.mjs), weil electron-builder den
  Umbau sonst wegen eines übrig gebliebenen `.forge-meta`-Markers überspringt
  und die falsche ABI einpackt (Details in docs/entscheidungen.md).
- **Embedding-Bundle `server.cjs` kommt aus `src/server.ts`** (nur Exporte);
  `src/index.ts` ist der CLI-Einstieg mit Selbststart und wird separat zu
  `cli.cjs` gebündelt. Nicht verwechseln — Details in docs/entscheidungen.md.
- **`password-worker.cjs` muss neben `server.cjs` bzw. `cli.cjs` liegen**
  (`apps/backend/scripts/build.mjs` baut ihn, der Desktop-Build und
  `release-server.mjs` nehmen ihn verpflichtend mit). Er wird per `eval`
  aus dem gelesenen Inhalt gestartet, nicht über den Pfad: In der .exe
  liegt `dist/` im `app.asar`, und verlässlich liest dort nur `fs` im
  Hauptthread. Fehlt er, rechnet bcrypt synchron wie früher (Warnung im
  Journal). Unter tsx lädt der Pool `passwordWorker.ts` direkt. Beim Pool
  den `message`-Listener VOR `unref()` anmelden, sonst hält ein untätiger
  Worker jeden Testprozess offen (erlebt).
- **Seitencache 64 MB, erst NACH den Migrationen** (`enlargePageCache` in
  `db.ts`, aufgerufen in `buildServer`): Die Vorgabe des Builds sind 16 MB,
  und jede Seite außerhalb muss SQLCipher erneut entschlüsseln. Vorher
  gesetzt, trüge das VACUUM nach Migrationen den größeren Cache mit, und
  dessen Obergrenze (300 MB Nutzdaten unter MemoryHigh=512M) ist mit dem
  kleinen gerechnet.
- **`OHRGANIZE_TOKEN_TTL` ist eine Sekundenzahl:** `config.ts` rechnet selbst
  um und gibt Zahlen an @fastify/jwt weiter (das Zahlen als Sekunden nimmt).
  Eine Zeichenkette aus Ziffern hätte @fastify/jwt als Millisekunden gelesen,
  und `0` ergab Tokens ganz ohne Ablauf; beides verhindert jetzt den Start.
- **Zwei getrennte Datenbanken:** Die Dev-DB liegt in `apps/backend/data`
  (`npm run seed`), die **installierte App** in `%APPDATA%\oHRganize\data` (aus
  Electrons userData, abgeleitet vom `productName` "oHRganize"). `npm run seed`
  füllt NUR die Dev-DB; für die installierte App `npm run seed:desktop -- --force`
  (App vorher schließen — SQLite-Dateisperre). Ein frisch installiertes Programm
  startet absichtlich leer (nur Admin-Login).
- **`licenseKeys.ts`: neuer Schlüssel = neuer Eintrag, alter bleibt bis alle
  Kunden neu signiert sind; sonst fällt deren Server nach dem Update in den
  Nur-Lese-Betrieb.** Lizenzen nennen ihren Schlüssel über `kid`; ein Server
  ohne passenden Eintrag hält die Datei für unbrauchbar. Ablauf in
  docs/lizenzierung.md, Abschnitt 3.1.
- **Kanal ist eine Funktion der Version, kein eigenes Feld.** `channelOf`
  (`packages/shared/src/version.ts`): `1.2.0` ist `stable`, eine Version mit
  Vorabkennung alpha, beta oder rc ist `beta` (Branch dronivo: eine
  Kundenkennung wie `1.0.0-dronivo` bleibt `stable`); `/api/health` meldet `channel`, die Titelleiste
  zeigt eine Beta als Abzeichen. **Falle:** `compareVersions` ordnet seither
  semver-richtig, also ist `1.1.0-beta.1` AELTER als `1.1.0` und
  `isAtLeast('1.1.0-beta.1', '1.1.0')` falsch. Soll eine Beta derselben
  Nummer im Umlauf sein, muss `MIN_CLIENT_VERSION` auf die Beta zeigen.
- **Ein Release baut `npm run release`** (`scripts/release.mjs`): Version
  ueber alle Workspaces, Commit und Tag, je Variante Build plus
  `check-variant` plus Server-Archiv plus Installer, dann je Variante ein
  `release.json` (Version, Kanal, Variante, Artefakte mit sha256,
  `min_*`, Commit) signiert ueber `ssh-keygen -Y sign -n ohrganize-release`;
  Vertrauensanker `deploy/ohrganize-release.allowed_signers` (Schluessel
  getrennt vom Lizenzschluessel, alte Zeilen bleiben bis zum Ende der
  Rotation). Ablage `release/<version>/<kanal>/<variante>/`; zum Schluss
  `npm rebuild better-sqlite3`, weil `dist:win` die ABI umbaut.
- **Serverauslieferung ist das Release-Archiv, nicht das Repo.**
  `npm run release:server` (`scripts/release-server.mjs`) baut Backend und
  Portal EINER Variante (`--variant`, sonst `OHRGANIZE_VARIANT`, sonst die
  Vorgabe des Registers) und packt
  `release/ohrganize-server-<variante>-<version>.zip` (Branch dronivo:
  `ohrganize-server-<land>-<version>.zip`, siehe oben; Ablage ueber `--out`
  umlenkbar): nur `cli.cjs`, `backup.cjs` und die Betreiberwerkzeuge, sobald
  der Build sie erzeugt (minifiziert, **ohne** `.map`, die den Quelltext
  wieder lesbar machten), dazu `VARIANTE.txt` und ein unsigniertes `release.json`,
  `apps/web/dist`, `deploy/`, Betriebsdokumente und ein auf `better-sqlite3`
  gekürztes `package.json`/`package-lock.json` (aus dem Root-Lockfile
  abgeleitet, samt `allowScripts`-Eintrag). Die Pfade spiegeln das Repo, weil
  Units und `install-service.ps1` `apps/backend/dist/cli.cjs` kennen. Das
  Backend-Build läuft mit `--minify --legal-comments=none --sourcemap=external`;
  Textdateien unter `deploy/` werden im Archiv auf LF normalisiert (`.ps1` auf
  CRLF), weil die Windows-Arbeitskopie CRLF trägt und ein CR in einer Unit
  `ExecStart` bricht.
  **Windows-Einrichtung in einem Lauf:** `deploy/windows/setup-server.ps1`
  (Archiv → npm ci → Portal → env → Dienst → Caddy → Firewall → Sicherung →
  Abnahme, idempotent, ruft die drei Einzelskripte auf). Zwei 5.1-Fallen darin
  bewusst umschifft: `2>$null` an nativen Programmen wirft unter
  `$ErrorActionPreference = Stop` (deshalb `Invoke-Quiet`), und ein
  Funktionsparameter darf nicht `$Args` heißen (automatische Variable —
  Argumente kommen leer an). Die Ausgabe steht auch unter Windows in der
  env-Datei (`Set-EnvVariant` in setup-server.ps1, geprueft vor dem Anhalten
  des Dienstes) und in der Dienstumgebung (`Sync-ServiceVariant` in
  update-server.ps1, bei jedem Update abgeglichen und bei Fehlstart
  zurueckgenommen); ein Archiv fremder Ausgabe kommt so auch bei gestopptem
  Dienst nicht durch. Archivpfade ueber `.ProviderPath` aufloesen, sonst
  scheitert .NET (ZipFile) an UNC-Pfaden.
  Gegenstück für den Arbeitsplatz: `deploy/windows/setup-workstation.ps1`
  (App still installieren, `config.json` ohne BOM mit Adresse und Pin,
  Erreichbarkeit, Start; `npm run dist:win` legt es neben den Installer).
  `npm run lizenz -- protect` verschlüsselt einen bestehenden Schlüssel
  nachträglich, ohne kid-Wechsel.
- **Betreiberwerkzeuge (`apps/backend/src/scripts/`).** `status.ts`
  (Zustand einer Instanz: Installations-ID, Lizenz, Plaetze, Zaehlungen,
  ausstehende Migrationen; `--json` fuer Skripte), `admin-reset.ts`
  (Passwort neu setzen, Sitzungen entwerten, Audit-Zeile mit `user_id NULL`)
  und `migrate-check.ts` (Migrations-Probelauf auf einer Kopie per `VACUUM INTO`).
  Drei Regeln gelten fuer jedes weitere Werkzeug, sie stehen ausfuehrlich in
  `scripts/toolkit.ts`:
  **kein Import von `config.ts`** (der Import legt Verzeichnisse an und
  erzeugt `secret.key` mit den Rechten des Aufrufers; das Datenverzeichnis
  kommt aus `--data-dir`), **kein Lauf als root** (`refuseRoot`; ein Zugriff
  als root legt `-wal`/`-shm` mit falschem Eigentuemer an, danach startet der
  Dienst nicht mehr; auf Windows greift die Regel mangels `process.getuid`
  nicht) und **`variantBanner()` in der Ausgabe** (sonst laesst esbuild den
  Variantenmarker weg und das Bundle ist keiner Ausgabe mehr zuzuordnen).
  Deshalb liegt `migrateDatabase` in `db/migrateDatabase.ts` ohne `db.js`.
  `apps/backend/scripts/build.mjs` baut die drei Einstiege automatisch,
  sobald sie existieren; `release-server.mjs` nimmt sie ins Archiv.
- **conspectus ist das Register des ANBIETERS** (`tools/conspectus`, eigener
  Workspace, `npm run conspectus -- --help`). Es kennt Kunden, Hosts,
  Instanzen, ausgestellte Lizenzen, Releases und Rollouts und stellt Lizenzen
  ueber denselben Baustein aus wie `npm run lizenz`
  (`core/licenseIssue.ts`). Drei Regeln, die es von einem Notizzettel
  unterscheiden: Das Register liegt AUSSERHALB des Repositories
  (`OHRGANIZE_CONSPECTUS_DIR` ist Pflicht, Pfade im Repo und in
  synchronisierten Ordnern werden abgewiesen); Ausgabe und Installations-ID
  einer Lizenz werden aus der Instanz NACHGESCHLAGEN statt eingetippt; und
  eine v2-Datei entsteht nur, wenn die Instanz v2 LESEN kann (`license_format`
  aus dem Bericht, nicht die Versionsnummer, denn eine Mindestserverversion
  gibt es nicht). Die Umstelllogik eines Rollouts steht NICHT hier, sondern in
  `deploy/ohrganize-update.sh` auf dem Host; conspectus schickt hin, ruft auf
  und schreibt mit. Betreiberdoku: `docs/betrieb-anbieter.md`,
  Test: `tools/conspectus/src/test/smoke.ts` (Wegwerf-Register in `os.tmpdir()`,
  eigenes Schluesselpaar, laeuft bei `npm test` mit).
- **Hosting: Programm je Instanz als Symlink.**
  `/opt/ohrganize/releases/<variante>-<version>` ist das entpackte Archiv,
  `/opt/ohrganize/kunden/<kunde>` und
  `/srv/ohrganize-web/kunden/<domain>` sind Symlinks darauf. Das Pinnen einer
  Instanz IST dieser Symlink, und der Rueckweg aus einem misslungenen Update
  auch. `deploy/ohrganize-update.sh` (Pruefsumme, Signatur, Ausgabe gegen
  env-Datei UND `/api/health`, `npm ci`, better-sqlite3-Probe,
  Migrations-Probelauf auf Kopien, dann je Instanz Sicherung, stop, Symlink,
  start, Health, bei Fehler Ruecknahme samt Markerdatei
  `.update-fehlgeschlagen`) und das Windows-Gegenstueck
  `deploy/windows/update-server.ps1`. Gemeinsame Pfade und Hilfsfunktionen:
  `deploy/ohrganize-lib.sh` (nur EINMAL, sonst driften Provisionierung und
  Update auseinander). `ohrganize-provision.sh` kann ausserdem `status`,
  `id`, `lizenz`, `passwort`, `pin`, `pausieren`, `fortsetzen`, `restore`
  und `check`; alle Node-Aufrufe ueber `runuser -u $DIENST_BENUTZER`.
  Leseisolation zwischen den Instanzen ueber
  `TemporaryFileSystem=/var/lib/ohrganize:ro` plus `BindPaths=.../%i` in
  beiden Units (`ReadWritePaths` allein verhindert nur das Schreiben),
  dazu Ressourcengrenzen. `OHRGANIZE_QUIET_INITIAL_PASSWORD=1` haelt das
  Initialpasswort aus dem Journal; abgeholt wird es mit
  `provision.sh passwort <kunde>`.

## Häufige Kommandos

```bash
npm run dev            # Backend (3001) + Renderer (5173) + Web-Portal (5174) parallel
npm run dev:desktop    # Electron-Fenster gegen den Dev-Stack
npm run typecheck      # alle Workspaces
npm run seed           # Demo-Daten
npm run build:web      # statisches Portal-Build → apps/web/dist
npm run dist:win       # kompletter Windows-Installer (NSIS) → apps/desktop/release
npm run release -- --version 1.1.0 --variants de-vollversion --issues "#1"   # vollstaendiges Release je Variante, signiertes Manifest; --issues: Kategorie-Issues des Release-Commits
npm run release:server # Server-Release-Archiv einer Variante (--variant, --out) → release/
npm run lizenz -- …    # Lizenzwerkzeug des Anbieters: keygen | keys | sign | inspect (docs/lizenzierung.md)
npm run conspectus -- …  # Register des Anbieters: kunde | host | instanz | lizenz | release | rollout | check (docs/betrieb-anbieter.md)
```

Login bei Frischinstallation: `admin@ohrganize.de` mit einem **zufällig
erzeugten** Passwort — einmalig auf stdout und in
`<dataDir>/initial-admin-password.txt` (0600). Der erste Login erreicht nur
`/api/auth/me` und `/api/auth/password` (`users.must_change_password`, 403
`PASSWORD_CHANGE_REQUIRED`) und erzwingt damit den Wechsel. Für Tests und
skriptierte Abläufe gibt `OHRGANIZE_INITIAL_ADMIN_PASSWORD` das Passwort vor
(nur beim allerersten Start ausgewertet, dann ohne Wechselzwang) —
**nicht auf Produktivsystemen**.

`npm run seed` ist **ausschließlich Dev** und legt Konten mit fest
dokumentierten Passwörtern an: drei weitere Admin-Konten (sabine.berger@,
jurgen.wilms@, melanie.sonntag@ohrganize.de / `ohrganize2026`) und vier
Portal-Konten (deniz.aydin@, marta.kowalczyk@, leonie.vogt@,
samuel.okafor@ohrganize.de / `portal2026`). Auf einem Kundensystem darf das
niemals laufen; Konten entstehen dort über *Verwaltung → Benutzer & Rechte*
(`POST /api/admin/users`, Passwort erzeugt der Server). Ablauf:
`docs/inbetriebnahme.md`, Serverbetrieb: `deploy/README.md`.

Das ist seit dem Deploy-Audit **technisch gesperrt**, nicht mehr nur
dokumentiert: `seed.ts` bricht ab, sobald `OHRGANIZE_DATA_DIR` gesetzt ist und
nicht auf das Dev-Verzeichnis `apps/backend/data` zeigt. Grund: Auf einem
frischen Kundenserver ist die Datenbank leer, die alte Sperre („es existieren
schon Mitarbeitende") griff dort gerade nicht. Einziger Ausweg ist
`OHRGANIZE_ALLOW_SEED=1` — das setzt `seed-desktop.ts` selbst, weil es
absichtlich auf das userData-Verzeichnis der installierten App zeigt.
