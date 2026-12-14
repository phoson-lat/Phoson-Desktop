/**
 * Solicitudes pendientes del agente (confirmación de bash, preguntas, select,
 * form) de **una en una**, en orden de llegada, con «1 de 3» si hay cola.
 *
 * Antes se apilaban todas a la vez y, junto al plan de tareas, se comían casi
 * todo el alto del chat. Lo comparten el chat principal y los paneles de equipos.
 */

import { useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";

import type { ConfirmRequest } from "@/bridge/protocol";
import { BashApproval } from "@/features/bash-approval";
import { InteractionCard } from "@/features/questions-card";
import { isEditableTarget, isModalOpen } from "@/lib/platform";

type BashAnswer = "yes" | "always" | "no";

export function PendingRequests({
  requests,
  onConfirm,
  onInteract,
}: {
  requests: ConfirmRequest[];
  onConfirm: (requestId: string, answer: BashAnswer) => void;
  onInteract: (requestId: string, payload: Record<string, unknown>) => void;
}) {
  const { t } = useTranslation("chat");
  const rootRef = useRef<HTMLDivElement>(null);
  const current = requests[0];
  const isBash = (current?.kind ?? "bash") === "bash";
  // El `form` lleva campos de texto: ahí el teclado es para escribir.
  const shortcuts = current && (isBash || current.kind === "questions" || current.kind === "select");

  /**
   * Atajos (solo si el foco no está en un campo de texto ni en un control, para
   * no robarle teclas al composer):
   *   bash      → Enter permite una vez · Esc deniega
   *   preguntas → 1–9 eligen la opción visible · Esc descarta
   */
  useEffect(() => {
    if (!current || !shortcuts) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) return;
      if (isEditableTarget(e.target) || isModalOpen()) return;
      const onControl = (e.target as HTMLElement | null)?.closest?.("button, a, [role=radio], [role=checkbox]");
      if (e.key === "Escape") {
        e.preventDefault();
        if (isBash) onConfirm(current.requestId, "no");
        else onInteract(current.requestId, { cancelled: true });
        return;
      }
      if (isBash && e.key === "Enter" && !onControl) {
        e.preventDefault();
        onConfirm(current.requestId, "yes");
        return;
      }
      if (!isBash && /^[1-9]$/.test(e.key)) {
        const options = rootRef.current?.querySelectorAll<HTMLElement>('[role="radio"], [role="checkbox"]');
        const option = options?.[Number(e.key) - 1];
        if (option) {
          e.preventDefault();
          option.click();
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [current, shortcuts, isBash, onConfirm, onInteract]);

  if (!current) return null;

  return (
    <div ref={rootRef} className="flex flex-col">
      {requests.length > 1 && (
        <p className="mx-3 mb-1 text-[0.68rem] font-medium text-muted-foreground sm:mx-auto sm:w-full sm:max-w-3xl">
          {t("pending.queue", { current: 1, total: requests.length })}
        </p>
      )}
      {(current.kind ?? "bash") === "bash" ? (
        <BashApproval
          key={current.requestId}
          command={current.command ?? ""}
          onAnswer={(answer) => onConfirm(current.requestId, answer)}
        />
      ) : (
        <InteractionCard
          key={current.requestId}
          request={current}
          onAnswer={onInteract}
          onCancel={(requestId) => onInteract(requestId, { cancelled: true })}
        />
      )}
      {shortcuts && (
        <p className="mx-3 -mt-1 mb-2 text-[0.65rem] text-muted-foreground/70 sm:mx-auto sm:w-full sm:max-w-3xl">
          {isBash ? t("pending.hintBash") : t("pending.hintQuestions")}
        </p>
      )}
    </div>
  );
}
