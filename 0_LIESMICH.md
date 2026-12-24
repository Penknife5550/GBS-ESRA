# GBS Campus — Software für die Gemeindebibelschule Minden

**Stand: 24.12.2026, Inbetriebnahme: 15.12.2026** · Träger: Christliches Werk Esra e.V. · Kursstart Jahrgang 2026–29: 15.09.2026

---

## Wo das Projekt steht

> **Neu (24.12.2026): Dozenten beantragen Honorar und Fahrtkosten digital** — mit pflegbaren Verkehrsmitteln und Sätzen; die
> Schulleitung genehmigt, die Finanzbuchhaltung bekommt Zahlungsbeleg und Fahrkarten per E-Mail. Dazu tragen Dozenten ihr Thema
> selbst ein und melden „Ich falle aus“. Auf dem Branch `claude/dazzling-dirac-of6kbd`.
>
> **24.12.2026: Der Dienstagabend** — Abende absagen, verlegen und nachholen, „Ich kann nicht kommen“, Teams-Links, Erinnerung
> „E-Mail fehlt noch“; seit dem 24.12.2026 auf `main`.
>
> **24.12.2026: Infomails und Gruppen** — an einen Kurs, alle Schüler, Interessenten oder eine eigene Gruppe
> schreiben, der Text steht danach in jeder Akte und im Gesamtprotokoll. Dazu Mailtexte je Vorgang in den Einstellungen
> anpassbar, Absage-Mail bei Ablehnung, Kursnamen änderbar, „Angenommen“ wird von selbst „Aktiv“, frühere Abende zählen bei später Dazugekommenen nicht. Davor: Oberfläche
> wie im CREDO HR-Portal mit dem „klaren Weg“ und die Testrückmeldung der Schulleitung. Seit dem 24.12.2026 auf `main`.
>
> **19.12.2026: Das Portal ist in Betrieb** (laut Projektverantwortlichem). Den Mailversand richtet der
> Admin unter Einstellungen → E-Mail-Versand ein; die `.env` ist dafür nur noch Rückfall
> ([`11_SPEC-Mailversand-Einstellungen.md`](11_SPEC-Mailversand-Einstellungen.md), seit dem 17.12.2026 auf
> `main`). Was zuletzt geschah und was offen ist, steht im Abschnitt „Neuester Stand“ von
> [`gbs-campus/UEBERGABE.md`](gbs-campus/UEBERGABE.md). Störungen behandelt [`DEPLOY.md`](DEPLOY.md), Abschnitt
> „Störungen“.

**Gebaut sind die Releases 0.1 bis 0.4** — Anmeldung, Formular-Builder, Akte, Semester und Excel-Export
(0.1), Stundenplan, Anwesenheit, Semesterüberleitung, Worker und Löschkonzept (0.2), Honorar-Abrechnung und
eigene Bereiche für Dozent und Schüler (0.3), Noten, Zeugnisse und der UI-Umbau (0.4). Ob 0.1 schon live ist,
geht aus dem Repo nicht hervor.

Am **27.09.2026** hat ein viertes Code-Review ([`10_Code-Review-4.md`](10_Code-Review-4.md)) 19 MAJOR-Befunde
ergeben, darunter drei, die den Betrieb komplett lahmlegen konnten, und zwei zur Löschzusage nach Art. 17.
**Alle 19 und der größte Teil der MINOR-Befunde sind behoben** und in `main`. Dazu
kamen vier verbindliche Fachentscheidungen (Anonymisierung auch der Zeugnis-Snapshots; „bin raus“ meldet die Teilnahme ab, nicht die Person; ABSOLVENT ist kein Endzustand; die Gemeindezugehörigkeit bleibt in
Export und Oberfläche).

**Verifiziert (24.12.2026, Branch `claude/dazzling-dirac-of6kbd`):** 2184 Prüfungen der Fachlogik in 28 Skripten,
Durchstich 934/934 gegen das gebaute Image, DB-Prüfungen 19 + 18 + 87 + 30 + 36 + 70 + 74.

**Verifiziert (27.09.2026, spät):** **1341 Prüfungen der Fachlogik in 20 Skripten** grün, Produktionsbuild
grün, alle 25 Migrationen fehlerfrei, zuletzt mit Docker gegen PostgreSQL 16 (frische Datenbank und
Aktualisierung einer bestehenden).

