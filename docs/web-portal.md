# Mitarbeitenden-Web-Portal (apps/web)

Das Portal ist der zweite Client auf dem client-agnostischen Backend: Mitarbeitende
melden sich im Browser an, beantragen Abwesenheiten, melden sich krank, sehen
ihre Stammdaten und ihren Urlaubssaldo und beantragen Korrekturen an ihren
Stammdaten. Die HR-Administration arbeitet weiterhin
ausschließlich in der Desktop-App und entscheidet dort über die Anträge.

**Branch dronivo (Kundenausgabe 1.0.0-dronivo, Ausgabe de-dronivo):** Mitarbeitende erfassen im
Portal keine Abwesenheiten. Die Seiten Anträge, Neuer Antrag und
Krankmeldung fehlen, die drei schreibenden Routen (`POST /api/me/leave-requests`,
`POST /api/me/leave-requests/:id/cancel`, `POST /api/me/sick-notes`)
antworten 403 (offen bleiben nur die geprueften schreibenden Routen in
`PORTAL_OPEN_WRITES`), die Übersicht zeigt statt des Urlaubskontos die Kachel
"Stammdaten ändern". Abwesenheiten und Krankmeldungen erfasst die HR in der
Desktop-App; der Kalender und die Karten "Nächste Abwesenheit" und "Zuletzt
entschieden" zeigen sie. Schalter: `PORTAL_ABSENCE_CAPTURE` in
`packages/shared/src/dronivo.ts`. Bei der Abnahme (docs/inbetriebnahme.md)
gilt als Antrag des Portal-Kontos ein Stammdaten-Änderungsantrag.

## Rollen- und Kontenmodell

- `users` hat seit Migration `001_users_employee_link` eine Spalte
  `employee_id` (nullable, `UNIQUE` über Partial-Index, `ON DELETE SET NULL`):
  Ein Konto kann auf genau ein Personalprofil zeigen.
- Rollen: `admin` (HR-Administration) und `mitarbeiter` (Portal). Die Rolle
  steckt im JWT-Payload (`{ id, email, name, role, employee_id }`).
- **Durchsetzung ausschließlich im Backend** (globaler Hook in `server.ts`):
  Accounts ohne Rolle `admin` erreichen nur `/api/auth/*` und `/api/me/*`;
  alle übrigen Routen antworten mit `403 FORBIDDEN`. Die Self-Service-Routen
  wiederum verlangen ein verknüpftes, aktives Personalprofil und liefern
  ausschließlich eigene Daten.
- **Nur-Lese-Betrieb der Lizenz** (`core/license.ts`, Details in
  [`lizenzierung.md`](lizenzierung.md)): Ist die Lizenz des Arbeitgebers
  abgelaufen (Zustand `expired`), weist derselbe Hook jeden Schreibzugriff
  unter `/api/me/*` — Antrag, Krankmeldung, Dokument-Upload, Änderungsantrag,
  Rückzug — mit `403 LICENSE_EXPIRED` ab; alle GETs und der signierte
  Dokument-Download (`POST …/documents/:id/download`) bleiben offen. Das
  Portal erfährt den Zustand aus `login`/`/api/auth/me` (`license.read_only`,
  für Portal-Konten bewusst **nur** dieses eine Feld — Testphase, Vorwarnung
  und Kulanz sind Sache des Arbeitgebers, nicht der Belegschaft) und aus dem
  Header `x-ohrganize-license` jeder **angemeldeten** Antwort, der für
  Portal-Konten ebenfalls nur `valid` oder `expired` trägt (öffentliche
  Antworten wie Login-Fehler oder Health haben keinen). Es zeigt dann einen
  neutralen Hinweis („Das Portal ist derzeit nur zur Ansicht verfügbar …“)
  und lässt Formulare nicht erst in den 403 laufen. Läuft ein Schreibzugriff
  doch in den 403, ersetzt `lib/license.ts#apiErrorMessage` die
  Servermeldung zu `LICENSE_EXPIRED` durch denselben neutralen Hinweis
  (`PORTAL_READ_ONLY_NOTICE`) — die Zuordnung ist tragend, nicht Kosmetik:
  Der für Admin-Konten bestimmte Servertext verweist auf Einstellungen →
  Lizenz, das es im Portal nicht gibt, und nennt Testphase bzw.
  Kulanzfrist, beides bleibt der Belegschaft bewusst verborgen. (Der Server
  schickt Portal-Konten inzwischen selbst nur den neutralen Text; die
  Ersetzung im Portal bleibt als zweite Sicherung gegen einen älteren
  Server.) Alle anderen API-Fehler sind deutsch und werden direkt angezeigt.
