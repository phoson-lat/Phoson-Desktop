import { History, Loader2 } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

import type { JumpCandidate } from "@/bridge/protocol";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import { useSession } from "@/stores/session";

interface RewindDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /**
   * Texto crudo del turno elegido: el composer lo recibe para editarlo y
   * reenviarlo (al enviar, el turno viejo y todo lo posterior quedan
   * reemplazados — el árbol los conserva como rama abandonada, como el CLI).
   */
  onEdit: (text: string) => void;
}

/**
 * Picker de rewind (ESC×2, como el doble-Esc del TUI): lista los turnos de
 * usuario del camino activo, del más nuevo al más viejo. Elegir uno mueve el
 * cursor al nodo *anterior* a él y rellena el composer con su texto para
 * editarlo; el mensaje viejo no se borra (queda como rama abandonada).
 */
export function RewindDialog({ open, onOpenChange, onEdit }: RewindDialogProps) {
  const { t } = useTranslation("chat");
  const rewindCandidates = useSession((s) => s.rewindCandidates);
  const jumpToTurn = useSession((s) => s.jumpToTurn);
  const [candidates, setCandidates] = useState<JumpCandidate[]>([]);
  const [loading, setLoading] = useState(false);
  const [index, setIndex] = useState(0);

  // Candidatos frescos en cada apertura: el árbol cambió desde la última vez.
  useEffect(() => {
    if (!open) return;
    setIndex(0);
    setLoading(true);
    rewindCandidates()
      .then(setCandidates)
      .finally(() => setLoading(false));
  }, [open, rewindCandidates]);

  const choose = useCallback(
    async (candidate: JumpCandidate) => {
      const ok = await jumpToTurn(candidate.userNodeId);
      if (!ok) return;
      onOpenChange(false);
      onEdit(candidate.text);
    },
    [jumpToTurn, onOpenChange, onEdit],
  );

  // ↑/↓ navegan, Enter salta+y edita; Esc lo gestiona el propio Dialog
  // (y el guard `isModalOpen` del atajo global evita doble disparo).
  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setIndex((i) => Math.min(i + 1, candidates.length - 1));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setIndex((i) => Math.max(i - 1, 0));
    } else if (event.key === "Enter" && candidates[index]) {
      event.preventDefault();
      void choose(candidates[index]);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent onKeyDown={onKeyDown} className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <History className="size-4 text-violet" />
            {t("rewind.title")}
          </DialogTitle>
        </DialogHeader>

        {loading ? (
          <div className="flex items-center gap-2 px-1 py-4 text-xs text-muted-foreground">
            <Loader2 className="size-3.5 animate-spin" />
            {t("rewind.loading")}
          </div>
        ) : candidates.length === 0 ? (
          <p className="px-1 py-4 text-xs text-muted-foreground">{t("rewind.empty")}</p>
        ) : (
          <div role="listbox" aria-label={t("rewind.title")} className="max-h-72 overflow-y-auto">
            {candidates.map((candidate, i) => {
              const active = i === index;
              return (
                <button
                  key={candidate.userNodeId}
                  role="option"
                  aria-selected={active}
                  onMouseEnter={() => setIndex(i)}
                  onClick={() => void choose(candidate)}
                  className={cn(
                    "flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs transition-colors",
                    active ? "bg-[var(--phoson-surface-2)] text-foreground" : "text-muted-foreground",
                  )}
                >
                  <span className="min-w-0 flex-1 truncate">{candidate.preview}</span>
                </button>
              );
            })}
          </div>
        )}

        <p className="text-[0.62rem] text-muted-foreground">{t("rewind.hint")}</p>
      </DialogContent>
    </Dialog>
  );
}