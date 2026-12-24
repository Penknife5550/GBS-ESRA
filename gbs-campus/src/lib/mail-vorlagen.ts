/**
 * GBS Campus — Mailkatalog (DB-frei)
 *
 * Jede automatische Mail des Portals steht hier genau einmal: wann sie rausgeht,
 * an wen, mit welchem Standardtext und welchen Platzhaltern. Die Schulleitung
 * passt die Texte unter Einstellungen → E-Mails an; in der Datenbank
 * (`mail_anpassungen`) steht nur, was vom Standard abweicht.
 *
 * **Warum der Standard im Code steht und nicht im Seed:** Bis Dezember 2026
 * schrieb der Seed alle Texte in die Datenbank — bei JEDEM Containerstart. Eine
 * Anpassung hätte das nächste Update wortlos überschrieben. Außerdem trug jeder
 * Aufrufer einen eigenen Ersatztext mit, und die liefen auseinander.
 *
 * **Regeln, die für jede Anpassung gelten** (`pruefeAnpassung`):
 *
 *  - Pflicht-Platzhalter bleiben im Text. Ein Anmeldelink ohne `{{link}}` sperrt
 *    alle aus, und niemand merkt es, bis sich jemand beschwert.
 *  - Der Betreff trägt keine Namen, Adressen oder Links: Er steht im
 *    Versandprotokoll an der Person des EMPFÄNGERS, dort erreicht ihn keine
 *    Anonymisierung (Art. 17 DSGVO, Code-Review 4, M6b).
 *  - Mails mit persönlichem Link und Sicherheitshinweise lassen sich weder
 *    ausschalten noch in Kopie verschicken — der Link IST der Zugang zum Konto.
 *
 * Verschickt wird über `mail-vorlagen-io.ts`.
 */

import { EINRICHTUNG, MAIL_VORLAGE, ROLLE, type RolleCode } from "@/lib/constants";
import { pruefeEmailAdresse } from "@/lib/pruefwerte";

export type MailCode = (typeof MAIL_VORLAGE)[keyof typeof MAIL_VORLAGE];

/** Der Vorgang, zu dem eine Mail gehört — danach filtert die Liste. */
export const VORGAENGE = [
  { code: "ANMELDUNG", name: "Anmeldung und Aufnahme" },
  { code: "SEMESTER", name: "Semesterwechsel" },
  { code: "ZUGANG", name: "Zugang zum Portal" },
  { code: "DATEN", name: "Persönliche Daten" },
  { code: "UNTERRICHT", name: "Unterricht" },
  { code: "HONORAR", name: "Honorar und Fahrtkosten" },
] as const;

export type VorgangCode = (typeof VORGAENGE)[number]["code"];

export type Platzhalter = {
  name: string;
  /** Was an dieser Stelle steht, in Worten der Schule. */
  beschreibung: string;
  /** Für Vorschau und Testmail. Beginnt der Wert mit „/“, setzt `beispielWerte` die Adresse des Portals davor. */
  beispiel: string;
  /** Muss im Text stehen bleiben. */
  pflicht?: boolean;
  /** Darf auch in den Betreff (nur, was nichts über die Person verrät). */
  imBetreff?: boolean;
};

export type MailDefinition = {
  code: MailCode;
  vorgang: VorgangCode;
  bezeichnung: string;
  /** Wann sie rausgeht. */
  anlass: string;
  /**
   * An wen. `PERSON`: an die betroffene Person, die Adresse steht damit fest.
   * `ROLLEN`: an alle Konten mit einer dieser Rollen, dazu frei wählbare Adressen.
   */
  empfaenger: { art: "PERSON"; wer: string } | { art: "ROLLEN"; standard: readonly RolleCode[] };
  /** Bei Personenmails: Lässt sich eine Kopie an die Schule einstellen? Nie bei persönlichen Links. */
  kopieMoeglich: boolean;
  /** Warum keine Kopie geht, wenn es nicht daran liegt, dass die Mail persönlich ist. */
  kopieGrund?: string;
  /** Bei Personenmails: Lässt sich einstellen, wohin Antworten gehen? */
  antwortMoeglich: boolean;
  /** Warum sich die Mail nicht ausschalten lässt — fehlt der Grund, geht es. */
  immerAn?: string;
  /** Bei abschaltbaren Mails: was dann fehlt. Steht neben dem Schalter. */
  wennAus?: string;
  betreff: string;
  text: string;
  platzhalter: readonly Platzhalter[];
};

const SCHULE = EINRICHTUNG.name;

const VORNAME: Platzhalter = { name: "vorname", beschreibung: "Vorname der Person", beispiel: "Miriam" };
const ROLLEN_SCHULE = [ROLLE.SCHULLEITER, ROLLE.VERWALTUNG] as const;

const SICHERHEIT = "Diese Mail warnt den Kontoinhaber, falls jemand anderes an seinem Konto war. Sie geht deshalb immer raus.";
const LINK_MAIL = "Ohne diese Mail kommt der persönliche Link nicht an. Sie geht deshalb immer raus.";

/**
 * Alle automatischen Mails, je Vorgang in der Reihenfolge, in der sie im Alltag
 * vorkommen. `scripts/pruefe-mail-vorlagen.ts` prüft jeden Standardtext gegen
 * dieselben Regeln wie eine Anpassung.
 */
