import type { ReactNode } from "react";
import { AppRahmen } from "@/components/rahmen/app-rahmen";

/** Kopf mit Navigation und CREDO-Linie, siehe `components/rahmen/app-rahmen.tsx`. */
export default function Layout({ children }: { children: ReactNode }) {
  return <AppRahmen>{children}</AppRahmen>;
}
