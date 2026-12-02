# Erstinbetriebnahme

Diese Checkliste führt von „der Dienst läuft" bis „das System darf mit echten
Personaldaten arbeiten". Sie ist zum Abhaken gedacht und in dieser Reihenfolge
abzuarbeiten — jeder Punkt schließt eine Lücke, die vorher offen ist.

**Voraussetzung:** Server, Dienst und Reverse-Proxy stehen nach
[`../deploy/README.md`](../deploy/README.md) (Linux) bzw.
[`../deploy/windows/README.md`](../deploy/windows/README.md)
(Windows Server), und der Gesundheitsruf antwortet:

```bash
# Linux
curl -sS https://musterfirma.ohrganize.com/api/health
```

```powershell
# Windows
Invoke-RestMethod https://musterfirma.ohrganize.com/api/health
```

Erwartete Antwort — fünf Felder, `version` ist die installierte Ausgabe,
`min_client_version` die älteste noch bediente Desktop-App,
`license.read_only` sagt, ob das System Änderungen annimmt (`false` in der
Testphase und mit gültiger Lizenz, Punkt 10):

```json
{"ok":true,"name":"oHRganize Backend","version":"1.0.0","min_client_version":"1.0.0","license":{"read_only":false}}
```

**Zeitbedarf:** rund 60 Minuten, plus die Restore-Probe.

> **Ein Satz vorweg:** In oHRganize liegen Gehälter, Bankverbindungen,
> Krankmeldungen und AU-Bescheinigungen. Krankheitsdaten sind besonders
> geschützt (Art. 9 DSGVO). Die Punkte 1, 2 und 7 sind deshalb keine
> Empfehlungen, sondern Bedingungen für den Produktivbetrieb.

## Diese Checkliste gilt für beide Plattformen

Fachlich ist nichts plattformabhängig — nur die Befehle sind es. Wo unten ein
Befehlsblock steht, sind beide Fassungen angegeben. Die Kurzübersicht:

| Aufgabe | Linux | Windows Server |
|---|---|---|
| Protokoll lesen | `journalctl -u ohrganize-backend` | `Get-Content 'C:\ProgramData\oHRganize\logs\backend.log'` |
| Datei anzeigen | `cat <Datei>` | `Get-Content <Datei>` |
| Datei löschen | `rm <Datei>` | `Remove-Item <Datei>` |
| Rechte prüfen | `ls -ld <Verzeichnis>` | `icacls <Verzeichnis>` |
| Sicherung prüfen | `systemctl list-timers ohrganize-backup.timer` | `Get-ScheduledTaskInfo -TaskName 'oHRganize-Sicherung'` |
| Dienst steuern | `systemctl stop/start ohrganize-backend` | `nssm stop/start oHRganize` |
| HTTP-Abruf | `curl` | `Invoke-RestMethod` / `Invoke-WebRequest` |
| Datenverzeichnis | `/var/lib/ohrganize` | `C:\ProgramData\oHRganize\data` |

> **Windows PowerShell 5.1 und Fehlerstatus:** `Invoke-RestMethod` und
> `Invoke-WebRequest` werfen bei HTTP 4xx/5xx eine **Ausnahme**, statt den
> Status zurückzugeben; das Gegenmittel `-SkipHttpErrorCheck` gibt es erst ab
> PowerShell 7. Prüfungen, die einen Fehlerstatus **erwarten** (401, 426),
> stehen unten deshalb in `try`/`catch` und lesen ihn aus
> `$_.Exception.Response.StatusCode.value__`.

---

## 1. Erstes Anmelden mit dem generierten Initialpasswort

Beim allerersten Start hat oHRganize das Konto `admin@ohrganize.de` angelegt und
dafür ein **Zufallspasswort** erzeugt. Es steht an zwei Stellen:

```bash
# Linux — im Journal des ersten Starts
journalctl -u ohrganize-backend | grep -A 5 'Erstinbetriebnahme'

# und in einer Datei mit Rechten 0600 neben secret.key
cat /var/lib/ohrganize/initial-admin-password.txt
```

```powershell
# Windows — im Dienstprotokoll des ersten Starts (NSSM schreibt stdout dorthin)
Select-String -Path 'C:\ProgramData\oHRganize\logs\backend*.log' -Pattern 'Erstinbetriebnahme' -Context 0,5

# und in der Datei neben secret.key
Get-Content 'C:\ProgramData\oHRganize\data\initial-admin-password.txt'
```

Es gibt **kein** dokumentiertes Standardpasswort mehr. Falls in einer älteren
Anleitung noch `hrmonic2026` steht: Das Passwort existiert im Produktivstand
nicht; die Zeile ist veraltet.