export const MAIL_KATALOG: readonly MailDefinition[] = [
  // --- Anmeldung und Aufnahme ------------------------------------------------
  {
    code: MAIL_VORLAGE.ANMELDUNG_EINGEGANGEN,
    vorgang: "ANMELDUNG",
    bezeichnung: "Eingangsbestätigung",
    anlass: "Sofort nach dem Absenden des Anmeldeformulars.",
    empfaenger: { art: "PERSON", wer: "die Person, die sich angemeldet hat" },
    kopieMoeglich: true,
    antwortMoeglich: true,
    wennAus: "Die Person sieht dann nur die Bestätigung auf der Webseite und hat nichts zum Nachlesen.",
    betreff: "Ihre Anmeldung ist eingegangen",
    text:
      "Hallo {{vorname}},\n\n" +
      `Ihre Anmeldung zur ${SCHULE} ist bei uns eingegangen. ` +
      "Wir melden uns, sobald wir sie angesehen haben.\n\n" +
      SCHULE,
    platzhalter: [VORNAME],
  },
  {
    code: MAIL_VORLAGE.ANMELDUNG_ANGENOMMEN,
    vorgang: "ANMELDUNG",
    bezeichnung: "Zusage",
    anlass: "Sobald die Schulleitung eine Anmeldung aufnimmt.",
    empfaenger: { art: "PERSON", wer: "die aufgenommene Person" },
    kopieMoeglich: true,
    antwortMoeglich: true,
    wennAus: "Wer aufgenommen wird, erfährt es dann nur von Ihnen persönlich — auch, wie man ins Portal kommt.",
    betreff: `Willkommen an der ${SCHULE}`,
    text:
      "Hallo {{vorname}},\n\n" +
      `wir freuen uns, Sie an der ${SCHULE} begrüßen zu dürfen.\n\n` +
      "Über Ihren persönlichen Zugang können Sie jederzeit Ihre Daten einsehen und ändern:\n\n" +
      "{{link}}\n\n" +
      SCHULE,
    platzhalter: [
      VORNAME,
      { name: "link", beschreibung: "Adresse der Anmeldeseite des Portals", beispiel: "/anmelden" },
    ],
  },
  {
    code: MAIL_VORLAGE.ANMELDUNG_ABGELEHNT,
    vorgang: "ANMELDUNG",
    bezeichnung: "Absage",
    anlass: "Sobald die Schulleitung eine Anmeldung ablehnt. Beim Ablehnen lässt sie sich im Einzelfall abwählen.",
    empfaenger: { art: "PERSON", wer: "die abgelehnte Person" },
    kopieMoeglich: true,
    antwortMoeglich: true,
    wennAus: "Wer abgelehnt wird, erfährt es dann nur von Ihnen persönlich.",
    betreff: `Zu Ihrer Anmeldung an der ${SCHULE}`,
    // Ohne Platzhalter für den Grund: Er ist als interne Notiz erfasst und
    // enthält oft Einschätzungen, die nicht in eine Mail gehören.
    text:
      "Hallo {{vorname}},\n\n" +
      `vielen Dank für Ihre Anmeldung zur ${SCHULE} und für Ihr Interesse an der Ausbildung.\n\n` +
      "Wir haben Ihre Anmeldung geprüft und können Sie leider nicht aufnehmen. Diese Entscheidung haben wir uns " +
      "nicht leicht gemacht.\n\n" +
      "Wenn Sie Fragen dazu haben, melden Sie sich gern bei der Schulleitung.\n\n" +
      "Wir wünschen Ihnen Gottes Segen für Ihren weiteren Weg.\n\n" +
      SCHULE,
    platzhalter: [VORNAME],
  },
  {
    code: MAIL_VORLAGE.ANMELDUNG_DOPPELT,
    vorgang: "ANMELDUNG",
    bezeichnung: "Bereits angemeldet",
    anlass: "Wenn sich jemand mit einer Adresse anmeldet, zu der es schon eine Akte gibt.",
    empfaenger: { art: "PERSON", wer: "die Person, der die Adresse gehört" },
    kopieMoeglich: false,
    antwortMoeglich: true,
    immerAn:
      "Das Formular verrät nicht, dass die Adresse bekannt ist. Nur diese Mail sagt der Person, dass keine zweite " +
      "Anmeldung angelegt wurde.",
    betreff: "Zu Ihrer Adresse liegt uns bereits eine Anmeldung vor",
    text:
      "Hallo {{vorname}},\n\n" +
      `Sie haben gerade eine Anmeldung zur ${SCHULE} abgeschickt. Zu Ihrer ` +
      "E-Mail-Adresse ist bei uns aber schon eine Anmeldung hinterlegt, deshalb haben wir keine " +
      "zweite angelegt.\n\n" +
      "Wenn das ein Versehen war, können Sie diese Nachricht ignorieren. Andernfalls melden Sie sich " +
      "einfach bei der Schulleitung.\n\n" +
      SCHULE,
    platzhalter: [VORNAME],
  },
  {
    code: MAIL_VORLAGE.ANMELDUNG_VERWALTUNG,
    vorgang: "ANMELDUNG",
    bezeichnung: "Neue Anmeldung (an die Schule)",
    anlass: "Sofort nach dem Absenden des Anmeldeformulars.",
    empfaenger: { art: "ROLLEN", standard: ROLLEN_SCHULE },
    kopieMoeglich: true,
    antwortMoeglich: false,
    wennAus: "Von neuen Anmeldungen erfahren Sie dann nur, wenn Sie in GBS Campus nachsehen.",
    betreff: "Neue Anmeldung eingegangen",
    text:
      "Es ist eine neue Anmeldung eingegangen:\n\n" +
      "{{name}}, {{email}}\nTeilnahmeform: {{teilnahmeform}}\n\n" +
      "In GBS Campus ansehen: {{link}}",
    platzhalter: [
      { name: "name", beschreibung: "Vor- und Nachname der angemeldeten Person", beispiel: "Miriam Muster" },
      { name: "email", beschreibung: "E-Mail-Adresse der angemeldeten Person", beispiel: "miriam.muster@example.org" },
      { name: "teilnahmeform", beschreibung: "Schüler oder Hörer", beispiel: "Schüler, mit Prüfungen" },
      { name: "link", beschreibung: "Link zur Anmeldung in GBS Campus", beispiel: "/verwaltung/anmeldungen", pflicht: true },
    ],
  },
  {
    code: MAIL_VORLAGE.ANMELDUNG_DOPPELT_VERWALTUNG,
    vorgang: "ANMELDUNG",
    bezeichnung: "Doppelte Anmeldung (an die Schule)",
    anlass: "Wenn sich jemand mit einer Adresse anmeldet, zu der es schon eine Akte gibt.",
    empfaenger: { art: "ROLLEN", standard: [ROLLE.VERWALTUNG] },
    kopieMoeglich: true,
    antwortMoeglich: false,
    wennAus: "Doppelte Anmeldungen stehen dann nur noch im Protokoll.",
    betreff: "Doppelte Anmeldung abgefangen",
    text:
      "Zur Adresse {{email}} wurde erneut eine Anmeldung abgeschickt. Es wurde nichts angelegt und " +
      "nichts überschrieben.\n\n" +
      "Bitte prüfen, ob sich jemand ein zweites Mal anmelden möchte.\n\n" +
      "In GBS Campus ansehen: {{link}}",
    platzhalter: [
      { name: "email", beschreibung: "Die angegebene E-Mail-Adresse", beispiel: "miriam.muster@example.org", pflicht: true },
      { name: "link", beschreibung: "Link zu den Anmeldungen in GBS Campus", beispiel: "/verwaltung/anmeldungen" },
    ],
  },
  {
    code: MAIL_VORLAGE.ANMELDUNG_GEDROSSELT,
    vorgang: "ANMELDUNG",
    bezeichnung: "Zu viele Anmeldungen (an die Schule)",
    anlass: "Wenn die Obergrenze des Anmeldeformulars erreicht ist, höchstens einmal pro Stunde.",
    empfaenger: { art: "ROLLEN", standard: ROLLEN_SCHULE },
    kopieMoeglich: true,
    antwortMoeglich: false,
    immerAn: "Solange die Grenze greift, werden Anmeldungen abgewiesen. Davon muss die Schule erfahren.",
    betreff: "Anmeldeformular: ungewöhnlich viele Anmeldungen",
    text:
      "Guten Tag,\n\n" +
      "im öffentlichen Anmeldeformular ist die Obergrenze erreicht: {{grenze}}. Weitere Anmeldungen " +
      "werden vorerst abgewiesen; die Absender sehen den Hinweis, es später erneut zu versuchen.\n\n" +
      "Bitte prüfen Sie die zuletzt eingegangenen Anmeldungen: {{link}}\n\n" +
      "Handelt es sich um echte Bewerbungen, können Sie die Grenze unter Verwaltung → Einstellungen " +
      "anheben. Diese Nachricht geht höchstens einmal pro Stunde hinaus.\n\n" +
      "GBS Campus",
    platzhalter: [
      { name: "grenze", beschreibung: "Welche Grenze erreicht ist", beispiel: "10 Anmeldungen in einer Stunde", pflicht: true },
      { name: "link", beschreibung: "Link zu den Anmeldungen in GBS Campus", beispiel: "/verwaltung/anmeldungen" },
    ],
  },

  // --- Semesterwechsel -------------------------------------------------------
  {
    code: MAIL_VORLAGE.UEBERLEITUNG_EINLADUNG,
    vorgang: "SEMESTER",
    bezeichnung: "Einladung ins nächste Semester",
    anlass: "Wenn die Schulleitung die Semesterüberleitung startet.",
    empfaenger: { art: "PERSON", wer: "alle Teilnehmer des laufenden Semesters" },
    kopieMoeglich: false,
    antwortMoeglich: true,
    immerAn: LINK_MAIL,
    betreff: "Sind Sie im {{semester}} dabei?",
    text:
      "Hallo {{vorname}},\n\n" +
      `das nächste Semester an der ${SCHULE} steht an: {{semester}} ` +
      "({{zeitraum}}).\n\n" +
      "Sind Sie wieder dabei? Über diesen Link sagen Sie mit einem Klick „Ich bin dabei“ oder „Ich bin raus“:\n\n{{link}}\n\n" +
      "Antworten – und Ihre Antwort über denselben Link ändern – können Sie bis einschließlich {{frist}}. " +
      "Ohne Rückmeldung bis dahin gilt Ihre Teilnahme am neuen Semester als abgemeldet.\n\n" +
      SCHULE,
    platzhalter: [
      VORNAME,
      { name: "semester", beschreibung: "Name des neuen Semesters", beispiel: "Frühjahrssemester 2027", imBetreff: true },
      { name: "zeitraum", beschreibung: "Beginn und Ende des Semesters", beispiel: "12.01.2027 – 04.05.2027", imBetreff: true },
      { name: "frist", beschreibung: "Letzter Tag für die Antwort", beispiel: "11.01.2027", pflicht: true, imBetreff: true },
      { name: "link", beschreibung: "Persönlicher Link zum Antworten", beispiel: "/dabei/token#token=beispiel", pflicht: true },
    ],
  },
  {
    code: MAIL_VORLAGE.UEBERLEITUNG_ERINNERUNG,
    vorgang: "SEMESTER",
    bezeichnung: "Erinnerung an die Rückmeldung",
    anlass:
      "Vor Semesterbeginn, bis zu dreimal, an alle ohne Antwort. Die Tage legt die Administration in den " +
      "Einstellungen fest.",
    empfaenger: { art: "PERSON", wer: "alle Eingeladenen, die noch nicht geantwortet haben" },
    kopieMoeglich: false,
    antwortMoeglich: true,
    immerAn: "Wer nicht antwortet, gilt als abgemeldet. Die Erinnerung verhindert, dass das aus Versehen passiert.",
    betreff: "Erinnerung: Sind Sie im {{semester}} dabei?",
    text:
      "Hallo {{vorname}},\n\n" +
      "kurze Erinnerung: Für {{semester}} ({{zeitraum}}) fehlt uns noch Ihre " +
      "Rückmeldung. Sind Sie dabei oder sind Sie raus? Ein Klick auf den Link genügt:\n\n{{link}}\n\n" +
      "Bitte verwenden Sie den Link aus dieser neuesten E-Mail — ältere Links gelten nicht mehr. Antworten können Sie " +
      "bis einschließlich {{frist}}; ohne Rückmeldung bis dahin gilt Ihre Teilnahme am neuen Semester als " +
      "abgemeldet.\n\n" +
      SCHULE,
    platzhalter: [
      VORNAME,
      { name: "semester", beschreibung: "Name des neuen Semesters", beispiel: "Frühjahrssemester 2027", imBetreff: true },
      { name: "zeitraum", beschreibung: "Beginn und Ende des Semesters", beispiel: "12.01.2027 – 04.05.2027", imBetreff: true },
      { name: "frist", beschreibung: "Letzter Tag für die Antwort", beispiel: "11.01.2027", pflicht: true, imBetreff: true },
      { name: "link", beschreibung: "Persönlicher Link zum Antworten", beispiel: "/dabei/token#token=beispiel", pflicht: true },
    ],
  },

  // --- Zugang zum Portal -----------------------------------------------------
  {
    code: MAIL_VORLAGE.MAGIC_LINK,
    vorgang: "ZUGANG",
    bezeichnung: "Anmeldelink",
    anlass: "Wenn jemand auf der Anmeldeseite einen Link anfordert oder die Schule einen schickt.",
    empfaenger: { art: "PERSON", wer: "die Person, die sich anmelden möchte" },
    kopieMoeglich: false,
    antwortMoeglich: false,
    immerAn: LINK_MAIL,
    betreff: "Ihr Zugang zu GBS Campus",
    text:
      "Hallo {{vorname}},\n\n" +
      "hier ist Ihr Zugang zu GBS Campus:\n\n{{link}}\n\n" +
      "Der Link gilt {{gueltigkeit}} und kann nur einmal verwendet werden.\n\n" +
      "Wenn Sie diesen Link nicht angefordert haben, können Sie diese Nachricht ignorieren.\n\n" +
      SCHULE,
    platzhalter: [
      VORNAME,
      { name: "link", beschreibung: "Persönlicher Anmeldelink", beispiel: "/anmelden/token#token=beispiel", pflicht: true },
      { name: "gueltigkeit", beschreibung: "Wie lange der Link gilt", beispiel: "eine Stunde" },
    ],
  },
  {
    code: MAIL_VORLAGE.ZUGANG_HILFE_MELDUNG,
    vorgang: "ZUGANG",
    bezeichnung: "„Ich komme nicht mehr ins Portal“ (an die Schule)",
    anlass: "Wenn jemand das Hilfeformular auf der Anmeldeseite abschickt.",
    empfaenger: { art: "ROLLEN", standard: ROLLEN_SCHULE },
    kopieMoeglich: true,
    antwortMoeglich: false,
    immerAn: "Die Meldung steht nirgends sonst. Ohne diese Mail wartet jemand auf Hilfe, von dem niemand weiß.",
    betreff: "Meldung zum Portalzugang",
    text:
      "{{name}} kommt nicht mehr ins Portal.\n\n" +
      "Erreichbar unter: {{erreichbar}}\n" +
      "Bisher hinterlegte Adresse laut eigener Angabe: {{bisherigeEmail}}\n\n" +
      "Mitteilung: {{mitteilung}}\n\n" +
      "ACHTUNG: Diese Angaben stammen aus einem öffentlichen Formular und sind ungeprüft.\n" +
      "Bitte erst die Person erkennen (Anruf, persönlich), dann unter Verwaltung → Personen die\n" +
      "E-Mail-Adresse ändern und den Anmeldelink schicken.",
    platzhalter: [
      { name: "name", beschreibung: "Angegebener Name", beispiel: "Miriam Muster", pflicht: true },
      { name: "erreichbar", beschreibung: "Angegebene E-Mail-Adresse oder Telefonnummer", beispiel: "0571 123456", pflicht: true },
      { name: "bisherigeEmail", beschreibung: "Bisherige Adresse laut eigener Angabe", beispiel: "miriam.alt@example.org" },
      { name: "mitteilung", beschreibung: "Die Nachricht aus dem Formular", beispiel: "Ich habe eine neue Adresse." },
    ],
  },
  {
    code: MAIL_VORLAGE.PASSWORT_GEAENDERT,
    vorgang: "ZUGANG",
    bezeichnung: "Passwort geändert",
    anlass: "Wenn unter „Meine Daten“ ein Passwort gesetzt, geändert oder entfernt wurde.",
    empfaenger: { art: "PERSON", wer: "den Kontoinhaber" },
    kopieMoeglich: false,
    antwortMoeglich: false,
    immerAn: SICHERHEIT,
    betreff: "Ihr Passwort für GBS Campus wurde geändert",
    text:
      "Hallo {{vorname}},\n\n" +
      "für Ihr Konto bei GBS Campus wurde {{vorgang}}.\n\n" +
      "Waren Sie das nicht, fordern Sie bitte sofort einen Anmeldelink an und setzen Sie ein neues Passwort — " +
      "und geben Sie der Schulleitung Bescheid.\n\n" +
      SCHULE,
    platzhalter: [
      VORNAME,
      { name: "vorgang", beschreibung: "Was passiert ist", beispiel: "das Passwort geändert", pflicht: true },
    ],
  },
  {
    code: MAIL_VORLAGE.EMAIL_AENDERUNG_BESTAETIGEN,
    vorgang: "ZUGANG",
    bezeichnung: "Neue E-Mail-Adresse bestätigen",
    anlass: "Wenn jemand unter „Meine Daten“ eine neue Adresse einträgt.",
    empfaenger: { art: "PERSON", wer: "die neue Adresse" },
    kopieMoeglich: false,
    antwortMoeglich: false,
    immerAn: LINK_MAIL,
    betreff: "Bitte bestätigen Sie Ihre neue E-Mail-Adresse",
    text:
      "Hallo {{vorname}},\n\n" +
      "Sie möchten Ihre E-Mail-Adresse für GBS Campus auf diese Adresse ändern. " +
      "Bitte bestätigen Sie das über diesen Link:\n\n{{link}}\n\n" +
      "Der Link gilt {{gueltigkeit}}. Bis zur Bestätigung bleibt Ihre bisherige Adresse gültig.\n\n" +
      "Wenn Sie das nicht waren, können Sie diese Nachricht ignorieren.\n\n" +
      SCHULE,
    platzhalter: [
      VORNAME,
      { name: "link", beschreibung: "Persönlicher Bestätigungslink", beispiel: "/meine-daten/email#token=beispiel", pflicht: true },
      { name: "gueltigkeit", beschreibung: "Wie lange der Link gilt", beispiel: "24 Stunden" },
    ],
  },
  {
    code: MAIL_VORLAGE.EMAIL_AENDERUNG_HINWEIS,
    vorgang: "ZUGANG",
    bezeichnung: "Adressänderung beantragt",
    anlass: "Gleichzeitig mit der Bestätigungsmail, an die bisherige Adresse.",
    empfaenger: { art: "PERSON", wer: "die bisherige Adresse" },
    kopieMoeglich: false,
    antwortMoeglich: false,
    immerAn: SICHERHEIT,
    betreff: "Änderung Ihrer E-Mail-Adresse wurde beantragt",
    text:
      "Hallo {{vorname}},\n\n" +
      "für Ihr Konto bei GBS Campus wurde eine neue E-Mail-Adresse beantragt: {{neueAdresse}}\n\n" +
      "Sobald sie bestätigt ist, läuft Ihr Zugang über die neue Adresse.\n\n" +
      "Waren Sie das nicht, melden Sie sich bitte umgehend bei der Schulleitung. " +
      "Solange Sie nicht bestätigen, bleibt alles wie bisher.\n\n" +
      SCHULE,
    platzhalter: [
      VORNAME,
      { name: "neueAdresse", beschreibung: "Die beantragte Adresse", beispiel: "miriam.neu@example.org", pflicht: true },
    ],
  },
  {
    code: MAIL_VORLAGE.EMAIL_AENDERUNG_ADRESSE_BELEGT,
    vorgang: "ZUGANG",
    bezeichnung: "Gewünschte Adresse gehört schon jemandem",
    anlass: "Wenn jemand eine Adresse einträgt, die zu einem anderen Konto gehört.",
    empfaenger: { art: "PERSON", wer: "den Inhaber der Adresse" },
    kopieMoeglich: false,
    antwortMoeglich: false,
    immerAn:
      "Bliebe sie aus, könnte man am Ausbleiben erkennen, wer die Bibelschule besucht (Art. 9 DSGVO). Sie nennt " +
      "deshalb auch keinen Namen.",
    betreff: "Diese E-Mail-Adresse wurde bei GBS Campus angefragt",
    text:
      "Guten Tag,\n\n" +
      "jemand wollte die Adresse {{adresse}} einem anderen Konto bei GBS Campus zuordnen. Weil sie " +
      "bereits vergeben ist, wurde nichts geändert — an Ihrem Konto ebenso wenig wie am anderen.\n\n" +
      "Wenn Sie das nicht waren, müssen Sie nichts tun. Bei Fragen wenden Sie sich an die Schulleitung.\n\n" +
      SCHULE,
    platzhalter: [{ name: "adresse", beschreibung: "Die angefragte Adresse", beispiel: "miriam.muster@example.org" }],
  },
  {
    code: MAIL_VORLAGE.EMAIL_GEAENDERT_DURCH_VERWALTUNG,
    vorgang: "ZUGANG",
    bezeichnung: "Adresse von der Schule geändert",
    anlass: "Wenn die Verwaltung die E-Mail-Adresse einer Person ändert.",
    empfaenger: { art: "PERSON", wer: "die alte und die neue Adresse" },
    kopieMoeglich: false,
    antwortMoeglich: false,
    immerAn: SICHERHEIT,
    betreff: "Ihre E-Mail-Adresse für GBS Campus wurde geändert",
    text:
      "Hallo {{vorname}},\n\n" +
      "Ihre E-Mail-Adresse für GBS Campus wurde von der Schule auf {{neueAdresse}} geändert. " +
      "Ab sofort läuft Ihr Zugang über diese Adresse.\n\n" +
      "Wenn Sie das nicht angefragt haben, melden Sie sich bitte umgehend bei der Schulleitung.\n\n" +
      SCHULE,
    platzhalter: [
      VORNAME,
      { name: "neueAdresse", beschreibung: "Die neue Adresse", beispiel: "miriam.neu@example.org", pflicht: true },
    ],
  },

  // --- Persönliche Daten -----------------------------------------------------
  {
    code: MAIL_VORLAGE.DATENAENDERUNG_VERWALTUNG,
    vorgang: "DATEN",
    bezeichnung: "Daten geändert (an die Schule)",
    anlass: "Wenn jemand unter „Meine Daten“ etwas ändert.",
    empfaenger: { art: "ROLLEN", standard: [ROLLE.VERWALTUNG] },
    kopieMoeglich: true,
    antwortMoeglich: false,
    wennAus: "Geänderte Daten sehen Sie dann nur noch in der Akte und im Protokoll.",
    betreff: "Stammdaten geändert",
    text:
      "{{name}} hat die eigenen Daten geändert.\n\n" +
      "Geändert wurde: {{felder}}\n\n" +
      "In GBS Campus ansehen: {{link}}",
    platzhalter: [
      { name: "name", beschreibung: "Vor- und Nachname der Person", beispiel: "Miriam Muster", pflicht: true },
      { name: "felder", beschreibung: "Welche Angaben geändert wurden", beispiel: "Straße, Telefon", pflicht: true },
      { name: "link", beschreibung: "Link zur Teilnehmerliste in GBS Campus", beispiel: "/verwaltung/teilnehmer" },
    ],
  },
  {
    // Die Änderung wirkt sofort (Honorar, künftiger Beitragseinzug): Wer eine
    // Sitzung übernommen hat, könnte sonst unbemerkt Zahlungen umleiten. Nie die
    // IBAN selbst im Text. Jedes (erste oder neue) Passwort beendet fremde
    // Sitzungen — deshalb der Rat an alle, nicht nur an Personen mit Passwort.
    code: MAIL_VORLAGE.BANKVERBINDUNG_GEAENDERT,
    vorgang: "DATEN",
    bezeichnung: "Bankverbindung geändert",
    anlass: "Wenn unter „Meine Daten“ IBAN oder Kontoinhaber geändert wurden.",
    empfaenger: { art: "PERSON", wer: "den Kontoinhaber" },
    kopieMoeglich: false,
    antwortMoeglich: false,
    immerAn: SICHERHEIT,
    betreff: "Ihre Bankverbindung bei GBS Campus wurde geändert",
    text:
      "Hallo {{vorname}},\n\n" +
      "in Ihrem Konto bei GBS Campus wurde soeben geändert: {{felder}}. " +
      "Die neue Bankverbindung steht aus Sicherheitsgründen nicht in dieser Nachricht.\n\n" +
      "Waren Sie das nicht, melden Sie sich umgehend bei der Schulleitung und setzen Sie unter „Meine Daten“ ein (neues) " +
      "Passwort, damit fremde Sitzungen enden.\n\n" +
      SCHULE,
    platzhalter: [
      VORNAME,
      { name: "felder", beschreibung: "Welche Angaben geändert wurden", beispiel: "IBAN, Kontoinhaber", pflicht: true },
    ],
  },
  {
    code: MAIL_VORLAGE.AUSKUNFT_BEREIT,
    vorgang: "DATEN",
    bezeichnung: "Datenauskunft steht bereit",
    anlass: "Wenn die Schule für eine Person eine Auskunft nach Art. 15 DSGVO erstellt.",
    empfaenger: { art: "PERSON", wer: "die Person, deren Daten es sind" },
    kopieMoeglich: false,
    antwortMoeglich: false,
    immerAn: LINK_MAIL,
    betreff: "Ihre Datenauskunft der Gemeindebibelschule steht bereit",
    text:
      "Hallo {{vorname}},\n\n" +
      "auf Anforderung wurde eine Auskunft über die zu Ihnen gespeicherten Daten nach Art. 15 DSGVO " +
      "erstellt. Über den folgenden persönlichen Link können Sie die Auskunft als PDF herunterladen:\n\n" +
      "{{link}}\n\n" +
      "Der Link gilt {{gueltigkeit}} und führt zu Ihren persönlichen Daten. Bitte geben Sie ihn nicht weiter.\n\n" +
      "Haben Sie keine Auskunft angefordert, können Sie diese Nachricht ignorieren — ohne den Link wird nichts angezeigt.\n\n" +
      SCHULE,
    platzhalter: [
      VORNAME,
      { name: "link", beschreibung: "Persönlicher Link zum Herunterladen", beispiel: "/auskunft/token#token=beispiel", pflicht: true },
      { name: "gueltigkeit", beschreibung: "Wie lange der Link gilt", beispiel: "7 Tage" },
    ],
  },
  // --- Unterricht ------------------------------------------------------------
  {
    code: MAIL_VORLAGE.DOZENT_FAELLT_AUS,
    vorgang: "UNTERRICHT",
    bezeichnung: "Ein Dozent fällt aus",
    anlass: "Sofort, wenn ein Dozent unter „Meine Abende“ auf „Ich falle aus“ tippt.",
    empfaenger: { art: "ROLLEN", standard: ROLLEN_SCHULE },
    kopieMoeglich: true,
    antwortMoeglich: false,
    wennAus: "Die Meldung steht dann nur noch unter „Heute“. Fällt ein Dozent kurzfristig aus, kann sie dort zu spät auffallen.",
    betreff: "Ein Dozent fällt aus: {{abend}}",
    text:
      "{{dozent}} fällt am {{abend}} aus.\n\n" +
      "Betroffen:\n{{einheiten}}\n\n" +
      "Bitte entscheiden Sie, ob der Abend ausfällt, verlegt wird oder jemand anders unterrichtet. " +
      "Die Teilnehmer wissen noch nichts davon:\n\n" +
      "{{link}}\n\n" +
      "Einen Grund fragt das Portal nicht ab.",
    platzhalter: [
      { name: "abend", beschreibung: "Wochentag und Datum", beispiel: "Dienstag, 06.10.2026", imBetreff: true },
      { name: "dozent", beschreibung: "Name des Dozenten", beispiel: "Daniel Lehrreich", pflicht: true },
      {
        name: "einheiten",
        beschreibung: "Uhrzeit, Fach und Kurs der betroffenen Einheiten",
        beispiel: "18:30 Uhr · Bibelkunde Altes Testament",
      },
      { name: "link", beschreibung: "Adresse des Abends im Portal", beispiel: "/verwaltung/stundenplan" },
    ],
  },
  // --- Honorar und Fahrtkosten -------------------------------------------------
  {
    code: MAIL_VORLAGE.HONORAR_BEANTRAGT,
    vorgang: "HONORAR",
    bezeichnung: "Antrag wartet auf Genehmigung",
    anlass: "Sofort, wenn ein Dozent Honorar oder Fahrtkosten beantragt oder einen zurückgegebenen Antrag neu einreicht.",
    empfaenger: { art: "ROLLEN", standard: [ROLLE.SCHULLEITER] },
    kopieMoeglich: true,
    antwortMoeglich: false,
    wennAus: "Der Antrag steht dann nur noch unter „Heute“ und bei den Abrechnungen.",
    betreff: "Ein Honorar-Antrag wartet auf Ihre Genehmigung",
    text:
      "{{dozent}} hat einen Antrag eingereicht.\n\n" +
      "Semester: {{semester}}\n" +
      "Honorar: {{honorar}}\n" +
      "Fahrtkosten: {{fahrtkosten}}\n" +
      "Gesamt: {{gesamt}}\n\n" +
      "Hier prüfen und genehmigen Sie ihn oder geben ihn mit einer Begründung zurück:\n\n" +
      "{{link}}",
    platzhalter: [
      { name: "dozent", beschreibung: "Name des Dozenten", beispiel: "Daniel Lehrreich" },
      { name: "semester", beschreibung: "Das Semester", beispiel: "Herbstsemester 2026", imBetreff: true },
      { name: "honorar", beschreibung: "Honorar mit Anzahl der Abende", beispiel: "240 € (4 Abende)" },
      { name: "fahrtkosten", beschreibung: "Fahrtkosten mit Anzahl der Fahrten", beispiel: "28,80 € (4 Fahrten)" },
      { name: "gesamt", beschreibung: "Der beantragte Betrag", beispiel: "268,80 €" },
      { name: "link", beschreibung: "Adresse des Antrags im Portal", beispiel: "/verwaltung/honorar/abrechnungen" },
    ],
  },
  {
    code: MAIL_VORLAGE.HONORAR_ZURUECKGEGEBEN,
    vorgang: "HONORAR",
    bezeichnung: "Antrag zurückgegeben",
    anlass: "Wenn die Schulleitung einen Antrag mit einer Begründung zurückgibt.",
    empfaenger: { art: "PERSON", wer: "die Person, die den Antrag gestellt hat" },
    kopieMoeglich: false,
    antwortMoeglich: true,
    wennAus: "Der Dozent sieht dann nur unter „Mein Honorar“, dass er noch einmal dran ist.",
    betreff: "Ihr Honorar-Antrag braucht noch eine Korrektur",
    text:
      "Hallo {{vorname}},\n\n" +
      "die Schulleitung hat Ihnen den Antrag für {{semester}} über {{gesamt}} zurückgegeben:\n\n" +
      "{{grund}}\n\n" +
      "Bitte ändern Sie ihn und reichen Sie ihn neu ein. Ihre Angaben und Belege sind noch da:\n\n" +
      "{{link}}\n\n" +
      SCHULE,
    platzhalter: [
      VORNAME,
      { name: "semester", beschreibung: "Das Semester", beispiel: "Herbstsemester 2026", imBetreff: true },
      { name: "gesamt", beschreibung: "Der beantragte Betrag", beispiel: "268,80 €" },
      {
        name: "grund",
        beschreibung: "Die Begründung der Schulleitung",
        beispiel: "Am 13.10. fehlt die Rückfahrt auf dem Fahrschein.",
        pflicht: true,
      },
      { name: "link", beschreibung: "Adresse des Antrags im Portal", beispiel: "/dozent/honorar" },
    ],
  },
  {
    code: MAIL_VORLAGE.HONORAR_GENEHMIGT,
    vorgang: "HONORAR",
    bezeichnung: "Antrag genehmigt",
    anlass: "Sobald die Schulleitung einen Antrag genehmigt.",
    empfaenger: { art: "PERSON", wer: "den Dozenten" },
    kopieMoeglich: false,
    antwortMoeglich: true,
    wennAus: "Der Dozent sieht die Genehmigung dann nur unter „Mein Honorar“.",
    betreff: "Ihr Honorar ist genehmigt",
    text:
      "Hallo {{vorname}},\n\n" +
      "Ihre Abrechnung für {{semester}} über {{gesamt}} ist genehmigt und geht zur Auszahlung an die Finanzbuchhaltung.\n\n" +
      "Beleg-Nummer: {{belegNr}}\n" +
      "Den Beleg und den Stand der Auszahlung finden Sie hier:\n\n" +
      "{{link}}\n\n" +
      "Vielen Dank für Ihren Einsatz!\n\n" +
      SCHULE,
    platzhalter: [
      VORNAME,
      { name: "semester", beschreibung: "Das Semester", beispiel: "Herbstsemester 2026", imBetreff: true },
      { name: "gesamt", beschreibung: "Der genehmigte Betrag", beispiel: "268,80 €" },
      { name: "belegNr", beschreibung: "Nummer des Zahlungsbelegs", beispiel: "HONA-2026-12-24-1A2B3C4D", imBetreff: true },
      { name: "link", beschreibung: "Adresse der Seite „Mein Honorar“", beispiel: "/dozent/honorar" },
    ],
  },
  {
    code: MAIL_VORLAGE.HONORAR_FIBU,
    vorgang: "HONORAR",
    bezeichnung: "Zahlungsanweisung an die Finanzbuchhaltung",
    anlass: "Sofort nach der Genehmigung, mit dem Zahlungsbeleg (PDF) und allen Belegen als Anlagen.",
    empfaenger: { art: "PERSON", wer: "das Postfach der Finanzbuchhaltung (Einstellungen → E-Mail-Versand)" },
    kopieMoeglich: false,
    kopieGrund: "weil im angehängten Beleg die IBAN steht",
    antwortMoeglich: true,
    immerAn: "Ohne diese Mail erfährt die Finanzbuchhaltung nicht, was sie auszahlen soll. Sie geht deshalb immer raus.",
    betreff: "Honorar-Abrechnung {{belegNr}} zur Zahlung",
    text:
      "Guten Tag,\n\n" +
      "die Schulleitung hat diese Abrechnung genehmigt. Bitte überweisen Sie {{gesamt}}.\n\n" +
      "Dozent: {{dozent}}\n" +
      "Semester: {{semester}}\n" +
      "Honorar: {{honorar}}\n" +
      "Fahrtkosten: {{fahrtkosten}}\n" +
      "Gesamt: {{gesamt}}\n" +
      "Beleg-Nummer: {{belegNr}}\n" +
      "Genehmigt: {{genehmigung}}\n\n" +
      "Unterricht:\n{{abende}}\n\n" +
      "Fahrten:\n{{fahrten}}\n\n" +
      "Bemerkung des Antragstellers:\n{{bemerkung}}\n\n" +
      "Anlagen:\n{{anlagen}}\n\n" +
      "Kontoinhaber und IBAN stehen nur im angehängten Zahlungsbeleg.\n\n" +
      SCHULE,
    platzhalter: [
      { name: "belegNr", beschreibung: "Nummer des Zahlungsbelegs", beispiel: "HONA-2026-12-24-1A2B3C4D", pflicht: true, imBetreff: true },
      { name: "dozent", beschreibung: "Name des Dozenten", beispiel: "Daniel Lehrreich", pflicht: true },
      { name: "semester", beschreibung: "Das Semester", beispiel: "Herbstsemester 2026", imBetreff: true },
      { name: "honorar", beschreibung: "Honorar mit Anzahl der Abende", beispiel: "120 € (2 Abende)" },
      { name: "fahrtkosten", beschreibung: "Fahrtkosten mit Anzahl der Fahrten", beispiel: "31,80 € (2 Fahrten)" },
      { name: "gesamt", beschreibung: "Der Betrag, der zu überweisen ist", beispiel: "151,80 €", pflicht: true },
      { name: "genehmigung", beschreibung: "Wer wann genehmigt hat", beispiel: "Lena Leitung, 24.12.2026, 10:15 Uhr" },
      {
        name: "abende",
        beschreibung: "Jeder Abend mit Fach und Betrag",
        beispiel: "06.10.2026 · Bibelkunde Altes Testament · 60 €\n13.10.2026 · Bibelkunde Altes Testament · 60 €",
      },
      {
        name: "fahrten",
        beschreibung: "Jede Fahrt mit Verkehrsmittel, Rechnung und Betrag",
        beispiel: "06.10.2026 · Auto · 24 km × 0,30 € · 7,20 €\n13.10.2026 · Zug · laut Beleg · 24,60 €",
      },
      { name: "bemerkung", beschreibung: "Was der Dozent dazugeschrieben hat", beispiel: "–" },
      {
        name: "anlagen",
        beschreibung: "Die angehängten Dateien",
        beispiel: "HONA-2026-12-24-1A2B3C4D.pdf\nHONA-2026-12-24-1A2B3C4D-Anlage-1.jpg",
      },
    ],
  },
];

