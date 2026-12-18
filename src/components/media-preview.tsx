import { ExternalLink, FileText, Loader2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";

import { isTauri, openPath } from "@/bridge/client";
import { ImagePreview } from "@/components/image-preview";
import { useMediaUrl } from "@/hooks/use-media-url";
import { basenameOf, kindOf } from "@/lib/files";
import { cn } from "@/lib/utils";

/** El visor del sistema solo entiende rutas locales absolutas (ver `native.rs`). */
const isSystemPath = (p: string): boolean => /^(?:[A-Za-z]:[\\/]|[\\/])/.test(p);

/** Fila de archivo que no se embebe: nombre + botón para abrirlo en el sistema. */
function FileRow({ path, error }: { path: string; error?: string | null }) {
  const { t } = useTranslation("system");
  return (
    <div className="my-1 flex items-center gap-2 py-1 text-xs text-muted-foreground">
      <FileText className="size-3.5 shrink-0" />
      <span className="truncate" title={path}>
        {basenameOf(path)}
      </span>
      {error && <span className="truncate opacity-70">· {error}</span>}
      {isTauri() && isSystemPath(path) && (
        <button
          onClick={() =>
            void openPath(path).catch((e) =>
              toast.error(t("images.openFailed"), {
                description: String(e).replace(/^Error:\s*/, ""),
              }),
            )
          }
          title={t("images.openInSystem")}
          aria-label={t("images.openInSystem")}
          className="grid size-5 shrink-0 place-items-center rounded-md transition-colors dashboard-hover hover:text-foreground"
        >
          <ExternalLink className="size-3" />
        </button>
      )}
    </div>
  );
}

/**
 * Previsualiza la media local que muestra el agente con `view_media`: imágenes
 * (visor de siempre), audio y vídeo embebidos, y PDF como archivo abrible.
 *
 * Todo pasa por el sidecar (`fs.readMedia`): la webview no puede abrir rutas del
 * sistema. Un archivo demasiado grande o no reproducible degrada a una fila con
 * el nombre y el botón de abrir, sin error en rojo.
 */
export function MediaPreview({ path, className }: { path: string; className?: string }) {
  const { t } = useTranslation("system");
  const kind = kindOf(basenameOf(path));
  const embeddable = kind === "audio" || kind === "video";
  const { url, error, loading } = useMediaUrl(embeddable ? path : null);

  if (kind === "image") return <ImagePreview path={path} className={className} />;
  if (!embeddable) return <FileRow path={path} />;

  if (loading) {
    return (
      <div className={cn("flex items-center gap-2 py-2 text-xs text-muted-foreground", className)}>
        <Loader2 className="size-3.5 animate-spin" /> {t("images.loading")}
      </div>
    );
  }
  if (error || !url) return <FileRow path={path} error={error} />;

  return (
    <figure className={cn("my-1 flex flex-col items-start gap-1", className)}>
      {kind === "audio" ? (
        <audio controls src={url} className="max-w-full" />
      ) : (
        <video
          controls
          src={url}
          className="max-h-80 w-auto max-w-full rounded-lg border border-[var(--dashboard-border)]"
        />
      )}
      <figcaption className="flex max-w-full items-center gap-1.5 text-[0.65rem] text-muted-foreground">
        <span className="truncate" title={path}>
          {basenameOf(path)}
        </span>
      </figcaption>
    </figure>
  );
}