- **Das Token belegt nur die Identität:** Rolle und `employee_id` werden im
  Hook pro Request frisch aus `users` geladen. Rollenentzug, Umverknüpfung
  oder Kontolöschung wirken damit sofort — wichtig für ein internetseitig
  erreichbares Portal, nicht erst nach Ablauf der Token-Laufzeit (Vorgabe
  **1 Stunde**, `tokenTtl` in `apps/backend/src/config.ts`, überschreibbar mit
  `OHRGANIZE_TOKEN_TTL`).
- **Gleitende Sitzung, Abmeldung nach Inaktivität:** Das Portal meldet sich
  mit `client: 'portal'` an und verlängert per `POST /api/auth/refresh`,
  sobald seit Empfang des Tokens eine Eingabe kam (Zeiger, Tastatur, Rad,
  Berührung; Abfragen im Hintergrund zählen nicht) und das Token älter als
  5 Minuten ist (bei kürzerer Laufzeit spätestens nach der halben; die
  Laufzeit liest der Client aus `exp - iat` des Tokens). Nach 60 Minuten
  ohne Eingabe in allen Tabs meldet es ab und zeigt auf der Anmeldeseite
  einen Hinweis; serverseitig endet die Sitzung bei der Vorgabe spätestens
  rund 65 Minuten nach der letzten Eingabe, weil ohne Eingabe niemand
  verlängert. Die Regeln beider Clients stehen in
  `packages/shared/src/session.ts`, geprüft von
  `apps/backend/src/test/sessionPolicyTest.ts`. Token, Empfangszeit und letzte Aktivität
  liegen in localStorage (`ohrganize.portal.token`,
  `ohrganize.portal.token.at`, `ohrganize.portal.activity`) und gelten damit
  für alle Tabs; ein Logout in einem Tab meldet alle ab. Die Desktop-App
  meldet sich mit `client: 'desktop'` an (nur Admin-Konten, Laufzeit
  `OHRGANIZE_DESKTOP_TOKEN_TTL`, Vorgabe 3 Tage), verlängert nach 10 Minuten
  und hält das Token in sessionStorage, also bis zum Schließen. Die
  Verlängerung schreibt bewusst keinen Audit-Eintrag; Anmeldung und
  Fehlversuche bleiben protokolliert.
- **Höchstdauer der Sitzung:** Jede Sitzung endet eine feste Zeit nach der
  Anmeldung (`OHRGANIZE_SESSION_MAX`, Vorgabe 6 Stunden; Desktop
  `OHRGANIZE_DESKTOP_SESSION_MAX`, Vorgabe 5 Tage), auch bei ununterbrochener
  Aktivität. Der Beginn reist als Claim `auth_time` im Token mit; die
  Verlängerung gibt danach kein Token mehr, und jedes Token läuft spätestens
  am Ende ab. Die Clients erkennen am Claim `session_end`, dass eine
  Verlängerung nichts mehr bringt, und melden nach dem Ablauf mit Hinweis ab.
  Den Grund einer Abmeldung mit Hinweis (Leerlauf oder Sitzungsende) schreibt
  der abmeldende Tab nach `ohrganize.portal.logout-reason`, bevor er das Token
  entfernt; die übrigen Tabs zeigen denselben Hinweis. Die Anmeldung löscht
  ihn. Zehn Minuten vor dem Ende nennt ein Hinweis über dem Seiteninhalt die
  Uhrzeit (`components/SessionEndNotice.tsx`), damit offene Eingaben noch
  gespeichert werden.
  Grund: Die Abmeldung nach Leerlauf geschieht nur im Browser; ohne die Grenze
  hielte ein abgegriffenes Token die Sitzung beliebig lange offen.