const NACH_CODE = new Map<string, MailDefinition>(MAIL_KATALOG.map((m) => [m.code, m]));

export function mailDefinition(code: string): MailDefinition | null {
  return NACH_CODE.get(code) ?? null;
}

/** Wie die Rollen im Alltag heißen — für die Auswahl der Empfänger. */
export const ROLLEN_NAME: Partial<Record<RolleCode, string>> = {
  [ROLLE.SCHULLEITER]: "Schulleitung",
  [ROLLE.VERWALTUNG]: "Verwaltung",
};

/** Die Rollen, die sich für Mails an die Schule auswählen lassen. */
export const WAEHLBARE_ROLLEN: readonly RolleCode[] = [ROLLE.SCHULLEITER, ROLLE.VERWALTUNG];

// ---------------------------------------------------------------------------
// Anpassungen
// ---------------------------------------------------------------------------

/** Was die Schule zu einer Mail gespeichert hat. `null` heißt überall: wie im Standard. */
export type MailAnpassung = {
  betreff: string | null;
  text: string | null;
  aktiv: boolean;
  /** Leer: die Rollen aus dem Katalog. */
  rollen: string[];
  /** Mails an die Schule: zusätzliche Empfänger. Personenmails: Kopie an diese Adressen. */
  kopienAn: string[];
  antwortAn: string | null;
};

