/**
 * GBS Campus — erstes Admin-Konto ohne Mail anlegen
 * (11_SPEC-Mailversand-Einstellungen.md, Abschnitt 5.5, E-26 = A).
 *
 * Im Image liegt es gebündelt als /app/admin-anlegen.js:
 *
 *   sudo docker exec -it gbs-app node admin-anlegen.js
 *
 * Fragt E-Mail, Vorname, Nachname und zweimal das Passwort ab und legt ein
 * Konto mit Rolle ADMIN an, das sich unter /anmelden/passwort anmeldet. Gibt es
 * die Adresse schon, vergibt es Rolle und Passwort nur nach Rückfrage. Der
 * Ablauf steht in `src/lib/admin-anlegen-ablauf.ts`; hier wird nur das Terminal
 * angeschlossen.
 *
 * Verdeckte Eingabe: Mit `-t` läuft readline im Terminal-Modus, das Terminal
 * zeigt nichts von selbst an, und während der Passwortfrage geht nichts an die
 * Ausgabe. Ohne `-t` (etwa mit `-i` und einer Pipe) kann das Skript das Echo
 * nicht abstellen; das tut dann das Terminal des Aufrufers. Deshalb der Hinweis
 * unten.
 */

import { createInterface } from "readline";
import { Writable } from "stream";
import { prisma } from "@/lib/db";
import { adminAnlegenAblauf, type Konsole } from "@/lib/admin-anlegen-ablauf";

function baueKonsole(): { konsole: Konsole; schliesse: () => void } {
  // Maßgeblich ist die Eingabe: Ist sie ein Terminal, schaltet readline das
  // Echo ab und zeichnet selbst. Sonst gibt es nichts abzuschalten.
  const terminal = Boolean(process.stdin.isTTY);
  let stumm = false;
  const ausgabe = new Writable({
    write(stueck, _kodierung, fertig) {
      if (!stumm) process.stdout.write(stueck);
      fertig();
    },
  });
  const rl = createInterface({ input: process.stdin, output: ausgabe, terminal });
  // Der Iterator puffert Zeilen, die schon vor der Frage ankommen (Pipe).
  const zeilen = rl[Symbol.asyncIterator]();

  rl.on("SIGINT", () => {
    stumm = false;
    process.stdout.write("\nAbgebrochen.\n");
    rl.close();
    process.exit(130);
  });

  // Über eine Pipe ist die Eingabe oft schon zu Ende, bevor die erste Frage
  // kommt: readline schließt dann, die Zeilen liegen aber gepuffert im Iterator.
  // `rl.prompt()` wirft nach dem Schließen (Node 24: „readline was closed“) —
  // die Frage geht dann direkt auf die Ausgabe.
  let geschlossen = false;
  rl.on("close", () => {
    geschlossen = true;
  });

  async function frage(text: string, verdeckt: boolean): Promise<string | null> {
    if (geschlossen) {
      process.stdout.write(text);
    } else {
      rl.setPrompt(text);
      rl.prompt();
    }
    // Erst NACH dem Schreiben der Frage stumm schalten: Die Frage soll man sehen,
    // jede Taste danach (auch Rückschritt und Neuzeichnen) nicht.
    stumm = verdeckt;
    const naechste = await zeilen.next();
    stumm = false;
    // Im Terminal-Modus schreibt readline den Zeilenumbruch selbst, außer er ging
    // ins Stumme. Ohne Terminal steht sonst alles in einer Zeile.
    if (verdeckt || !terminal) process.stdout.write("\n");
    return naechste.done ? null : String(naechste.value);
  }

  const konsole: Konsole = {
    schreibe: (text) => process.stdout.write(`${text}\n`),
    frage: (text) => frage(text, false),
    frageVerdeckt: (text) => frage(text, true),
  };
  return { konsole, schliesse: () => rl.close() };
}

async function main(): Promise<number> {
  const { konsole, schliesse } = baueKonsole();
  if (!process.stdin.isTTY) {
    konsole.schreibe(
      "Hinweis: Die Eingabe ist kein Terminal. Wer hier tippt, sieht das Passwort womöglich auf dem Bildschirm. " +
        "Für eine verdeckte Eingabe: docker exec -it gbs-app node admin-anlegen.js",
    );
  }
  try {
    return await adminAnlegenAblauf(konsole, process.env.APP_URL);
  } finally {
    schliesse();
  }
}

main()
  .then((code) => {
    process.exitCode = code;
  })
  .catch((fehler) => {
    // Nur die Meldung, keinen Stapel mit Werten: Im Fehler einer Abfrage könnten Eingaben stehen.
    console.error(`[ADMIN] Abbruch: ${fehler instanceof Error ? fehler.message : String(fehler)}`);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