Die HR-Administration meldet sich über die **Desktop-App** an, nicht über das
Portal (das Portal ist ausschließlich der Self-Service für Mitarbeitende).
Die App muss dafür auf den Server zeigen — entweder über die Umgebungsvariable
`OHRGANIZE_API_BASE=https://musterfirma.ohrganize.com` oder über
`%APPDATA%\oHRganize\config.json` mit `{ "apiBaseUrl": "https://musterfirma.ohrganize.com" }`
(Einzelheiten in [`web-portal.md`](web-portal.md)). Sobald der Verkehr das
Firmennetz verlässt, gehört in dieselbe Datei auch `serverKeyPins` — der
festgenagelte Schlüssel des Servers, siehe
[`../deploy/windows/README.md`](../deploy/windows/README.md), Abschnitt 7.
Beides erledigt `deploy/windows/setup-workstation.ps1` im Konto der
HR-Person in einem Lauf (ebenfalls Abschnitt 7).

Ohne installierte App lässt sich der Zugang auch direkt prüfen:

```bash
# Linux
curl -sS -X POST https://musterfirma.ohrganize.com/api/auth/login \
  -H 'Content-Type: application/json' \
  -d '{"email":"admin@ohrganize.de","password":"<Initialpasswort>"}'
```

```powershell
# Windows
$body = @{ email = 'admin@ohrganize.de'; password = '<Initialpasswort>' } | ConvertTo-Json
Invoke-RestMethod -Method Post -Uri 'https://musterfirma.ohrganize.com/api/auth/login' `
  -ContentType 'application/json' -Body $body