export type WirksameVorlage = {
  betreff: string;
  text: string;
  aktiv: boolean;
  /** Nur bei Mails an die Schule gefüllt. */
  rollen: RolleCode[];
  kopienAn: string[];
  antwortAn: string | null;
  /** Betreff oder Text weichen vom Standard ab. */
  textAngepasst: boolean;
  /** Empfänger, Kopien oder Antwortadresse weichen vom Standard ab. */
  empfaengerAngepasst: boolean;
  /**
   * Die gespeicherte Anpassung verstößt gegen die Regeln (etwa weil ein Update
   * einen Platzhalter zur Pflicht gemacht hat). Verschickt wird dann der
   * Standard — eine Mail ohne Link wäre schlimmer als eine im alten Wortlaut.
   */
  anpassungUngueltig: boolean;
};

/**
 * Was gilt: der Standard, überlagert von der Anpassung. Hält sich die
 * Anpassung nicht an die Regeln, zählt nur der Standard.
 */
export function wirksameVorlage(def: MailDefinition, anpassung: MailAnpassung | null): WirksameVorlage {
  const betreff = anpassung?.betreff ?? def.betreff;
  const text = anpassung?.text ?? def.text;
  const ungueltig = Object.keys(pruefeMailText(def, betreff, text)).length > 0;

  const standardRollen = def.empfaenger.art === "ROLLEN" ? [...def.empfaenger.standard] : [];
  const gewaehlt = WAEHLBARE_ROLLEN.filter((r) => anpassung?.rollen.includes(r));
  const rollen = def.empfaenger.art === "ROLLEN" && gewaehlt.length > 0 ? gewaehlt : standardRollen;
  const kopienAn = def.kopieMoeglich ? (anpassung?.kopienAn ?? []) : [];
  const antwortAn = def.antwortMoeglich ? (anpassung?.antwortAn ?? null) : null;

  return {
    betreff: ungueltig ? def.betreff : betreff,
    text: ungueltig ? def.text : text,
    aktiv: def.immerAn ? true : (anpassung?.aktiv ?? true),
    rollen,
    kopienAn,
    antwortAn,
    textAngepasst: !ungueltig && (betreff !== def.betreff || text !== def.text),
    empfaengerAngepasst: !gleicheMenge(rollen, standardRollen) || kopienAn.length > 0 || antwortAn !== null,
    anpassungUngueltig: ungueltig,
  };
}

