/**
 * Bloques de UI publicados por plugins (`UiBlock` del engine): avisos, tarjetas
 * clave-valor, listas de tareas y progreso. Llegan neutros por `plugin.block`
 * (ver `bridge/phoson_bridge/plugin_ui.py`) y se actualizan en sitio; este
 * componente los pinta como bloque nativo en el flujo de la conversación.
 */

import { AlertTriangle, Info, XCircle } from "lucide-react";
import { useState } from "react";

import type { PluginBlock } from "@/bridge/protocol";
import { TodoList } from "@/components/agents/todo-list";
import { cn } from "@/lib/utils";

function NoticeLine({ kind, message }: { kind: string; message: string }) {
  const Icon = kind === "warn" ? AlertTriangle : kind === "error" ? XCircle : Info;
  return (
    <div
      className={cn(
        "flex items-start gap-2 rounded-lg border px-3 py-2 text-[0.8125rem]",
        kind === "warn"
          ? "border-warning/30 text-warning"
          : kind === "error"
            ? "border-destructive/30 text-destructive"
            : "border-dashboard-border-soft text-muted-foreground",
      )}
    >
      <Icon className="mt-0.5 size-3.5 shrink-0" />
      <span className="min-w-0 flex-1 whitespace-pre-wrap">{message}</span>
    </div>
  );
}

function BlockCard({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="rounded-lg border border-dashboard-border-soft p-3">
      <div className="mb-1.5 text-[0.7rem] font-medium text-muted-foreground">{title}</div>
      {children}
    </div>
  );
}

function PluginBlockCard({ block, compact }: { block: PluginBlock; compact: boolean }) {
  switch (block.type) {
    case "NoticeBlock":
      return <NoticeLine kind={block.kind} message={block.message} />;

    case "KeyValueBlock":
      return (
        <BlockCard title={block.title}>
          <dl className="space-y-1">
            {(block.items ?? []).map(([key, value], i) => (
              <div key={`${key}-${i}`} className="flex gap-2 text-[0.8125rem]">
                <dt className="w-40 shrink-0 truncate font-medium">{key}</dt>
                <dd className="min-w-0 flex-1 whitespace-pre-wrap text-muted-foreground">{value}</dd>
              </div>
            ))}
          </dl>
        </BlockCard>
      );

    case "TodoListBlock":
      return <TodoBlock block={block} compact={compact} />;

    case "ProgressBlock": {
      const { completed, total, detail } = block;
      const percent =
        typeof completed === "number" && typeof total === "number" && total > 0
          ? Math.max(0, Math.min(100, Math.round((completed / total) * 100)))
          : null;
      return (
        <BlockCard title={block.label}>
          {percent !== null && (
            <div className="mb-1.5 h-1 w-full overflow-hidden rounded-full bg-violet/15">
              <div className="h-full rounded-full bg-violet transition-[width]" style={{ width: `${percent}%` }} />
            </div>
          )}
          <div className="flex items-baseline gap-2 text-[0.8125rem]">
            {typeof completed === "number" && (
              <span className="tabular-nums text-muted-foreground">
                {completed}
                {typeof total === "number" ? `/${total}` : ""}
              </span>
            )}
            {detail && <span className="min-w-0 flex-1 truncate text-muted-foreground">{detail}</span>}
          </div>
        </BlockCard>
      );
    }

    default:
      return null;
  }
}

/**
 * Lista de tareas con `TodoList` (beUI): marcas de estado y contador de
 * completadas. El engine solo dice si cada tarea está hecha, así que el resto
 * queda «pendiente» (no se inventa cuál está en curso).
 *
 * `compact`: mientras el agente espera una respuesta, el plan se pliega en su
 * cabecera («Plan · 2/5») y vuelve a abrirse al responder. Si lo abres o
 * cierras a mano, se respeta hasta el siguiente cambio de `compact`.
 */
function TodoBlock({
  block,
  compact,
}: {
  block: Extract<PluginBlock, { type: "TodoListBlock" }>;
  compact: boolean;
}) {
  const [open, setOpen] = useState(!compact);
  const [wasCompact, setWasCompact] = useState(compact);
  if (compact !== wasCompact) {
    setWasCompact(compact);
    setOpen(!compact);
  }
  return (
    <TodoList
      title={block.title}
      open={open}
      onOpenChange={setOpen}
      items={(block.items ?? []).map((item) => ({
        id: item.id,
        title: item.title,
        status: item.completed ? "completed" : "pending",
        detail: item.detail ?? undefined,
      }))}
    />
  );
}

export function PluginBlocks({ blocks, compact = false }: { blocks: PluginBlock[]; compact?: boolean }) {
  if (!blocks.length) return null;
  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-2 px-3 py-2 sm:px-4">
      {blocks.map((block) => (
        <PluginBlockCard key={block.id} block={block} compact={compact} />
      ))}
    </div>
  );
}