- Die Self-Service-Routen begrenzen Zeitspannen auf zwei Jahre
  (`MAX_SPAN_DAYS` in `modules/me/routes.ts`) — Schutz der synchronen
  Tageszählung vor absurden Spannen; längere Abwesenheiten erfasst die HR.
- Beide Clients nutzen denselben Login (`POST /api/auth/login`). Die Desktop-App
  weist Portalkonten mit einer Meldung ab, das Portal reine Admin-Konten —
  das ist nur UX; die Sicherheitsgrenze ist der Backend-Hook.
- Ein Admin-Konto **mit** verknüpftem Profil (z. B. Jürgen Wilms) kann beides:
  in der Desktop-App verwalten und das Portal für eigene Anträge nutzen.

## Self-Service-API (/api/me/*)

Das Modul ist aufgeteilt: `modules/me/routes.ts` registriert die Teil-Plugins,
gemeinsame Helfer (`requireEmployee`, `assertReasonableSpan`, `MAX_SPAN_DAYS`)
liegen in `modules/me/lib.ts` — **nicht kopieren, importieren**. Die Antragslogik
teilt sich das Modul mit dem Abwesenheitsmodul über
`modules/absences/service.ts#createRequest` (Überlappungsprüfung,
Arbeitstagszählung, Jahresobergrenzen, Auto-Genehmigung **und
Berechtigungsprüfung** sind damit in HR-Erfassung und Portal identisch):

| Route | Datei | Zweck |
|---|---|---|
| `GET /api/me/profile` | `routes.ts` | Eigene Stammdaten (ohne Bank-/Steuerdaten), dazu Qualifikationen und Arbeitsmittel lesend |
| `GET /api/me/leave-types` | `routes.ts` | Beantragbare Arten — gefiltert über `allowedTypeIdsFor` |
| `GET/POST /api/me/leave-requests` | `routes.ts` | Eigene Anträge lesen/stellen |
| `POST /api/me/leave-requests/:id/cancel` | `routes.ts` | Eigenen offenen Antrag zurückziehen |
| `GET /api/me/leave-balance` | `routes.ts` | Eigener Urlaubssaldo |
| `GET /api/me/leave-preview` | `routes.ts` | Live-Vorschau der gezählten Tage |
| `GET/POST /api/me/sick-notes` | `routes.ts` | Krankmeldungen (AU-Frist und Stand nach der Regel der Meldung, beim Anlegen aus der Art übernommen, `withSickNoteCertificate`) |
| `GET /api/me/salary` · `/salary/history` · `/bonuses` · `/freelancer` | `salaryRoutes.ts` | Eigene Vergütung |
| `GET /api/me/org-chart` | `orgRoutes.ts` | Personen-Organigramm (`buildOrgChart()`, projiziert auf Name, Titel, Zuordnung, Foto) |
| `GET /api/me/org-tree` | `orgRoutes.ts` | Abteilungsbaum (`buildOrgTree()`), Abteilungsfilter des Kalenders |
| `GET /api/me/calendar?year=&month=` | `calendarRoutes.ts` | Firmenweite Abwesenheiten |
| `GET/POST /api/me/documents` · `POST /api/me/documents/:id/download` | `documentRoutes.ts` | Eigene Dokumente; "Ansehen" öffnet PDF, Bild oder Text in einem neuen Tab (`openFilePreview`, `inline=1`) |
| `GET /api/me/announcements` · `POST /api/me/announcements/:id/ack` · `POST …/:id/attachments/:fileId/sign` | `communicationRoutes.ts` | Aktive Ankündigungen an die Person (Zielgruppe wie in der HR aufgelöst), Lesebestätigung, Anhang beim Klick signieren; nur mit Modul `communication` |
| `GET /api/me/surveys[/:id]` · `POST /api/me/surveys/:id/responses` | `communicationRoutes.ts` | Laufende Umfragen an die Person, Fragen, anonyme Teilnahme (409 bei zweiter Teilnahme) |
| `GET /api/me/development` | `performanceRoutes.ts` | Eigene Ziele, Trainings, Gespräche mit Maßnahmen, Skills (keine Vorgesetztenbewertung, keine HR-Notizen); nur mit Modul `performance` |
| `GET /api/me/meetings` · `GET /api/me/directory` | `communicationRoutes.ts` | Freigegebene Gesprächsprotokolle; Kolleg:innen-Verzeichnis mit der Feldsichtbarkeit der HR |
| `GET /api/me/change-request-fields` | `changeRequestRoutes.ts` | Beantragbare Stammdatenfelder (Allowlist aus `@ohrganize/shared`) |
| `GET/POST /api/me/change-requests` | `changeRequestRoutes.ts` | Eigene Änderungsanträge lesen/stellen |
| `POST /api/me/change-requests/:id/withdraw` | `changeRequestRoutes.ts` | Eigenen, noch offenen Antrag zurückziehen |