function gleicheMenge(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((x) => b.includes(x));
}

/** „An Schulleitung und Verwaltung“, „An die aufgenommene Person“ — für Liste und Editor. */
export function empfaengerText(def: MailDefinition, vorlage: Pick<WirksameVorlage, "rollen" | "kopienAn">): string {
  const weitere = vorlage.kopienAn.length;
  if (def.empfaenger.art === "PERSON") {
    return `An ${def.empfaenger.wer}${weitere > 0 ? `, Kopie an ${weitere === 1 ? "eine Adresse" : `${weitere} Adressen`}` : ""}`;
  }
  const rollen = vorlage.rollen.map((r) => ROLLEN_NAME[r] ?? r).join(" und ");
  return `An ${rollen}${weitere > 0 ? ` und ${weitere === 1 ? "eine weitere Adresse" : `${weitere} weitere Adressen`}` : ""}`;
}

// ---------------------------------------------------------------------------
// Prüfen und Normalisieren
// ---------------------------------------------------------------------------

export const BETREFF_MAX = 150;
export const TEXT_MAX = 5000;
export const KOPIEN_MAX = 5;

const PLATZHALTER = /\{\{(\w+)\}\}/g;

/** Setzt die Werte ein. Ein Durchgang: Was in den Werten steht, wird nicht noch einmal ersetzt. */
export function fuelleVorlage(text: string, werte: Record<string, string>): string {
  return text.replace(PLATZHALTER, (treffer, schluessel: string) => werte[schluessel] ?? treffer);
}

