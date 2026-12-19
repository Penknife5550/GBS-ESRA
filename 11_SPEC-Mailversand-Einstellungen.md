# SPEC: Mailversand in den Einstellungen

**Status: freigegeben am 17.12.2026** (Projektverantwortlicher): E-25 bis E-29 wie empfohlen. E-30 ist mit der
Freigabe von P3 entschieden: Die Konten liegen nicht bei Microsoft, der Versand läuft über SMTP mit Benutzer und
Passwort, ohne Anbieter-Vorlagen. Umsetzung in Phasen nach Abschnitt 8, jede einzeln freizugeben. Stand:
P1 bis P4 umgesetzt, P5 geprüft (Durchstich 880 von 880, beide Review-Befunde behoben). Die offenen Punkte sind
am 17.12.2026 entschieden (8.1, „Entscheidungen vom 17.12.2026“). Der Deploy ist laut Projektverantwortlichem
erfolgt. **Neu am 19.12.2026:** Nachtrag P6 zu Befund 1 aus der Prüfung vor dem Deploy (Abschnitt 10), am selben
Tag freigegeben (E-32 = A, E-33 = A, E-34 = B) und umgesetzt; Merge und Deploy stehen aus.

---

## 1. Ziel

Der Administrator richtet den Mailversand (SMTP) in der Verwaltung ein, prüft ihn mit einem Klick und sieht
jederzeit, ob er funktioniert. Er braucht dafür weder Zugang zum Server noch einen Neustart. Heute geht das nur
über die `.env` auf dem Server.

## 2. Ausgangslage im Code (Stand `main`, geprüft am 17.12.2026)

- **Mailer:** `src/lib/mailer.ts` liest `SMTP_*`, `MAIL_ABSENDER_*` und `MAIL_ANTWORT_AN` nur aus
  Umgebungsvariablen. Der Transport entsteht einmal je Prozess (`holeTransport`), und App und Worker sind
  getrennte Prozesse.
- **Health und Start:** `smtpKonfiguriert()` in `src/lib/konfiguration.ts` liest synchron die `.env`. Davon
  hängen der Healthcheck (503 in Produktion) und die Startwarnung in `src/instrumentation.ts` ab.
- **Einstellungen:**
  - Die Tabelle `einstellungen` und `src/lib/einstellungen.ts` kennen heute nur Zahlen mit festen Grenzen.
  - Die Seite liegt unter `/verwaltung/einstellungen`, die API unter `PUT /api/einstellungen`.
  - Recht ist `SYSTEM_EINSTELLUNGEN` (nur Rolle ADMIN), jede Änderung wird als `EINSTELLUNG_GEAENDERT` ins
    Audit geschrieben.
  - Grundsatz der Datei: Eine kaputte Einstellung legt nichts lahm.
- **Verschlüsselung:** `src/lib/encryption.ts` verschlüsselt mit AES-256-GCM und `ENCRYPTION_KEY`, heute für
  die IBAN.
- **Erster Admin:** Er entsteht heute nur per SQL und kann sich nur über den Anmeldelink per Mail anmelden.
  Ohne SMTP kommt also niemand hinein, und damit auch niemand in die Einstellungen (Henne-Ei).
- **Admin-Rechte heute:** Das Recht `IMPERSONATION` ist definiert, aber nicht gebaut. Ein Admin kann heute
  keine Anmeldelinks anderer Personen sehen. Das ist wichtig für Abschnitt 5.6.

## 3. Umfang

**Enthalten:**

1. Die Mail-Konfiguration liegt in der Datenbank (genau eine Zeile), das Passwort verschlüsselt.
2. Eine eigene Seite „E-Mail-Versand“ unter den Einstellungen mit:
   - Statusanzeige;
   - Formular;
   - „Verbindung prüfen“ und „Testmail an mich“.
3. App und Worker übernehmen Änderungen ohne Neustart.
4. Der erste Admin kommt ohne Mail hinein: Ein Kommandozeilen-Skript im Image legt ihn mit Passwort an.
5. Healthcheck, Startmeldung und Doku werden angepasst.
6. Prüfskripte und ein Durchstich mit einem Test-Mailserver.

**Nicht in Version 1:**

- OAuth2-Anmeldung bei Microsoft 365 oder Google. Nach E-30 nicht nötig.
- Anbieter-Vorlagen, die Server, Port und Verschlüsselung vorbelegen (E-30 = A).
- DKIM-Signatur durch die App und eigene Verarbeitung von Rückläufern.
- Mehrere Absender oder Konten.
- Automatische DNS-Prüfung von SPF und DMARC. Das ist ein Kandidat für später; DKIM lässt sich ohne Selector
  ohnehin nicht prüfen.

## 4. Entscheidungen

Freigegeben am 17.12.2026: **E-25 = A, E-26 = A, E-27 = A, E-28 = A, E-29 = ja.** Mit der Freigabe von P3,
ebenfalls am 17.12.2026: **E-30 = A.**

| Nr. | Frage | Optionen | Empfehlung |
|---|---|---|---|
| **E-25** | Was gilt, wenn Oberfläche und `.env` beide SMTP enthalten? | **A:** Die Oberfläche gilt, die `.env` ist nur Rückfall. **B:** Die `.env` gilt und sperrt die Oberfläche. | **A.** Bestehende Installationen laufen unverändert weiter; sobald der Admin speichert, gilt seine Einstellung. |
| **E-26** | Wie kommt der erste Admin ohne Mail hinein? | **A:** Skript im Image legt ihn mit Passwort an. **B:** SQL wie heute, Anmeldung per Mail. **C:** Einrichtungslink im Container-Log. | **A.** Wer Root auf dem Server hat, ist ohnehin vertrauenswürdig. **C** rate ich ab: Ein Kontoschlüssel im Log ist genau das, was der Mailer heute bewusst vermeidet. |
| **E-27** | Schutz davor, dass jemand die Mails umleitet | **A:** Audit plus Benachrichtigung an alle Admins und die Schulleitung, verschickt über die *bisherige* Konfiguration. **B:** zusätzlich ein Sperrschalter in der `.env`. **C:** nur Audit. | **A.** B lässt sich später nachrüsten. |
| **E-28** | Welches Recht braucht man? | **A:** neues Recht `SYSTEM_MAILVERSAND`, nur für ADMIN. **B:** `SYSTEM_EINSTELLUNGEN` mitnutzen. | **A.** So lässt sich der Mailversand später von den übrigen Einstellungen trennen, ohne Code zu ändern. |
| **E-29** | Gehört das DMS-Postfach (`DMS_EMAIL`) auf dieselbe Seite? | Ja / nein | **Ja.** Sonst braucht der Admin für das Mailthema doch wieder die `.env`. |
| **E-30** | Über welchen Anbieter verschickt `gbs-minden.de`, und braucht die Seite Anbieter-Vorlagen? | **A:** keine Vorlagen, schlichte SMTP-Felder. **B:** Vorlagen für verbreitete Anbieter. | **Entschieden: A.** Die Konten liegen nicht bei Microsoft; der Versand soll primär über SMTP mit Benutzer und Passwort laufen. OAuth2 ist damit kein Thema. Fehlertexte nennen keinen bestimmten Anbieter. |

## 5. Entwurf

### 5.1 Datenmodell (Migration 26)

```prisma
enum MailVerschluesselung {
  STARTTLS // Port 587: verschlüsselt nach dem Verbindungsaufbau, erzwungen
  TLS      // Port 465: von Anfang an verschlüsselt
}

model MailKonfiguration {
  id                     Int                  @id @default(1) // genau eine Zeile, CHECK (id = 1) in der Migration
  host                   String
  port                   Int
  verschluesselung       MailVerschluesselung
  benutzer               String?
  passwortVerschluesselt String?              // verschluesseln() aus src/lib/encryption.ts, nie Klartext
  absenderName           String
  absenderAdresse        String
  antwortAn              String?
  dmsEmail               String?              // nur bei E-29 = ja
  zuletztGeprueftAm      DateTime?
  letztePruefungOk       Boolean?
  letztePruefungMeldung  String?
  aktualisiertAm         DateTime             @updatedAt
  aktualisiertVonId      String?
  aktualisiertVon        Person?              @relation(fields: [aktualisiertVonId], references: [id], onDelete: SetNull)

  @@map("mail_konfiguration")
}
```

`prisma/setup-app-nutzer.ts` vergibt bei jedem Start Rechte auf alle Tabellen an `gbs_app`. Damit ist die neue
Tabelle abgedeckt. Beim Bau ist zu prüfen, ob `DELETE` dort entzogen werden soll.

Umgesetzt mit zwei Abweichungen (Abschnitt 8.1): `aktualisiertVonId` ohne Relation, und `DELETE` bleibt erlaubt.

### 5.2 Kernlogik (`src/lib/mail-konfiguration.ts`, neu)

- **`ladeMailKonfiguration()`** liefert die gültige Konfiguration samt `quelle`: `OBERFLAECHE`, `ENV` oder
  keine.
  - Reihenfolge gemäß E-25: zuerst die Datenbankzeile, dann die `.env`, sonst keine.
  - Lässt sich die Zeile nicht lesen oder das Passwort nicht entschlüsseln (z. B. weil sich `ENCRYPTION_KEY`
    geändert hat), geht eine Warnung ins Log und der Rückfall greift. Nach dem Grundsatz der Einstellungen legt
    das nichts lahm.
  - **Geändert mit Nachtrag P6 (Abschnitt 10):** Scheitert nur das Lesen, gilt der zuletzt gelesene Stand
    weiter, und der Prozess versucht es nach 5 Sekunden erneut. Der Rückfall auf die `.env` bleibt für eine
    ungültige Zeile, ein nicht entschlüsselbares Passwort und einen Prozess, der noch nie gelesen hat.
- **Ohne Neustart:**
  - Jeder Prozess merkt sich die Konfiguration höchstens 30 Sekunden lang, Schlüssel ist `aktualisiertAm`.
  - Ändert sie sich, schließt der Mailer den alten Verbindungspool und baut einen neuen.
  - So übernehmen App und Worker eine Änderung innerhalb von 30 Sekunden.
