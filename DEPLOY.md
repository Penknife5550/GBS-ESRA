# GBS Campus — Deploy auf den CREDO-Server (hinter Caddy)

Gleiches Muster wie das HR-Portal: `docker-compose.yml` und `.env` liegen im **Hauptordner** des Repos,
gestartet wird dort mit `sudo docker compose up -d --build`. Der Stack bringt **keinen eigenen Reverse
Proxy** mit. TLS und Weiterleitung macht der bereits laufende Caddy; er erreicht die App über das externe
Docker-Netz `reverse_proxy` unter dem Namen `gbs-app:3000`.

| Datei (relativ zum Hauptordner) | Zweck |
|---|---|
| `docker-compose.yml` | Standard: app · worker · db · backup, hinter Caddy |
| `.env` | Geheimnisse und Einstellungen, **nur auf dem Server**, nie ins Repo |
| `Caddyfile.gbs-campus` | Block für das Caddyfile des Servers |
| `gbs-campus/` | Anwendungscode; Build-Kontext des Images (Dockerfile, `.env.example`) |
| `backups/` | nächtliche Datenbank-Dumps (legt der Stack selbst an) |
| `gbs-campus/docker-compose.traefik.yml` | Nur für einen Server **ohne** Caddy (eigener Traefik auf 80/443), wird im Ordner `gbs-campus` gestartet |

> Warum die alte Compose-Datei nicht lief: Sie startet einen eigenen Traefik auf Port 80/443, und
> genau diese Ports belegt auf dem Server schon Caddy.

## 1. Voraussetzungen (einmalig)

- DNS: `gbs.fes-credo.de` zeigt auf den Server.
- Das Netz `reverse_proxy` existiert schon (HR-Portal). Sonst: `docker network create reverse_proxy`
- Der Caddy-Container hängt am Netz `reverse_proxy`.

## 2. Code holen

```bash
git clone https://github.com/Penknife5550/GBS-ESRA.git
cd GBS-ESRA
```

Alle weiteren Befehle laufen im **Hauptordner** `GBS-ESRA` (dort, wo `docker-compose.yml` liegt).

## 3. `.env` anlegen

Die Vorlage liegt beim Anwendungscode, die `.env` gehört in den Hauptordner neben `docker-compose.yml`:

```bash
cp gbs-campus/.env.example .env
```

Die Geheimnisse erzeugen und in die `.env` eintragen (Passwörter **nur** hex, keine Sonderzeichen):

```bash
echo "DB_PASSWORD=$(openssl rand -hex 24)"
echo "APP_DB_PASSWORD=$(openssl rand -hex 24)"
echo "SESSION_SECRET=$(openssl rand -hex 32)"
echo "ENCRYPTION_KEY=$(openssl rand -hex 32)"
echo "CRON_SECRET=$(openssl rand -hex 24)"
```

`APP_DOMAIN=gbs.fes-credo.de` und `APP_URL=https://gbs.fes-credo.de` sind schon richtig. `ACME_EMAIL`
bleibt leer (Caddy holt die Zertifikate selbst).

**SMTP und DMS-Postfach gehören nicht mehr in die `.env`.** Der Admin richtet beides nach dem Start
in der Oberfläche ein, unter Einstellungen → E-Mail-Versand (Abschnitt 6). Bis dahin steht `gbs-app`
auf `unhealthy`. Das ist auf einem frischen Server richtig, und Caddy leitet trotzdem weiter. In der
`.env` bleiben `SMTP_HOST` und `DMS_EMAIL` leer; die übrigen Mail-Zeilen dürfen so bleiben, wie sie
in der Vorlage stehen. Wer sie füllt, bekommt einen Rückfall: Er gilt, solange in der Oberfläche
nichts gespeichert ist.

> **Nur mit Caddy.** Traefik (`gbs-campus/docker-compose.traefik.yml`) leitet nicht an einen Container
> weiter, der `unhealthy` ist. Dort ist die Seite ohne SMTP nicht erreichbar, und SMTP gehört weiter in
> die `.env`.

