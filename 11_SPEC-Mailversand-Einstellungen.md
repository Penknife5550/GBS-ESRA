# SPEC: Mailversand in den Einstellungen

**Status: freigegeben am 17.12.2026** (Projektverantwortlicher): E-25 bis E-29 wie empfohlen. E-30 (Anbieter) ist noch offen
und blockiert P1 bis P4 nicht. Umsetzung in Phasen nach Abschnitt 8, jede einzeln freizugeben.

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
   - Anbieter-Vorlagen;
   - „Verbindung prüfen“ und „Testmail an mich“.
3. App und Worker übernehmen Änderungen ohne Neustart.
4. Der erste Admin kommt ohne Mail hinein: Ein Kommandozeilen-Skript im Image legt ihn mit Passwort an.
5. Healthcheck, Startmeldung und Doku werden angepasst.
6. Prüfskripte und ein Durchstich mit einem Test-Mailserver.

**Nicht in Version 1:**

- OAuth2-Anmeldung bei Microsoft 365 oder Google (siehe E-30).
- DKIM-Signatur durch die App und eigene Verarbeitung von Rückläufern.
- Mehrere Absender oder Konten.
- Automatische DNS-Prüfung von SPF und DMARC. Das ist ein Kandidat für später; DKIM lässt sich ohne Selector
  ohnehin nicht prüfen.

## 4. Entscheidungen

Freigegeben am 17.12.2026: **E-25 = A, E-26 = A, E-27 = A, E-28 = A, E-29 = ja.** E-30 ist offen.

| Nr. | Frage | Optionen | Empfehlung |
|---|---|---|---|
| **E-25** | Was gilt, wenn Oberfläche und `.env` beide SMTP enthalten? | **A:** Die Oberfläche gilt, die `.env` ist nur Rückfall. **B:** Die `.env` gilt und sperrt die Oberfläche. | **A.** Bestehende Installationen laufen unverändert weiter; sobald der Admin speichert, gilt seine Einstellung. |
| **E-26** | Wie kommt der erste Admin ohne Mail hinein? | **A:** Skript im Image legt ihn mit Passwort an. **B:** SQL wie heute, Anmeldung per Mail. **C:** Einrichtungslink im Container-Log. | **A.** Wer Root auf dem Server hat, ist ohnehin vertrauenswürdig. **C** rate ich ab: Ein Kontoschlüssel im Log ist genau das, was der Mailer heute bewusst vermeidet. |
| **E-27** | Schutz davor, dass jemand die Mails umleitet | **A:** Audit plus Benachrichtigung an alle Admins und die Schulleitung, verschickt über die *bisherige* Konfiguration. **B:** zusätzlich ein Sperrschalter in der `.env`. **C:** nur Audit. | **A.** B lässt sich später nachrüsten. |
| **E-28** | Welches Recht braucht man? | **A:** neues Recht `SYSTEM_MAILVERSAND`, nur für ADMIN. **B:** `SYSTEM_EINSTELLUNGEN` mitnutzen. | **A.** So lässt sich der Mailversand später von den übrigen Einstellungen trennen, ohne Code zu ändern. |
| **E-29** | Gehört das DMS-Postfach (`DMS_EMAIL`) auf dieselbe Seite? | Ja / nein | **Ja.** Sonst braucht der Admin für das Mailthema doch wieder die `.env`. |
| **E-30** | Über welchen Anbieter verschickt `gbs-minden.de`? | Microsoft 365, Google Workspace, IONOS, Strato, eigener Server … | **Zuerst klären.** Bei Microsoft 365 schränkt Microsoft die SMTP-Anmeldung mit Passwort ein. Dann könnte OAuth2 Pflicht werden, und das würde den Umfang deutlich vergrößern. |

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
| `EAUTH` | Benutzer oder Passwort abgelehnt. Bei Microsoft 365 oder Google meist ein App-Passwort oder eine Freischaltung nötig. |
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

- **Einstieg:** Ganz oben auf `/verwaltung/einstellungen` steht eine Karte „E-Mail-Versand“. Ihr Status-Badge
  zeigt:
  - grün: „Aktiv“;
  - gelb: „Aus der Server-Konfiguration“;
  - rot: „Nicht eingerichtet“ oder „Fehler“.
  Ein Knopf „Einrichten“ bzw. „Bearbeiten“ führt zur eigenen Seite.
- **Eigene Seite `/verwaltung/einstellungen/mailversand`** im Stil der übrigen Verwaltung: `max-w-3xl`,
  `ZurueckLeiste`, kleine Abschnittsüberschriften, `MeldungsBox`, `Badge`.

```text
Verwaltung · Einstellungen · E-Mail-Versand
┌────────────────────────────────────────────────────────────────────────┐
│ E-Mail-Versand                                         ● Aktiv          │
│ Zuletzt erfolgreich geprüft: 17.12.2026, 10:42 · letzte Mail: vor 3 Min │
│ Fehlversände (7 Tage): 0  →  Betrieb                                    │
└────────────────────────────────────────────────────────────────────────┘

ANBIETER
  [ Microsoft 365 ▾ ]  füllt Server, Port und Verschlüsselung vor
  ⓘ Bei Microsoft 365 muss „Authentifiziertes SMTP“ für das Postfach erlaubt sein.

VERBINDUNG
  Server            [ smtp.office365.com        ]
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

[ Verbindung prüfen ]   [ Testmail an mich ]                [ Speichern ]
```

- **Anbieter-Vorlagen:** Microsoft 365, Google Workspace, IONOS, Strato und „Eigener Server“. Die Werte werden
  beim Bau gegen die Doku der Anbieter geprüft, nicht aus dem Gedächtnis übernommen.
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
- **Entscheidungen im Bau (bitte bestätigen):**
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

## 9. Risiken und offene Punkte

- **Microsoft 365 (E-30):** Lässt der Anbieter keine Anmeldung mit Passwort mehr zu, hilft auch die schönste
  Oberfläche nicht. Dann braucht es OAuth2, als eigene Erweiterung.
- **Zugestellt heißt nicht im Posteingang:** SPF, DKIM und DMARC bleiben Sache des IT-Dienstleisters. Die Seite
  weist nur darauf hin.
- **Die Doku aus Pull Request #1** ist nach der Umsetzung teilweise überholt. Bis dahin gilt sie, denn der
  Server braucht SMTP jetzt, und das geht heute nur über die `.env`.
- **Beim Bau festgelegt:** der Text der Benachrichtigung (P2) und `DELETE` (P1), beides in 8.1.