- **Verschlüsselung:**
  - `STARTTLS` wird zu `secure: false, requireTLS: true`. Neu: Das Passwort geht nie unverschlüsselt über die
    Leitung.
  - `TLS` wird zu `secure: true`.
  - Eine Option „unverschlüsselt“ gibt es nicht.
  - Für den `.env`-Rückfall bleibt das bisherige Verhalten, damit kein heute laufender Server bricht.
- **Erlaubte Ports:** 25, 465, 587 und 2525. Damit lassen sich über „Verbindung prüfen“ keine internen Dienste
  wie `db:5432` abtasten.
- **`pruefeVerbindung(werte)`:**
  - Nutzt `verify()` von nodemailer mit festen Zeitgrenzen und verschickt dabei keine Mail.
  - Das Ergebnis enthält den Code und eine Erklärung auf Deutsch:

| Code | Erklärung |
|---|---|
| `EAUTH` | Benutzer oder Passwort abgelehnt. Manche Anbieter verlangen für SMTP ein eigenes Passwort oder eine Freischaltung im Postfach. |
| `EDNS` | Den Server-Namen gibt es nicht. |
| `ETIMEDOUT`, `ESOCKET` | Port und Verschlüsselung passen nicht zusammen, oder eine Firewall sperrt den Port. |
| `ETLS` | Verschlüsselung gescheitert. |
| `ECONNECTION` | Der Server hat die Verbindung abgebrochen. |

- **`speichereMailKonfiguration(werte, akteur)`:**
  1. Prüft die Werte (zod).
  2. Prüft die Verbindung.
  3. Speichert **nur, wenn die Prüfung gelingt**. Sonst bleibt die bisherige Konfiguration aktiv.
  4. Schreibt das Audit und verschickt die Benachrichtigung (E-27).
- **`smtpKonfiguriert()`** wird asynchron und nutzt `ladeMailKonfiguration()`. Healthcheck und Startmeldung
  nennen dann den Weg über die Oberfläche.

### 5.3 API (alle unter `/api/einstellungen/mailversand`)

| Methode | Zweck |
|---|---|
| `GET` | Werte **ohne Passwort** (nur `passwortGesetzt: true/false`), Quelle, letzte Prüfung, letzter erfolgreicher Versand und Zahl der Fehlversände der letzten 7 Tage (aus `email_versand`) |
| `PUT` | Speichern, wie in 5.2 beschrieben. Bei einer gescheiterten Prüfung 400 mit Erklärung. Ein leeres Passwortfeld heißt „unverändert“. |
| `POST …/pruefen` | Die Werte aus dem Formular prüfen, ohne sie zu speichern |
| `POST …/testmail` | Eine Testmail nur an die eigene Adresse des angemeldeten Admins schicken (kein offenes Relay). Gedrosselt auf 10 je Stunde über `drosselUeberschritten`. |

Alle Routen verlangen das Recht nach E-28. Die bestehende Herkunftsprüfung der Middleware greift automatisch.

Neue Audit-Aktionen sind `MAIL_KONFIGURATION_GEAENDERT` und `MAIL_KONFIGURATION_GEPRUEFT`. Das Audit hält die
alten und neuen Werte fest, beim Passwort aber nur „geändert“ oder „unverändert“, nie das Passwort selbst. Beim
Bau kam `MAIL_KONFIGURATION_GEWARNT` hinzu (siehe 8.1).

### 5.4 Oberfläche

- **Einstieg:** Ganz oben auf `/verwaltung/einstellungen` steht eine Karte „E-Mail-Versand“, nur für Inhaber von
  `SYSTEM_MAILVERSAND`. Ihr Status-Badge zeigt:
  - grün: „Aktiv“, die gespeicherte Konfiguration gilt;
  - gelb: „Aus der Server-Konfiguration“, es gilt die `.env`;
  - rot: „Nicht eingerichtet“, es gibt weder eine gespeicherte Konfiguration noch SMTP in der `.env`;
  - rot: „Störung“, eine gespeicherte Konfiguration greift nicht (ungültig, nicht lesbar oder das Passwort lässt
    sich nicht entschlüsseln).
  Gescheiterte Versände färben den Status nicht. Sie stehen als Zahl in der Karte und verweisen auf „Betrieb“.
  Ein Knopf „Einrichten“, „Bearbeiten“ oder „Beheben“ führt zur eigenen Seite.
- **Eigene Seite `/verwaltung/einstellungen/mailversand`** im Stil der übrigen Verwaltung: `max-w-3xl`,
  `ZurueckLeiste`, kleine Abschnittsüberschriften, `MeldungsBox`, `Badge`.

```text
Verwaltung · Einstellungen · E-Mail-Versand
┌────────────────────────────────────────────────────────────────────────┐
│ Stand                                                  ● Aktiv          │
│ Herkunft      Einstellungen, zuletzt geändert von …, 17.12.2026, 10:42  │
│ Mailserver    smtp.ihr-anbieter.de · Port 587 · STARTTLS                │
│ Letzte Mail   17.12.2026, 10:45                                         │
│ Fehlversände  0 in den letzten 7 Tagen                                  │
└────────────────────────────────────────────────────────────────────────┘

VERBINDUNG
  Server            [ smtp.ihr-anbieter.de      ]
  Port              [ 587 ▾ ]   Verschlüsselung  ( • STARTTLS  ○ SSL/TLS )
  Benutzer          [ no-reply@gbs-minden.de    ]
  Passwort          ••••••••  gespeichert   [ Ändern ]

ABSENDER
  Name              [ Gemeindebibelschule Minden ]
  Adresse           [ no-reply@gbs-minden.de     ]
  Antworten an      [ sekretariat@…  (optional)  ]
  DMS-Postfach      [ …              (optional)  ]      ← nur bei E-29 = ja

  ⓘ Damit Mails nicht im Spam landen, müssen SPF, DKIM und DMARC der
    Absender-Domain zu diesem Server passen (macht der IT-Dienstleister).

[ Verbindung prüfen ]   [ Testmail an mich ]       [ Prüfen und speichern ]
```

- **Keine Anbieter-Vorlagen (E-30 = A):** Der Admin trägt Server, Port und Verschlüsselung selbst ein. Die
  Portauswahl schlägt die passende Verschlüsselung vor (465: SSL/TLS, sonst STARTTLS).
- **Passwort:** Es geht nie an den Browser. Das Feld zeigt „gespeichert“ und wird erst nach „Ändern“
  beschreibbar.
- **Fehlermeldungen:** Klartext zuerst, der Code klein dahinter, zum Beispiel: „Benutzer oder Passwort
  abgelehnt (EAUTH)“.
- **Speichern:** Der Knopf prüft zuerst. Scheitert die Prüfung, bleibt alles wie es war, und die Meldung sagt,
  warum.
- **Bedienbarkeit:** Jedes Feld hat ein Label, alles ist per Tastatur erreichbar, und die Seite funktioniert
  auch auf dem Handy.

### 5.5 Erster Admin ohne Mail (E-26 = A)

```bash
sudo docker exec -it gbs-app node admin-anlegen.js
```

- Das Skript fragt E-Mail, Vorname, Nachname und ein Passwort ab. Das Passwort ist verdeckt, wird zweimal
  abgefragt und folgt den Regeln aus `pruefePasswort`.
- Es legt die Person als `AKTIV` mit Rolle `ADMIN` an und setzt den Hash über `hashePasswort`.
- Gibt es die Person schon, vergibt es Rolle und Passwort nur nach Rückfrage.
- Audit mit `quelle: SYSTEM`.
- Danach meldet sich der Admin unter `/anmelden/passwort` an und richtet den Mailversand in der Oberfläche
  ein.
- Das Skript wird per esbuild gebündelt wie `setup-app-nutzer.js` und ersetzt das SQL in `DEPLOY.md`,
  Abschnitt 6.
- Umgesetzt mit P4; Abweichungen und Entscheidungen im Bau stehen in 8.1.

### 5.6 Sicherheit

- **Das neue Risiko:** Wer ein Admin-Konto übernimmt, kann die Mails über einen eigenen Server leiten und damit
  die Anmeldelinks *aller* Nutzer mitlesen. Das kann ein Admin heute nicht, weil Impersonation nicht gebaut ist.
  Das Feature erweitert also die Macht eines Admin-Kontos.
- **Gegenmaßnahmen:**
  - Die Benachrichtigung über die bisherige Konfiguration (E-27): Wer umleitet, kann die Warnung nicht
    unterdrücken.
  - Ein eigenes Recht (E-28).
  - Lückenloses Audit.
  - Speichern nur nach erfolgreicher Prüfung.
  - Die Testmail geht nur an die eigene Adresse.
  - Begrenzte Ports.
  - Das Passwort ist nur schreibbar, nie lesbar.
  - Das gespeicherte Passwort gilt nur für denselben Server und Benutzer. Wer beides ändert, muss das Passwort
    neu eingeben (seit P3, siehe 8.1).
- **Passwort-Ablage:**
  - In der Datenbank und damit in jedem Backup liegt nur Geheimtext. Der Schlüssel liegt getrennt im
    Notfall-Tresor.
  - Geht der Schlüssel verloren, wird nur das SMTP-Passwort neu eingegeben.
- **Nirgends im Klartext:** Das Passwort erscheint weder in API-Antworten noch in Logs oder im Audit. Die
  Prüfskripte kontrollieren das.

### 5.7 Betrieb und Doku

- Die SMTP-Werte in der `.env` bleiben als Rückfall (E-25). Bestehende Installationen merken also nichts.
- `DEPLOY.md`:
  - Abschnitt 3: SMTP ist nicht mehr nötig.
  - Abschnitt 6: das Skript statt SQL.
  - „Störungen“: Verweis auf die neue Seite.
- Außerdem anzupassen:
  - `.env.example`;
  - in `0_LIESMICH.md` die Blocker-Zeile „SMTP-Zugang“, in der heute steht, dass die Oberfläche das nicht kann;
  - `gbs-campus/UEBERGABE.md`.

## 6. Abnahme: fertig ist es, wenn …

1. Auf einem frischen Server ohne SMTP in der `.env` lässt sich der Admin per Skript anlegen und mit Passwort
   anmelden. Danach trägt er SMTP in der Oberfläche ein, die Testmail kommt an, und `gbs-app` wird `healthy`,
   ohne Neustart.