Vier Grenzen, die bewusst gesetzt sind und beim Erweitern gelten müssen:

- **Gehalt:** `salary_components.note` enthält HR-interne Begründungen aus
  Gehaltsänderungsanträgen (`Änderungsantrag #<id>: <reason>`). Antworten deshalb
  **Feld für Feld** bauen — kein `SELECT *`, kein `{ ...row }`. Gleiches gilt für
  `bonuses.note`/`goal_id` und `freelancer_invoices.note`/`file_id`.
  Fehlen die Wochenstunden, liefert die Route bei Stundenlohn `0` statt einer
  erfundenen Hochrechnung (`monthlyCents` fiele still auf 40 h zurück).
- **Kalender:** `month` ist Pflicht (Lastgrenze — die Route ruft jede:r auf), nur
  `status='genehmigt'`, keine `conflicts` (Teamquoten sind eine HR-Kennzahl).
  Arten mit `absence_types.portal_visibility='neutral'` werden serverseitig zu
  `type_id: null` / „Abwesend" maskiert.
- **Dokumente:** Zugriff auf fremde Dokumente antwortet mit **404, nicht 403** —
  ein 403 verriete deren Existenz. Upload nur mit Kategorie
  `bescheinigung|zertifikat|sonstiges`, MIME-Whitelist, 10 MB, `supersedes_id`
  verboten; `employee_id` kommt immer aus `requireEmployee`, nie aus dem Body.
- **Kommunikation:** Sichtbar ist nur, was sich an die Person richtet; die
  Zielgruppe (alle, Abteilung samt Unterabteilungen, Team, Standort,
  Verteiler) löst `modules/communication/audience.ts` auf, dieselbe Stelle,
  die der HR die Empfängerzahl liefert. Fremde Einträge antworten **404**.
  Die Übersicht zeigt Ankündigungen und offene Umfragen als Karten, die nur
  mit Inhalt erscheinen; `employee_id` einer Teilnahme kommt aus
  `requireEmployee`, ein Wert im Body wird ignoriert.
- **Stammdaten:** Das Portal schreibt **nie** direkt in `employees` — ein
  `PATCH /api/me/profile` gibt es deshalb nicht (der früher hier reservierte
  Eintrag ist aus der OpenAPI entfernt). Die Personalakte ist Grundlage für
  Abrechnung und Meldungen; jede Änderung braucht eine zweite Person und eine
  Spur. Geändert wird ausschließlich über einen Antrag, den die
  Personalabteilung entscheidet (siehe unten).

### Änderungsanträge zu den eigenen Stammdaten