> **🟢 Durchstich gegen das gebaute Image: 850/850 grün**, dazu die DB-Prüfungen (`pruefen:db`) 19 + 18 grün.
> Code-Review 4, durchgängig „Sie“ und der Schutz vor Massenanmeldungen (Entscheidungen E-22/E-23) sind in
> `main`, ebenso die sieben Empfehlungen für den Semesterbetrieb (E-24). Befehle zum Wiederholen im Abschnitt „Stand 27.09.2026, spät“
> in [`gbs-campus/UEBERGABE.md`](gbs-campus/UEBERGABE.md).

| | |
|---|---|
| **Release 0.1** | geplant live am **20.08.2026** — der einzige harte Termin |
| **Versprechen** | Jahrgang 2026–29 meldet sich nicht mehr über Microsoft Forms an. Daten liegen in Deutschland, in einer Akte, mit Export. |
| **Domain** | `gbs.fes-credo.de` |
| **Release 0.2** | gebaut — Stundenplan, Selbstbestätigung, Dozentenhonorar, Semesterüberleitung, Worker, Löschkonzept |
| **Release 0.3** | im Code teilweise — Honorar-Abrechnung, Dozenten- und Schülerbereich; offen: Optigem, Beitragslauf |
| **Release 0.4** | im Code — Noten, Zeugnisse, UI-Umbau |
| **Deploy** | wie beim HR-Portal im Hauptordner: `docker-compose.yml`, `.env`, `Caddyfile.gbs-campus` — Anleitung in [`DEPLOY.md`](DEPLOY.md) |

---

## Die wichtigsten Dateien

| Datei | Was drinsteht | Wann brauchst du sie |
|---|---|---|
| [`1_Bauplan.html`](1_Bauplan.html) | **Der fachliche Wahrheitsstand.** Auftrag, Scope-Schnitt, Rollen, Statusmaschine, Module M0–M11, drei Releases, Docker-Betriebsmodell, Termine, Entscheidungsregister E-01…E-52 (E-33 bis E-52: vom 24.12.2026), Risiken. | Für jede fachliche Frage. Hier wird jede Statusänderung nachgetragen. |
| [`2_Code-Review.html`](2_Code-Review.html) | **Der Review-Report vom 27.07., vormittags.** Alle 11 GoLive-Blocker mit Nachweis, gebündelte MAJOR-Befunde, was gut ist, Reihenfolge zum Beheben. | Um zu verstehen, warum der Code an bestimmten Stellen so aussieht, wie er aussieht. |
| [`3_Code-Review-2.html`](3_Code-Review-2.html) | **Das zweite Review vom selben Abend samt Komplettfix.** 160 Befunde, die sechs Blocker mit Begründung, was daraus im Code entstand — und der blinde Fleck: Nichts davon ist geprüft. | Bevor du am Code vom Abend des 27.07. etwas anfasst. Und für die drei offenen Betriebsentscheidungen. |
| [`gbs-campus/README.md`](gbs-campus/README.md) | **Der technische Einstieg.** Wie man startet, was im Fundament steckt, was verifiziert wurde und wie. | Bevor du eine Zeile Code anfasst. |
| [`gbs-campus/UEBERGABE.md`](gbs-campus/UEBERGABE.md) | **Der Einstieg in eine neue Arbeitssitzung.** Was zuerst zu tun ist, neue Regeln, Fallen dieser Umgebung, offene Entscheidungen. | Zu Beginn jeder Sitzung, zuerst der Abschnitt „Neuester Stand“. |
| [`9_Bestandsaufnahme-2026-09-26.md`](9_Bestandsaufnahme-2026-09-26.md) | **Die Bestandsaufnahme vom 26.09.** Stand laut Repo nach zwei Monaten Pause, offene Punkte, Abweichungen zwischen Plan, Code und Doku. | Um den Stand vor Code-Review 4 zu verstehen. |
| [`10_Code-Review-4.md`](10_Code-Review-4.md) | **Das vierte Code-Review vom 27.09.** 19 MAJOR-Befunde samt Gegenprüfung, MINOR/INFO-Liste, Prioritäten — und am Ende der Abschnitt „Stand der Behebung“ mit Status je Befund und Verifikationsstand. | Bevor du an Betrieb, Anonymisierung, Semesterüberleitung, Honorar, Zeugnissen oder Formular-Builder etwas änderst. |
| [`11_SPEC-Mailversand-Einstellungen.md`](11_SPEC-Mailversand-Einstellungen.md) | **Die Planung vom 17.12.** SMTP in der Oberfläche statt in der `.env`, erster Admin ohne Mail, Sicherheit, Phasen, Entscheidungen E-25 bis E-30. Freigegeben am 17.12., E-30 mit P3 entschieden (kein Microsoft, schlichtes SMTP); P1 bis P4 umgesetzt, P5 geprüft (Durchstich 880/880, beide Review-Befunde behoben), offene Punkte am 17.12. entschieden, gemerged und ausgerollt. Dazu Nachtrag P6 vom 19.12. (Abschnitt 10): Ein einzelner Lesefehler der Datenbank legt den Versand nicht mehr lahm. | Bevor am Mailversand oder an den Einstellungen etwas gebaut wird. |
| [`12_Datenmodell.html`](12_Datenmodell.html) | **Das Datenmodell nach Modulen** (Stand `main` vom 17.12.): alle Tabellen der Datenbank mit Spalten und Verbindungen, als Diagramme je Modul. | Bevor du eine Migration schreibst oder suchst, wo ein Datum liegt. |
| `Interview-Peter-2026-07-25.rtf` | Die Quelle: das Gespräch mit dem Schulleiter. **Achtung, der Dateiname führt in die Irre** — die Datei ist byte-identisch mit der ursprünglichen `Anforderungen.rtf` (MD5 `dd7aa28e…3fb644`). Es ist kein zweites Gespräch. Lesbare Textfassung: `Archiv/Interview-Transkript.txt`. Liegt nur lokal (per `.gitignore` nicht im Repo). | Wenn du wissen willst, was der Schulleiter wirklich gesagt hat — **immer im Volltext nachsehen, nie nur in der Zusammenfassung**. Genau diese Abkürzung hat schon einmal dazu geführt, dass ein gewünschtes Feature gestrichen wurde. |

