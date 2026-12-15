/**
 * Puente de idioma para los componentes de beUI (`src/components/agents`).
 *
 * beUI trae su propio i18n (`LocaleProvider` + `useMessages`, un namespace por
 * componente y placeholders `{nombre}`), independiente de i18next. Aquí se le
 * pasa el catálogo de `src/locales/<idioma>/beui.json` según el idioma activo de
 * la app, así que cambiar de idioma en Ajustes también traduce estos componentes.
 */

import type { ReactNode } from "react";

import { LocaleProvider, type LocaleMessages } from "@/lib/beui-i18n";
import { useLocale } from "@/lib/i18n";
import en from "@/locales/en/beui.json";
import es from "@/locales/es/beui.json";

// Constantes de módulo: identidad estable (beUI lo pide para no rehacer `t`).
const CATALOGS: Record<string, LocaleMessages> = { en, es };

export function BeuiLocaleProvider({ children }: { children: ReactNode }) {
  const [locale] = useLocale();
  return (
    <LocaleProvider locale={locale} messages={CATALOGS[locale] ?? es}>
      {children}
    </LocaleProvider>
  );
}
