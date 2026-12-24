import { NextRequest } from "next/server";
import { z } from "zod";
import { pruefeZugriff } from "@/lib/berechtigung";
import { pruefeLink } from "@/lib/abend-aenderung";
import { setzeAufzeichnungAlsDozent } from "@/lib/abend-aenderung-io";
import { erfolg, fehler, mitFehlerbehandlung } from "@/lib/api";
import { RECHT } from "@/lib/constants";

const schema = z.object({ link: z.string().nullable() });

/** Der Dozent trägt den Link zur Aufzeichnung (Teams) an einem eigenen Abend ein oder entfernt ihn. */
export async function PUT(request: NextRequest, kontext: { params: Promise<{ id: string }> }) {
  const benutzer = await pruefeZugriff(RECHT.ANWESENHEIT_ERFASSEN_EIGENE);
  if (benutzer instanceof Response) return benutzer;

  const geprueft = schema.safeParse(await request.json().catch(() => null));
  if (!geprueft.success) return fehler("Ungültige Anfrage.", 400);
  const link = pruefeLink(geprueft.data.link);
  if ("fehler" in link) return fehler(link.fehler, 400);
  const { id } = await kontext.params;
  if (!z.string().uuid().safeParse(id).success) return fehler("Dieser Abend gehört nicht zu Ihrem Unterricht.", 404);

  return mitFehlerbehandlung("AUFZEICHNUNG", "Der Link konnte nicht gespeichert werden.", async () => {
    const ergebnis = await setzeAufzeichnungAlsDozent({
      dozentId: benutzer.id,
      terminId: id,
      link: link.wert,
      jetzt: new Date(),
      headers: request.headers,
    });
    if ("nein" in ergebnis) return fehler(ergebnis.nein.meldung, ergebnis.nein.status);
    return erfolg(ergebnis);
  });
}
