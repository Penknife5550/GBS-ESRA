/**
 * Schein-Mailserver für die Prüfskripte zum Mailversand (pruefe-mailversand.ts,
 * pruefe-mailversand-db.ts). Kein Prüfskript selbst — deshalb nicht `pruefe-*`.
 *
 * Spricht gerade so viel SMTP, wie nodemailer für `verify()` und `sendMail()`
 * braucht: Gruß, EHLO, AUTH PLAIN, MAIL/RCPT/DATA, QUIT. Lauscht nur auf
 * 127.0.0.1, auf einem freien Port oder dem angegebenen. STARTTLS bietet er nicht an — so lässt
 * sich prüfen, dass ein erzwungenes STARTTLS ohne Verschlüsselung abbricht,
 * statt das Passwort im Klartext zu schicken.
 */

import net from "net";

export type SmtpAttrappe = {
  port: number;
  /** Jede empfangene Befehlszeile (außerhalb von DATA), in Reihenfolge. */
  befehle: string[];
  /** Angekommene Mails. */
  mails: { von: string; an: string[]; daten: string }[];
  /** Wie viele Verbindungen bisher angenommen wurden. */
  readonly verbindungenGesamt: number;
  /** Die meisten Verbindungen, die gleichzeitig offen waren. */
  readonly hoechstensGleichzeitig: number;
  schliesse: () => Promise<void>;
};

export async function starteSmtpAttrappe(
  optionen: {
    benutzer?: string;
    passwort?: string;
    ohneGruss?: boolean;
    port?: number;
    /** Diese Empfänger lehnt RCPT TO mit 550 ab (ein Fehler nur dieser einen Mail). */
    abgelehnt?: string[];
  } = {},
): Promise<SmtpAttrappe> {
  const befehle: string[] = [];
  const mails: SmtpAttrappe["mails"] = [];
  const verbindungen = new Set<net.Socket>();
  let verbindungenGesamt = 0;
  let hoechstensGleichzeitig = 0;

  const server = net.createServer((socket) => {
    verbindungen.add(socket);
    verbindungenGesamt += 1;
    hoechstensGleichzeitig = Math.max(hoechstensGleichzeitig, verbindungen.size);
    socket.on("close", () => verbindungen.delete(socket));
    socket.on("error", () => undefined);
    if (!optionen.ohneGruss) socket.write("220 attrappe ESMTP\r\n");

    let puffer = "";
    let imDatenteil = false;
    let wartetAufAuth = false;
    let aktuell: { von: string; an: string[] } = { von: "", an: [] };
    let daten = "";

    const pruefeAnmeldung = (b64: string) => {
      const teile = Buffer.from(b64, "base64").toString("utf8").split("\u0000");
      const stimmt = teile[1] === optionen.benutzer && teile[2] === optionen.passwort;
      socket.write(stimmt ? "235 2.7.0 Authentication successful\r\n" : "535 5.7.8 Authentication credentials invalid\r\n");
    };

    socket.on("data", (stueck) => {
      puffer += stueck.toString("utf8");
      for (;;) {
        if (imDatenteil) {
          const ende = puffer.indexOf("\r\n.\r\n");
          if (ende < 0) return;
          daten += puffer.slice(0, ende);
          puffer = puffer.slice(ende + 5);
          imDatenteil = false;
          mails.push({ ...aktuell, daten });
          aktuell = { von: "", an: [] };
          daten = "";
          socket.write("250 2.0.0 Ok: queued\r\n");
          continue;
        }
        const zeilenende = puffer.indexOf("\r\n");
        if (zeilenende < 0) return;
        const zeile = puffer.slice(0, zeilenende);
        puffer = puffer.slice(zeilenende + 2);
        befehle.push(zeile);

        if (wartetAufAuth) {
          wartetAufAuth = false;
          pruefeAnmeldung(zeile);
          continue;
        }
        const befehl = zeile.split(" ")[0].toUpperCase();
        if (befehl === "EHLO") socket.write("250-attrappe\r\n250-AUTH PLAIN\r\n250 8BITMIME\r\n");
        else if (befehl === "HELO") socket.write("250 attrappe\r\n");
        else if (befehl === "STARTTLS") socket.write("454 4.7.0 TLS not available\r\n");
        else if (befehl === "AUTH") {
          const [, verfahren, antwort] = zeile.split(" ");
          if (verfahren?.toUpperCase() !== "PLAIN") socket.write("504 5.5.4 Unrecognized authentication type\r\n");
          else if (antwort) pruefeAnmeldung(antwort);
          else {
            wartetAufAuth = true;
            socket.write("334 \r\n");
          }
        } else if (befehl === "MAIL") {
          aktuell.von = zeile.replace(/^MAIL FROM:\s*/i, "").replace(/[<>]/g, "").split(" ")[0];
          socket.write("250 2.1.0 Ok\r\n");
        } else if (befehl === "RCPT") {
          const an = zeile.replace(/^RCPT TO:\s*/i, "").replace(/[<>]/g, "").split(" ")[0];
          if (optionen.abgelehnt?.includes(an)) socket.write("550 5.1.1 Recipient address rejected\r\n");
          else {
            aktuell.an.push(an);
            socket.write("250 2.1.5 Ok\r\n");
          }
        } else if (befehl === "DATA") {
          imDatenteil = true;
          socket.write("354 End data with <CR><LF>.<CR><LF>\r\n");
        } else if (befehl === "RSET") {
          aktuell = { von: "", an: [] };
          socket.write("250 2.0.0 Ok\r\n");
        } else if (befehl === "QUIT") {
          socket.end("221 2.0.0 Bye\r\n");
        } else socket.write("250 Ok\r\n");
      }
    });
  });

  await new Promise<void>((fertig, scheitern) => {
    server.once("error", scheitern);
    server.listen(optionen.port ?? 0, "127.0.0.1", () => fertig());
  });
  const adresse = server.address();
  if (!adresse || typeof adresse === "string") throw new Error("Attrappe: kein Port");

  return {
    port: adresse.port,
    befehle,
    mails,
    get verbindungenGesamt() {
      return verbindungenGesamt;
    },
    get hoechstensGleichzeitig() {
      return hoechstensGleichzeitig;
    },
    schliesse: () =>
      new Promise<void>((fertig) => {
        for (const v of verbindungen) v.destroy();
        server.close(() => fertig());
      }),
  };
}