```

- [ ] Anmeldung mit dem generierten Passwort erfolgreich.

## 2. Passwortwechsel — erzwungen

Das Konto ist bis zum Wechsel gesperrt: Jede andere Anfrage wird mit
`403 PASSWORD_CHANGE_REQUIRED` und dem Hinweis „Bitte vergeben Sie zuerst ein
eigenes Passwort." abgewiesen. Die App führt direkt in die Maske; das
Initialpasswort ist also kein Dauerzugang, auch wenn es jemand mitgelesen hat.

Regeln: mindestens 12 Zeichen, höchstens 72 Byte (Umlaute zählen doppelt),
nicht das alte Passwort, und keine offensichtlichen Varianten von Firmenname,
„ohrganize" oder dem eigenen E-Mail-Namen.

Nach dem Wechsel:

```bash
# Linux
rm /var/lib/ohrganize/initial-admin-password.txt
```

```powershell
# Windows
Remove-Item 'C:\ProgramData\oHRganize\data\initial-admin-password.txt'
```

**Windows: das Erstprotokoll muss ebenfalls weg.** Das Initialpasswort wird beim
allerersten Start bewusst mit `console.log` ausgegeben (der Logger existiert zu
diesem Zeitpunkt noch nicht). Unter Linux landet es damit im Journal, das nur
root und der Gruppe `systemd-journal` offensteht; unter Windows schreibt NSSM
denselben Text in eine Protokolldatei, die es **geöffnet hält**. Sie lässt sich
deshalb erst nach dem Anhalten des Dienstes löschen:

```powershell
nssm stop oHRganize
Remove-Item 'C:\ProgramData\oHRganize\logs\backend*.log'
nssm start oHRganize
```

(`backend*.log` statt `backend.log`: NSSM rotiert die Datei und legt dabei
Kopien mit Zeitstempel im Namen an — die Zeile mit dem Passwort kann in einer
davon stehen.)

- [ ] Eigenes Passwort vergeben (Passwortmanager, nicht Notizzettel).
- [ ] `initial-admin-password.txt` gelöscht.
- [ ] **Windows:** Dienst angehalten, `backend*.log` gelöscht, Dienst wieder
      gestartet.
- [ ] Falls `OHRGANIZE_INITIAL_ADMIN_PASSWORD` für die Provisionierung gesetzt
      war: Zeile aus `/etc/ohrganize/ohrganize.env` bzw.
      `C:\ProgramData\oHRganize\ohrganize.env` entfernt und Dienst neu gestartet
      (sonst steht das Passwort dauerhaft im Klartext auf dem Server).
      **Unter Windows reicht ein Dienstneustart dafür nicht** — NSSM hält die
      Werte in der Registry; erst `install-service.ps1` erneut ausführen.

## 3. Eigene Konten anlegen — nicht über `npm run seed`

**`npm run seed` ist ausschließlich für die Entwicklung.** Es legt Konten mit
den überall dokumentierten Passwörtern `ohrganize2026` und `portal2026` an. Auf
einem Produktivsystem darf es **nie** laufen — auch nicht „einmal kurz zum
Ausprobieren".

Das Skript setzt das inzwischen selbst durch: Es bricht ab, sobald
`OHRGANIZE_DATA_DIR` gesetzt ist und nicht auf das Entwicklungsverzeichnis zeigt —
also auf jedem Server, der nach dieser Anleitung eingerichtet wurde. Die frühere
Sperre („es existieren schon Mitarbeitende") half genau dort nicht, wo es darauf
ankam: auf einem frisch installierten, noch leeren System. Der einzige Ausweg
ist die Variable `OHRGANIZE_ALLOW_SEED=1`; sie gehört auf ein Kundensystem nicht.
Nicht betroffen ist `npm run seed:desktop`, das die Freigabe für das
Datenverzeichnis der installierten App selbst setzt.

Konten entstehen stattdessen in der Desktop-App unter
**Verwaltung → Benutzer & Rechte → Konto anlegen** (technisch:
`POST /api/admin/users`). Dabei gilt:

- Der Server erzeugt das Erstpasswort und zeigt es **genau einmal** an —
  sofort an die betroffene Person weitergeben (Telefon, persönlich; nicht per
  E-Mail zusammen mit der Adresse).
- Jedes neue Konto muss das Passwort beim ersten Anmelden ändern.
- **Rolle `admin`** = HR-Administration (Desktop-App).
  **Rolle `mitarbeiter`** = Portal-Konto; es braucht zwingend ein verknüpftes
  Personalprofil, sonst sieht die Person nichts.
- Geht ein Passwort verloren: **Verwaltung → Benutzer & Rechte → Passwort
  zurücksetzen**. Das entwertet zugleich alle offenen Sitzungen des Kontos.

- [ ] Für jede Person der HR-Administration ein **persönliches** Konto —
      keine gemeinsam genutzten Zugänge (das Audit-Log wird sonst wertlos).
- [ ] `npm run seed` wurde auf diesem System nie ausgeführt, und
      `OHRGANIZE_ALLOW_SEED` ist nirgends gesetzt (weder in `ohrganize.env` noch als
      Umgebungsvariable des Servers).

## 4. Admin-Rollen zuweisen — sonst hat jeder Vollzugriff

**Ein Konto ohne Admin-Rolle hat Vollzugriff auf alle Bereiche**, also auch auf
Gehälter, Bankverbindungen und Krankmeldungen. Das ist kein Versehen, sondern
der Ausgangszustand für das allererste Konto — aber es ist kein Zustand für den
Betrieb.

Rollen pflegen und Rollen zuweisen liegt beides unter
**Verwaltung → Benutzer & Rechte**: Im Tab
**„Rollen & Rechte"** stehen die Admin-Rollen mit ihren Bereichsrechten
(`kein` / `lesen` / `bearbeiten`), ausgeliefert unter anderem
„HR-Sachbearbeitung" ohne Vergütungszugriff; im Tab **„Konten"** wird jedem
Konto eine davon zugewiesen.

> **Nicht mit „Verwaltung → Rollen" verwechseln.** Der gleichnamige Menüpunkt
> daneben führt zu den **Fachrollen**; die steuern ausschließlich, wer welche
> Abwesenheitsart beantragen darf, und vergeben keinerlei Adminrechte.

- [ ] Jedes Konto hat eine Admin-Rolle — **außer** den ein bis zwei bewusst
      gewählten Konten mit Vollzugriff.
- [ ] In der Kontenliste steht bei niemandem versehentlich „Vollzugriff".
- [ ] Prüfen, wer wirklich Gehälter sehen muss; im Zweifel „HR-Sachbearbeitung".

## 5. Standard-Admin abbauen

Sobald mindestens ein **persönliches** Konto mit Vollzugriff existiert und
damit erfolgreich angemeldet wurde, wird `admin@ohrganize.de` nicht mehr
gebraucht. Es unter Verwaltung → Benutzer & Rechte löschen. oHRganize legt es
nur dann neu an, wenn überhaupt **kein** Konto mehr existiert — es kommt also
nicht von selbst zurück.

- [ ] Persönliches Vollzugriffs-Konto vorhanden und getestet.
- [ ] `admin@ohrganize.de` gelöscht (oder bewusst behalten, mit eigenem starkem
      Passwort und dokumentiertem Grund).

## 6. Firmeneinstellungen setzen

Unter **Einstellungen** stehen ab Werk Demowerte, die im Betrieb falsche
Ergebnisse erzeugen:

| Einstellung | Auslieferung | Wirkung, wenn sie stehen bleibt |
|---|---|---|
| Firmenname | `oHRganize GmbH` | steht auf Bescheinigungen und in Vorlagen |
| Standard-Bundesland | `BY` | falsche Feiertage in Urlaubsberechnung und Kalender |
| Verfallsdatum Resturlaub | `31.03.` | Resturlaub verfällt zum falschen Termin |
| Urlaubskonten ab (Jahr) | Jahr der Inbetriebnahme | Übertrag ins erste Jahr fehlt oder Anträge davor fehlen in der Rechnung |
| Mindestteilnehmerzahl Umfragen | `5` | Schwelle, ab der Ergebnisse sichtbar werden |

Der DATEV-Lohnexport hat eine eigene Seite (**Einstellungen > DATEV-Lohnexport**):
Berater- und Mandantennummer sind ab Werk leer, der Export ist bis dahin
gesperrt (kein Demowert, der beim falschen Mandanten landen könnte). Dort
stehen auch Lohnprogramm (LODAS oder Lohn und Gehalt), Lohnartennummern und
Ausfallschlüssel; alles Weitere in `docs/datev-lohnexport.md`.

**Urlaubskonten ab:** das erste Jahr, dessen Urlaubsanträge vollständig in
oHRganize stehen. Davor rechnet oHRganize keinen Übertrag, weil es die
Anträge nicht kennt. Den Resturlaub aus der Zeit davor trägt die HR je Person
als Übertrag für dieses Jahr ein (**Abwesenheit > Anträge > Salden**, Klick auf
den Übertrag); er verfällt wie jeder Übertrag zum Stichtag. Werden Anträge
eines früheren Jahres nacherfasst, das Jahr entsprechend zurücksetzen.

- [ ] Alle Werte auf die eigenen gesetzt, DATEV-Nummern, Lohnarten und
      Ausfallschlüssel mit der Steuerkanzlei abgeglichen.

## 7. Abwesenheitsarten prüfen (Gesundheitsdaten)

Der Firmenkalender im Portal ist für **alle** Mitarbeitenden sichtbar. Jede
Abwesenheitsart trägt dafür eine Portal-Sichtbarkeit:

- `name` — der Name der abwesenden Person erscheint,
- `neutral` — es erscheint nur „abwesend", ohne Grund und ohne Namen.

Für gesundheitsbezogene Arten muss `neutral` stehen. Andernfalls steht die
Krankmeldung namentlich im Kalender der gesamten Belegschaft — eine
Offenlegung von Gesundheitsdaten (Art. 9 DSGVO), die niemand angeordnet hat.

Zu prüfen unter **Abwesenheit → Abwesenheitsarten**:

- [ ] `Krankheit` → neutral
- [ ] `Kind krank` → neutral
- [ ] `Mutterschutz` → neutral
- [ ] Jede **selbst angelegte** Art mit Gesundheitsbezug (z. B.
      „Reha", „Wiedereingliederung", „Quarantäne") → neutral

Das Update setzt die drei ausgelieferten Arten automatisch auf `neutral`; die
Sichtprüfung bleibt trotzdem in der Liste, weil eine später angelegte Art
wieder auf `name` stehen kann.

## 8. Portal-Konten für die Mitarbeitenden

Portal-Konten (Rolle `mitarbeiter`) entstehen denselben Weg wie in Punkt 3,
mit verknüpftem Personalprofil. Bewährtes Vorgehen:

1. Erst die Personalprofile in der Desktop-App anlegen. **Einen Import gibt es
   nicht** — oHRganize kennt nur den CSV-*Export* der Mitarbeitendenliste; die
   Profile werden von Hand erfasst. Das ist bei der Zeitplanung einzurechnen.
2. Dann die Portal-Konten — zunächst nur für eine kleine Testgruppe.
3. Nach der Rückmeldung der Testgruppe der Rest.

Beim Verteilen der Erstpasswörter: Adresse und Passwort auf getrennten Wegen.

- [ ] Testgruppe kann sich anmelden, sieht **nur** die eigenen Daten.
- [ ] Eine Testperson prüft den Firmenkalender: Bei Krankmeldungen steht dort
      kein Name (Gegenprobe zu Punkt 7).

## 9. Führungskräfte freischalten (optional)

Die Führungsfunktion („Führung → Mein Team": Teamübersicht und Bewertung je
Zeitraum) ist ab Werk für niemanden aktiv. Sie hängt **nicht** an einer
Admin-Rolle, sondern an der Freischaltung des **Personalprofils** — ein Konto
sieht „Mein Team" genau dann, wenn sein verknüpftes Profil freigeschaltet ist.
Wer die Funktion nicht einsetzt, überspringt diesen Punkt.

1. **Konto anlegen und verknüpfen.** Unter Verwaltung → Benutzer & Rechte ein
   Konto mit Rolle `admin` (Desktop-App) anlegen, die Admin-Rolle
   **„Führungskraft"** zuweisen — sie hat keinen HR-Bereich, nur Dashboard und
   nach der Freischaltung „Mein Team" — und das Konto mit dem Personalprofil
   der Person verknüpfen. Hat die Person bereits ein Admin-Konto (etwa
   HR-Sachbearbeitung), genügt die Verknüpfung (Benutzer & Rechte →
   Personalprofil verknüpfen). Hat sie bislang nur ein **Portal-Konto**, kann
   für dasselbe Profil kein zweites Konto entstehen (ein Konto je Profil):
   Das Portal-Konto löschen und das Desktop-Konto mit dem Profil verknüpfen —
   es ist zugleich portalfähig, die Person meldet sich im Portal künftig damit
   an. Verknüpfen und Lösen eines bereits freigeschalteten Profils verlangt
   zusätzlich `fuehrung: bearbeiten` — sonst könnte die Benutzerverwaltung
   sich die Führungsfunktion einer anderen Person aneignen.
2. **Freischalten.** Unter Führung → Einrichtung → Führungskräfte das Profil
   hinzufügen. Ein Profil ohne Konto lässt sich bereits freischalten; die
   Einrichtung weist dann auf das fehlende Konto hin. **Selbstschutz:** Das
   eigene Profil schaltet niemand selbst frei, und die eigene Zuständigkeit
   ERWEITERT (Ergänzung anlegen, Ausnahme entfernen, Automatik einschalten)
   immer eine andere Person mit `fuehrung: bearbeiten` (sonst 403). Die
   Personalleitung schaltet also eine zweite Person mit Vollzugriff frei;
   solange es ihn noch gibt (Abschnitt 5), kann das auch der Start-Admin
   `admin@ohrganize.de`, der mit keinem Personalprofil verknüpft ist.
   Den eigenen Bereich verkleinern (Automatik aus, Ausnahme anlegen,
   Ergänzung entfernen) geht selbst. **Gesprächsprotokolle:** Eine
   Führungskraft, deren Admin-Rolle die Zuständigkeit selbst verändern kann
   (`personal`, `verwaltung`, `fuehrung`, `recruiting` oder `benutzer` auf
   „bearbeiten“), sieht freigegebene Protokolle unter „Mein Team“ nur mit
   `kommunikation: lesen`. **Konten von Führungskräften:** Ein Desktop-Konto
   mit freigeschaltetem Profil bewertet und liest Protokolle; in der
   Benutzerverwaltung zählt es deshalb, als hätte es `fuehrung: bearbeiten`
   und `kommunikation: lesen`. Anlegen, verknüpfen, lösen, zurücksetzen, Rolle
   ändern und löschen darf es nur, wer beides hat. Portal-Konten sind
   ausgenommen. Außerdem merkt sich jedes Konto, mit welchen Rechten sein
   Passwort ausgegeben wurde. Ein Profil freischalten, das schon ein Konto hat,
   oder ein Konto mit einer Führungskraft verknüpfen gelingt nur, wenn dieses
   Passwort von jemandem mit `fuehrung` und `kommunikation` stammt (auch wenn
   die Person es inzwischen selbst geändert hat); sonst meldet oHRganize das
   und bittet, das Passwort unter Verwaltung → Benutzer & Rechte zuerst neu
   auszugeben. Konten, die der Start-Admin angelegt hat, bleiben auch nach
   dessen Löschung passend. Dieselbe Regel gilt allgemein, wenn ein Konto
   eine Rolle mit mehr Rechten bekommt. Für die Rolle „Führungskraft“ ändert
   sich nichts; der Protokoll-Editor zeigt, wen ein Protokoll erreicht.
3. **Zuständigkeit prüfen.** Die Vorschau je Führungskraft zeigt, wer ihr
   automatisch zugeordnet ist (direkt unterstellt, Abteilungsleitung inklusive
   Unterabteilungen, Teamleitung). Voraussetzung sind gepflegte Vorgesetzte
   sowie Abteilungs- und Teamleitungen in den Personalprofilen. Abweichungen —
   Projektverantwortung, Vertretung, Ausnahmen — als manuelle Zuweisung
   ergänzen, bei Bedarf befristet.
4. **Skala, Kadenz und Kategorien zentral festlegen.** Führung → Einrichtung →
   Skala & Zeitraum (5 Sterne, Ampel, 1–10 Punkte oder Schulnoten; monatlich
   bis jährlich, Standard quartalsweise) und → Kategorien. Vor der ersten
   Bewertung entscheiden: Ein späterer Skalenwechsel lässt alte Bewertungen
   zwar lesbar, der Report weist sie aber getrennt aus.
5. **Report für Geschäftsführung und HR.** Satisfaction-Report (Führung →
   Report) und Einrichtung sind über den Rechtebereich `fuehrung` der
   Admin-Rolle zugänglich — `lesen` für den Report, `bearbeiten` zum
   Freischalten. Beim Update erhalten bestehende Rollen `fuehrung` auf der
   Stufe ihres Bereichs „Benutzer & Rechte"; prüfen, ob das den eigenen
   Vorstellungen entspricht.

- [ ] Jede freigeschaltete Führungskraft sieht in der Vorschau das richtige
      Team.
- [ ] Skala und Kadenz stehen fest, bevor die erste Bewertung gespeichert wird.
- [ ] Nur Geschäftsführung/HR haben `fuehrung` auf `lesen` oder `bearbeiten`;
      die Rolle „Führungskraft" hat keinen HR-Bereich.

## 10. Lizenz einspielen

Eine frische Installation läuft **30 Tage als Testphase** — ohne Platzgrenze,
mit einem Hinweisbanner für Admins. Danach schaltet das System in den
**Nur-Lese-Betrieb**: Einsicht und Export gehen weiter, jede Änderung wird mit
`403 LICENSE_EXPIRED` abgewiesen, auch im Portal. Daten gehen dabei nie
verloren; die Testphase ist aber der Zeitraum, in dem die Lizenz besorgt
gehört. Das Modell im Ganzen: [`lizenzierung.md`](lizenzierung.md).

1. In der Desktop-App **Einstellungen → Lizenz** öffnen. Dort stehen die
   **Installations-ID** (32 Zeichen), der Zustand („Testphase, noch N Tage")
   und die Platzbelegung.
2. Installations-ID an den Anbieter senden — am einfachsten über den
   **Lizenzbericht** (Schaltfläche auf derselben Seite; eine JSON-Datei mit
   Kennungen und Zahlen, ohne Personendaten). Der Anbieter stellt daraufhin
   die Datei `lizenz-<kunde>-<datum>.ohrganize` aus.
3. Die Datei auf derselben Seite einspielen. Kein Dienstneustart, keine
   Kopie auf den Server — das Backend prüft Signatur, Bindung und Laufzeit,
   bevor es sie übernimmt, und nennt bei Ablehnung den Grund.
4. Prüfen: Zustand **„gültig"**, das Datum unter „gültig bis" entspricht der
   bestellten Laufzeit, die Platzzahl reicht für die geplanten
   Personalprofile (Punkt 8 — beim Anlegen darüber hinaus antwortet der
   Server `409 LICENSE_SEATS_EXCEEDED`).

Ohne Desktop-App lässt sich der Zustand auch direkt abfragen. Das
unangemeldete `/api/health` (Punkt 1) nennt nur `license.read_only` und
unterscheidet Testphase und Lizenz nicht; den Zustand liefert die
Anmeldeantwort (`license.state`) — der Header `x-ohrganize-license` steht
ebenfalls nur auf angemeldeten Antworten:

```bash
# Linux — erwartet: "state":"trial" (vorher) bzw. "state":"valid" (nachher)
curl -sS -X POST https://musterfirma.ohrganize.com/api/auth/login \
     -H 'Content-Type: application/json' \
     -d '{"email":"<eigene-adresse>","password":"<eigenes-passwort>"}' | grep -o '"state":"[a-z]*"'