2. Ein falsches Passwort lehnt „Speichern“ mit verständlicher Meldung ab. Die bisherige Konfiguration bleibt
   aktiv.
3. Der Worker verschickt nach einer Änderung spätestens nach 30 Sekunden über die neue Konfiguration, ohne
   Neustart.
4. Das SMTP-Passwort steht weder in API-Antworten noch in Logs oder im Audit, und in der Datenbank nur
   verschlüsselt.
5. Jede Änderung steht im Audit, und die Benachrichtigung nach E-27 geht raus.
6. Eine bestehende Installation mit SMTP in der `.env` verhält sich unverändert, und die Seite zeigt „Aus der
   Server-Konfiguration“.
7. Alle bisherigen Prüfungen bleiben grün: `npm run pruefen`, `pruefen:db`, Produktionsbuild und Durchstich.

## 7. Prüfungen

- **Ohne Datenbank (`npm run pruefen`):**
  - Validierung (Host, erlaubte Ports, Adressen, Längen);
  - Vorrang nach E-25;
  - Zuordnung der Verschlüsselung (`requireTLS`);
  - Fehlercode zu Klartext;
  - kein Passwort in serialisierten Antworten und Audit-Nutzlasten.
- **Mit Datenbank (`pruefen:db`):**
  - Speichern und Laden mit Verschlüsselung;
  - nur eine Zeile möglich;
  - Audit ohne Passwort;
  - falscher `ENCRYPTION_KEY` führt zum Rückfall statt zum Absturz.
- **Durchstich:**
  - Mailpit läuft als Test-Mailserver;
  - Konfiguration über die API;
  - Testmail und Anmeldelink kommen dort an;
  - die Anmeldung mit diesem Link klappt;
  - der Worker übernimmt eine Änderung ohne Neustart.
- **Von Hand:** die Seite im Browser auf Desktop und Handy.

## 8. Phasen (jede einzeln freizugeben, je ein Commit)

| Phase | Inhalt |
|---|---|
| **P1** | Datenmodell, Migration, Kernlogik, Umbau von Mailer und Worker, Healthcheck und Startmeldung, dazu die Prüfskripte |
| **P2** | API, Audit, Benachrichtigung, Drossel |
| **P3** | Oberfläche: Karte und eigene Seite |
| **P4** | Skript für den ersten Admin, Doku |
| **P5** | Gesamtprüfung mit Build, Durchstich mit Mailpit und Code-Review, danach Deploy nach deiner Freigabe |
| **P6** | Nachtrag: Ein Lesefehler legt den Versand nicht lahm (Befund 1, Abschnitt 10) |

### 8.1 Stand der Umsetzung

**P1 ist umgesetzt (17.12.2026).** Ohne gespeicherte Zeile verhält sich alles wie bisher; die Migration legt nur
eine leere Tabelle an. Die Oberfläche kann noch nichts speichern, das kommt mit P2 und P3.

- **Dateien:**
  - `src/lib/mail-konfiguration.ts`: Regeln ohne Datenbank (Eingabe, Vorrang, nodemailer-Optionen, Fehlertexte).
  - `src/lib/mail-konfiguration-io.ts`: Laden mit Rückfall und Zwischenspeicher, `smtpKonfiguriert()`,
    `dmsAdresse()`, `speichereMailKonfiguration()`.
  - `src/lib/mail-verbindung.ts`: `pruefeVerbindung()`.
  - Migration `20261217100000_mail_konfiguration`.
  - Umgebaut: Mailer, Healthcheck, Startprüfung und alle Aufrufer von `dmsAdresse()`.
- **Abweichungen vom Entwurf, mit Grund:**
  - **`aktualisiertVonId` ohne Relation zu `Person`.** Das folgt der Konvention des Projekts für Akteur-IDs
    (`erstelltVonId`, `storniertVonId`): Das Löschen eines Kontos soll den Nachweis nicht mitziehen.
  - **Eingabeprüfung von Hand statt mit zod.** Die Oberfläche (P3) soll dieselben Regeln nutzen können, ohne zod
    ins Browser-Bundle zu ziehen (wie bei `leistung-schema.ts`). Benutzerverwaltung und Zugangshilfe prüfen
    ebenso.
  - **Drei Module statt einem.** Regeln, Datenbankzugriff und Verbindungsprüfung sind getrennt (Muster `-io`).
    So lassen sich Regeln und Verbindungsprüfung ohne Datenbank prüfen.
  - **`smtpKonfiguriert()` und `dmsAdresse()` sind aus `konfiguration.ts` umgezogen.** Sie brauchen jetzt die
    Datenbank. `konfiguration.ts` muss frei davon bleiben, weil `instrumentation.ts` sie auch für Edge
    kompiliert.
- **Entscheidungen im Bau:**
  - **DMS-Postfach fällt einzeln zurück.** Bleibt das Feld in der Oberfläche leer, gilt `DMS_EMAIL` aus der
    `.env` weiter. Wer den SMTP-Zugang umzieht und das DMS-Feld übersieht, verliert so nicht still die
    DMS-Zustellung.
  - **Der SMTP-Zugang kommt immer als Ganzes aus einer Quelle.** Es gibt keinen Mischzugang, etwa mit dem
    Passwort aus der `.env`.
  - **`DELETE` auf `mail_konfiguration` bleibt für `gbs_app` erlaubt.** Es gibt nicht mehr Macht als `UPDATE`,
    und ein späteres „Zurück zur Server-Konfiguration“ braucht es.
  - **Ports doppelt geschützt:** als CHECK in der Datenbank und in der Prüfung.
  - **Wechselt der Zugang, wird der alte Verbindungspool erst nach 5 Minuten geschlossen.** nodemailer verwirft
    beim Schließen die Mails, die im Pool noch warten.
- **Noch nicht angepasst (bewusst, bis es die Seite gibt):** Die Texte in Startmeldung, Healthcheck und
  Versandprotokoll sowie die DMS-Hinweise nennen weiter `SMTP_HOST`, `MAIL_ABSENDER_ADRESSE` und `DMS_EMAIL`. Sie
  sollen erst dann auf „Einstellungen → E-Mail-Versand“ zeigen, wenn es die Seite gibt (P3/P4).
- **Für P2 vorgemerkt:**
  - `passwortVerschluesselt` in die Geheim-Liste von `src/lib/audit.ts` aufnehmen.
  - `speichereMailKonfiguration` liefert dann den bisherigen Zugang mit, damit die Benachrichtigung über ihn
    gehen kann (E-27).
- **Für P5 vorgemerkt:** Mailpit muss für den Durchstich STARTTLS mit einem Zertifikat anbieten, dem Node traut
  (`NODE_EXTRA_CA_CERTS`). Der Versand aus der Oberfläche erzwingt TLS und prüft das Zertifikat.
- **Bekannte Grenze:** Das DMS-Postfach lässt sich in der Oberfläche nur zusammen mit einem SMTP-Zugang
  speichern.

**P2 ist umgesetzt (17.12.2026).** Die API steht, die Oberfläche (P3) fehlt noch. Ohne gespeicherte Zeile
verhält sich weiter alles wie bisher.

- **Dateien:**
  - Routen: `src/app/api/einstellungen/mailversand/route.ts` (GET, PUT), `…/pruefen/route.ts` und
    `…/testmail/route.ts`. Alle verlangen `SYSTEM_MAILVERSAND`.
  - `src/lib/mail-einstellungen-io.ts`: die Abläufe (Übersicht, Speichern mit Audit und Warnung, Prüfen,
    Testmail, Drossel). Die Routen übersetzen nur in HTTP.
  - `src/lib/mail-einstellungen-antwort.ts`: einheitliche Antworten für Eingabefehler, Drossel und
    Verbindungsfehler.
  - Erweitert:
    - `mail-konfiguration.ts`: Stand ohne Passwort, Zeilen „bisher → neu“, Warntext;
    - `mail-konfiguration-io.ts`: `zugangAusEingabe()`, und das Speichern liefert den bisherigen und den neuen
      Stand mit;
    - `mailer.ts`: `sendeMailUeber()` verschickt über einen ausdrücklich genannten Zugang, über eine eigene
      Verbindung statt über den Pool;
    - `verteiler.ts`: `textFest` und `ueber`;
    - `audit.ts`: `passwortVerschluesselt` gilt als geheim;
    - Recht `SYSTEM_MAILVERSAND` in `constants.ts` und im Seed, nur bei ADMIN. Der Seed baut die Rechte bei
      jedem Start neu auf, bestehende Installationen bekommen es also beim nächsten Deploy.
- **Abweichungen vom Entwurf, mit Grund:**
  - **Der Warntext steht fest im Code, nicht in `email_vorlagen`.** Wer ein Admin-Konto übernimmt, hat auch
    `MAIL_VORLAGEN_BEARBEITEN` und könnte die Vorlage vor dem Umleiten entschärfen. Das widerspräche 5.6 („kann
    die Warnung nicht unterdrücken“). Im Versandprotokoll steht der Code `MAIL_KONFIGURATION_GEAENDERT`.
  - **Eine dritte Audit-Aktion, `MAIL_KONFIGURATION_GEWARNT`.** `…_GEAENDERT` steht sofort nach dem Speichern
    im Audit. Die Warnung kann über einen hängenden alten Server bis zu einer Minute dauern. Was sie erreicht
    hat (Weg, Empfänger, zugestellt), hält deshalb ein zweiter Eintrag fest.
  - **Im Audit heißt das Feld `passwortAenderung`** mit den Werten „geändert“ und „unverändert“. Unter dem
    Schlüssel `passwort` würde das Audit den Wert ohnehin durch „[entfernt]“ ersetzen.
