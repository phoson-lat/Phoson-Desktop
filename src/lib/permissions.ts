/**
 * Modos de permisos — fuente única del selector del composer.
 *
 * Refleja el ciclo que expone el engine (Shift+Tab en el TUI,
 * `phoson_cli.fullscreen.state_cycles.cycle_permission_mode`):
 *
 * - `ask`  — la política durable confirma las herramientas sensibles
 *   (`bash` queda explícitamente en `ask`; SSH/MCP siguen sus hints).
 * - `auto` — la política durable pone el comodín global `"*": "allow"`, así
 *   que las herramientas anotadas también corren libres (las reglas por
 *   herramienta siguen ganando).
 * - `yolo` — bandera **de sesión** encima de lo anterior: nada pide
 *   confirmación (las reglas deny siguen bloqueando); no se escribe a disco.
 *
 * Las etiquetas viven en el catálogo (`system:permission.<modo>`); la unión
 * de modos con etiqueta se deriva del propio JSON `es`, así que una clave que
 * falte rompe `tsc`.
 */

import i18n from "@/lib/i18n";
import system from "@/locales/es/system.json";

export const PERMISSION_MODES = ["ask", "auto", "yolo"] as const;

export type PermissionModeValue = (typeof PERMISSION_MODES)[number];

/**
 * Modos con etiqueta en el catálogo (`permission.ask`, `permission.auto`…):
 * la intersección entre los ids del engine y las claves del JSON.
 */
type ModeLabelKey = Extract<keyof typeof system.permission, PermissionModeValue>;

/** `true` si el modo tiene etiqueta en el catálogo; si no, se pinta el id. */
const isModeLabelKey = (value: string): value is ModeLabelKey =>
  (PERMISSION_MODES as readonly string[]).includes(value);

/**
 * Etiqueta corta del modo, en el idioma activo **en el momento de la llamada**
 * (mismo patrón que `effortLabel`). Un modo sin sesión todavía (sidecar viejo,
 * `undefined`) se muestra como `ask`: es el comportamiento seguro por defecto.
 */
export const permissionModeLabel = (value: string | null | undefined): string => {
  if (!value) return i18n.t("system:permission.ask");
  return isModeLabelKey(value) ? i18n.t(`system:permission.${value}`) : value;
};

/**
 * Color por modo: comunica cuánta confianza tiene el agente.
 * `ask` ámbar (vienen confirmaciones), `auto` verde (libre con reglas) y
 * `yolo` rojo (no pregunta nada).
 */
export const PERMISSION_COLORS: Record<PermissionModeValue, string> = {
  ask: "#f59e0b", // ámbar
  auto: "#22c55e", // verde
  yolo: "#ef4444", // rojo
};

export const permissionModeColor = (value: string | null | undefined): string => {
  if (value && isModeLabelKey(value)) return PERMISSION_COLORS[value];
  return PERMISSION_COLORS.ask;
};