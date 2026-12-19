/**
 * Librería OpenUI de Phoson: los componentes que el modelo puede usar en
 * bloques ```` ```openui ````, renderizados con los estilos nativos de la app.
 *
 * Es la fuente de verdad del catálogo: las firmas y las descripciones
 * (`.describe()`) de aquí generan el texto que se le envía al engine
 * (`catalog.ts`), así que el orden de las props es el orden posicional de los
 * argumentos en OpenUI Lang. Para no romper respuestas ya guardadas, las props
 * nuevas de un componente existente van siempre al final y son opcionales.
 */

import * as TabsPrimitive from "@radix-ui/react-tabs"
import {
  AlertTriangle,
  ArrowDownRight,
  ArrowUpRight,
  Check,
  CheckCircle2,
  Circle,
  CircleDot,
  Info,
  MessageSquarePlus,
  Minus,
  XCircle,
} from "lucide-react"
import { useTranslation } from "react-i18next"
import { z } from "zod"
import { createLibrary, defineComponent } from "@openuidev/react-lang"
import { CodeBlock } from "@/components/agents/code-block"
import { cn } from "@/lib/utils"
import { useOpenUiActions } from "./actions"

/* ── Utilidades ─────────────────────────────────────────────────── */

type Tone = "neutral" | "info" | "success" | "warn" | "error"

const toneSchema = z.enum(["neutral", "info", "success", "warn", "error"])

const TONE_BADGE: Record<Tone, string> = {
  neutral: "border-(--dashboard-border) bg-muted/40 text-muted-foreground",
  info: "border-(--violet)/25 bg-(--violet)/10 text-violet dark:text-(--violet-soft)",
  success: "border-success/25 bg-success/10 text-success",
  warn: "border-warning/25 bg-warning/10 text-warning",
  error: "border-destructive/25 bg-destructive/10 text-destructive",
}

/** Los arrays del modelo pueden llegar a medias (streaming) o mal formados. */
const list = <T,>(value: T[] | undefined | null): T[] => (Array.isArray(value) ? value : [])

const isNumeric = (v: unknown) =>
  typeof v === "number" || (typeof v === "string" && /^[\s$€£¥+\-−]*[\d.,]+\s*[%kKmMbB]?\w{0,3}$/.test(v.trim()))

/** Componentes pequeños que en una fila ocupan su ancho, no una columna. */
const INLINE_COMPONENTS = new Set(["Badge"])
const isInline = (node: unknown) =>
  !!node && typeof node === "object" && INLINE_COMPONENTS.has((node as { typeName?: string }).typeName ?? "")

function Children({ nodes, renderNode }: { nodes: unknown[] | undefined; renderNode: (v: unknown) => React.ReactNode }) {
  return (
    <>
      {list(nodes).map((child, idx) => (
        <div key={idx} className="min-w-0">
          {renderNode(child)}
        </div>
      ))}
    </>
  )
}

/* ── Layout ─────────────────────────────────────────────────────── */

const Stack = defineComponent({
  name: "Stack",
  description: "Layout container. Use direction \"row\" for side-by-side tiles (wraps on narrow widths).",
  props: z.object({
    direction: z.enum(["col", "row"]).optional().describe("\"col\" (default) or \"row\""),
    gap: z.enum(["sm", "md", "lg"]).optional().describe("spacing, default \"md\""),
    children: z.array(z.any()).describe("child components"),
  }),
  component: ({ props, renderNode }) => (
    <div
      className={cn(
        "flex",
        props.direction === "row" ? "flex-row flex-wrap items-stretch" : "flex-col",
        props.gap === "sm" ? "gap-2" : props.gap === "lg" ? "gap-5" : "gap-3",
      )}
    >
      {list(props.children).map((child, idx) => (
        <div
          key={idx}
          className={
            props.direction !== "row"
              ? "w-full min-w-0"
              : isInline(child)
                ? "shrink-0"
                : "min-w-[160px] flex-1"
          }
        >
          {renderNode(child)}
        </div>
      ))}
    </div>
  ),
})