Wer SMTP doch in die `.env` schreibt: Das Passwort gehört in **einfache** Anführungszeichen,
`SMTP_PASSWORD='…'`. Ohne sie liest Docker Compose `$abc` als Variable und schneidet ab ` #` alles ab;
in doppelten Anführungszeichen ersetzt es `$abc` ebenfalls. Das Passwort käme verstümmelt an, und der
Mailserver lehnt die Anmeldung ab. Ein Anzeichen dafür ist die Warnung `The "…" variable is not set`
bei `docker compose`-Befehlen. Ein Passwort, das selbst ein `'` enthält, lässt sich so nicht
eintragen; dann ein anderes wählen oder die Oberfläche nehmen.

Für den Absender gilt in beiden Fällen: Das SMTP-Konto muss mit der Absenderadresse (vorgesehen ist
`no-reply@gbs-minden.de`) senden dürfen, und SPF, DKIM und DMARC der Domain `gbs-minden.de` müssen
für diesen Mailserver eingerichtet sein. Sonst landen die Anmeldelinks im Spam oder werden
abgewiesen (mehr dazu in `gbs-campus/.env.example`).

**Der `ENCRYPTION_KEY` muss sofort in den Notfall-Tresor.** Ohne ihn ist jedes Backup wertlos.

## 4. Starten

```bash
sudo docker compose up -d --build
sudo docker compose ps
sudo docker compose logs -f app
```

Der Build führt zuerst alle Prüfungen aus (rund 1500). Ist eine davon rot, entsteht kein Image. Beim
Start spielt die App die Migrationen ein, richtet den DB-Nutzer `gbs_app` ein und setzt die
Grunddaten. Fertig ist der Start, wenn im Log `[START] Konfiguration vollständig.` steht. Die
Log-Zeile prüft nur die Pflichtwerte. Steht darüber `[START] SMTP ist nicht konfiguriert …`, bleibt
`gbs-app` `unhealthy`, bis der Mailversand eingerichtet ist (Abschnitt 6).

## 5. Caddy einhängen

Den Inhalt von `Caddyfile.gbs-campus` in das Caddyfile des Servers übernehmen (neben den Block
`hr.fes-credo.de`). Danach Caddy neu laden:

```bash
sudo docker exec <caddy-container> caddy reload --config /etc/caddy/Caddyfile
```

**Die Zeile `header_up X-Real-IP {remote_host}` darf nicht fehlen.** Die App liest die IP des
Besuchers aus diesem Header. Ohne die Zeile ließe sich die IP fälschen, und damit wären der Schutz
gegen Massenanmeldungen und das Einwilligungs-Protokoll ausgehebelt.

Prüfen:

```bash
curl -s https://gbs.fes-credo.de/api/health
```

Erwartet, sobald der Mailversand eingerichtet ist:
`{"data":{"status":"ok","datenbank":"erreichbar","smtp":"konfiguriert"}}`. Vorher kommt
`{"error":"Nicht betriebsbereit","stoerungen":["SMTP nicht konfiguriert — …"]}`. Auch das zeigt, dass
Caddy die App erreicht.

## 6. Erstes Admin-Konto anlegen und Mailversand einrichten

Das erste Konto bekommt ein Passwort und braucht deshalb keine Mail. Das Skript liegt im Image:

```bash
sudo docker exec -it gbs-app node admin-anlegen.js
```

- Es zeigt zuerst die vorhandenen Admin-Konten. Dann fragt es E-Mail, Vorname, Nachname und zweimal
  das Passwort. Das Passwort erscheint nicht auf dem Bildschirm und muss mindestens so lang sein wie
  unter Einstellungen festgelegt (anfangs 10 Zeichen).
- **`-it` nicht weglassen.** Ohne `-t` kann das Skript die Anzeige des Passworts nicht abschalten.
- Gibt es die Adresse schon, fragt das Skript, bevor es die Rolle ADMIN vergibt und das Passwort
  setzt; alle Sitzungen dieser Person enden dann. Eine anonymisierte Person oder eine in einem
  Endzustand lehnt es ab.
- Alles steht im Audit, als Quelle `SYSTEM`.