- **Entscheidungen im Bau (bestätigt am 17.12.2026):**
  - **Rückfall der Warnung:** Kommt über den bisherigen Zugang keine einzige Warnung an, etwa weil der alte
    Anbieter abgeschaltet ist, geht sie über den neuen. Das steht im Text der Warnung und im Audit. Ein
    teilweiser Ausfall löst keinen Rückfall aus; er liegt dann meist am Postfach, nicht am Server.
  - **Keine Warnung ohne sichtbare Änderung:** Wer dieselben Werte noch einmal speichert, erzeugt einen
    Audit-Eintrag, aber keine Mail.
  - **Gedrosselt sind auch Prüfen und Speichern,** zusammen 30-mal je Person und Stunde. Die Testmail ist wie
    geplant auf 10 je Stunde begrenzt.
  - **Die Testmail geht über den Zugang, der gerade gilt,** nicht über die Werte im Formular. So prüft sie den
    echten Weg. Die Formularwerte prüft „Verbindung prüfen“.
  - **Auch ein gescheitertes Speichern steht im Audit,** als `MAIL_KONFIGURATION_GEPRUEFT` mit Anlass
    `SPEICHERN`. Wiederholte Fehlschläge mit fremden Servern will man nachher sehen können.
  - **Statuscodes:**
    - `POST …/pruefen` antwortet bei gescheiterter Verbindung mit 200 und `verbunden: false`, denn die Prüfung
      selbst hat geklappt.
    - `PUT` antwortet dann mit 400, wie in 5.3.
    - Die Testmail antwortet bei gescheitertem Versand mit 502 und ohne eingerichteten Zugang mit 409.
- **Der Text der Warnung** (Betreff „Sicherheitshinweis: Der E-Mail-Versand wurde geändert“) nennt:
  - wer wann geändert hat;
  - jede Änderung als „bisher → neu“ (Herkunft, Mailserver, Benutzer, Absender, Antwortadresse,
    DMS-Postfach), das Passwort nur als „geändert“;
  - was das für die Anmeldelinks bedeutet und was bei einer nicht abgesprochenen Änderung zu tun ist;
  - über welchen Zugang die Nachricht kommt.
- **Geprüft:**
  - `pruefe-mailversand.ts`: 117 Prüfungen, `pruefe-mailversand-db.ts`: 51;
  - 19 von 19 absichtlich eingebauten Fehlern fallen auf, darunter: Warnung über den neuen statt den bisherigen
    Zugang, Passwort oder Geheimtext im Audit, Testmail an eine fremde Adresse, fehlende Drossel, falsches Recht;
  - Rauchtest über HTTP am gebauten Server: 401 ohne Sitzung, 403 für die Verwaltung, 403 bei fremder
    Herkunft, echtes STARTTLS mit Zertifikatsprüfung, Warnung über den alten Server an Admin und Schulleitung,
    Testmail nur an die eigene Adresse. Weder das Server-Log noch das Audit enthielten das Passwort.
- **Für P3 vorgemerkt:**
  - Eingabefehler kommen als `details` mit `feld`. Bei einem Verbindungsfehler steht die Antwort des Servers in
    `details` ohne `feld`.
  - Nach dem Speichern zeigt die Seite das Ergebnis der Warnung, vor allem, wenn sie niemanden erreicht hat.
  - Aus P1 noch offen: die Texte in Startmeldung, Healthcheck und Versandprotokoll auf die neue Seite umstellen.
- **Für P5 bestätigt:** Ein selbst signiertes Zertifikat mit der IP im Namen und `NODE_EXTRA_CA_CERTS` reicht
  für STARTTLS mit Zertifikatsprüfung. So lässt sich auch Mailpit im Durchstich anbinden.
- **Bekannte Grenze:** Wer ein Admin-Konto übernommen hat, kann vor dem Umleiten auch Rollen oder Adressen der
  Empfänger ändern. Ob das jeweils eigene Hinweise auslöst, ist in dieser SPEC nicht geprüft.

**P3 ist umgesetzt (17.12.2026).** Die Seite und die Karte stehen. Ohne gespeicherte Zeile verhält sich weiter
alles wie bisher; die Seite zeigt dann „Aus der Server-Konfiguration“ und schlägt die Werte der `.env` vor.

- **Dateien:**
  - Neu: `src/app/verwaltung/einstellungen/mailversand/` mit `page.tsx` (verlangt `SYSTEM_MAILVERSAND`),
    `mailversand-formular.tsx` (das Formular im Browser) und `status-karte.tsx` (Karte für Einstieg und Seite).
  - Neu: `src/lib/mailversand-anzeige.ts`: die Regeln der Anzeige ohne Datenbank (Status, Startwerte,
    Passwortfeld, Anfrage an die API, Meldungen). Sie läuft im Browser und lässt sich ohne Datenbank prüfen.
  - Geändert:
    - `src/app/verwaltung/einstellungen/page.tsx`: die Karte, nur für Inhaber von `SYSTEM_MAILVERSAND`;
    - `src/lib/api-client.ts`: eine eigene Zeitgrenze je Anfrage;
    - `mail-konfiguration.ts` und `mail-konfiguration-io.ts`: die Regel für das gespeicherte Passwort (siehe
      unten) und Fehlertexte ohne Anbieter;
    - `instrumentation.ts`, `mailer.ts` und `verwaltung/betrieb/page.tsx`: Die Hinweise zeigen auf
      „Einstellungen → E-Mail-Versand“ (aus P1 offen).
- **Abweichungen vom Entwurf, mit Grund:**
  - **Sicherheitslücke aus P2 behoben: Das gespeicherte Passwort gilt nur noch für denselben Server und
    Benutzer.** Bis P2 galt ein leeres Passwortfeld als „gespeichertes Passwort verwenden“, egal welcher Server
    im Formular stand. Ein übernommenes Admin-Konto konnte so mit „Verbindung prüfen“ das SMTP-Passwort an einen
    eigenen Server schicken: ohne zu speichern, also ohne Warnung nach E-27, nur mit einem Eintrag im Audit.
    Das widerspricht 5.6 („nur schreibbar, nie lesbar“). Jetzt lehnt der Server Prüfen und Speichern mit „Server
    oder Benutzer wurden geändert. Bitte das Passwort dazu neu eingeben.“ ab, bevor er das Passwort entschlüsselt
    oder eine Verbindung aufbaut. Port und Verschlüsselung dürfen ohne neues Passwort wechseln.
  - **Kein „zuletzt erfolgreich geprüft“ in der Karte.** Gespeichert wird nur nach erfolgreicher Prüfung; die
    Zeit wäre dieselbe wie „zuletzt geändert“. Die Karte zeigt stattdessen Herkunft, Mailserver, letzte Mail und
    Fehlversände der letzten 7 Tage.
  - **Der Knopf heißt „Prüfen und speichern“,** weil er genau das tut (5.4).
- **Mit der Freigabe entschieden:**
  - E-30 = A: keine Anbieter-Vorlagen; die beiden Fehlertexte, die Microsoft nannten, sind allgemein gefasst.
  - Rot ist der Status nur, wenn eine gespeicherte Konfiguration nicht greift („Störung“) oder gar nichts
    eingerichtet ist. Gescheiterte Versände färben ihn nicht.
- **Entscheidungen im Bau (bestätigt am 17.12.2026):**
  - **Vorschlag aus der `.env`:** Ist nichts gespeichert, füllt die Seite Server, Port, Benutzer und Absender
    aus der `.env` vor, ohne Passwort. Die Verschlüsselung wird dabei auf STARTTLS gesetzt (erzwungen statt „wenn
    angeboten“). Ein Port, den die Seite nicht erlaubt, wird zu 587, mit Hinweis. Das DMS-Feld bleibt leer,
    denn leer heißt „`DMS_EMAIL` aus der `.env` gilt weiter“.
  - **Bei einer Störung verlangt die Seite das Passwort neu,** auch bei gleichem Server und Benutzer.
  - **„Testmail an mich“ ist gesperrt, solange kein SMTP-Zugang gilt.**
  - **Der Browser wartet länger als der Server:** 90 Sekunden auf „Verbindung prüfen“, 180 auf „Prüfen und
    speichern“. Die Zeitgrenzen des Servers ergeben zusammen 40 Sekunden je Verbindung, und beim Speichern
    können drei Wege nacheinander nötig sein (Prüfung, Warnung über den bisherigen Zugang, Rückfall über den
    neuen). Bricht das Speichern im Browser trotzdem ab,
    lädt die Seite den Stand neu und sagt, dass er zeigt, ob gespeichert wurde.
  - **Passwortfeld mit `autocomplete="new-password"`,** damit der Browser nicht das eigene Anmeldepasswort des
    Admins einträgt.
  - **Der Text „keine DMS-Adresse eingerichtet (DMS_EMAIL)“ auf „Betrieb“ bleibt,** weil der Durchstich ihn
    prüft. Der Satz danach nennt die neue Seite.
- **Geprüft:**
  - `pruefe-mailversand.ts`: 141 Prüfungen, `pruefe-mailversand-db.ts`: 55; `npm run pruefen` insgesamt 1501 in
    21 Skripten, `pruefen:db` 19, 18 und 55, alle grün; Produktionsbuild grün.
  - 19 von 19 absichtlich eingebauten Fehlern fallen auf, darunter: gespeichertes Passwort für einen fremden
    Server, Passwort geht immer mit, Störung ohne neues Passwort, falsches Recht für Seite oder Karte,
    `autocomplete` mit dem Anmeldepasswort, zu kurze Zeitgrenze im Browser, ein Anbieter im Fehlertext, ein
    Datenbankmodul im Browser-Bundle.
  - Browsertest am gebauten Server mit zwei Schein-Mailservern mit STARTTLS, 29 Prüfungen: Weg von der Karte zur
    Seite, Vorschlag aus der `.env`, Beschriftung jedes Felds, Fehler und Fokus am Feld, Prüfen ohne Mail,
    Speichern mit Warnung über den alten Server an Admin und Schulleitung, Passwort nirgends in der Seite,
    anderer Server verlangt das Passwort ohne Verbindung, Testmail an die eigene Adresse, keine Fehler in der
    Konsole, Handy ohne waagerechtes Scrollen.
  - Im Browser-Bundle stecken weder nodemailer noch Datenbankzugriff.
- **Für P4 vorgemerkt:**
  - Skript für den ersten Admin, `DEPLOY.md`, `.env.example`, die Blocker-Zeile in `0_LIESMICH.md`.
  - Zwei Hinweise nennen noch `DMS_EMAIL` statt der neuen Seite: `api/zeugnisse/dms-nachsenden/route.ts` und
    `verwaltung/zeugnisse/dms-nachversand.tsx`.
- **Für P5 vorgemerkt:** Der Browsertest lief außerhalb des Repos. Ob er in den Durchstich gehört, ist zu
  entscheiden.