```

```powershell
# Windows
$body = @{ email = '<eigene-adresse>'; password = '<eigenes-passwort>' } | ConvertTo-Json
(Invoke-RestMethod -Method Post -Uri 'https://musterfirma.ohrganize.com/api/auth/login' -ContentType 'application/json' -Body $body).license.state
```

Die Datei liegt danach als `lizenz.ohrganize` im Datenverzeichnis und wird von
der Sicherung mitgenommen (Punkt 11). **30 Tage vor Ablauf** erscheint ein
Banner; das ist der Moment, die Verlängerung zu bestellen — die neue Datei
wird auf demselben Weg eingespielt und verlängert nahtlos.

- [ ] Installations-ID an den Anbieter übermittelt, Lizenzdatei erhalten.
- [ ] Lizenz eingespielt; Einstellungen → Lizenz zeigt „gültig" und das
      erwartete Ablaufdatum.
- [ ] `license.state` in der Anmeldeantwort (bzw. `GET /api/license`) meldet
      `valid`.
- [ ] Ablaufdatum im Kalender der Administration eingetragen (Wiedervorlage
      30 Tage davor).

## 11. Datensicherung scharf schalten

Nach [`../deploy/README.md`](../deploy/README.md), Abschnitt 5 (Linux) bzw.
[`../deploy/windows/README.md`](../deploy/windows/README.md), Abschnitt 5
(Windows):

```bash
# Linux — Zeitplan aktiv?
systemctl list-timers ohrganize-backup.timer
```

```powershell
# Windows — Zeitplan aktiv? LastTaskResult 0 = durchgelaufen
Get-ScheduledTaskInfo -TaskName 'oHRganize-Sicherung'
Get-ChildItem 'C:\ProgramData\oHRganize\backups' | Sort-Object LastWriteTime -Descending | Select-Object -First 3
```

- [ ] Zeitplan aktiv (Timer bzw. geplante Aufgabe) und mit einem
      erfolgreichen Lauf hinterlegt.
- [ ] Ein Lauf erfolgreich, Verzeichnis enthält `ohrganize.db`, `storage/`,
      `data.key`, `secret.key`, `lizenz.ohrganize` (sobald eingespielt,
      Punkt 10), `MANIFEST.txt`. `data.key` ist der Schlüssel zu Datenbank und
      `storage/`: Ohne sie ist die Sicherung nicht lesbar, mit ihr kann sie
      jeder lesen, der sie in die Hand bekommt. Die Auslagerung braucht
      deshalb denselben Schutz wie der Server.
- [ ] Auslagerung auf ein zweites System eingerichtet (eine Sicherung neben den
      Daten schützt vor keinem der Fälle, für die man sichert).
- [ ] **Restore-Probe** einmal durchgeführt und protokolliert (Datum, wer,
      Ergebnis). Wiedervorlage in sechs Monaten.

      Im **Hosting** (mehrere Kundeninstanzen auf einem Server) ist der Weg
      dafür ein Befehl, nicht eine Folge von Einzelschritten:

      ```bash
      ohrganize-provision.sh restore <kunde> /var/backups/ohrganize/<kunde>/ohrganize-JJJJMMTT-HHMMSS
      ```

      Er stoppt die Instanz, verschiebt den jetzigen Stand nach
      `<datenverzeichnis>.alt-<zeit>` (statt ihn zu überschreiben), spielt
      Datenbank, `storage/`, `data.key`, `secret.key` und die Lizenzdatei ein, zieht die
      Rechte nach, startet und zeigt den Lizenzzustand. Das `MANIFEST.txt`
      jeder Sicherung nennt genau diese Zeile. Danach prüfen, ob seit der
      Sicherung eine neuere Lizenzdatei eingespielt wurde, und sie dann erneut
      ablegen (`ohrganize-provision.sh lizenz <kunde> <datei>`).

      Beim **Einzelkunden** bleiben die Schritte aus `deploy/README.md`
      Abschnitt 5 bzw. `deploy/windows/README.md`; das MANIFEST nennt sie
      plattformgerecht.

## 12. Abnahme

**Linux:**

```bash
# Backend von außen NICHT erreichbar (erwartet: Verbindungsfehler/Timeout)
curl -sS --max-time 5 http://<server-ip>:3001/api/health