Danach:

1. Auf `https://gbs.fes-credo.de/anmelden/passwort` mit Adresse und Passwort anmelden.
2. Verwaltung → Einstellungen → E-Mail-Versand öffnen. Server, Port, Verschlüsselung, Benutzer,
   Passwort und Absender eintragen, dazu das DMS-Postfach, falls es schon feststeht.
3. „Verbindung prüfen“, dann „Prüfen und speichern“. Gespeichert wird nur, was die Prüfung besteht.
4. „Testmail an mich“ schickt eine Mail an die eigene Adresse.

Ohne Neustart steht `gbs-app` nach etwa einer Minute auf `healthy`. Alle weiteren Konten legt man in
der Oberfläche an (Benutzerverwaltung); sie melden sich per Anmeldelink an.

`gbs-campus/scripts/testperson-anlegen.ts` taugt dafür nicht: Es ist ein Entwicklungsskript, liegt
nicht im Image und trägt einen festen Testnamen ein.

## 7. Updates einspielen

```bash
git pull
sudo docker compose up -d --build
```

Die Daten liegen im Volume `gbs-campus_pgdata`. Der Projektname ist in der Compose-Datei fest auf
`gbs-campus` gesetzt, deshalb bleibt der Volume-Name gleich, auch wenn der Ordner anders heißt.
**Nie `docker compose down -v` ausführen**, das löscht die Datenbank.

## Störungen

### `gbs-app` bleibt `unhealthy`

Den Grund nennt der Healthcheck selbst (nur Namen, nie Werte):

```bash
sudo docker exec gbs-app curl -sS --max-time 15 http://localhost:3000/api/health; echo
```

- `SMTP nicht konfiguriert — ohne Passwort kann sich niemand anmelden`: Den Mailversand unter
  Einstellungen → E-Mail-Versand einrichten (Abschnitt 6). Die Seite zeigt auch, ob eine gespeicherte
  Konfiguration nicht greift („Störung“), etwa nach einem geänderten `ENCRYPTION_KEY`. Wer nicht
  hineinkommt, legt sich mit dem Skript aus Abschnitt 6 ein Konto an oder setzt dort ein neues
  Passwort für ein vorhandenes Admin-Konto.
  Als Rückfall geht weiter die `.env` im Hauptordner: `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`,
  `SMTP_PASSWORD` (in einfachen Anführungszeichen, siehe Abschnitt 3), `SMTP_SECURE` und
  `MAIL_ABSENDER_ADRESSE`. Port 587 mit `SMTP_SECURE=false` (STARTTLS), Port 465 mit
  `SMTP_SECURE=true`. Was unter E-Mail-Versand gespeichert ist, hat Vorrang vor der `.env`.
- `Datenbank nicht erreichbar`: `sudo docker compose ps` und `sudo docker compose logs db`.
- Eine Fehlermeldung von curl statt einer Antwort: Die App läuft nicht oder hängt. Den Grund zeigt
  `sudo docker compose logs app`.

Für Änderungen an der `.env` gilt: `docker compose restart` liest sie **nicht** neu, es startet die
Container mit den alten Werten. Erst `docker compose up -d` legt jeden Dienst neu an, dessen Werte sich geändert haben:

```bash
sudo docker compose up -d
sudo docker compose ps
```

Nach etwa einer Minute steht `gbs-app` auf `healthy`.

Ausnahme `DB_PASSWORD`: Die Datenbank behält das Passwort aus der Ersteinrichtung. Ein neuer Wert
nur in der `.env` sperrt App, Worker und Backup aus. Deshalb zuerst in der Datenbank ändern (der
Befehl fragt zweimal nach dem neuen Passwort), dann denselben Wert in die `.env` eintragen und
`sudo docker compose up -d` ausführen:

```bash
sudo docker exec -it gbs-db psql -U gbs -d gbs_campus -c '\password gbs'
```

### Der Anmeldelink kommt nicht an

