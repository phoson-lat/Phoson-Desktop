/**
 * Tarjeta de interacción con el usuario para las interacciones de plugins
 * (`PluginUiService`): la tool `questions` del plugin `phoson_plugin_questions`
 * (1–4 preguntas de opción múltiple, estilo AskUserQuestion) y su fallback
 * `select` / `form`. El engine espera la respuesta (mismo ciclo request/respond
 * que la confirmación de bash) y continúa el turno con lo que elijas.
 */

import { HelpCircle, Send, X } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import type { ConfirmRequest } from "@/bridge/protocol";
import {
  ApprovalCard,
  type ApprovalCardAnswers,
  type ApprovalCardQuestion,
} from "@/components/agents/approval-card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

interface InteractionCardProps {
  request: ConfirmRequest;
  /** Envía la respuesta (`selections`/`other`, `choice` o `values`). */
  onAnswer: (requestId: string, payload: Record<string, unknown>) => void;
  onCancel: (requestId: string) => void;
}

export function InteractionCard({ request, onAnswer, onCancel }: InteractionCardProps) {
  // `common` entra en el array para poder reutilizar sus claves (`common:…`).
  const { t } = useTranslation(["chat", "common"]);
  /** Valores del formulario (kind `form`). */
  const [values, setValues] = useState<Record<string, string>>({});

  // `questions` y `select` van con `ApprovalCard` (beUI); el `form` (campos de
  // texto) no tiene equivalente allí y sigue con esta tarjeta propia.
  if (request.kind === "questions" || request.kind === "select") {
    return <ApprovalInteraction request={request} onAnswer={onAnswer} onCancel={onCancel} />;
  }

  return (
    <div
      role="dialog"
      aria-live="polite"
      aria-label={request.title || t("questions.title")}
      className="dashboard-panel-strong mx-3 mb-2 rounded-xl border p-3 sm:mx-auto sm:w-full sm:max-w-3xl"
    >
      <div className="mb-2 flex items-center gap-2 text-xs font-medium">
        <HelpCircle className="size-3.5 text-violet" />
        {request.title || t("questions.title")}
      </div>

      {/* form: fallback de campos de texto */}
      {request.kind === "form" && (
        <div className="mb-3 space-y-1.5">
          {request.message && <p className="mb-1.5 text-[0.8125rem]">{request.message}</p>}
          {(request.fields ?? []).map((field) => (
            <div key={field.id}>
              <label className="mb-0.5 block text-[0.7rem] text-muted-foreground" htmlFor={field.id}>
                {field.label}
              </label>
              <Input
                id={field.id}
                className="h-8 text-xs"
                type={field.kind === "password" ? "password" : field.kind === "integer" ? "number" : "text"}
                required={field.required !== false}
                defaultValue={field.default ?? ""}
                placeholder={field.help ?? ""}
                onChange={(e) => setValues((prev) => ({ ...prev, [field.id]: e.target.value }))}
              />
            </div>
          ))}
        </div>
      )}

      <div className="flex justify-end gap-2">
        <Button variant="ghost" size="sm" onClick={() => onCancel(request.requestId)}>
          <X className="size-3.5" /> {t("common:actions.cancel")}
        </Button>
        <Button
          size="sm"
          className="gap-1.5 bg-violet text-xs text-white hover:bg-violet/90"
          onClick={() => onAnswer(request.requestId, { values })}
        >
          <Send className="size-3.5" /> {t("questions.answer")}
        </Button>
      </div>
    </div>
  );
}

/**
 * Preguntas del agente con `ApprovalCard` (beUI): una pregunta por paso, opción
 * única (avanza sola) o múltiple, y «Otro» como respuesta libre. El `select` es
 * una sola pregunta sin texto libre. La respuesta sale en el mismo formato que
 * espera el engine (`selections`/`other`, o `choice`).
 */
function ApprovalInteraction({ request, onAnswer, onCancel }: InteractionCardProps) {
  const { t } = useTranslation("chat");
  const [sent, setSent] = useState(false);
  const isSelect = request.kind === "select";

  const questions: ApprovalCardQuestion[] = isSelect
    ? [
        {
          id: "choice",
          title: request.message || request.title || t("questions.title"),
          options: (request.choices ?? []).map((choice) => ({
            value: choice.id,
            label: choice.label,
            description: choice.detail ?? undefined,
          })),
          autoAdvance: true,
          allowCustom: false,
        },
      ]
    : (request.questions ?? []).map((q) => ({
        id: q.id,
        title: q.question,
        description: q.header,
        multiple: q.multi_select,
        autoAdvance: !q.multi_select,
        allowCustom: q.allow_other !== false,
        customPlaceholder: t("questions.other"),
        options: q.options.map((option) => ({
          value: option.id,
          label: option.label,
          description: option.description ?? undefined,
        })),
      }));

  const submit = (answers: ApprovalCardAnswers) => {
    setSent(true);
    if (isSelect) {
      onAnswer(request.requestId, { choice: answers.choice?.selected[0] });
      return;
    }
    const selections: Record<string, string[]> = {};
    const other: Record<string, string> = {};
    for (const [id, answer] of Object.entries(answers)) {
      if (answer.selected.length) selections[id] = answer.selected;
      if (answer.custom?.trim()) other[id] = answer.custom.trim();
    }
    onAnswer(request.requestId, { selections, other });
  };

  return (
    <div
      role="dialog"
      aria-live="polite"
      aria-label={request.title || t("questions.title")}
      className="mx-3 mb-2 sm:mx-auto sm:w-full sm:max-w-3xl"
    >
      <ApprovalCard
        title={request.title || t("questions.title")}
        questions={questions}
        status={sent ? "submitting" : "pending"}
        submitLabel={t("questions.answer")}
        onSubmit={submit}
        onDismiss={() => onCancel(request.requestId)}
      />
    </div>
  );
}
