import { hatRecht, type AngemeldeteBenutzer } from "@/lib/berechtigung";
import { RECHT } from "@/lib/constants";
import { prisma } from "@/lib/db";
import type { ListenAuswahl } from "@/components/auswahl/listen-auswahl";

/** Was dieses Konto mit angekreuzten Personen tun darf — null, wenn nichts. */
export async function ladeListenAuswahl(benutzer: AngemeldeteBenutzer): Promise<ListenAuswahl | null> {
  const darfSenden = hatRecht(benutzer, RECHT.MAIL_VERTEILER_SENDEN);
  const darfZuordnen = hatRecht(benutzer, RECHT.PERSON_BEARBEITEN_ALLE);
  if (!darfSenden && !darfZuordnen) return null;
  const gruppen = darfZuordnen ? await prisma.gruppe.findMany({ orderBy: { name: "asc" }, select: { id: true, name: true } }) : [];
  return { darfSenden, darfZuordnen, gruppen };
}
