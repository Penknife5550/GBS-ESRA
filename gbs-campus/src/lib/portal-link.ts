/** Vollständige Adresse einer Portalseite, für Mails. */
export function portalLink(pfad: string): string {
  return `${process.env.APP_URL ?? ""}${pfad}`;
}
