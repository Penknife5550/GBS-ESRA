"use client";

/** Kästchen, das auch „teilweise“ kann — für „alle in dieser Liste“ und für ganze Gruppen. */

import type { InputHTMLAttributes } from "react";
import type { Haken } from "@/lib/gruppen";

type Rest = Omit<InputHTMLAttributes<HTMLInputElement>, "type" | "checked" | "onChange" | "className">;

export function Haekchen({ stand, onWechsel, ...rest }: Rest & { stand: Haken; onWechsel: () => void }) {
  return (
    <input
      {...rest}
      type="checkbox"
      // `indeterminate` gibt es nur als Eigenschaft, nicht als Attribut.
      ref={(feld) => {
        if (feld) feld.indeterminate = stand === "teil";
      }}
      checked={stand === "alle"}
      onChange={onWechsel}
      className="h-5 w-5 shrink-0 accent-action disabled:opacity-50"
    />
  );
}
