import { FileText, Folder, Loader2 } from "lucide-react";
import { useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";

import type { FsMentionEntry } from "@/bridge/protocol";
import { cn } from "@/lib/utils";

const fmtSize = (n?: number | null): string => {
  if (n === undefined || n === null) return "";
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
};

interface FileMentionsMenuProps {
  items: FsMentionEntry[];
  index: number;
  loading: boolean;
  onPick: (entry: FsMentionEntry) => void;
  /** El ratón también mueve la opción resaltada (Enter la confirma). */
  onHover: (index: number) => void;
}

/**
 * Lista de candidatos `@` sobre el composer: rutas relativas del workspace con
 * su tamaño, la opción resaltada por teclado (↑/↓) o ratón. El composer la
 * monta anclada **arriba** del panel (el panel recorta con `overflow-hidden`,
 * así que el posicionamiento vive en el contenedor exterior). El `mousedown`
 * se previene para no quitar el foco del textarea al clicar una opción.
 */
export function FileMentionsMenu({
  items,
  index,
  loading,
  onPick,
  onHover,
}: FileMentionsMenuProps) {
  const { t } = useTranslation("chat");
  const listRef = useRef<HTMLDivElement>(null);

  // La opción resaltada siempre visible cuando cambia con el teclado.
  useEffect(() => {
    const el = listRef.current?.querySelector<HTMLElement>('[data-active="true"]');
    el?.scrollIntoView({ block: "nearest" });
  }, [index, items]);

  return (
    <div
      className="overflow-hidden rounded-xl border bg-[var(--background)] shadow-lg"
      onMouseDown={(e) => e.preventDefault()}
    >
      <div
        ref={listRef}
        role="listbox"
        aria-label={t("composer.mentions.aria")}
        className="max-h-56 overflow-y-auto p-1"
      >
        {items.map((entry, i) => {
          const active = i === index;
          return (
            <button
              key={entry.path}
              role="option"
              aria-selected={active}
              data-active={active}
              onMouseEnter={() => onHover(i)}
              onClick={() => onPick(entry)}
              className={cn(
                "flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-xs transition-colors",
                active ? "bg-[var(--phoson-surface-2)] text-foreground" : "text-muted-foreground",
              )}
            >
              {entry.dir ? (
                <Folder className="size-3.5 shrink-0 text-violet" />
              ) : (
                <FileText className="size-3.5 shrink-0 text-muted-foreground" />
              )}
              <span className="min-w-0 flex-1 truncate" title={entry.path}>
                {entry.path}
              </span>
              {!entry.dir && entry.size != null && (
                <span className="shrink-0 text-[0.62rem] tabular-nums text-muted-foreground/70">
                  {fmtSize(entry.size)}
                </span>
              )}
            </button>
          );
        })}
        {loading && items.length === 0 && (
          <div className="flex items-center gap-2 px-2 py-2 text-xs text-muted-foreground">
            <Loader2 className="size-3.5 animate-spin" />
            {t("composer.mentions.loading")}
          </div>
        )}
      </div>
      <div className="border-t px-2.5 py-1.5 text-[0.62rem] text-muted-foreground">
        {t("composer.mentions.hint")}
      </div>
    </div>
  );
}