Mitarbeitende beantragen im Portal die Korrektur ihrer eigenen Stammdaten; die
Personalabteilung entscheidet in der Desktop-App unter *Personal →
Änderungsanträge* (`GET /api/employees/change-requests`,
`POST /api/employees/change-requests/:id/decide`, Rechtebereich `personal`).
Prüfung, Normalisierung und Statusübergänge liegen für beide Seiten gemeinsam in
`modules/employees/changeRequestService.ts` — dasselbe Muster wie
`absences/service.ts#createRequest`, damit Portal und HR nicht auseinanderlaufen.

- **Eine einzige Feldliste.** `EMPLOYEE_SELF_EDITABLE_FIELDS` in
  `packages/shared/src/employees.ts` ist die alleinige Quelle: Backend-Prüfung,
  SET-Klausel des `UPDATE`, Portal-Formular und HR-Ansicht lesen dieselbe Liste.
  Ein Feld, das dort nicht steht, ist weder beantragbar noch schreibbar — der
  Feldname aus der Datenbank landet nie ungeprüft im SQL. Beantragbar sind
  Privatanschrift, private Erreichbarkeit, Krankenkasse samt
  Krankenversicherungsnummer (mit Prüfziffer) und Bankverbindung.
  Bewusst **nicht** beantragbar: Name, Geburtsdatum, dienstliche Kontaktdaten,
  alles zur Beschäftigung (Eintritt, Vorgesetzte, Stunden, Urlaubsanspruch) und
  die Steuermerkmale.
- **Bankverbindung: beantragbar, aber vertraulich.** Das Portal bekommt IBAN und
  BIC nur gekürzt (`maskConfidential` — Punkte plus die letzten vier Zeichen,
  `masked: true` am Feld) und sieht den aktuellen Stand gar nicht:
  `GET /api/me/profile` enthält Bank- und Steuerdaten weiterhin nicht. Für
  Bankfelder gibt es im Formular deshalb **keine Vorbelegung**; die HR-Liste
  zeigt die Werte ungekürzt. Auch das Audit-Protokoll des Portals hält nur die
  Feld**namen** fest, nicht die Werte — sonst stünde die neue Bankverbindung ein
  zweites Mal im `audit_log`, den auch die Systemverwaltung liest.
- **Höchstens EIN offener Antrag je Person** (`409`). Zwei offene Anträge
  könnten dasselbe Feld auf verschiedene Werte setzen, und welcher gewinnt,
  hinge an der Reihenfolge der Genehmigungen. Das ist zugleich die Bremse gegen
  das Fluten der HR-Warteschlange — im Backend gibt es kein Rate-Limiting. Das
  Formular muss diesen Zustand **sichtbar machen**, statt den Nutzer in ein 409
  laufen zu lassen.
- **Vier-Augen-Prinzip.** Wer den Antrag gestellt hat **oder** wessen eigenes
  Personalprofil betroffen ist, darf ihn nicht genehmigen (`400`) — ein
  Admin-Konto mit verknüpftem Profil kann beides, siehe oben. Ablehnen bleibt
  erlaubt: Das ist ein Rückzug, kein Entscheid zugunsten der eigenen Sache.
- **Ablehnung verlangt eine Begründung** (`400` ohne `decision_note`); sie wird
  der Person im Portal angezeigt. Genehmigung schreibt die Personalakte
  transaktional und protokolliert den Stand **unmittelbar vor dem Schreiben**,
  nicht den `old_value` bei Antragstellung.
- **Keine Benachrichtigung.** Es gibt keinen Mailversand: Die HR sieht offene
  Anträge im Dashboard (Bereich Personal) und auf der Seite *Personal →
  Änderungsanträge*, die Person sieht die Entscheidung beim nächsten
  Portal-Besuch. Texte in beiden Clients dürfen nichts anderes versprechen.
  `MIN_CLIENT_VERSION` wird bewusst **nicht** angehoben — die Änderung ist
  additiv, und die Regel in `packages/shared` erlaubt eine Anhebung nur, wenn
  ältere Clients tatsächlich brechen; eine ältere Desktop-App zeigt die
  Warteschlange dann eben nicht an.