Daneben liegen das dritte Review ([`4_Code-Review-3.html`](4_Code-Review-3.html), 29.07.) und die
Planungsdokumente vom Juli/August: [`4_Stand-und-Ausblick.html`](4_Stand-und-Ausblick.html),
[`5_Massnahmenplan.html`](5_Massnahmenplan.html), die Prozesslandschaften aus Sicht des Dozenten
([`6_…`](6_Prozesslandschaft-Lehrer.html)) und des Schülers ([`7_…`](7_Prozesslandschaft-Schueler.html)) sowie
der Plan zum UI-Umbau ([`8_UI-Neustrukturierung-Plan.html`](8_UI-Neustrukturierung-Plan.html)).

> Tipp: In den HTML-Dokumenten schaltet die Taste **`t`** zwischen hell und dunkel um.

---

## Was fertig ist

- **M0 Fundament** — Datenmodell, Statusmaschine als Tabelle, Rollen- und Rechtematrix als Datensatz,
  append-only Audit-Log, Docker-Stack mit Traefik, funktionierendes Backup
- **M0 Anmeldung** — Magic-Link (einmalig, per POST eingelöst, nur als Hash gespeichert, gedrosselt),
  Sitzungen, serverseitige Rechteprüfung, Abmelden
- **M2 Formular-Builder** — versionierte Anmeldeformulare, Feldzuordnung in die Akte,
  Art.-9-Kennzeichnung, Vorschau
- **M2 Öffentliche Anmeldung** — `/anmeldung` ohne Login, getrenntes Consent-Protokoll,
  Fortsetzen-Link, Aufnahme in die Akte, Entscheidung durch die Schulleitung
- **Einstellungen** — Gültigkeit der Anmeldelinks, Drosselschwellen, Sitzungsdauer; wirkt ohne Neustart
- **Ermäßigungen** — Ehepartner-Rabatt 50 % als Datensatz, auflösbare Ehepaar-Kopplung
- **Betrieb** — Ansicht für nicht zugestellte E-Mails, Bankverbindung für den Beitragseinzug
- **Semester und Teilnehmerliste** — Semester anlegen und das laufende festlegen, Anmeldungen tragen
  ihr Semester, Liste „Aktive dieses Semester" mit **Excel-Export** (ohne Bankverbindung, jeder Export
  im Audit-Log). Das ist das Stück, das die chaotische Excel-Liste des Schulleiters ablöst.
