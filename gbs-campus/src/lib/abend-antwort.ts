/** Gemeinsame Eingabeform der Routen rund um einen geänderten Abend. */

import { z } from "zod";

/** Welchen Stand eine E-Mail nennt — siehe `MitgeteilterStand` in `abend-aenderung.ts`. */
export const MitgeteilterStandSchema = z
  .array(z.object({ id: z.string().uuid(), beginn: z.string().datetime(), abgesagt: z.boolean() }))
  .min(1)
  .max(20);