- **Ausgeschiedene:** `requireEmployee` sperrt jede `/api/me/*`-Route, also auch
  den Rückzug. Ein offener Antrag bleibt in der HR-Warteschlange und muss dort
  entschieden werden.

Smoke-Test: `npx tsx apps/backend/src/modules/me/smoke.ts` (deckt Rollen-Guard,
Berechtigungen, Vier-Augen, Datenschutzgrenzen, Upload-Regeln und den kompletten
Weg der Änderungsanträge ab). Neue Checks
gehören **vor** den Widerrufsblock am Ende — der entzieht Profil und Rolle und
löscht das Konto, danach schlägt alles fehl. Demo-Konten legt `npm run seed` an —
vier Admins (`ohrganize2026`) und vier Portal-Konten (`portal2026`). Das ist ein
reiner **Dev-Weg**: Auf einem Kundensystem darf `npm run seed` nie laufen,
Portal-Konten entstehen dort über *Verwaltung → Benutzer & Rechte* mit
serverseitig erzeugtem Erstpasswort (siehe `docs/inbetriebnahme.md`).

## Frontend-Architektur

- Eigener Workspace `apps/web` (Vite + React 18 + TanStack Query), Dev-Port
  **5174** (`npm run dev` startet Backend + Renderer + Portal zusammen).
- **BrowserRouter, kein `base: './'`** — das Portal wird über HTTP ausgeliefert;
  die file://-Zwänge des Desktop-Renderers gelten hier nicht.
- API-Basis: `VITE_API_BASE`, sonst im Dev `http://127.0.0.1:3001`, im
  Prod-Build **same-origin** (`''`) — gedacht für den Reverse-Proxy-Deploy unten.
  Token liegt unter `localStorage['ohrganize.portal.token']`.
- Gestaltung: Farbwelt, Typografie (Creato Display, gleiche Größenskala),
  Radien, Schatten und Komponenten-Rezepte (Karten, Gradient-Primärbuttons,
  Tabellenköpfe, Badges) wie die Desktop-App — beide Clients sollen als ein
  Produkt wirken. Alle vier Farbschemata (Hell/Dunkel/Rosé/Silber) sind
  vorhanden: `src/design/tokens.css` und `theme.ts` spiegeln die
  Renderer-Werte 1:1 (Sync-Pflicht, siehe CLAUDE.md); die Wahl liegt im
  Portal unter Profil → „Darstellung" (localStorage `ohrganize.theme`, pro
  Gerät und Origin). Seit dem Self-Service-Ausbau trägt das Portal wie die
  Desktop-App eine **linke Seitenleiste** (`.portal-sidebar`, Verlauf und
  Linkoptik 1:1 aus `renderer/src/design/layout.css`). Zwei Abweichungen sind
  Absicht: Das Höhenmodell ist `position: sticky; height: 100dvh` — das
  `body { overflow: hidden }` des Renderers würde den Body-Scroll und den
  `background-attachment: fixed`-Farbnebel des Portals brechen. Und unter 900px
  wird die Leiste zum Off-Canvas-Drawer (Hamburger, Overlay, Escape); dafür gibt
  es im Desktop keine Vorlage, weil dessen Fenster nie so schmal wird.
  Portal-eigen bleiben Skeleton-Loader und der Verzicht auf eine
  Icon-Bibliothek — die Symbole sind schlanke Inline-SVG in
  `src/components/icons.tsx`, **`lucide-react` gehört nicht in `apps/web`**.
  Klassenpräfix `pt-` (Portal) statt `hm-`.

  Seiten: Übersicht · Anträge · Krankmeldung · Kalender (firmenweit) · Gehalt ·
  Dokumente · Organigramm · Profil. Query-Keys beginnen **immer** mit `'me'` —
  das Portal invalidiert grobkörnig über dieses Präfix; ein abweichender Key
  zeigt stille Altdaten. Das Organigramm ist dieselbe Personenansicht wie in
  der Desktop-App (Baum und Layout aus `@ohrganize/shared`, `orgChart.ts`);
  die Karten sind HTML, die Linien ein SVG mit CSS-Klassen, deshalb greifen
  die Theme-Variablen direkt. Bewusst ohne Kontaktdaten: `/api/me/org-chart`
  projiziert auf Name, Titel, Zuordnung und Foto (`me/orgRoutes.ts`).
  Die Login-Seite legt hinter Wortmarke, Claim und Karte eine langsam
  driftende Wellen-Ebene (harmonische Teilschwingungen einer Grundwelle,
  `HarmonyBackdrop` in `pages/LoginPage.tsx`; respektiert
  `prefers-reduced-motion`).