**P4 ist umgesetzt (17.12.2026).** Das erste Admin-Konto entsteht ohne Mail, und `DEPLOY.md` beschreibt den Weg
„Skript, mit Passwort anmelden, Mailversand in der Oberfläche“.

- **Dateien:**
  - Neu: `scripts/admin-anlegen.ts`, im Image gebündelt als `/app/admin-anlegen.js`
    (`sudo docker exec -it gbs-app node admin-anlegen.js`). Es schließt nur das Terminal an.
  - Neu: `src/lib/admin-anlegen.ts` (Entscheidungen ohne Datenbank), `src/lib/admin-anlegen-io.ts` (Schreiben)
    und `src/lib/admin-anlegen-ablauf.ts` (die Fragen, mit einer Konsole, die die Prüfung ersetzen kann).
  - Geändert: `Dockerfile` (esbuild-Schritt und Kopie), `src/lib/status.ts` (Systemgrund
    `ADMIN_SKRIPT`), die beiden Hinweise zum Zeugnis-Nachversand (aus P3 vorgemerkt), `DEPLOY.md`,
    `.env.example`, `0_LIESMICH.md` und `gbs-campus/UEBERGABE.md`.
- **Abweichungen vom Entwurf, mit Grund:**
  - **Das Audit steht in derselben Transaktion wie das Konto,** nicht über `protokolliere()`. Dort darf ein
    gescheiterter Audit-Eintrag die fachliche Aktion nicht zurückrollen. Ein Admin-Konto, das am Audit vorbei
    entsteht, soll es aber nicht geben.
  - **Anonymisierte Personen und Personen in einem Endzustand lehnt das Skript ab.** Die Passwort-Anmeldung
    ließe sie ohnehin nicht hinein, und aus einem Endzustand führt kein Weg heraus. Den Status still
    zurückzusetzen hieße, am Statusverlauf vorbei zu arbeiten.
- **Entscheidungen im Bau (bestätigt am 17.12.2026):**
  - **Das neue Konto bekommt nur die Rolle ADMIN,** wie das bisherige SQL in `DEPLOY.md`, nicht zusätzlich
    TEILNEHMER wie Konten aus der Benutzerverwaltung. ADMIN enthält schon „Eigene Daten sehen und ändern“.
  - **Statusverlauf mit eigenem Systemgrund:** „Auf dem Server per Skript als Administrator angelegt“. Er
    bleibt nach einer Anonymisierung lesbar wie die übrigen Systemgründe.
  - **Vorhandene Person:** Nach der Rückfrage bekommt sie ADMIN (falls nötig) und das neue Passwort, und alle
    ihre Sitzungen enden. Damit setzt dasselbe Skript auch ein vergessenes Admin-Passwort zurück, wenn kein
    Mailversand läuft. Geschrieben wird nur, wenn die Person noch so dasteht wie bei der Rückfrage.
  - **Keine Mail an die Person, deren Passwort das Skript setzt.** „Meine Daten“ verschickt bei einer
    Passwortänderung einen Hinweis; hier gibt es oft noch keinen Mailversand, und wer das Skript aufruft, hat
    Root auf dem Server. Der Vorgang steht im Audit (`PASSWORT_GESETZT` bzw. `PASSWORT_GEAENDERT`, Quelle
    `SYSTEM`, Anlass `ADMIN_SKRIPT`).
  - **Das Skript zeigt zuerst die vorhandenen Admin-Konten,** damit niemand versehentlich ein zweites anlegt.
  - **Ohne Terminal (`-i` ohne `-t`, Pipe) läuft es trotzdem,** mit einem Hinweis, dass das Passwort dann sichtbar
    sein kann. Das Passwort kommt nie aus Argumenten oder Umgebungsvariablen.
  - **Drei Versuche je Frage,** dann Abbruch. Rückgabe 0: angelegt oder geändert; 1: nichts geändert; 130:
    Strg+C.
  - **`DEPLOY.md`, Abschnitt 3: SMTP gehört nicht mehr in die `.env`,** sie bleibt Rückfall. Das gilt nur
    hinter Caddy (siehe „Befund“).
- **Befund (entschieden am 17.12.2026: so lassen, siehe P5): In der Traefik-Variante hilft P4 nicht.**
  Traefik leitet standardmäßig nicht an einen Container weiter, dessen Healthcheck nicht `healthy` ist
  (im Quelltext des Docker-Providers nachgesehen, Option `allowEmptyServices`). Ohne SMTP antwortet `/api/health` in Produktion mit 503, die App
  ist hinter Traefik also gar nicht erreichbar, und die Oberfläche kann SMTP nicht nachtragen. Hinter Caddy
  (der Normalfall laut `DEPLOY.md`) besteht das Problem nicht; Caddy prüft den Docker-Healthcheck nicht. `DEPLOY.md`
  und `.env.example` sagen das. Abnahmekriterium 1 (Abschnitt 6) gilt damit nur für Caddy. Möglich wären:
  so lassen (dokumentiert), `allowEmptyServices` in der Traefik-Variante, oder ein Healthcheck, der fehlendes
  SMTP nicht als Ausfall meldet. Das Letzte änderte eine bewusste Entscheidung aus dem Review.
- **Geprüft:**
  - `pruefe-mailversand.ts`: 156 Prüfungen (15 neu), `pruefe-mailversand-db.ts`: 67 (12 neu). Die
    Datenbankprüfung fährt den echten Ablauf mit vorbereiteten Antworten: neues Konto, Tippfehler und
    Wiederholung, Abbruch, vorhandene Person mit „n“ und „j“, Passwort ersetzen, Wettlauf, anonymisiert und
    Endzustand.
  - Das gebündelte Skript gegen eine frische Datenbank, über eine Pipe und in einem echten Pseudo-Terminal:
    Im Terminal erscheinen Adresse und Antworten, das Passwort nicht; Rücktaste, „Nein“ und Strg+C verhalten
    sich richtig, und nach einem Abbruch steht nichts in der Datenbank.
  - Gebauter Server **ohne SMTP**: `/api/health` 503, Anmeldung mit dem per Skript gesetzten Passwort 200, die
    Seite „E-Mail-Versand“ 200 mit „Nicht eingerichtet“. Für eine vorhandene Person gilt danach nur noch das
    neue Passwort (altes 401).
  - Im Image-Build fehlt `DEPLOY.md` (Build-Kontext `gbs-campus/`); die beiden Prüfungen dazu werden dort
    sichtbar übersprungen und gutgeschrieben, wie Abschnitt 3b in `pruefe-betrieb.ts`.
  - 22 absichtlich eingebaute Fehler, je einzeln. 21 hat die Prüfung erkannt. Unerkannt blieb, dass
    die Sperre für Endzustände beim Schreiben fehlt: Das Skript fragt davor ohnehin ab und lehnt ab. Eine
    neue Datenbankprüfung ruft das Schreiben deshalb direkt auf. Jetzt werden alle 22 erkannt.
  - `npm run pruefen`: 1516 Prüfungen in 21 Skripten, grün.
- **Für P5 vorgemerkt:**
  - Der Durchstich legt Admins weiter per SQL an. Er sollte zusätzlich `node admin-anlegen.js` im Container
    über eine Pipe aufrufen und sich danach mit dem Passwort anmelden.
  - Ein Docker-Build ist hier nicht gelaufen (kein Docker-Daemon). Das esbuild-Bündel wurde mit demselben
    Befehl außerhalb des Images gebaut und ausgeführt.
  - Beifang, mit P5 umgesetzt: Drei Meldungen zum Honorar-Beleg in `src/lib/honorar-korrektur.ts` nannten
    nur `DMS_EMAIL` (Zeilen um 109, 129 und 184), wie zuvor die beiden beim Zeugnis-Nachversand. Die
    Seite „Betrieb“ zeigt schon auf die Oberfläche.

**P5 ist geprüft (17.12.2026), der Deploy steht aus.** Build, Durchstich mit Mailpit, DB-Prüfungen, Sichtprüfung
und Code-Review sind gelaufen. Der Durchstich hat einen echten Fehler im Admin-Skript aus P4 gefunden; er ist
behoben. Auf den Server geht es erst nach eigener Freigabe.

- **Gefunden und behoben: Das Admin-Skript brach unter Node 24 ab, wenn die Antworten über eine Pipe kamen.**
  - Meldung: „Abbruch: readline was closed“, Rückgabe 1, kein Konto.
  - Ursache: Nach der letzten Zeile der Pipe ist die Eingabe geschlossen. Die nächste Frage setzte trotzdem
    noch den Prompt, und das wirft unter Node 24 (im Image) diesen Fehler. Die Prüfung in P4 lief außerhalb
    des Images mit Node 22, dort trat er nicht auf.
  - Behoben in `scripts/admin-anlegen.ts`: Ist die Eingabe zu, schreibt das Skript die Frage direkt auf die
    Ausgabe.
  - Im Image (Node 24) nachgeprüft, über eine Pipe und mit `docker exec -it` in einem echten Terminal. Mit
    Terminal erscheint das Passwort weiter nicht. Der normale Weg aus `DEPLOY.md` (`-it`) war nicht betroffen.
