import { NextRequest } from "next/server";
import { z } from "zod";
import { pruefeZugriff } from "@/lib/berechtigung";
import { erfolg, fehler, mitFehlerbehandlung } from "@/lib/api";
import { RECHT } from "@/lib/constants";
import { setzeThemaAlsDozent } from "@/lib/dozent-abend-io";

const schema = z.object({ thema: z.string().trim().max(200, "Das Thema ist zu lang (höchstens 200 Zeichen).").nullable() });

/** Der Dozent trägt das Thema eines eigenen Abends ein; die Teilnehmer sehen es sofort. */
export async function PUT(request: NextRequest, kontext: { params: Promise<{ id: string }> }) {
  const benutzer = await pruefeZugriff(RECHT.EIGENE_TERMINE_PFLEGEN);
  if (benutzer instanceof Response) return benutzer;

  const geprueft = schema.safeParse(await request.json().catch(() => null));
  if (!geprueft.success) return fehler(geprueft.error.issues[0]?.message ?? "Ungültige Anfrage.", 400);
  const { id } = await kontext.params;
  if (!z.string().uuid().safeParse(id).success) return fehler("Dieser Abend gehört nicht zu Ihrem Unterricht.", 404);

  return mitFehlerbehandlung("THEMA", "Das Thema konnte nicht gespeichert werden.", async () => {
    const ergebnis = await setzeThemaAlsDozent({
      dozentId: benutzer.id,
      terminId: id,
      thema: geprueft.data.thema || null,
      headers: request.headers,
    });
    if ("nein" in ergebnis) return fehler(ergebnis.nein.meldung, ergebnis.nein.status);
    return erfolg(ergebnis);
  });
}