# HTTPS, Kopfzeilen, Weiterleitung
curl -sSI http://musterfirma.ohrganize.com | head -1          # 301 auf https
curl -sSI https://musterfirma.ohrganize.com | grep -iE 'strict-transport|content-security|x-content-type|referrer'

# Ohne Anmeldung kommt nichts heraus (erwartet: 401)
curl -sS -o /dev/null -w '%{http_code}\n' https://musterfirma.ohrganize.com/api/employees

# Falsches Passwort wird protokolliert (erwartet: eine Warnzeile)
curl -sS -X POST https://musterfirma.ohrganize.com/api/auth/login \
  -H 'Content-Type: application/json' -d '{"email":"admin@ohrganize.de","password":"falsch"}'
journalctl -u ohrganize-backend -n 20 --no-pager | grep -i login

# Rechte im Datenverzeichnis (erwartet: drwx------)
ls -ld /var/lib/ohrganize /var/lib/ohrganize/storage
```

**Windows Server:** Dieselben Prüfungen. Alles, was einen **Fehlerstatus**
erwartet, steht in `try`/`catch` — Windows PowerShell 5.1 wirft bei 4xx/5xx eine
Ausnahme, statt den Status zurückzugeben, und kennt `-SkipHttpErrorCheck` noch
nicht (das kam erst mit PowerShell 7).

```powershell
# Backend von außen NICHT erreichbar (erwartet: Verbindungsfehler/Timeout;
# StatusCode bleibt leer, weil gar keine HTTP-Antwort zustande kommt)
try {
  Invoke-WebRequest 'http://<server-ip>:3001/api/health' -TimeoutSec 5 -UseBasicParsing | Out-Null
  'FEHLER: Backend ist von aussen erreichbar'
} catch {
  "nicht erreichbar (gut): $($_.Exception.Message)"
}