- **Durchstich: neuer Abschnitt 52, 30 Prüfungen, Soll jetzt 880.** Er läuft gegen das gebaute Image mit Mailpit
  (`axllent/mailpit:v1.35.1`, STARTTLS mit eigenem Zertifikat, Anmeldung mit Benutzer und Passwort). Abgedeckt:
  - Ohne SMTP meldet `/api/health` 503 (Abnahme 1).
  - `node admin-anlegen.js` über eine Pipe legt das erste Admin-Konto an. Das Passwort steht nicht in der
    Ausgabe, das Audit hat zwei Einträge, die Anmeldung mit dem Passwort klappt. Danach zeigt die Seite „Nicht
    eingerichtet“ (Abnahme 1).
  - Ein zweiter Container mit SMTP nur in der `.env`: Healthcheck 200, Quelle `ENV`, die Seite zeigt „Aus der
    Server-Konfiguration“, kein Passwort in der API, die Testmail kommt an (Abnahme 6).
  - Falsches Passwort: 400, nichts gespeichert, Healthcheck weiter 503 (Abnahme 2).
  - Zielsperre (Review-Befund 2): Prüfen und Speichern mit `localhost` werden abgelehnt (`EZIEL`), nichts
    gespeichert.
  - Richtiges Passwort: 200, Warnung erstmals über den neuen Zugang (`NEU_ERSTMALS`), Healthcheck 200 ohne
    Neustart (gleiche Startzeit des Containers), die Warnung kommt bei Mailpit an (Abnahme 1 und 5).
  - API ohne Passwort, in der Datenbank nur verschlüsselt (Abnahme 4).
  - Seite „Aktiv“, Testmail aus der Oberfläche kommt an.
  - Zweite Änderung ohne erneutes Passwort: Warnung über den bisherigen Zugang (`BISHERIG`). Falsches Passwort
    bei aktivem Zugang: 400, die bisherige Konfiguration gilt weiter, Healthcheck bleibt 200 (Abnahme 2).
  - Beide Änderungen im Audit, die Warnungen im Versandprotokoll als gesendet (Abnahme 5).
  - Anmeldelink: Er kommt bei Mailpit an, und die Anmeldung damit klappt.
  - Der Worker verschickt eine Erinnerung (T-14) über den gespeicherten Zugang, Protokoll `GESENDET`
    (Abnahme 3).
  - Das SMTP-Passwort steht weder im Audit noch im Versandprotokoll, im Server-Log oder im Worker-Log
    (Abnahme 4).
  - Zwei ältere Prüfungen erwarteten noch den Text `DMS_EMAIL`, den P4 durch den Verweis auf die Seite ersetzt
    hat. Sie prüfen jetzt den neuen Text.
- **Grenze des Durchstichs:** Der Worker läuft dort als einmaliger Prozess (`WORKER_EINMAL=1`). Dass ein
  dauerhaft laufender Worker eine Änderung nach spätestens 30 Sekunden übernimmt, prüft
  `pruefe-mailversand-db.ts` am Zwischenspeicher, nicht der Durchstich.
- **Ergebnisse:**
  - Image gebaut (Dockerfile des Repos, nur mit den Abweichungen des Prüfstands unten).
  - `npm run pruefen`: 1526 in 21 Skripten (`pruefe-mailversand.ts` 166), grün; `tsc` ohne Fehler. Im
    Image-Build sind es 1508, weil `pruefe-betrieb.ts` dort die 18 Prüfungen zur Compose-Datei überspringt
    (sie liegt außerhalb des Build-Kontexts); das war schon vorher so.
  - Durchstich: **880 von 880** grün.
  - `npm run pruefen:db` im Builder-Image (Node 24): 19 + 18 + 72, grün.
  - Sichtprüfung der Seite am gebauten Image (vor der Behebung der Review-Befunde; die Seite ist davon nicht
    berührt), Desktop (1440 px) und Handy (iPhone 13): kein waagerechtes
    Scrollen, keine Fehler in der Konsole, das Passwort steht nirgends in der Seite. Damit ist auch der Punkt
    aus P3 erledigt: Den eigenen Browsertest braucht es im Durchstich nicht, die Texte der Seite prüft
    Abschnitt 52.
- **Prüfstand (Abweichungen vom Server, alles außerhalb des Repos):**
  - Der Paketserver von Alpine war aus der Prüfumgebung nicht erreichbar. `curl` und die Zeitzonen kamen
    deshalb nicht über `apk add` ins Image, sondern aus einem fertigen Image kopiert. Die übrigen Schritte des
    Dockerfiles liefen unverändert. Auf dem Server läuft `apk add` wie bisher; das ist dort nicht neu geprüft.
  - Das Basis-Image bekam das Zertifikat des Proxys der Prüfumgebung, sonst hätte `npm ci` nichts laden können.
  - `host.docker.internal` wurde wie unter Docker Desktop per `--add-host` gesetzt.
- **Code-Review (P1 bis P4):** zwei Befunde, beide auf Entscheidung des Projektverantwortlichen vor dem Deploy
  behoben:
  1. **Warnung an mehrere Empfänger:** Für jede Empfängerin öffnete der Versand eine eigene SMTP-Anmeldung,
     alle gleichzeitig. Begrenzt der Anbieter die gleichzeitigen Sitzungen, fehlten einzelne Warnungen, und
     für diesen Teilausfall gab es keinen Rückfall.
     - Jetzt: `sendeMailsUeber` (Mailer) schickt die Warnungen nacheinander über höchstens eine Verbindung zur
       Zeit (`stapelOptionen`, Pool mit einer Verbindung). Ohne Fehler ist das eine einzige Anmeldung. Nach
       einem Sendefehler baut nodemailer die Verbindung neu auf, wieder nur eine.
     - Scheitert der Server selbst (Verbindung, Anmeldung, TLS), werden die übrigen Empfänger nicht mehr
       versucht, aber als FEHLER „Nicht versucht …“ protokolliert. Dann steht „0 gesendet“, und der Rückfall
       auf den anderen Zugang greift, ohne N-mal auf die Zeitgrenze zu warten. Ein abgelehnter Empfänger oder
       Inhalt (`EENVELOPE`, `EMESSAGE`) hält die übrigen nicht auf.
     - Geprüft: 5 neue Prüfungen in `pruefe-mailversand-db.ts`, 3 im Quelltext. Gegenproben: Mit dem alten,
       parallelen Weg und ohne den Abbruch nach einem Serverfehler wurden die Prüfungen jeweils rot.
  2. **„Verbindung prüfen“ erreichte den Server des Portals selbst:** Ein Admin konnte `localhost` und andere
     interne Ziele auf den Ports 25, 465, 587 und 2525 ansprechen und sah die Antwort.
     - Jetzt sperrt `pruefeVerbindung` vor jedem Verbindungsaufbau Loopback (127.0.0.0/8, ::1), 0.0.0.0/8 und
       ::, Link-Local (169.254.0.0/16 mit der Metadaten-Adresse von Cloud-Servern, fe80::/10), auch als IPv4
       in IPv6. `localhost` und IP-Adressen werden ohne Auflösung erkannt, Namen nach der Auflösung über beide
       Wege von nodemailer (DNS und `/etc/hosts`), je Abfrage höchstens 3 Sekunden. Ergebnis: Code `EZIEL`
       mit der Meldung „Dieser Server ist nicht erlaubt …“. Speichern geht über dieselbe Prüfung.
     - **Entscheidung im Bau (bestätigt am 17.12.2026): Private Netze bleiben erlaubt** (10/8, 172.16/12,
       192.168/16). Sonst ginge kein Relay im Schulnetz und kein Mailserver auf dem Docker-Host
       (`host.docker.internal`, so auch Mailpit im Durchstich). Damit bleibt etwa der Datenbank-Container auf
       den vier Ports erreichbar; er antwortet dort nur mit „Verbindung abgelehnt“, und sein Port 5432 ist
       ohnehin nicht erlaubt.
     - **Grenze:** Geprüft wird beim Prüfen und Speichern. Wer das DNS des eingetragenen Namens selbst steuert,
       kann ihn danach umbiegen. Das schützt vor dem bequemen Abtasten, nicht vor einem Admin, der zusätzlich
       das DNS kontrolliert.
     - Die Prüfskripte lassen ihren Schein-Mailserver auf 127.0.0.1 über `interneZieleErlauben` zu. Eine
       Prüfung stellt sicher, dass im Code der Anwendung nur `mail-verbindung.ts` diese Ausnahme kennt.
     - Geprüft: 7 neue Prüfungen in `pruefe-mailversand.ts`, 2 im Durchstich gegen das Image. Gegenproben:
       Ohne Sperre und ohne die Erkennung von IPv4 in IPv6 wurden die Prüfungen jeweils rot.
  - Beifang, entschieden am 17.12.2026: so lassen. Der allgemeine Versand-Pool (`poolOptionen`) hält weiter
    bis zu drei Verbindungen gleichzeitig offen. Das ist älter als diese SPEC. Erlaubt ein Anbieter weniger als
    drei Sitzungen, könnten gleichzeitige Mails dort scheitern; sie stehen dann als FEHLER im Versandprotokoll.
    Erst dann wird geändert, denn weniger Verbindungen bremsen den Massenversand des Workers.
- **Deploy (nach Freigabe):** Pull Request mergen, auf dem Server nach `DEPLOY.md` Abschnitt 7 aktualisieren
  (`git pull`, `sudo docker compose up -d --build`; die Migration läuft beim Start), `sudo docker exec -it gbs-app node admin-anlegen.js` nur falls noch kein Admin da ist,
  anmelden, unter Einstellungen → E-Mail-Versand den Zugang eintragen, „Prüfen und speichern“, Testmail an
  sich selbst, dann `docker ps` zeigt `gbs-app` als `healthy`. Steht SMTP schon in der `.env`, ändert sich
  nichts; die Seite zeigt dann „Aus der Server-Konfiguration“, und der Eintrag in der Oberfläche ist freiwillig.
- **Entscheidungen vom 17.12.2026** (Interview mit dem Projektverantwortlichen, jeweils wie empfohlen):
  - **Entscheidungen im Bau aus P2 bis P4: alle bestätigt.** Ausdrücklich auch:
    - das Admin-Skript als Notfallweg für vorhandene Personen (ADMIN, neues Passwort, Sitzungen enden), weil
      es ohne Mailversand sonst keinen Weg zurück ins Portal gibt;
    - der Rückfall der Warnung über den neuen Zugang, weil sonst in diesem Fall gar keine Warnung ankäme.
  - **Zielsperre:** Private Netze bleiben erlaubt (Relay im Schulnetz, Docker-Host).
  - **Traefik:** bleibt wie dokumentiert. Der Server läuft hinter Caddy; wer Traefik nutzt, trägt SMTP zuerst
    in die `.env` ein (`DEPLOY.md`).
  - **Versand-Pool mit drei Verbindungen:** bleibt, siehe Beifang oben.
  - **Honorar-Hinweise:** jetzt angepasst. Die drei Meldungen ohne DMS-Postfach verweisen auf „Einstellungen →
    E-Mail-Versand, Administrator“, wie beim Zeugnis. Dazu sind 3 Prüfungen in `pruefe-honorar-abrechnung.ts`
    und 5 im Durchstich auf den neuen Text umgestellt; die Zahlen bleiben gleich. Der Satz auf „Betrieb“ bleibt
    (Entscheidung aus P3).
  - **Merge:** Claude merged Pull Request #1 per Merge-Commit, sobald alle Prüfungen grün sind; so bleiben die
    Phasen als einzelne Commits erhalten. Den Server-Teil macht der Projektverantwortliche.
