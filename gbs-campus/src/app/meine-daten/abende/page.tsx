import { redirect } from "next/navigation";
import { verlegtText } from "@/lib/abend-aenderung";
import { hatRecht, ladeAngemeldeten } from "@/lib/berechtigung";
import { RECHT, type RechtCode } from "@/lib/constants";
import { berlinerTag, tagLang, uhrzeit } from "@/lib/datum";
import { bereichFuer } from "@/lib/navigation";
import { LeererZustand } from "@/components/ui/hinweis";
import { kurzThema } from "../abend-text";
import { AnwesenheitAbschnitt, type AbendTag } from "../anwesenheit-abschnitt";
import { ladeMeineSemester, naechsterTag, type MeinAbend } from "../daten";
import { HandySeite } from "../handy-seite";

export const metadata = { title: "Abende" };
export const dynamic = "force-dynamic";

/**
 * „Abende“ des Teilnehmers (Oberflächenplan 09/2026): je Semester die eigene
 * Quote als Ampel, darunter alle Abende nach Dienstagen — gehaltene mit Stand
 * und Selbstbestätigung, kommende mit „Ich kann nicht kommen“, abgesagte mit
 * „fällt aus“. Bestätigt wird über
 * `/api/meine-daten/anwesenheit` (Recht PERSON_BEARBEITEN_EIGENE); was die
 * Schule erfasst hat, steht nur zum Nachlesen da.
 */
export default async function AbendeSeite() {
  const benutzer = await ladeAngemeldeten();
  if (!benutzer || !hatRecht(benutzer, RECHT.PERSON_LESEN_EIGENE)) redirect("/anmelden");

  const jetzt = new Date();
  const semester = await ladeMeineSemester(benutzer.id, jetzt);
  const naechste = new Set(naechsterTag(semester).map((a) => a.id));
  const bereich = bereichFuer((recht: RechtCode) => hatRecht(benutzer, recht));
  if (bereich !== "teilnehmer" && semester.length === 0) redirect("/meine-daten/ich");

  const darfBearbeiten = hatRecht(benutzer, RECHT.PERSON_BEARBEITEN_EIGENE);

  return (
    <HandySeite ueber={semester.length === 1 ? semester[0].bezeichnung : undefined} titel="Abende">
      {semester.length === 0 ? (
        <LeererZustand icon="kalender" titel="Noch keine Abende">
          Sobald Sie einem Semester zugeordnet sind, stehen hier Ihre Unterrichtsabende.
        </LeererZustand>
      ) : (
        <AnwesenheitAbschnitt
          darfBearbeiten={darfBearbeiten}
          gruppen={semester.map((s) => ({
            semesterBezeichnung: s.bezeichnung,
            teilnahmeId: s.teilnahmeId,
            quote: s.quote,
            tage: nachTagen(s.abende, naechste),
          }))}
        />
      )}
    </HandySeite>
  );
}

/** Die Einheiten je Unterrichtstag (Berliner Kalender), fertig formatiert. */
function nachTagen(abende: MeinAbend[], naechste: ReadonlySet<string>): AbendTag[] {
  const tage = new Map<string, AbendTag>();
  for (const abend of abende) {
    const schluessel = berlinerTag(abend.beginn);
    const tag = tage.get(schluessel) ?? { schluessel, titel: tagLang(abend.beginn), einheiten: [], abmelden: null, onlineLink: null };
    tag.einheiten.push({
      id: abend.id,
      zeit: uhrzeit(abend.beginn),
      fach: abend.fach,
      thema: kurzThema(abend.thema),
      istVergangen: abend.istVergangen,
      status: abend.status,
      darfBestaetigen: abend.darfBestaetigen,
      faelltAus: abend.abgesagtAm !== null,
      aenderung: [
        abend.verlegtVon && !abend.abgesagtAm ? verlegtText(abend.verlegtVon, abend.beginn) : null,
        abend.aenderungHinweis,
      ]
        .filter(Boolean)
        .join(" · "),
      aufzeichnungLink: abend.istVergangen && !abend.abgesagtAm ? abend.aufzeichnungLink : null,
      abgemeldet: abend.abgemeldet,
    });
    if (!abend.istVergangen && !abend.abgesagtAm) tag.abmelden ??= { terminId: abend.id, abgemeldet: abend.abgemeldet };
    // Der Teams-Link steht nur beim nächsten Abend — sonst stünde zehnmal derselbe da.
    if (naechste.has(abend.id)) tag.onlineLink ??= abend.onlineLink;
    tage.set(schluessel, tag);
  }
  return [...tage.values()];
}