# Weiterleitung auf HTTPS (erwartet: 301)
try {
  Invoke-WebRequest 'http://musterfirma.ohrganize.com' -MaximumRedirection 0 -UseBasicParsing | Out-Null
  'unerwartet: keine Weiterleitung'
} catch {
  $_.Exception.Response.StatusCode.value__
}

# Sicherheitskopfzeilen (erwartet: 200, danach die vier Kopfzeilen)
$r = Invoke-WebRequest 'https://musterfirma.ohrganize.com' -UseBasicParsing
$r.Headers.GetEnumerator() |
  Where-Object { $_.Key -match 'Strict-Transport|Content-Security|X-Content-Type|Referrer' }

# Ohne Anmeldung kommt nichts heraus (erwartet: 401)
try {
  Invoke-WebRequest 'https://musterfirma.ohrganize.com/api/employees' -UseBasicParsing | Out-Null
  'FEHLER: Antwort ohne Anmeldung'
} catch {
  $_.Exception.Response.StatusCode.value__
}

# Zu alte Desktop-App wird abgewiesen (erwartet: 426)
try {
  Invoke-WebRequest 'https://musterfirma.ohrganize.com/api/employees' -UseBasicParsing `
    -Headers @{ 'x-ohrganize-client-version' = '0.0.1' } | Out-Null
  'FEHLER: alte Client-Version nicht abgewiesen'
} catch {
  $_.Exception.Response.StatusCode.value__
}

# Falsches Passwort wird protokolliert (erwartet: 401, danach eine Warnzeile)
$body = @{ email = 'admin@ohrganize.de'; password = 'falsch' } | ConvertTo-Json
try {
  Invoke-RestMethod -Method Post -Uri 'https://musterfirma.ohrganize.com/api/auth/login' `
    -ContentType 'application/json' -Body $body | Out-Null
} catch {
  $_.Exception.Response.StatusCode.value__
}
Select-String -Path 'C:\ProgramData\oHRganize\logs\backend*.log' -Pattern 'Anmeldung fehlgeschlagen' |
  Select-Object -Last 3