/** Zeilenenden vereinheitlichen, Leerraum am Rand und in `{{ vorname }}` entfernen. */
export function normalisiereText(text: string): string {
  return text
    .replace(/\r\n?/g, "\n")
    .replace(/\{\{\s*(\w+)\s*\}\}/g, "{{$1}}")
    .replace(/[ \t]+$/gm, "")
    .trim();
}

function platzhalterIn(text: string): string[] {
  return [...new Set([...text.matchAll(PLATZHALTER)].map((m) => m[1]))];
}

const inKlammern = (name: string) => `{{${name}}}`;

export type TextFehler = { betreff?: string; text?: string };

/**
 * Prüft Betreff und Text gegen die Regeln im Kopf dieser Datei. Leeres Ergebnis
 * heißt: in Ordnung. Erwartet normalisierten Text (`normalisiereText`).
 */
export function pruefeMailText(def: MailDefinition, betreff: string, text: string): TextFehler {
  const fehler: TextFehler = {};
  const f = betreffFehler(def, betreff);
  if (f) fehler.betreff = f;
  const t = textFehler(def, text);
  if (t) fehler.text = t;
  return fehler;
}

function klammerFehler(wert: string): string | null {
  return /[{}]/.test(wert.replace(PLATZHALTER, ""))
    ? "Hier steht eine geschweifte Klammer, die zu keinem Platzhalter gehört. Platzhalter sehen so aus: {{vorname}}."
    : null;
}