`healthy` heißt nur, dass SMTP eingetragen ist. Ob Mails wirklich rausgehen, zeigt am schnellsten
„Testmail an mich“ unter Einstellungen → E-Mail-Versand. Dieselbe Seite zählt die Fehlversände der
letzten 7 Tage. Ein Anmeldelink geht nur an eine Adresse mit Konto. Für eine Adresse ohne Konto zeigt
die Seite dieselbe Meldung, verschickt aber nichts und schreibt nichts ins Log. Kommt kein Link an:

```bash
sudo docker compose logs app | grep -F '[MAIL]'
```

- `[MAIL] Versand fehlgeschlagen …` nennt Fehlercode und Grund (Adressen ausgeblendet). `EAUTH`:
  Benutzername oder Passwort abgelehnt (bei SMTP aus der `.env`: Anführungszeichen beim Passwort
  prüfen, Abschnitt 3). `EDNS`: Host-Name nicht auflösbar. `ETIMEDOUT` oder `ESOCKET`: Host, Port und
  Verschlüsselung passen nicht zusammen, oder eine Firewall sperrt den Port.
- Keine Ausgabe: Entweder hat der Mailserver die Mail angenommen (dann Spam-Ordner sowie SPF, DKIM
  und DMARC prüfen), oder die Adresse hat kein Konto (Benutzerverwaltung).
- Die Seite meldet „Zu viele Anfragen. Bitte später erneut versuchen.“: Standardmäßig gehen je
  Adresse 5 und je Anschluss 20 Anforderungen pro Stunde durch. Die Zählung steht in der
  Datenbank, Neustarten hilft nicht. Bis zu einer Stunde warten oder die Zählung der Anmeldelinks
  für alle Adressen und Anschlüsse zurücksetzen:

```bash
sudo docker exec -i gbs-db psql -U gbs -d gbs_campus <<'EOF'
DELETE FROM rate_limit WHERE schluessel LIKE 'MAGIC_LINK%';
EOF
```

**Kein Umweg über `NODE_ENV`:** Der Weg ohne SMTP ins Portal ist das Skript aus Abschnitt 6.
`NODE_ENV=development` hilft nicht: In der `.env` wirkt der Wert nicht, weil `docker-compose.yml` ihn für App und Worker fest auf
`production` setzt. Die App hat `production` außerdem beim Build fest eingebaut und schreibt
Anmeldelinks nie ins Log. Ändert man den Wert in `docker-compose.yml`, schaltet nur der Worker um:
Ohne SMTP schreibt er dann seine Mails samt Empfängeradresse und Text ins Container-Log. Den Wert
deshalb nicht ändern.

## Backups

Der Dienst `backup` schreibt beim Start und jede Nacht um 02:30 Uhr einen Dump nach
`backups/` im Hauptordner auf dem Host, so wie es das HR-Portal macht. Der Dump direkt beim allerersten
Start kann leer sein (er läuft, während die App noch migriert); ab dem nächtlichen Lauf enthält er die Daten. Eine Kopie außer Haus fehlt
noch: Ein Backup auf demselben Server überlebt einen Ausfall des Servers nicht.

## Umzug von der früheren Lage in `gbs-campus/`

Bis zum 27.11.2026 lag die Compose-Datei in `gbs-campus/`. Wer den Stack dort schon einmal gestartet hat:

```bash
cd GBS-ESRA/gbs-campus && sudo docker compose down     # OHNE -v, die Daten bleiben im Volume
cd .. && git pull
mv gbs-campus/.env .env                                 # .env in den Hauptordner
[ -d gbs-campus/backups ] && sudo mv gbs-campus/backups backups   # gehoert root (Docker)
sudo docker compose up -d --build
```

Die Datenbank bleibt erhalten: Der Projektname ist fest `gbs-campus`, das Volume heißt weiter
`gbs-campus_pgdata`.

> **Achtung, Traefik-Variante:** In `gbs-campus/` gibt es keine `docker-compose.yml` mehr. Ein
> `docker compose …` **ohne** `-f` sucht dann im übergeordneten Ordner weiter und erwischt den
> Caddy-Stack im Hauptordner. Befehle für die Traefik-Variante deshalb immer mit
> `-f docker-compose.traefik.yml`.

