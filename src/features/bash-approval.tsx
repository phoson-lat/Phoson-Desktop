/**
 * Confirmación de un comando bash con `ToolApproval` (beUI): permitir una vez,
 * siempre o denegar. La comparten el chat principal y los paneles de equipos.
 *
 * El comando va en la descripción, no en los «detalles» plegables: lo que se
 * aprueba tiene que estar a la vista mientras los botones estén activos.
 */

import { useTranslation } from "react-i18next";

import { ToolApproval } from "@/components/agents/tool-approval";
import { cn } from "@/lib/utils";

type BashAnswer = "yes" | "always" | "no";

export function BashApproval({
  command,
  onAnswer,
  className,
}: {
  command: string;
  onAnswer: (answer: BashAnswer) => void;
  className?: string;
}) {
  const { t } = useTranslation("chrome");
  return (
    <div
      role="alertdialog"
      aria-live="assertive"
      aria-label={t("command.confirmLabel")}
      className={cn("mx-3 mb-2 sm:mx-auto sm:w-full sm:max-w-3xl", className)}
    >
      <ToolApproval
        tool="bash"
        title={t("command.runQuestion")}
        description={
          // `<span>` en bloque: la descripción se pinta dentro de un `<p>`.
          <span
            aria-label={t("command.commandLabel")}
            className="mt-1 block max-h-40 overflow-auto whitespace-pre-wrap break-all rounded-lg border border-border bg-muted/60 px-3 py-2 font-mono text-xs leading-5 text-foreground"
          >
            {command}
          </span>
        }
        onApprove={() => onAnswer("yes")}
        onAlwaysAllow={() => onAnswer("always")}
        onDeny={() => onAnswer("no")}
      />
    </div>
  );
}