function unbekannteFehler(def: MailDefinition, wert: string): string | null {
  const bekannt = def.platzhalter.map((p) => p.name);
  const unbekannt = platzhalterIn(wert).filter((name) => !bekannt.includes(name));
  if (unbekannt.length === 0) return null;
  return (
    `${unbekannt.map(inKlammern).join(", ")} gibt es in dieser Mail nicht und stünde wörtlich darin. ` +
    `Möglich ${bekannt.length === 1 ? "ist" : "sind"}: ${bekannt.map(inKlammern).join(", ")}.`
  );
}

function betreffFehler(def: MailDefinition, betreff: string): string | null {
  if (!betreff.trim()) return "Bitte einen Betreff eingeben.";
  // Ein Zeilenumbruch im Betreff könnte weitere Kopfzeilen in die Mail schmuggeln.
  if (/[\r\n]/.test(betreff)) return "Der Betreff darf nur eine Zeile haben.";
  if (betreff.length > BETREFF_MAX) return `Bitte auf ${BETREFF_MAX} Zeichen kürzen (jetzt ${betreff.length}).`;
  const klammer = klammerFehler(betreff) ?? unbekannteFehler(def, betreff);
  if (klammer) return klammer;
  const verboten = platzhalterIn(betreff).filter((name) => !def.platzhalter.find((p) => p.name === name)?.imBetreff);
  if (verboten.length > 0) {
    return (
      `${verboten.map(inKlammern).join(", ")} ist im Betreff nicht möglich: Der Betreff steht im Versandprotokoll ` +
      "und auf dem Sperrbildschirm. Im Text geht es."
    );
  }
  return null;
}

