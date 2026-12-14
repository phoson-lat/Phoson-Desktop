/**
 * Confirmación de un comando bash con `ToolApproval` (beUI): permitir una vez,
 * siempre o denegar. El comando se ve sin desplegar nada. La comparten el chat
 * principal y los paneles de equipos.
 */

import { useTranslation } from "react-i18next";

import { ToolApproval, ToolApprovalCode } from "@/components/agents/tool-approval";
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
        defaultOpen
        parameters={[
          {
            id: "command",
            label: t("command.commandLabel"),
            value: <ToolApprovalCode code={command} language="bash" />,
          },
        ]}
        onApprove={() => onAnswer("yes")}
        onAlwaysAllow={() => onAnswer("always")}
        onDeny={() => onAnswer("no")}
      />
    </div>
  );
}
