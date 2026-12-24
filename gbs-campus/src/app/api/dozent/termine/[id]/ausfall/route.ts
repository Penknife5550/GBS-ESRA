import { NextRequest } from "next/server";
import { z } from "zod";
import { pruefeZugriff } from "@/lib/berechtigung";
import { erfolg, fehler, mitFehlerbehandlung } from "@/lib/api";
import { RECHT } from "@/lib/constants";
import { meldeAusfallAlsDozent } from "@/lib/dozent-abend-io";

const schema = z.object({ faelltAus: z.boolean() });

/**
 * „Ich falle aus“ (oder doch nicht) für den ganzen Abend. Die Schule bekommt eine
 * E-Mail und entscheidet; für die Teilnehmer ändert sich noch nichts.
 */
export async function PUT(request: NextRequest, kontext: { params: Promise<{ id: string }> }) {
  const benutzer = await pruefeZugriff(RECHT.EIGENE_TERMINE_PFLEGEN);
  if (benutzer instanceof Response) return benutzer;

  const geprueft = schema.safeParse(await request.json().catch(() => null));
  if (!geprueft.success) return fehler("Ungültige Anfrage.", 400);
  const { id } = await kontext.params;
  if (!z.string().uuid().safeParse(id).success) return fehler("Dieser Abend gehört nicht zu Ihrem Unterricht.", 404);

  return mitFehlerbehandlung("AUSFALL", "Die Meldung konnte nicht gespeichert werden. Bitte rufen Sie in der Schule an.", async () => {
    const ergebnis = await meldeAusfallAlsDozent({
      dozentId: benutzer.id,
      dozentName: `${benutzer.vorname} ${benutzer.nachname}`,
      terminId: id,
      faelltAus: geprueft.data.faelltAus,
      jetzt: new Date(),
      headers: request.headers,
    });
    if ("nein" in ergebnis) return fehler(ergebnis.nein.meldung, ergebnis.nein.status);
    return erfolg(ergebnis);
  });
}