## Deployment unter `<kunde>.ohrganize.com`

Die Portal-Adresse ist immer `<kunde>.ohrganize.com`, auch bei einem Server
beim Kunden. Eine eigene Domain ist eine Sonderanfertigung auf ausdrücklichen
Kundenwunsch. Im Referenzaufbau unten steht `musterfirma.ohrganize.com` als
Beispielname.

Das Backend bleibt API-only; ein Reverse-Proxy liefert das statische
Portal-Build aus und reicht `/api/*` durch. Referenzaufbau (eine Maschine):

```
Browser ── https://musterfirma.ohrganize.com ──> nginx/Caddy
                    ├── /api/*  → http://127.0.0.1:3001   (oHRganize Backend)
                    └── /*      → apps/web/dist            (SPA-Fallback auf index.html)
```

**Mehrere Kunden unter einer Basisdomain** (`<kunde>.ohrganize.com`) laufen
nach demselben Muster, nur je Kunde einmal: oHRganize ist nicht mandantenfähig,
also bekommt jeder Kunde eine eigene Backend-Instanz mit eigener Datenbank,
während sich alle EIN Portal-Build teilen (es ist same-origin und damit
kundenneutral). Wildcard-Zertifikat, Subdomain-Zuordnung und das Anlegen einer
Kundeninstanz stehen in `../deploy/README.md`, Abschnitt 9.

1. Build: `npm run build:web` → `apps/web/dist` (statisch, beliebig hostbar).
   Kundenserver bekommen beides fertig gebaut im Release-Archiv
   (`npm run release:server` → `release/ohrganize-server-<version>.zip`,
   Ablauf in `../deploy/README.md`, Abschnitt 2).
2. Backend als Dienst: `npm run build -w apps/backend`, dann
   `node apps/backend/dist/cli.cjs` (z. B. via systemd) mit:
   - `OHRGANIZE_DATA_DIR=/var/lib/ohrganize` — Datenbank, Dateien, Secret
   - `OHRGANIZE_PORT=3001`
   - `OHRGANIZE_HOST` nur setzen, wenn Proxy und Backend nicht auf derselben
     Maschine laufen (Standard bleibt bewusst `127.0.0.1`).
   - `OHRGANIZE_CORS_ORIGIN=https://musterfirma.ohrganize.com`: Pflicht, sobald das Portal
     NICHT same-origin über den Proxy läuft; same-origin braucht kein CORS.
3. Caddy-Beispiel:

   ```
   musterfirma.ohrganize.com {
     handle /api/* {
       reverse_proxy 127.0.0.1:3001
     }
     handle {
       root * /srv/ohrganize-web
       try_files {path} /index.html
       file_server
     }
   }
   ```

   nginx analog: `location /api/ { proxy_pass http://127.0.0.1:3001; }` und
   `location / { try_files $uri /index.html; }` (SPA-Fallback wegen
   BrowserRouter nicht vergessen).

   Das ist nur das Gerüst. Verbindlich sind die mitgelieferten Dateien in
   `../deploy/` (Sicherheitskopfzeilen, Protokoll ohne Query-String,
   `X-Forwarded-For`), und dort steht auch, was für die Desktop-App
   unverzichtbar ist: Sie nagelt den Serverschlüssel fest, der deshalb
   Zertifikatserneuerungen überleben muss — Caddy ≥ 2.8.0 mit
   `tls { reuse_private_keys }`, nginx mit `certbot --reuse-key`
   (`../deploy/README.md`, Abschnitt 3).