- **Weiter offen:** nur der Deploy auf dem Server (Schritte oben).
- **Nachtrag 19.12.2026:**
  - Der Deploy ist laut Projektverantwortlichem erfolgt. Die Schritte auf dem Server (`healthy`, Testmail,
    Anmeldelink für ein Konto ohne Admin-Rolle) hat Claude nicht selbst geprüft.
  - Aus der Prüfung vor dem Deploy kamen zwei Befunde: Befund 1 (Nachtrag P6, Abschnitt 10) und Befund 2
    (veraltete SMTP-Hinweise in der Doku, E-34). Beide sind am 19.12.2026 behoben, siehe 10.8.

## 9. Risiken und offene Punkte

- **Anmeldung mit Passwort:** Nach E-30 liegen die Konten nicht bei Microsoft, OAuth2 ist kein Thema. Stellt der
  Anbieter die SMTP-Anmeldung mit Passwort später ab, braucht es eine eigene Erweiterung.
- **Zugestellt heißt nicht im Posteingang:** SPF, DKIM und DMARC bleiben Sache des IT-Dienstleisters. Die Seite
  weist nur darauf hin.
- **Die Doku aus Pull Request #1** ist nach der Umsetzung teilweise überholt. Bis dahin gilt sie, denn der
  Server braucht SMTP jetzt, und das geht heute nur über die `.env`.
- **Beim Bau festgelegt und am 17.12.2026 bestätigt:** der Text der Benachrichtigung (P2), `DELETE` (P1), die
  Regel für das gespeicherte Passwort (P3) und der Umgang mit vorhandenen Personen im Admin-Skript (P4), alles
  in 8.1.
- **Traefik-Variante (Befund aus P4):** Ohne SMTP ist die App hinter Traefik nicht erreichbar. Entschieden: so
  lassen, SMTP dort zuerst in die `.env`, siehe 8.1.
- **Lesefehler (Befund 1):** Bis P6 legte ein einzelner gescheiterter Lesezugriff den Versand bis zu
  30 Sekunden lahm. Mit P6 behoben; was bleibt, steht in 10.6 und 10.7.
- **Zielsperre (P5):** Sie sperrt nur den Server des Portals selbst, nicht private Netze, und sie prüft beim
  Prüfen und Speichern, nicht bei jedem Versand. Siehe 8.1.

## 10. Nachtrag P6: Ein Lesefehler legt den Versand nicht lahm (Befund 1)

**Status: freigegeben am 19.12.2026** (Projektverantwortlicher): E-32 = A, E-33 = A, E-34 = B, die Annahmen
A-0 bis A-4 wie in 10.6. Umgesetzt am selben Tag, Stand in 10.8.

### 10.1 Befund

Gefunden bei der Prüfung vor dem Deploy, geprüft am Code von `main` (7d1c43a).

- **Was passiert:**
  - `ladeFrisch` (`src/lib/mail-konfiguration-io.ts`) fängt einen Fehler beim Lesen der Zeile ab und setzt nur
    `stoerung`.
  - Danach greift der Rückfall auf die `.env`, genau wie bei einer ungültigen Zeile oder einem Passwort, das
    sich nicht entschlüsseln lässt.
  - `ladeMailKonfiguration` hält dieses Ergebnis wie jedes andere 30 Sekunden im Zwischenspeicher.
- **Warum das auf dem Server zählt:** Bei der Inbetriebnahme stand in der `.env` kein SMTP. Der Zugang liegt
  unter Einstellungen → E-Mail-Versand (Annahme A-0 in 10.6). Der Rückfall heißt dann: kein SMTP-Zugang.
- **Folge im Betrieb:** Ein einzelner gescheiterter Lesezugriff legt den Versand dieses Prozesses bis zu
  30 Sekunden lahm, auch wenn die Datenbank längst wieder antwortet. Auslöser kann ein Verbindungsabbruch, die
  Zeitgrenze des Verbindungspools oder ein Neustart der Datenbank sein.
  - **Anmeldelinks:** `versende` legt die Protokollzeile an, findet keinen Zugang und schließt sie als FEHLER
    („SMTP ist nicht konfiguriert …“). Einen zweiten Versuch gibt es nicht. Die Person bekommt keinen Link und
    muss ihn neu anfordern.
  - **Worker:** Erinnerungen aus diesem Zeitfenster stehen als FEHLER im Versandprotokoll.
  - **Healthcheck:** Er meldet in diesem Zeitfenster „SMTP nicht konfiguriert“ (503).
- **Folge beim Speichern** (`speichereMailKonfiguration`): `vorher` kommt aus `ladeFrisch`. Scheitert dort das
  Lesen, gilt der `.env`-Stand als „vorher“, auf dem Server also: kein Zugang. Dann:
  - steht im Audit (`MAIL_KONFIGURATION_GEAENDERT`) ein falscher Vorher-Stand, und die Beschreibung der Änderung
    stimmt nicht;
  - geht die Warnung nach E-27 über den Weg `NEU_ERSTMALS`, also über den **neuen** Zugang. Ihr Text behauptet
    dabei: „Bisher war kein Zugang eingerichtet.“ Genau das soll E-27 verhindern: Wer die Mails umleitet, bekäme
    die Warnung über seinen eigenen Server.
- **Bleibt, wie es ist:** eine ungültige Zeile und ein Passwort, das sich nicht entschlüsseln lässt. Das sind
  dauerhafte Zustände. Dort ist der Rückfall nach 5.2 gewollt, und die Seite zeigt ihn als Störung.
- **Gehört nicht zum Befund:** Ist die Datenbank ganz weg, geht ohnehin keine Mail hinaus, denn `versende`
  muss zuerst die Protokollzeile schreiben. Der Schaden entsteht in dem Zeitfenster danach.

### 10.2 Entscheidungen

| Nr. | Frage | Optionen | Empfehlung |
|---|---|---|---|
| **E-32** | Was gilt, wenn sich die gespeicherte Zeile nicht lesen lässt? | **A:** Der zuletzt gelesene Stand gilt weiter, neuer Versuch nach 5 Sekunden. Gibt es noch keinen, gilt die `.env`. **B:** Nur kürzer halten (5 Sekunden), sonst `.env` wie heute. **C:** so lassen. | **A.** B verkürzt das Zeitfenster, verliert darin aber weiter jede Mail. Mit A geht nur dann etwas verloren, wenn der Prozess noch nie gelesen hat. |
| **E-33** | Was passiert beim Speichern, wenn sich der bisherige Stand nicht lesen lässt? | **A:** Nichts speichern; allgemeiner Fehler (500) über den vorhandenen Weg. **B:** wie A, aber mit eigener Ergebnisart, 503 und eigenem Text. **C:** so lassen. | **A.** Der allgemeine Text stimmt schon: „Der E-Mail-Versand konnte nicht gespeichert werden. Bitte versuchen Sie es später noch einmal.“ B ändert drei Dateien mehr für einen seltenen Fall. C bricht E-27. |
| **E-34** | Was kommt in denselben Pull Request? | **A:** P6 und `12_Datenmodell.html` (liegt schon auf dem Arbeitszweig). **B:** zusätzlich Befund 2 als eigener Commit: die veralteten SMTP-Hinweise in `0_LIESMICH.md` und `gbs-campus/UEBERGABE.md` sowie ein Eintrag für `12_Datenmodell.html` im LIESMICH. | **B.** Das ist nur Doku. Danach stimmen die Hinweise auf `main` wieder mit dem Stand auf dem Server überein. |

### 10.3 Entwurf (bei E-32 = A, E-33 = A)

- **Laden:** `ladeFrisch` unterscheidet drei Fälle.

| Fall | Heute | Neu |
|---|---|---|
| Keine Zeile | `.env` (E-25) | unverändert |
| Zeile ungültig, Passwort nicht entschlüsselbar | `.env`, Störung, 30 Sekunden gehalten | unverändert |
| Lesefehler (der Datenbankzugriff wirft) | `.env`, Störung, 30 Sekunden gehalten | Der zuletzt gelesene Stand gilt weiter; gibt es keinen, die `.env`. Gehalten wird nur `ZWISCHENSPEICHER_FEHLER_MS` = 5 Sekunden. |

- **Der zuletzt gelesene Stand** ist das Ergebnis des letzten Ladens ohne Lesefehler, auch wenn darin eine
  ungültige Zeile als Störung steht. Er gilt unverändert weiter.
- **Nach dem Speichern** wird `nachher` zum zuletzt gelesenen Stand. Sonst brächte ein Lesefehler direkt nach
  dem Speichern den alten Zugang zurück.
- **Log:** wie bisher eine Warnung je neuer Störung, keine Flut während eines Ausfalls. Die Warnung nennt, was
  gilt: „der zuletzt gelesene Stand“, „der SMTP-Zugang aus der .env“ oder „kein SMTP-Zugang“.
- **Speichern:** `speichereMailKonfiguration` liest `vorher` streng.
  - Scheitert das Lesen, bricht es ab, bevor etwas gespeichert ist: kein `upsert`, kein Audit
    `MAIL_KONFIGURATION_GEAENDERT`, keine Warnung.
  - Die Ausnahme endet in `mitFehlerbehandlung`: 500 mit dem allgemeinen Text. Die bisherige Konfiguration gilt
    weiter.
  - Bei leerem Passwortfeld ist das schon heute so: Ein Lesefehler in `zugangAusEingabe` endet auf demselben Weg.
  - Eine ungültige Zeile oder ein nicht entschlüsselbares Passwort brechen das Speichern nicht ab. `vorher` ist
    dann der `.env`-Stand mit Störung. Das stimmt, denn genau dieser Stand gilt in dem Moment, und die Warnung
    geht über ihn.
- **Dateien:**
  - `src/lib/mail-konfiguration-io.ts`: Laden, Speichern und Grundsatz 1 im Kopfkommentar.
  - `scripts/pruefe-mailversand-db.ts`, bei Bedarf `scripts/pruefe-mailversand.ts`.
  - Diese SPEC (5.2 und 8.1).
  - Mailer, API und Oberfläche bleiben unverändert.

