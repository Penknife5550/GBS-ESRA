/**
 * GBS Campus — CREDO-Linie
 *
 * Links die Hälfte Hellgrau, rechts Gelb, Grün, Rot und Blau. Steht wie im
 * CREDO HR-Portal unter dem weißen Kopf. Die einzige Stelle, an der die
 * Markenfarben vorkommen — Zustände haben eigene Farben (globals.css).
 */
export function CredoLinie() {
  return (
    <div className="flex h-[3px] w-full" aria-hidden="true">
      <div className="flex-1 bg-credo-grau" />
      <div className="flex-[0.25] bg-credo-gelb" />
      <div className="flex-[0.25] bg-credo-gruen" />
      <div className="flex-[0.25] bg-credo-rot" />
      <div className="flex-[0.25] bg-credo-blau" />
    </div>
  );
}