const Card = defineComponent({
  name: "Card",
  description: "Bordered container with an optional title and subtitle.",
  props: z.object({
    title: z.string().optional().describe("card heading"),
    children: z.array(z.any()).describe("child components"),
    subtitle: z.string().optional().describe("muted line under the title"),
  }),
  component: ({ props, renderNode }) => (
    <div className="h-full rounded-lg border border-(--dashboard-border) bg-background/40 p-3">
      {(props.title || props.subtitle) && (
        <div className="mb-2">
          {props.title && <div className="text-xs font-semibold text-foreground">{props.title}</div>}
          {props.subtitle && <div className="text-[0.75rem] text-muted-foreground">{props.subtitle}</div>}
        </div>
      )}
      <div className="flex flex-col gap-2">
        <Children nodes={props.children} renderNode={renderNode} />
      </div>
    </div>
  ),
})

const Tab = defineComponent({
  name: "Tab",
  description: "One tab of a Tabs component.",
  props: z.object({
    label: z.string().describe("tab label"),
    children: z.array(z.any()).describe("tab content"),
  }),
  // Solo se renderiza dentro de `Tabs`; suelto, muestra su contenido.
  component: ({ props, renderNode }) => (
    <div className="flex flex-col gap-2">
      <Children nodes={props.children} renderNode={renderNode} />
    </div>
  ),
})

function TabsView({
  tabs,
  renderNode,
}: {
  tabs: { props: { label?: string; children?: unknown[] } }[]
  renderNode: (v: unknown) => React.ReactNode
}) {
  // Radix aporta el patrón ARIA de pestañas: flechas/Home/End, `aria-controls`
  // y `aria-labelledby` entre pestaña y panel.
  if (!tabs.length) return null
  return (
    <TabsPrimitive.Root defaultValue="0" className="rounded-lg border border-(--dashboard-border)">
      <TabsPrimitive.List className="flex gap-1 overflow-x-auto border-b border-(--dashboard-border) px-1.5 pt-1.5">
        {tabs.map((tab, idx) => (
          <TabsPrimitive.Trigger
            key={idx}
            value={String(idx)}
            className={cn(
              "-mb-px shrink-0 rounded-t-md border-b-2 border-transparent px-2.5 py-1.5 text-xs text-muted-foreground transition-colors outline-none",
              "hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50",
              "data-[state=active]:border-(--violet) data-[state=active]:font-medium data-[state=active]:text-foreground",
            )}
          >
            {tab.props.label}
          </TabsPrimitive.Trigger>
        ))}
      </TabsPrimitive.List>
      {tabs.map((tab, idx) => (
        <TabsPrimitive.Content key={idx} value={String(idx)} className="flex flex-col gap-2 p-3 outline-none">
          <Children nodes={tab.props.children} renderNode={renderNode} />
        </TabsPrimitive.Content>
      ))}
    </TabsPrimitive.Root>
  )
}

const Tabs = defineComponent({
  name: "Tabs",
  description: "Tabbed panels, e.g. to compare alternatives. Each item is a Tab(label, children).",
  props: z.object({
    tabs: z.array(Tab.ref).describe("Tab(...) items"),
  }),
  component: ({ props, renderNode }) => (
    <TabsView tabs={list(props.tabs).filter((t) => t && typeof t === "object" && "props" in t)} renderNode={renderNode} />
  ),
})

const Divider = defineComponent({
  name: "Divider",
  description: "Horizontal separator between sections.",
  props: z.object({}),
  component: () => <hr className="my-1 border-(--dashboard-border)" />,
})

/* ── Texto y estados ────────────────────────────────────────────── */