### 10.4 Abnahme: fertig ist es, wenn …

1. ein Lesefehler nach einem erfolgreichen Laden den Zugang nicht ändert: `ladeMailKonfiguration` liefert
   weiter den gespeicherten Zugang, und `smtpKonfiguriert()` bleibt wahr;
2. der Prozess nach einem Lesefehler nach spätestens 5 Sekunden neu liest und einen Fehlschlag nicht
   30 Sekunden hält;
3. ohne zuletzt gelesenen Stand die `.env` gilt wie heute, ebenfalls nur 5 Sekunden lang;
4. eine ungültige Zeile und ein nicht entschlüsselbares Passwort sich wie bisher verhalten (die vorhandenen
   Prüfungen bleiben grün);
5. Speichern bei unlesbarem Vorher-Stand nichts speichert, kein Änderungs-Audit schreibt, keine Warnung
   verschickt und mit dem allgemeinen Fehler antwortet;
6. dieselbe Störung nur einmal ins Log geht.

### 10.5 Prüfungen

- **`pruefe-mailversand-db.ts`:** neue Prüfungen zu den Punkten 1 bis 6 der Abnahme.
  - Den Lesefehler simuliert ein Prüf-Parameter, der nur für die Prüfskripte da ist (wie `jetzt` und
    `pruefe`). In die Datenbank wird dafür nicht eingegriffen.
  - Den genauen Weg lege ich im Bau fest.
- **Gegenproben:** Mit dem alten Verhalten müssen die neuen Prüfungen rot werden, also wenn
  - ein Fehlschlag 30 Sekunden gehalten wird,
  - die `.env` statt des zuletzt gelesenen Stands gilt oder
  - trotz Lesefehler gespeichert wird.
- **Gesamt:** `npm run pruefen`, `tsc`, `npm run pruefen:db` gegen eine Test-Datenbank wie in P5 und der
  Produktions-Build.
- **Danach:** Code-Review des Diffs und ein Pull Request. Merge und Deploy jeweils nach deiner Freigabe, den
  Server-Teil macht der Projektverantwortliche.

### 10.6 Annahmen (bitte mit freigeben oder korrigieren)

- **A-0:** Auf dem Server steht SMTP nur unter Einstellungen, nicht zusätzlich in der `.env`. Steht er auch
  dort, geht der Versand bei einem Lesefehler über den Zugang aus der `.env` weiter. Das ist kein Ausfall,
  aber ein anderer Absender als eingestellt. Mit P6 gilt in beiden Fällen der zuletzt gelesene Stand.
- **A-1:** Als Lesefehler gilt jede Ausnahme beim Lesen der Zeile, ohne nach Fehlercode zu unterscheiden. Dazu
  gehört auch eine fehlende Tabelle, etwa wenn der Worker vor der Migration startet.
- **A-2:** Der zuletzt gelesene Stand gilt ohne Zeitgrenze, solange das Lesen scheitert.
  - Ändern lässt er sich nur über dieselbe Datenbank. Sobald das Lesen wieder klappt, übernimmt der Prozess
    eine Änderung nach spätestens 5 Sekunden.
  - Eine Zeitgrenze würde bei einem längeren Ausfall den Versand abschalten, ohne etwas zu schützen.
- **A-3:** 5 Sekunden als Abstand für den neuen Versuch. Das ist kurz genug, dass nach einem Aussetzer kaum eine
  Mail verloren geht. Und es ist lang genug, dass bei einem Ausfall jeder Prozess die Datenbank höchstens alle
  5 Sekunden nach der Zeile fragt.
- **A-4:** Kein neuer Durchstich mit Mailpit, weil Mailer, API und Oberfläche unverändert bleiben. Willst du ihn
  trotzdem, kostet das den Prüfstand aus P5 noch einmal.

### 10.7 Nicht im Umfang (Beifang, nur gemeldet)

- **Startmeldung:** Scheitert das Lesen beim Start, sagt `instrumentation.ts` „SMTP ist nicht konfiguriert —
  weder unter Einstellungen … noch in der .env“. Den wahren Grund nennt die Zeile davor („… lässt sich nicht
  lesen“). Das ist irreführend, aber harmlos.
- **Kein zweiter Versuch für Mails, die als FEHLER enden.** Das ist älter als diese SPEC.
- **Befund 2** (veraltete SMTP-Hinweise in der Doku): siehe E-34.

### 10.8 Stand der Umsetzung

**P6 ist umgesetzt (19.12.2026).** Freigegeben wie empfohlen: E-32 = A, E-33 = A, E-34 = B, Annahmen A-0 bis A-4.

- **Dateien:**
  - `src/lib/mail-konfiguration-io.ts`:
    - `leseStand` liest die Zeile und trennt den Lesefehler von einer ungültigen Zeile.
    - `ladeFrisch` und `ladeMailKonfiguration` halten den zuletzt gelesenen Stand. Einen Lesefehler halten sie
      nur `ZWISCHENSPEICHER_FEHLER_MS` (5 Sekunden), gezählt ab dem Ende des gescheiterten Lesens.
    - `speichereMailKonfiguration` liest `vorher` streng und setzt nach dem Speichern den zuletzt gelesenen
      Stand.
    - Der Kopfkommentar ist angepasst (Grundsätze 1 und 3).
  - `src/lib/mail-einstellungen-io.ts`: reicht den Prüf-Parameter `lese` an das Speichern durch.
  - `src/app/api/health/route.ts`: nur der Kommentar zum Leseabstand.
  - Prüfskripte: `pruefe-mailversand-db.ts` und `pruefe-mailversand.ts`.
- **Abweichungen vom Entwurf (10.3), mit Grund:**
  - **`src/lib/mail-einstellungen-io.ts` ändert sich doch,** aber nur um ein Durchreichen von `lese` in
    `aendereMailversand`. Sonst ließe sich der Abbruch über den ganzen Ablauf (Audit, Warnung) nicht prüfen.
  - **`src/app/api/health/route.ts`:** Nur der Kommentar zum Leseabstand ist angepasst, der Code nicht.
- **Entscheidungen im Bau:**
  - **Lesefehler nachstellen:** Der Prüf-Parameter `lese` ersetzt das Lesen der Zeile. Ihn gibt es an
    `ladeMailKonfiguration`, `speichereMailKonfiguration` und `aendereMailversand`. Eine Prüfung im Quelltext
    stellt sicher, dass die Anwendung ihn nur durchreicht.
  - **`vergissMailKonfiguration` vergisst auch den zuletzt gelesenen Stand.** Außer den Prüfskripten ruft es
    nur das Speichern auf, und das setzt den Stand gleich wieder auf `nachher`. So lässt sich der Start ohne
    gelesenen Stand prüfen.
  - **Abbruch beim Speichern als eigene Ausnahme mit Ursache** („… lässt sich nicht lesen; es wurde nichts
    gespeichert“). Im Log steht sie über `mitFehlerbehandlung`, die Oberfläche zeigt den allgemeinen Text.
  - **Die 5 Sekunden zählen ab dem Ende des gescheiterten Lesens** (Befund aus dem Review). Prisma gibt erst
    nach seiner Zeitgrenze auf, 5 Sekunden beim Verbindungsaufbau und 10 Sekunden, wenn der Pool erschöpft ist.
    Ab dem Beginn gezählt, wäre der Eintrag beim Ablegen schon abgelaufen. Dann wartete jeder Aufrufer die
    Zeitgrenze erneut ab, auch der Healthcheck.
  - **Eine Zeile, an der schon die Prüfung scheitert** (eine Ausnahme statt eines Befunds), gilt als ungültig,
    nicht als Lesefehler. Vorher landete sie im selben `catch` wie der Lesefehler.
- **Geprüft:**
  - `pruefe-mailversand-db.ts`: 11 neue Prüfungen zu den Punkten 1 bis 6 der Abnahme, 83 insgesamt, grün.
    Abschnitt 3b läuft wie auf dem Server ohne SMTP in der `.env` (A-0). Nur der Fall „noch nie gelesen“ hat
    SMTP in der `.env`, damit der Rückfall sichtbar ist.
  - `pruefe-mailversand.ts`: 2 neue Prüfungen im Quelltext (Abbruch vor dem Schreiben, kein eigener Leser in
    der Anwendung), 168 insgesamt, grün.
  - Gegenproben, jede mit dem alten Verhalten an genau einer Stelle:
    - Lesefehler 30 Sekunden gehalten: 4 Prüfungen rot.
    - `.env` statt des zuletzt gelesenen Stands: 6 rot.
    - Speichern trotz Lesefehler: 2 rot, dazu 1 im Quelltext.
    - Ohne `nachher` als zuletzt gelesenen Stand: 1 rot.
    - Lesefehler ab dem Beginn des Lesens gezählt: 1 rot.
  - `npm run pruefen`: 1528 in 21 Skripten, grün. `tsc` ohne Fehler.
  - `npm run pruefen:db` gegen eine örtliche PostgreSQL 16 mit allen 26 Migrationen und Seed: 19 + 18 + 82,
    grün.
  - Produktions-Build grün. Kein neuer Durchstich (A-4).
- **Review:** Ein unabhängiger Review des Diffs fand keinen ernsten Fehler.
  - Einen kleinen echten Befund gab es: die Zählung der 5 Sekunden, siehe oben. Er ist behoben.
  - Dazu kamen vier Kleinigkeiten an den Prüfungen und an dieser SPEC. Alle sind übernommen:
    - der Server-Fall ohne SMTP in der `.env`;
    - die Ursache auch beim Abbruch über `aendereMailversand`;
    - gezählte Fehlversuche;
    - die Abweichungen oben.
- **Befund 2 (E-34 = B):** `0_LIESMICH.md` und `gbs-campus/UEBERGABE.md` beschreiben den Mailversand über die
  Einstellungen und den Stand nach dem Deploy. Dazu kommt ein Eintrag für `12_Datenmodell.html`.
- **Deploy (nach Freigabe des Merge):** wie in 8.1, ohne Migration. Danach meldet das Log bei einem Lesefehler
  „… lässt sich nicht lesen (Code). Es gilt der zuletzt gelesene Stand.“
