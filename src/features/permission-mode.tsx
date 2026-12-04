import { Check, ShieldAlert, ShieldCheck, ShieldQuestion } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";

import { phoson } from "@/bridge/client";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import {
  PERMISSION_MODES,
  permissionModeColor,
  permissionModeLabel,
  type PermissionModeValue,
} from "@/lib/permissions";

/** Icono por modo: escudo con duda (ask), revisado (auto) y tachado (yolo). */
const MODE_ICONS: Record<PermissionModeValue, typeof ShieldQuestion> = {
  ask: ShieldQuestion,
  auto: ShieldCheck,
  yolo: ShieldAlert,
};

interface PermissionModePickerProps {
  sessionId: string | null;
  className?: string;
}

/**
 * Modo de permisos de la sesión (ask / auto / yolo) como un escudo junto al
 * selector de razonamiento: el color comunica cuánta confianza tiene el
 * agente (ámbar → verde → rojo).
 *
 * Lee el modo efectivo de `config.get` y escribe con `permissions.setMode`:
 * `ask`/`auto` son la política durable (`~/.phoson/permissions.json`, el
 * mismo fichero que Shift+Tab y `/permissions` en el CLI) y `yolo` es una
 * bandera de la sesión viva. El cambio aplica en vivo, sin reiniciar nada.
 */
export function PermissionModePicker({ sessionId, className }: PermissionModePickerProps) {
  // El `t` del idioma activo: además de traducir, suscribe el componente a los
  // cambios de idioma (mismo patrón que `ReasoningEffortPicker`).
  const { t } = useTranslation("system");
  const [mode, setMode] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [ready, setReady] = useState(false);
  const [saving, setSaving] = useState(false);
  const requestId = useRef(0);
  const activeSession = useRef(sessionId);
  activeSession.current = sessionId;
  const pending = useRef(false);

  useEffect(() => {
    const id = ++requestId.current;
    setMode(null);
    setReady(false);
    pending.current = false;
    setSaving(false);
    if (!sessionId) return;
    phoson
      .getConfig(sessionId)
      .then((c) => {
        if (requestId.current === id && activeSession.current === sessionId) setMode(c.permissionMode ?? null);
      })
      .catch(() => {
        if (requestId.current === id) toast.error(t("permission.loadFailed"));
      })
      .finally(() => {
        if (requestId.current === id) setReady(true);
      });
    return () => {
      if (requestId.current === id) requestId.current++;
    };
  }, [sessionId, t]);

  const color = permissionModeColor(mode);
  // Modo desconocido (sidecar más nuevo que la UI) o sin sesión: el escudo
  // "pregunta" es la representación segura.
  const TriggerIcon = MODE_ICONS[(mode as PermissionModeValue) ?? "ask"] ?? ShieldQuestion;

  const apply = async (value: PermissionModeValue) => {
    if (!sessionId || pending.current) return;
    const targetSession = sessionId;
    const id = requestId.current;
    pending.current = true;
    setSaving(true);
    try {
      const res = await phoson.setPermissionMode(targetSession, value);
      if (requestId.current !== id || activeSession.current !== targetSession) return;
      if (res?.permissionMode) {
        setMode(res.permissionMode);
      } else {
        const config = await phoson.getConfig(targetSession);
        if (requestId.current === id && activeSession.current === targetSession) setMode(config.permissionMode ?? null);
      }
    } catch {
      if (requestId.current !== id || activeSession.current !== targetSession) return;
      toast.error(t("permission.changeFailed"));
      // La solicitud pudo llegar al motor aun si se perdió la respuesta.
      setMode(null);
      try {
        const config = await phoson.getConfig(targetSession);
        if (requestId.current === id && activeSession.current === targetSession) setMode(config.permissionMode ?? null);
      } catch {
        // Sin confirmación, el modo efectivo sigue siendo desconocido.
      }
    } finally {
      if (requestId.current === id) {
        pending.current = false;
        setSaving(false);
      }
    }
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          className={cn(
            "flex items-center gap-1.5 rounded-md px-2 py-1 text-xs text-muted-foreground transition-colors dashboard-hover hover:text-foreground",
            className,
          )}
          title={t("permission.tip")}
          disabled={!ready}
        >
          <TriggerIcon className="size-3.5 shrink-0" style={{ color }} />
          <span className="tabular-nums">{mode ? permissionModeLabel(mode) : t("permission.unknown")}</span>
        </button>
      </PopoverTrigger>

      <PopoverContent align="start" side="top" className="w-72 p-0">
        <div className="p-2">
          <div className="flex items-center justify-between px-2 pt-1 pb-2 text-xs">
            <span className="text-muted-foreground">{t("permission.title")}</span>
            <span style={{ color }}>{mode ? permissionModeLabel(mode) : t("permission.unknown")}</span>
          </div>

          <div className="flex flex-col gap-1">
            {PERMISSION_MODES.map((value) => {
              const Icon = MODE_ICONS[value];
              const modeColor = permissionModeColor(value);
              const active = mode === value;
              return (
                <button
                  key={value}
                  onClick={() => void apply(value)}
                  disabled={saving || !ready}
                  className={cn(
                    "flex items-start gap-2.5 rounded-lg px-2 py-2 text-left transition-colors dashboard-hover",
                    active && "bg-[var(--phoson-surface-2)]",
                  )}
                  style={active ? { boxShadow: `inset 0 0 0 1px ${modeColor}59` } : undefined}
                >
                  <Icon className="mt-0.5 size-4 shrink-0" style={{ color: modeColor }} />
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-1.5 text-xs">
                      <span className={cn(!active && "text-muted-foreground")}>{permissionModeLabel(value)}</span>
                      {value === "yolo" && (
                        <span className="rounded bg-[var(--phoson-surface-2)] px-1 py-px text-[0.6rem] text-muted-foreground">
                          {t("permission.yoloSession")}
                        </span>
                      )}
                      {active && <Check className="ml-auto size-3.5 shrink-0" style={{ color: modeColor }} />}
                    </span>
                    <span className="mt-0.5 block text-[0.68rem] leading-snug text-muted-foreground">
                      {t(`permission.${value}Hint`)}
                    </span>
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      </PopoverContent>
    </Popover>
  );
}