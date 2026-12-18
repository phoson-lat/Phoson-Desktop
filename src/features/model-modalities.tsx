/**
 * Modalidades de entrada que acepta un modelo (engine ≥ 0.71): la UI solo
 * muestra las que el catálogo declara — `text` se da por hecho y no se pinta.
 *
 * El engine trata un modelo sin datos como «desconocido» y le envía todo, así
 * que la ausencia de esta lista NO significa que el modelo no acepte media.
 */
import { FileText, Film, Image as ImageIcon, Volume2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { ComponentType } from "react";

import type { ModelOption } from "@/bridge/protocol";
import { cn } from "@/lib/utils";

type Modality = "image" | "audio" | "video" | "file";

const MODALITIES: { id: Modality; Icon: ComponentType<{ className?: string }> }[] = [
  { id: "image", Icon: ImageIcon },
  { id: "audio", Icon: Volume2 },
  { id: "video", Icon: Film },
  { id: "file", Icon: FileText },
];

export function ModelModalities({
  modalities,
  className,
}: {
  modalities?: ModelOption["modalities"];
  className?: string;
}) {
  const { t } = useTranslation("settings");
  const known = (modalities ?? []).filter((m): m is Modality =>
    MODALITIES.some((k) => k.id === m),
  );
  if (known.length === 0) return null;
  return (
    <span className={cn("inline-flex shrink-0 items-center gap-1", className)}>
      {MODALITIES.filter((m) => known.includes(m.id)).map(({ id, Icon }) => (
        <Icon key={id} className="size-3 text-muted-foreground" aria-label={t(`modalities.${id}`)} />
      ))}
    </span>
  );
}
