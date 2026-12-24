/** „Fällt aus“ und „verlegt“ in den nächsten zwei Wochen — ganz oben, vor allem anderen. */

import type { Aenderung } from "@/lib/abend-aenderung";
import { Hinweis } from "@/components/ui/hinweis";

export function Aenderungen({ liste, className = "" }: { liste: Aenderung[]; className?: string }) {
  if (liste.length === 0) return null;
  return (
    <div className={`grid gap-2 ${className}`}>
      {liste.map((a) => (
        <Hinweis key={a.schluessel} ton="wait" icon="kalender" titel={`${a.satz}.`}>
          {a.hinweis}
        </Hinweis>
      ))}
    </div>
  );
}