# Rechte im Datenverzeichnis (erwartet: NUR SYSTEM, Administratoren,
# NT SERVICE\oHRganize — kein "Benutzer"/"Users")
icacls 'C:\ProgramData\oHRganize\data'
icacls 'C:\ProgramData\oHRganize\data\storage'
```

> Die Weiterleitungsprüfung ist die einzige, die je nach PowerShell-Ausgabe
> unterschiedlich aussehen kann: Meldet der `catch`-Zweig statt `301` einen
> Text über zu viele Weiterleitungen, liegt keine `Response` bei — dann ist die
> Weiterleitung im Browser (Adresszeile springt auf `https://`) oder mit
> `curl -sSI http://musterfirma.ohrganize.com` von einem beliebigen anderen Rechner zu
> prüfen.

- [ ] Punkte 1 bis 11 abgehakt (Punkt 9 nur, wenn die Führungsfunktion
      eingesetzt wird).
- [ ] Ein Arbeitsplatz der HR-Administration arbeitet über die Desktop-App
      gegen den Server (nicht mehr gegen die lokale Datenbank).
- [ ] Ein Portal-Konto hat einen Antrag gestellt und die HR hat ihn gesehen.
- [ ] Ein Dokument wurde hochgeladen, heruntergeladen und im Backup
      wiedergefunden.