- **Schülerakte mit Selbstpflege** — Teilnehmer ändern Adresse, Telefon und Bankverbindung selbst;
  die E-Mail-Adresse über einen Bestätigungsweg, weil sie der einzige Zugang zum Portal ist. Die
  Verwaltung wird über jede Änderung informiert.
- **Zugang wiederherstellen** — ein eigenes „Passwort vergessen“-Verfahren gibt es bewusst nicht: Das Passwort
  ist freiwillig, und der Anmeldelink ist der Weg zurück. Für den echten Fall — Adresse vergessen oder
  Postfach verloren — gibt es das Meldeformular `/anmelden/hilfe` und die Gegenseite unter Verwaltung →
  Personen: Adresse ändern, Anmeldelink schicken, beides protokolliert. **Geändert wird erst, wenn ein Mensch
  die Person erkannt hat** — sonst wäre es eine Kontoübernahme per Formular.
- **Release 0.2 bis 0.4** — Stundenplan und Anwesenheit mit 80-%-Quote, Semesterüberleitung mit „bin dabei /
  bin raus“, Worker, Anonymisieren statt Löschen (Art. 17), Benutzerverwaltung, Honorarsätze, Abrechnung und
  Auszahlung mit DMS-Beleg, eigene Bereiche für Dozent und Schüler, Noten und Zeugnisse. Einzelheiten im README.
- **Nach Code-Review 4 (27.09.)** — Schutz gegen fremde Anfragen (CSRF), bedienbare Statusmaschine,
  Antwortansicht der Anmeldungen, Nachversand nicht angekommener DMS-Belege, Storno offener Honorarabrechnungen,
  eingefrorene Belege und Einwilligungstexte auf Datenbankebene, CI und ein Prüf-Gate im Docker-Build.

## Was als Nächstes ansteht

1. **Inbetriebnahme bestätigen** — `gbs-app` steht auf `healthy`, eine Testmail unter Einstellungen →
   E-Mail-Versand kommt an, und ein Konto ohne Admin-Rolle meldet sich per Anmeldelink an. Danach testet die
   Schulleitung fachlich. Einzelheiten im Abschnitt „Neuester Stand“ von
   [`gbs-campus/UEBERGABE.md`](gbs-campus/UEBERGABE.md).
2. **Branch `claude/dazzling-dirac-of6kbd` nach `main` mergen und ausrollen** — neue Oberfläche und Testrückmeldung,
   keine neue Migration. Danach die Schulleitung das Zeugnis-Layout abnehmen lassen und Konten mit Umlaut in der
   Adresse suchen (Befehl in UEBERGABE). Falls noch nicht geschehen: `main` enthält Code-Review 4, Anrede „Sie“ und den Schutz vor
   Massenanmeldungen; dazu kommen die Empfehlungen für den Semesterbetrieb (E-24, mit einer neuen Migration für
   den Zeugnis-Storno); alle Prüfungen grün (Durchstich 850). Nach dem Deploy das Anmeldeformular einmal neu
   veröffentlichen (Sie-Form, siehe UEBERGABE). Offene Fachentscheidungen stehen in [`gbs-campus/UEBERGABE.md`](gbs-campus/UEBERGABE.md).
3. **Den ganzen Stack auf Staging mit TLS durchspielen** — Traefik-Netz `gbs_edge`, mehrere Neustarts, keine
   502/504 (Go-Live-Checkliste in [`gbs-campus/LAIENTEST.md`](gbs-campus/LAIENTEST.md)).
4. **Laientest** — eine projektfremde Person klickt die Anmeldung durch (die eigene Methode des Schulleiters),
   dazu die Handprüfungen im Browser.
5. **Offene Entscheidungen aus Code-Review 4** mit der Schulleitung klären — Liste mit Empfehlungen in
   [`gbs-campus/UEBERGABE.md`](gbs-campus/UEBERGABE.md).

---

## Was blockiert und nicht in Entwicklerhand liegt

