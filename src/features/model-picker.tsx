import { Check, ChevronDown, Loader2 } from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { ModelModalities } from "@/features/model-modalities";
import { toast } from "sonner";

import { phoson } from "@/bridge/client";
import type { ModelOption } from "@/bridge/protocol";
import { ProviderLogo } from "@/components/provider-logo";
import { HAS_PROVIDER_LOGO } from "@/components/provider-logos";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import { rememberModelLabels, useModelLabel } from "@/hooks/use-model-label";

interface ModelPickerProps {
  sessionId: string | null;
  current?: string;
  provider?: string;
  compact?: boolean;
}

const shortContext = (n?: number | null) =>
  n ? (n >= 1000 ? `${Math.round(n / 1000)}k` : String(n)) : null;

/** Selector de modelo: lista viva del proveedor activo (`models.list`). */
export function ModelPicker({ sessionId, current, provider, compact }: ModelPickerProps) {
  // El picker vive dentro de Ajustes y del composer: sus textos son de `settings`.
  const { t } = useTranslation("settings");
  const [open, setOpen] = useState(false);
  const [models, setModels] = useState<ModelOption[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open || !sessionId) return;
    // Se consulta al abrir (y al cambiar de proveedor) para no mostrar una lista
    // obsoleta; mientras llega, se mantiene la anterior en pantalla.
    let cancelled = false;
    setLoading(true);
    setError(null);
    phoson
      .listModels(sessionId)
      .then((r) => {
        if (cancelled) return;
        setModels(r.models ?? []);
        rememberModelLabels(r.models ?? []);
        if (r.error) setError(r.error);
      })
      .catch((e) => {
        if (!cancelled) setError(String(e));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, sessionId, provider]);

  // Nombre legible del catálogo (`label`), no el id; el id queda en el tooltip.
  const label = useModelLabel(current, sessionId, provider) ?? t("modelPicker.fallback");

  const select = (m: ModelOption) => {
    setOpen(false);
    if (!sessionId) return;
    // Con feedback: si el cambio falla, el picker no debe quedarse mostrando el
    // modelo anterior en silencio.
    phoson.setModel(sessionId, m.id, m.provider).catch((e) => {
      toast.error(t("modelPicker.changeFailed"), {
        description: String(e).replace(/^Error:\s*/, ""),
      });
    });
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          className="flex max-w-[16rem] items-center gap-1.5 rounded-md border border-transparent px-2 py-1 text-xs transition-colors hover:border-[var(--dashboard-border)]"
          title={current ? `${t("modelPicker.title")} · ${current}` : t("modelPicker.title")}
        >
          {provider && HAS_PROVIDER_LOGO(provider) ? (
            <ProviderLogo id={provider} size={14} className="text-muted-foreground" />
          ) : (
            <span className="size-1.5 shrink-0 rounded-full bg-violet" />
          )}
          <span className={cn("model-picker-label truncate text-foreground", compact && "max-w-[11rem]")}>
            {label}
          </span>
          <ChevronDown className="size-3 shrink-0 opacity-50" />
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80 p-0">
        <Command>
          <CommandInput placeholder={t("modelPicker.search")} />
          <CommandList>
            {loading ? (
              <div className="flex items-center gap-2 p-3 text-xs text-muted-foreground">
                <Loader2 className="size-3.5 animate-spin" /> {t("modelPicker.loading")}
              </div>
            ) : error ? (
              <div className="p-3 text-xs text-muted-foreground">
                {t("modelPicker.error", { error })}
              </div>
            ) : models.length === 0 ? (
              <CommandEmpty>{t("modelPicker.empty")}</CommandEmpty>
            ) : (
              <CommandGroup>
                {models.map((m) => {
                  const active = m.id === current && m.provider === provider;
                  const meta = [shortContext(m.context_length), m.pricing]
                    .filter(Boolean)
                    .join(" · ");
                  return (
                    <CommandItem
                      key={`${m.provider}/${m.id}`}
                      value={`${m.id} ${m.label} ${m.provider}`}
                      onSelect={() => select(m)}
                      className="flex items-center gap-2"
                    >
                      <Check
                        className={cn(
                          "size-3.5 shrink-0",
                          active ? "text-violet opacity-100" : "opacity-0",
                        )}
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                            <span className="truncate text-xs">{m.label || m.id}</span>
                            <ModelModalities modalities={m.modalities} />
                          </div>
                        <div className="truncate text-[0.65rem] text-muted-foreground">
                          {m.id}
                          {meta ? ` · ${meta}` : ""}
                        </div>
                      </div>
                    </CommandItem>
                  );
                })}
              </CommandGroup>
            )}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