- [ ] Zuständigkeit hinterlegt: Wer prüft die Sicherungen, wer spielt Updates
      ein, wer ist Ansprechpartner bei Störungen?

## Was Sie danach im Blick behalten sollten

| Rhythmus | Aufgabe (Linux) | Aufgabe (Windows) |
|---|---|---|
| täglich (automatisch) | Sicherung; bei Fehlschlag meldet sich systemd — `systemctl status ohrganize-backup` | Sicherung; Ergebnis über `Get-ScheduledTaskInfo -TaskName 'oHRganize-Sicherung'` (`LastTaskResult` = 0) |
| wöchentlich | Journal auf gehäufte Anmeldefehler durchsehen | `Select-String -Path 'C:\ProgramData\oHRganize\logs\backend*.log' -Pattern 'Anmeldung fehlgeschlagen'` |
| monatlich | Kontenliste durchgehen: ausgeschiedene Personen, Rollen noch passend? | dito |
| halbjährlich | Restore-Probe | Restore-Probe (`deploy/windows/README.md`) |
| 30 Tage vor Lizenzablauf | Verlängerung bestellen (Banner erscheint; Einstellungen → Lizenz zeigt das Datum) — danach 14 Tage Kulanz, dann Nur-Lese-Betrieb | dito |
| bei jedem Update | Sicherung vorher, Journal nachher (`deploy/README.md`, Abschnitt 6) | Sicherung vorher, `backend.log` nachher (`deploy/windows/README.md`, Abschnitt 6) |
| nach jeder Rechteänderung am Server | `ls -ld /var/lib/ohrganize` | `icacls 'C:\ProgramData\oHRganize\data'` — anders als unter Linux zieht der Dienststart die Rechte **nicht** von selbst zurecht |