4. Die Desktop-App der HR-Administration arbeitet auf demselben Backend,
   sobald eine Basis-URL konfiguriert ist — dann startet sie **kein** eigenes
   Backend mehr und HR-Administration und Portal teilen sich eine Datenbank.
   Zwei Quellen, Umgebungsvariable schlägt Datei (Regeln in
   `apps/desktop/src/desktopConfig.ts`, Test `desktopConfigTest.ts`; eine
   Kundenausgabe hat zusätzlich einen eingebauten Server). Die `config.json`
   wird auch gelesen, wenn `OHRGANIZE_API_BASE` die Adresse vorgibt, denn sie
   kann die `serverKeyPins` enthalten; nur wenn auch
   `OHRGANIZE_SERVER_KEY_PINS` gesetzt ist, bleibt sie ungelesen. Eine
   unlesbare, defekte oder falsch befüllte Datei bricht den Start ab (eine
   kurze Sperre wartet die App bis zu rund einer Sekunde ab); übersprungen
   wird sie nur zugunsten eines eingebauten Servers, mit Hinweis:

   | Quelle | Wofür |
   |---|---|
   | `OHRGANIZE_API_BASE=https://musterfirma.ohrganize.com` | skriptierter Rollout, Verknüpfung, MDM |
   | `%APPDATA%\oHRganize\config.json` → `{ "apiBaseUrl": "https://musterfirma.ohrganize.com" }` | IT-Konfiguration je Installation |

   Ohne Konfiguration bleibt alles wie bisher: eingebettetes Backend mit
   lokaler Datenbank in `%APPDATA%\oHRganize\data` (Einzelplatz-Betrieb).
   Beim Start prüft die App `GET /api/health` und bricht bei nicht
   erreichbarem Backend mit klarer Meldung ab statt mit leerem Fenster.

   **CORS nicht vergessen:** Der Desktop-Renderer lädt im Produktivbetrieb
   über ein eigenes Schema (`ohrganize://app`, siehe `apps/desktop/src/main.ts`)
   und sendet damit eine benannte Herkunft. Sobald `OHRGANIZE_CORS_ORIGIN`
   gesetzt ist, muss dieser Wert mit in der Liste stehen, sonst blockiert der
   Browserkern der Desktop-App jede Anfrage:

   ```
   OHRGANIZE_CORS_ORIGIN=https://musterfirma.ohrganize.com,ohrganize://app
   ```

   **Nicht mehr `null` eintragen.** Das früher hier dokumentierte Rezept
   `…,null` ist der Grund, warum die Umstellung auf `ohrganize://app`
   überhaupt nötig war: `null` ist nicht die Herkunft einer bestimmten Seite,
   sondern der Sammelwert *jedes* opaken Kontexts (sandboxed `<iframe>`,
   `data:`-URL, `file://`). Mit `null` in der Liste hätte faktisch jede fremde
   Webseite auf die API zugreifen können — die Whitelist wäre so durchlässig
   gewesen wie gar keine. `config.ts` filtert den Wert deshalb aktiv heraus
   und warnt beim Start.

   `OHRGANIZE_CORS_ORIGIN` niemals auf einem Arbeitsplatz setzen: Das in die
   Desktop-App eingebettete Backend erbt die Variable und sperrt dann den
   eigenen Renderer aus.

   Lokal zum Ausprobieren (beide Clients auf einer Maschine, gemeinsamer
   Datenbestand): Backend auf 3001 starten und die installierte App per
   `config.json` mit `{ "apiBaseUrl": "http://127.0.0.1:3001" }` darauf
   zeigen lassen — CORS bleibt dabei offen, es braucht keine Liste.

Lokal testen: `npm run dev` (drei Prozesse), Portal auf
http://127.0.0.1:5174, HR-Administration auf http://127.0.0.1:5173.