const Text = defineComponent({
  name: "Text",
  description: "Text block. Prefer Stat for KPIs.",
  props: z.object({
    text: z.string().describe("content"),
    variant: z.enum(["body", "muted", "heading", "metric"]).optional().describe("default \"body\""),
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

const Stat = defineComponent({
  name: "Stat",
  description: "KPI tile: label, big value and an optional change. The arrow follows the sign of delta.",
  props: z.object({
    label: z.string().describe("what is measured"),
    value: z.union([z.string(), z.number()]).describe("main value, e.g. \"1.2 s\" or 128"),
    delta: z.string().optional().describe("change, e.g. \"+12%\" or \"-3\""),
    tone: z.enum(["good", "bad", "neutral"]).optional().describe("color of the change; default \"neutral\""),
    detail: z.string().optional().describe("muted footnote"),
  }),
  component: ({ props }) => {
    const delta = props.delta?.trim()
    const dir = !delta ? null : /^[-−]/.test(delta) ? "down" : /^\+/.test(delta) ? "up" : "flat"
    const Arrow = dir === "up" ? ArrowUpRight : dir === "down" ? ArrowDownRight : Minus
    return (
      <div className="h-full rounded-lg border border-(--dashboard-border) bg-background/40 p-3">
        <div className="truncate text-[0.75rem] text-muted-foreground" title={props.label}>
          {props.label}
        </div>
        <div className="mt-0.5 flex flex-wrap items-baseline gap-x-2">
          <span className="text-2xl font-semibold tabular-nums text-foreground">{props.value}</span>
          {delta && (
            <span
              className={cn(
                "inline-flex items-center gap-0.5 text-xs font-medium tabular-nums",
                props.tone === "good" ? "text-success" : props.tone === "bad" ? "text-destructive" : "text-muted-foreground",
              )}
            >
              <Arrow className="size-3.5" />
              {delta}
            </span>
          )}
        </div>
        {props.detail && <div className="mt-1 text-[0.75rem] text-muted-foreground">{props.detail}</div>}
      </div>
    )
  },
})

const Badge = defineComponent({
  name: "Badge",
  description: "Small status pill. Put several in a Stack(\"row\", \"sm\", [...]).",
  props: z.object({
    text: z.string().describe("label"),
    tone: toneSchema.optional().describe("default \"neutral\""),
  }),
  component: ({ props }) => (
    <span
      className={cn(
        "inline-flex w-fit items-center rounded-md border px-2 py-0.5 text-[0.75rem] font-medium whitespace-nowrap",
        TONE_BADGE[props.tone ?? "neutral"],
      )}
    >
      {props.text}
    </span>
  ),
})

const Notice = defineComponent({
  name: "Notice",
  description: "Callout for a highlight, warning or error.",
  props: z.object({
    kind: z.enum(["info", "success", "warn", "error"]).optional().describe("default \"info\""),
    message: z.string().describe("callout text"),
  }),
  component: ({ props }) => {
    const kind = props.kind ?? "info"
    const Icon = kind === "warn" ? AlertTriangle : kind === "error" ? XCircle : kind === "success" ? CheckCircle2 : Info
    return (
      <div
        className={cn(
          "flex items-start gap-2 rounded-lg border px-3 py-2 text-[0.8125rem]",
          kind === "warn"
            ? "border-warning/30 text-warning"
            : kind === "error"
              ? "border-destructive/30 text-destructive"
              : kind === "success"
                ? "border-success/30 text-success"
                : "border-(--dashboard-border) text-muted-foreground",
        )}
      >
        <Icon className="mt-0.5 size-3.5 shrink-0" />
        <span className="min-w-0 flex-1 whitespace-pre-wrap">{props.message}</span>
      </div>
    )
  },
})

/* ── Datos ──────────────────────────────────────────────────────── */

const KeyValue = defineComponent({
  name: "KeyValue",
  description: "List of key-value pairs (specs, config, metadata).",
  props: z.object({
    items: z.array(z.object({ key: z.string(), value: z.string() })).describe("[{ key, value }]"),
  }),
  component: ({ props }) => (
    <dl className="space-y-1">
      {list(props.items).map((item, idx) => (
        <div key={`${item?.key}-${idx}`} className="flex gap-3 text-[0.8125rem]">
          <dt className="w-2/5 max-w-48 shrink-0 truncate font-medium text-foreground" title={item?.key}>
            {item?.key}
          </dt>
          <dd className="min-w-0 flex-1 break-words whitespace-pre-wrap text-muted-foreground">{item?.value}</dd>
        </div>
      ))}
    </dl>
  ),
})

const Progress = defineComponent({
  name: "Progress",
  description: "Progress bar with label and percentage.",
  props: z.object({
    label: z.string().describe("what is progressing"),
    percent: z.number().describe("0-100"),
    detail: z.string().optional().describe("muted footnote"),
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
        <div className="h-1.5 w-full overflow-hidden rounded-full bg-(--violet)/15">
          <div className="h-full rounded-full bg-violet transition-[width]" style={{ width: `${clamped}%` }} />
        </div>
        {props.detail && <div className="text-[0.75rem] text-muted-foreground">{props.detail}</div>}
      </div>
    )
  },
})

const Table = defineComponent({
  name: "Table",
  description: "Data table. Numeric columns are right-aligned automatically.",
  props: z.object({
    columns: z.array(z.string()).describe("header labels"),
    rows: z.array(z.array(z.union([z.string(), z.number()]))).describe("rows of cells, same order as columns"),
    caption: z.string().optional().describe("muted note under the table"),
  }),
  component: ({ props }) => {
    const columns = list(props.columns)
    const rows = list(props.rows).map((row) => list(row))
    const width = Math.max(columns.length, ...rows.map((r) => r.length), 0)
    // Una columna es numérica si todas sus celdas con valor lo son.
    const numeric = Array.from({ length: width }, (_, c) => {
      const cells = rows.map((r) => r[c]).filter((v) => v !== undefined && v !== "")
      return cells.length > 0 && cells.every(isNumeric)
    })
    return (
      <div>
        <div className="overflow-x-auto rounded-lg border border-(--dashboard-border)">
          <table className="w-full border-collapse text-left text-[0.8125rem]">
            {columns.length > 0 && (
              <thead className="border-b border-(--dashboard-border) bg-muted/40">
                <tr>
                  {Array.from({ length: width }, (_, idx) => (
                    <th
                      key={idx}
                      className={cn("px-3 py-2 font-medium whitespace-nowrap text-foreground", numeric[idx] && "text-right")}
                    >
                      {columns[idx] ?? ""}
                    </th>
                  ))}
                </tr>
              </thead>
            )}
            <tbody className="divide-y divide-(--dashboard-border)">
              {rows.map((row, rIdx) => (
                <tr key={rIdx}>
                  {Array.from({ length: width }, (_, cIdx) => (
                    <td
                      key={cIdx}
                      className={cn(
                        "px-3 py-1.5",
                        cIdx === 0 ? "text-foreground" : "text-muted-foreground",
                        numeric[cIdx] && "text-right tabular-nums",
                      )}
                    >
                      {row[cIdx] ?? ""}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {props.caption && <div className="mt-1.5 text-[0.75rem] text-muted-foreground">{props.caption}</div>}
      </div>
    )
  },
})

const BarChart = defineComponent({
  name: "BarChart",
  description: "Horizontal bar chart to compare a few values (up to ~12).",
  props: z.object({
    items: z.array(z.object({ label: z.string(), value: z.number() })).describe("[{ label, value }]"),
    unit: z.string().optional().describe("suffix for values, e.g. \"ms\" or \"%\""),
  }),
  component: ({ props }) => {
    const items = list(props.items).filter((i) => i && Number.isFinite(i.value))
    const max = Math.max(...items.map((i) => Math.abs(i.value)), 0)
    const fmt = (v: number) => `${v.toLocaleString()}${props.unit ? ` ${props.unit}` : ""}`
    return (
      <div className="space-y-1.5">
        {items.map((item, idx) => (
          <div key={`${item.label}-${idx}`} className="grid grid-cols-[minmax(0,9rem)_1fr_auto] items-center gap-2 text-xs">
            <span className="truncate text-foreground" title={item.label}>
              {item.label}
            </span>
            <div className="h-2 overflow-hidden rounded-full bg-(--violet)/10">
              <div
                className="h-full rounded-full bg-violet transition-[width]"
                style={{ width: max > 0 ? `${(Math.abs(item.value) / max) * 100}%` : "0%" }}
              />
            </div>
            <span className="tabular-nums text-muted-foreground">{fmt(item.value)}</span>
          </div>
        ))}
      </div>
    )
  },
})

/* ── Trabajo / código ───────────────────────────────────────────── */

const Checklist = defineComponent({
  name: "Checklist",
  description: "Checklist of tasks, done or pending.",
  props: z.object({
    items: z.array(z.object({ text: z.string(), done: z.boolean().optional() })).describe("[{ text, done }]"),
  }),
  component: ({ props }) => (
    <ul className="space-y-1">
      {list(props.items).map((item, idx) => (
        <li key={idx} className="flex items-start gap-2 text-[0.8125rem]">
          {item?.done ? (
            <span className="mt-0.5 flex size-3.5 shrink-0 items-center justify-center rounded-sm bg-success text-success-foreground">
              <Check className="size-2.5" strokeWidth={3} />
            </span>
          ) : (
            <span className="mt-0.5 size-3.5 shrink-0 rounded-sm border border-muted-foreground/50" />
          )}
          <span className={cn("min-w-0 flex-1", item?.done ? "text-muted-foreground line-through" : "text-foreground")}>
            {item?.text}
          </span>
        </li>
      ))}
    </ul>
  ),
})

const STEP_ICON = {
  done: { Icon: CheckCircle2, cls: "text-success" },
  active: { Icon: CircleDot, cls: "text-violet dark:text-(--violet-soft)" },
  pending: { Icon: Circle, cls: "text-muted-foreground/60" },
  error: { Icon: XCircle, cls: "text-destructive" },
} as const

const Steps = defineComponent({
  name: "Steps",
  description: "Ordered steps or timeline (plans, pipelines, migrations).",
  props: z.object({
    items: z
      .array(
        z.object({
          title: z.string(),
          detail: z.string().optional(),
          status: z.enum(["done", "active", "pending", "error"]).optional(),
        }),
      )
      .describe("[{ title, detail, status }]; status: \"done\"|\"active\"|\"pending\"|\"error\""),
  }),
  component: ({ props }) => {
    const items = list(props.items)
    return (
      <ol className="space-y-0">
        {items.map((step, idx) => {
          const { Icon, cls } = STEP_ICON[step?.status ?? "pending"] ?? STEP_ICON.pending
          return (
            <li key={idx} className="relative flex gap-2.5 pb-3 last:pb-0">
              {idx < items.length - 1 && (
                <span className="absolute top-5 bottom-0 left-[7px] w-px bg-(--dashboard-border)" aria-hidden />
              )}
              <Icon className={cn("relative mt-0.5 size-[15px] shrink-0 bg-background", cls)} />
              <div className="min-w-0 flex-1">
                <div
                  className={cn(
                    "text-[0.8125rem]",
                    step?.status === "active" ? "font-medium text-foreground" : "text-foreground",
                  )}
                >
                  {step?.title}
                </div>
                {step?.detail && <div className="text-[0.75rem] text-muted-foreground">{step.detail}</div>}
              </div>
            </li>
          )
        })}
      </ol>
    )
  },
})

const FILE_STATUS: Record<string, { letter: string; cls: string }> = {
  added: { letter: "A", cls: "text-success" },
  modified: { letter: "M", cls: "text-warning" },
  deleted: { letter: "D", cls: "text-destructive" },
  renamed: { letter: "R", cls: "text-violet dark:text-(--violet-soft)" },
}

const FileChanges = defineComponent({
  name: "FileChanges",
  description: "Files touched by a change, with added/removed line counts.",
  props: z.object({
    items: z
      .array(
        z.object({
          path: z.string(),
          added: z.number().optional(),
          removed: z.number().optional(),
          status: z.enum(["added", "modified", "deleted", "renamed"]).optional(),
        }),
      )
      .describe("[{ path, added, removed, status }]; status: \"added\"|\"modified\"|\"deleted\"|\"renamed\""),
  }),
  component: ({ props }) => (
    <div className="divide-y divide-(--dashboard-border) overflow-hidden rounded-lg border border-(--dashboard-border)">
      {list(props.items).map((file, idx) => {
        const status = FILE_STATUS[file?.status ?? "modified"] ?? FILE_STATUS.modified
        const slash = file?.path?.lastIndexOf("/") ?? -1
        return (
          <div key={`${file?.path}-${idx}`} className="flex items-center gap-2 px-3 py-1.5 font-mono text-xs">
            <span className={cn("w-3 shrink-0 font-semibold", status.cls)}>{status.letter}</span>
            <span className="min-w-0 flex-1 truncate" title={file?.path}>
              {slash >= 0 && <span className="text-muted-foreground">{file.path.slice(0, slash + 1)}</span>}
              <span className="text-foreground">{slash >= 0 ? file.path.slice(slash + 1) : file?.path}</span>
            </span>
            {Number.isFinite(file?.added) && <span className="tabular-nums text-success">+{file.added}</span>}
            {Number.isFinite(file?.removed) && <span className="tabular-nums text-destructive">−{file.removed}</span>}
          </div>
        )
      })}
    </div>
  ),
})

const Code = defineComponent({
  name: "Code",
  description: "Short code snippet with syntax highlighting (use plain fenced code outside openui for long files).",
  props: z.object({
    language: z.string().describe("e.g. \"ts\", \"python\", \"bash\""),
    code: z.string().describe("source; use \\n for new lines"),
  }),
  component: ({ props }) => {
    const code = props.code ?? ""
    return (
      <CodeBlock
        code={code}
        language={props.language || "text"}
        showLineNumbers={code.split("\n").length > 2}
        maxHeight={320}
      />
    )
  },
})

/* ── Interacción ────────────────────────────────────────────────── */

function FollowUpButtons({ prompts }: { prompts: string[] }) {
  const { t } = useTranslation("chat")
  const { sendPrompt, busy, pendingAttachments } = useOpenUiActions()
  // Con adjuntos pendientes, un clic se los llevaría a un turno que no es el
  // suyo: hay que enviarlos (o quitarlos) desde el composer primero.
  const disabled = !sendPrompt || busy || pendingAttachments
  return (
    <div
      className="flex flex-wrap gap-1.5"
      title={pendingAttachments ? t("artifacts.openui.followUpsBlocked") : undefined}
    >
      {prompts.map((prompt, idx) => (
        <button
          key={`${prompt}-${idx}`}
          type="button"
          disabled={disabled}
          onClick={() => sendPrompt?.(prompt)}
          className={cn(
            "inline-flex max-w-full items-center gap-1.5 rounded-full border border-(--dashboard-border) px-2.5 py-1 text-left text-xs text-foreground transition-colors",
            "hover:border-(--violet)/40 hover:bg-(--violet)/6 disabled:pointer-events-none disabled:opacity-50",
          )}
        >
          <MessageSquarePlus className="size-3.5 shrink-0 text-muted-foreground" />
          <span className="truncate">{prompt}</span>
        </button>
      ))}
    </div>
  )
}

const FollowUps = defineComponent({
  name: "FollowUps",
  description: "Suggested next questions as buttons; clicking one sends it as the user's next message. Place last, at most 4.",
  props: z.object({
    prompts: z.array(z.string()).describe("short follow-up messages, written as the user would"),
  }),
  component: ({ props }) => <FollowUpButtons prompts={list(props.prompts).filter((p) => typeof p === "string" && p.trim())} />,
})

/* ── Librería ───────────────────────────────────────────────────── */

export const phosonOpenUiLibrary = createLibrary({
  root: "Stack",
  components: [
    Stack,
    Card,
    Tabs,
    Tab,
    Divider,
    Text,
    Stat,
    Badge,
    Notice,
    KeyValue,
    Progress,
    Table,
    BarChart,
    Checklist,
    Steps,
    FileChanges,
    Code,
    FollowUps,
  ],
  componentGroups: [
    { name: "Layout", components: ["Stack", "Card", "Tabs", "Tab", "Divider"] },
    { name: "Text and status", components: ["Text", "Stat", "Badge", "Notice"] },
    { name: "Data", components: ["KeyValue", "Progress", "Table", "BarChart"] },
    { name: "Work and code", components: ["Checklist", "Steps", "FileChanges", "Code"] },
    { name: "Interaction", components: ["FollowUps"] },
  ],
})
