/**
 * Artifact OpenUI: renderiza bloques ```` ```openui ```` con OpenUI Lang
 * usando componentes nativos de Phoson (Radix/Tailwind).
 */

import { useState } from "react"
import { AlertTriangle, Info, XCircle } from "lucide-react"
import { z } from "zod"
import { createLibrary, defineComponent, Renderer } from "@openuidev/react-lang"
import { cn } from "@/lib/utils"

/* ── Librería de componentes nativos de Phoson ──────────────────── */

const Stack = defineComponent({
  name: "Stack",
  description: "Vertical or horizontal layout container.",
  props: z.object({
    direction: z.enum(["col", "row"]).optional(),
    gap: z.enum(["sm", "md", "lg"]).optional(),
    children: z.array(z.any()),
  }),
  component: ({ props, renderNode }) => (
    <div
      className={cn(
        "flex",
        props.direction === "row" ? "flex-row flex-wrap" : "flex-col",
        props.gap === "sm" ? "gap-2" : props.gap === "lg" ? "gap-5" : "gap-3",
      )}
    >
      {props.children?.map((child, idx) => (
        <div key={idx} className={props.direction === "row" ? "min-w-[160px] flex-1" : "w-full"}>
          {renderNode(child)}
        </div>
      ))}
    </div>
  ),
})

const Card = defineComponent({
  name: "Card",
  description: "Bordered card container with optional title.",
  props: z.object({
    title: z.string().optional(),
    children: z.array(z.any()),
  }),
  component: ({ props, renderNode }) => (
    <div className="rounded-lg border border-dashboard-border-soft bg-background/40 p-3">
      {props.title && (
        <div className="mb-2 text-xs font-semibold text-foreground">{props.title}</div>
      )}
      <div className="flex flex-col gap-2">
        {props.children?.map((child, idx) => (
          <div key={idx}>{renderNode(child)}</div>
        ))}
      </div>
    </div>
  ),
})

const Text = defineComponent({
  name: "Text",
  description: "Text block with optional variant.",
  props: z.object({
    text: z.string(),
    variant: z.enum(["body", "muted", "heading", "metric"]).optional(),
  }),
  component: ({ props }) => {
    if (props.variant === "heading") {
      return <div className="text-sm font-semibold text-foreground">{props.text}</div>
    }
    if (props.variant === "metric") {
      return <div className="text-2xl font-semibold tabular-nums text-foreground">{props.text}</div>
    }
    return (
      <div
        className={cn(
          "text-[0.8125rem] leading-relaxed whitespace-pre-wrap",
          props.variant === "muted" ? "text-muted-foreground" : "text-foreground",
        )}
      >
        {props.text}
      </div>
    )
  },
})

const Notice = defineComponent({
  name: "Notice",
  description: "Callout notice with info, warn, or error tone.",
  props: z.object({
    kind: z.enum(["info", "warn", "error"]).optional(),
    message: z.string(),
  }),
  component: ({ props }) => {
    const kind = props.kind ?? "info"
    const Icon = kind === "warn" ? AlertTriangle : kind === "error" ? XCircle : Info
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
        <span className="min-w-0 flex-1 whitespace-pre-wrap">{props.message}</span>
      </div>
    )
  },
})

const KeyValue = defineComponent({
  name: "KeyValue",
  description: "List of key-value pairs.",
  props: z.object({
    items: z.array(
      z.object({
        key: z.string(),
        value: z.string(),
      }),
    ),
  }),
  component: ({ props }) => (
    <dl className="space-y-1">
      {props.items?.map((item, idx) => (
        <div key={`${item.key}-${idx}`} className="flex gap-2 text-[0.8125rem]">
          <dt className="w-36 shrink-0 truncate font-medium text-foreground">{item.key}</dt>
          <dd className="min-w-0 flex-1 whitespace-pre-wrap text-muted-foreground">{item.value}</dd>
        </div>
      ))}
    </dl>
  ),
})

const Progress = defineComponent({
  name: "Progress",
  description: "Horizontal progress bar with optional label and detail.",
  props: z.object({
    label: z.string(),
    percent: z.number(),
    detail: z.string().optional(),
  }),
  component: ({ props }) => {
    const raw = Number.isFinite(props.percent) ? props.percent : 0
    const clamped = Math.max(0, Math.min(100, Math.round(raw)))
    return (
      <div className="space-y-1.5">
        <div className="flex items-baseline justify-between gap-2 text-xs">
          <span className="font-medium text-foreground">{props.label}</span>
          <span className="tabular-nums text-muted-foreground">{clamped}%</span>
        </div>
        <div className="h-1.5 w-full overflow-hidden rounded-full bg-violet/15">
          <div
            className="h-full rounded-full bg-violet transition-[width]"
            style={{ width: `${clamped}%` }}
          />
        </div>
        {props.detail && (
          <div className="text-[0.75rem] text-muted-foreground">{props.detail}</div>
        )}
      </div>
    )
  },
})

const Table = defineComponent({
  name: "Table",
  description: "Simple data table with column headers and string rows.",
  props: z.object({
    columns: z.array(z.string()),
    rows: z.array(z.array(z.string())),
  }),
  component: ({ props }) => (
    <div className="overflow-x-auto rounded-lg border border-dashboard-border-soft">
      <table className="w-full border-collapse text-left text-[0.8125rem]">
        <thead className="border-b border-dashboard-border-soft bg-muted/40">
          <tr>
            {props.columns?.map((col, idx) => (
              <th key={idx} className="px-3 py-2 font-medium text-foreground">
                {col}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-dashboard-border-soft">
          {props.rows?.map((row, rIdx) => (
            <tr key={rIdx}>
              {(Array.isArray(row) ? row : []).map((cell, cIdx) => (
                <td key={cIdx} className="px-3 py-1.5 text-muted-foreground">
                  {cell}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  ),
})

export const phosonOpenUiLibrary = createLibrary({
  root: "Stack",
  components: [Stack, Card, Text, Notice, KeyValue, Progress, Table],
})

/* ── Tarjeta de artifact en el flujo del markdown ───────────────── */

export function OpenUiArtifact({ code, streaming }: { code: string; streaming: boolean }) {
  const [failedCode, setFailedCode] = useState<string | null>(null)

  if (failedCode === code && !streaming) {
    return (
      <pre className="my-3 max-h-96 overflow-auto rounded-lg border border-dashboard-border-soft bg-muted/40 p-3 font-mono text-xs text-foreground">
        <code>{code}</code>
      </pre>
    )
  }

  return (
    <div className="my-3">
      <Renderer
        response={code}
        library={phosonOpenUiLibrary}
        isStreaming={streaming}
        onError={(errors) => {
          const hasFatal = errors.some((e) => e.severity !== "warning")
          setFailedCode(hasFatal ? code : null)
        }}
      />
    </div>
  )
}
