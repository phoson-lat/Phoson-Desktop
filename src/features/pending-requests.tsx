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

/** Instancias con una solicitud a la vista (varias en la vista dividida de equipos). */
const live = new Set<object>();

/**
 * Tras cambiar la solicitud en cabeza, los atajos esperan un momento: un Enter
 * mantenido o pulsado dos veces no debe aprobar también la siguiente.
 */
const ARM_DELAY_MS = 400;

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
  const requestId = current?.requestId;
  const armedAt = useRef(0);
  useEffect(() => {
    armedAt.current = performance.now() + ARM_DELAY_MS;
  }, [requestId]);
  const token = useRef({});
  useEffect(() => {
    if (!requestId) return;
    const me = token.current;
    live.add(me);
    return () => {
      live.delete(me);
    };
  }, [requestId]);

  /**
   * Atajos (solo si el foco no está en un campo de texto ni en un control, para
   * no robarle teclas al composer):
   *   bash      → Enter permite una vez · Esc deniega
   *   preguntas → 1–9 eligen la opción visible · Esc descarta
   *
   * Cada pulsación decide una sola solicitud, la de este panel: con varios
   * paneles pidiendo algo a la vez (equipos en vista dividida), el atajo solo
   * vale si el foco está dentro de este panel (`data-request-scope`). Se
   * ignoran las repeticiones de tecla y las pulsaciones justo después de
   * avanzar la cola.
   */
  useEffect(() => {
    if (!current || !shortcuts) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.repeat || e.metaKey || e.ctrlKey || e.altKey) return;
      if (isEditableTarget(e.target) || isModalOpen()) return;
      if (performance.now() < armedAt.current) return;
      const scope = rootRef.current?.closest("[data-request-scope]");
      // El foco en otro panel nunca decide aquí; con varios paneles pidiendo,
      // además, hace falta tenerlo dentro de este.
      const focusedScope = document.activeElement?.closest("[data-request-scope]");
      if (focusedScope && focusedScope !== scope) return;
      if (live.size > 1 && (!scope || !scope.contains(document.activeElement))) return;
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