function textFehler(def: MailDefinition, text: string): string | null {
  if (!text.trim()) return "Bitte einen Text eingeben.";
  if (text.length > TEXT_MAX) return `Bitte auf ${TEXT_MAX} Zeichen kürzen (jetzt ${text.length}).`;
  const klammer = klammerFehler(text) ?? unbekannteFehler(def, text);
  if (klammer) return klammer;
  const vorhanden = platzhalterIn(text);
  const fehlend = def.platzhalter.filter((p) => p.pflicht && !vorhanden.includes(p.name));
  if (fehlend.length > 0) {
    return (
      `Im Text fehlt ${fehlend.map((p) => `${inKlammern(p.name)} (${p.beschreibung})`).join(" und ")}. ` +
      "Ohne diese Angabe erfüllt die Mail ihren Zweck nicht."
    );
  }
  return null;
}

/** Adressen aus einem Eingabefeld: getrennt durch Komma, Semikolon, Leerzeichen oder Zeilenumbruch. */
export function adressenAusText(text: string): string[] {
  return text.split(/[\s,;]+/).filter(Boolean);
}

export type AnpassungsEingabe = {
  betreff: string;
  text: string;
  aktiv: boolean;
  rollen: string[];
  kopienAn: string[];
  antwortAn: string;
};

export type AnpassungsFehler = Partial<Record<keyof AnpassungsEingabe, string>>;

export type AnpassungsPruefung = { ok: true; anpassung: MailAnpassung } | { ok: false; fehler: AnpassungsFehler };

/**
 * Prüft eine Eingabe und macht daraus, was gespeichert wird: Alles, was dem
 * Standard entspricht, wird `null` bzw. leer. So wirkt eine spätere
 * Verbesserung des Standardtextes überall, wo niemand etwas geändert hat.
 */
export function pruefeAnpassung(def: MailDefinition, eingabe: AnpassungsEingabe): AnpassungsPruefung {
  const betreff = normalisiereText(eingabe.betreff);
  const text = normalisiereText(eingabe.text);
  const fehler: AnpassungsFehler = { ...pruefeMailText(def, betreff, text) };

  if (!eingabe.aktiv && def.immerAn) fehler.aktiv = def.immerAn;

  const rollen: RolleCode[] = [];
  if (def.empfaenger.art === "ROLLEN") {
    rollen.push(...WAEHLBARE_ROLLEN.filter((r) => eingabe.rollen.includes(r)));
    // Auch mit zusätzlichen Adressen bleibt eine Rolle Pflicht: Eine fest
    // eingetragene Adresse überlebt den Weggang ihres Inhabers unbemerkt.
    if (rollen.length === 0) fehler.rollen = "Bitte mindestens eine Gruppe auswählen — sonst bekommt niemand diese Mail.";
  }

  const kopienAn: string[] = [];
  if (eingabe.kopienAn.length > 0) {
    if (!def.kopieMoeglich) {
      fehler.kopienAn = "Diese Mail ist persönlich. Eine Kopie ist nicht möglich.";
    } else {
      for (const roh of eingabe.kopienAn) {
        const adresse = pruefeEmailAdresse(roh);
        if (!adresse.ok) fehler.kopienAn ??= `„${roh}“: ${adresse.meldung}`;
        else if (!kopienAn.includes(adresse.email)) kopienAn.push(adresse.email);
      }
      if (kopienAn.length > KOPIEN_MAX) fehler.kopienAn = `Bitte höchstens ${KOPIEN_MAX} Adressen angeben.`;
    }
  }

  let antwortAn: string | null = null;
  if (eingabe.antwortAn.trim()) {
    if (!def.antwortMoeglich) {
      fehler.antwortAn = "Für diese Mail lässt sich keine eigene Antwortadresse einstellen.";
    } else {
      const adresse = pruefeEmailAdresse(eingabe.antwortAn);
      if (adresse.ok) antwortAn = adresse.email;
      else fehler.antwortAn = adresse.meldung;
    }
  }

  if (Object.keys(fehler).length > 0) return { ok: false, fehler };

  const standardRollen = def.empfaenger.art === "ROLLEN" ? def.empfaenger.standard : [];
  return {
    ok: true,
    anpassung: {
      betreff: betreff === def.betreff ? null : betreff,
      text: text === def.text ? null : text,
      aktiv: eingabe.aktiv,
      rollen: gleicheMenge(rollen, standardRollen) ? [] : rollen,
      kopienAn,
      antwortAn,
    },
  };
}

/** Steht in der Anpassung überhaupt etwas? Sonst braucht es keine Zeile in der Datenbank. */
export function istStandard(a: MailAnpassung): boolean {
  return a.betreff === null && a.text === null && a.aktiv && a.rollen.length === 0 && a.kopienAn.length === 0 && a.antwortAn === null;
}

// ---------------------------------------------------------------------------
// Vorschau und Testmail
// ---------------------------------------------------------------------------

/** Zerlegt einen Vorlagentext in festen Text und Platzhalter — die Vorschau hebt die eingesetzten Werte hervor. */
export function zerlegeVorlage(text: string): ({ art: "text"; text: string } | { art: "platzhalter"; name: string })[] {
  return text
    .split(/(\{\{\w+\}\})/)
    .filter(Boolean)
    .map((teil) =>
      /^\{\{\w+\}\}$/.test(teil) ? { art: "platzhalter", name: teil.slice(2, -2) } : { art: "text", text: teil },
    );
}

/** Beispielwerte für Vorschau und Testmail. `basisUrl` ist die Adresse des Portals. */
export function beispielWerte(def: MailDefinition, basisUrl: string): Record<string, string> {
  return Object.fromEntries(
    def.platzhalter.map((p) => [p.name, p.beispiel.startsWith("/") ? `${basisUrl}${p.beispiel}` : p.beispiel]),
  );
}

export const TEST_PRAEFIX = "[TEST] ";

/** Betreff und Text der Testmail: der aktuelle Stand im Editor mit Beispieldaten. */
export function testmailInhalt(
  def: MailDefinition,
  betreff: string,
  text: string,
  basisUrl: string,
): { betreff: string; text: string } {
  const werte = beispielWerte(def, basisUrl);
  return {
    betreff: TEST_PRAEFIX + fuelleVorlage(betreff, werte),
    text:
      `Testmail „${def.bezeichnung}“ — Namen, Daten und Links sind Beispiele.\n` +
      "------------------------------------------------------------\n\n" +
      fuelleVorlage(text, werte),
  };
}

/** Die Kopie einer Personenmail sagt in der ersten Zeile, an wen das Original ging. */
export function kopieText(an: string, text: string): string {
  return `Kopie — diese Nachricht ging an ${an}.\n------------------------------------------------------------\n\n${text}`;
}