| Punkt | Bei wem | Warum es drängt |
|---|---|---|
| **SMTP-Zugang** für `no-reply@gbs-minden.de` (Server, Port, Benutzer, Passwort) | wer die Mail von `gbs-minden.de` verwaltet (IT-Dienstleister) | Show-Stopper: Ohne ihn geht kein Anmeldelink hinaus, und `gbs-app` bleibt `unhealthy`. Seit P4 von `11_SPEC-Mailversand-Einstellungen.md` kommt der Admin auch ohne Mail hinein (Skript, `DEPLOY.md` Abschnitt 6) und trägt den Zugang unter Einstellungen → E-Mail-Versand ein. Das gilt auf dem Server seit dem Merge von Pull Request #1 (17.12.2026) und dem anschließenden Deploy. |
| **SPF/DKIM/DMARC** für die Absenderdomain `gbs-minden.de` (Absender `no-reply@gbs-minden.de` steht fest) | der IT-Dienstleister | Show-Stopper. Der Magic-Link ist für alle ohne Passwort der einzige Zugang; ohne zugestellte Mail kommt niemand ins Portal. Die Angaben gelten für die *Absender*domain, nicht für `gbs.fes-credo.de`. |
| **Offene Entscheidungen aus Code-Review 4** (u. a. Rollenvergabe durch den Administrator, Honorar-Selbstabrechnung, Widerruf der Art.-9-Einwilligung, Löschfrist für abgelehnte Bewerber, Aufbewahrung von Zeugnissen) | der Schulleiter, der Projektverantwortliche | Liste mit Optionen und Empfehlung in `gbs-campus/UEBERGABE.md`. Keine davon blockiert den Merge. |
| **Branch-Schutz in GitHub** — Job „Typpruefung und Pruefskripte“ als Pflicht-Check für `main` | der Projektverantwortliche | Die CI läuft, gatet den Merge aber erst mit dieser Einstellung. |
| **Off-Site-Backup** — Ziel festlegen | der Projektverantwortliche | Der Dump liegt bisher auf demselben Host wie die Datenbank. Danach einmal echten Restore-Drill durchführen. |
| **Externer Uptime-Ping** auf `/api/health` | der Projektverantwortliche | Der Healthcheck markiert nur „unhealthy" — niemand startet neu, niemand wird alarmiert. |
| **Art.-9-Einwilligung als Pflichtfeld?** | Datenschutzbeauftragter | Sie ist Bedingung für die Anmeldung und berührt damit das Kopplungsverbot (Art. 7 Abs. 4 DSGVO). |
| **E-12** zweite Vertrauensperson für den Break-Glass-Tresor | der Schulleiter | Sonst bleibt der Bus-Faktor bei 1. |
| **E-13** Beurlaubungsregeln, **E-02** Bestätigung des Trägerkreises | der Schulleiter, Trägerkreis | Siehe Entscheidungsregister im Bauplan. |
| **E-17** Altzugänge im früheren M365-Tenant prüfen | die IT-Verantwortlichen | Organisatorischer Punkt aus dem Interview, hat mit dieser Software nichts zu tun: Ein Altzugang im früheren M365-Tenant erlaubt weiterhin Einsicht in dort abgelegte Daten und muss geprüft und entzogen werden — null Zeilen Code. |

---

## Archiv (`Archiv/`) — nicht mehr maßgeblich

| Datei | Warum abgelöst |
|---|---|
| `6_Start-Definition.html` (25.07.) | Scope-Schnitt und Docker-Betriebsmodell — in `1_Bauplan.html` übernommen |
| `6_Gesamtplan-2.0.html` (25.07.) | Modulstruktur M0–M11 — übernommen; sein größerer Phase-1-Scope wurde verworfen |
| `1_Prozesslandschaft.html` (12.07.) | Prozesskarte in 4 Achsen inkl. „Weg“-Achse — zurückgestellt bis E-07 geklärt ist |
| `2_Spezifikation.html` (12.07.) | Detailspezifikation aus dem US-Benchmark — an sechs Stellen über den Auftrag hinausgegangen |
| `3_Designkonzept.html` (12.07.) | 12 Oberflächen-Mockups im CREDO-Design — **als Gestaltungsreferenz weiter nutzbar** |
| `4_Umsetzungsplan.html` (12.07.) | 39 Arbeitspakete, Terminplan gerissen — ersetzt durch die drei Releases |
| `5_Analyse-Ergebnisse.md` (12.07.) | Vollständige Analysedoku inkl. Kritiker-Panel (Kapitel 13) — als Nachschlagewerk brauchbar |
| `ESRA-Softwarekonzept-v1.html` (11.07.) | Erste Konzeptfassung |
| `Interview-Transkript.txt` | Lesbare Textfassung des Interviews |
