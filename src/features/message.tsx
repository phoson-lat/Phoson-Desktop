import {
  AlertCircle,
  Check,
  ChevronDown,
  CircleX,
  Copy,
  PanelRightOpen,
  RotateCcw,
  Square,
  Wrench,
} from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { memo, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";

import {
  MessageBubble,
  MessageBubbleContent,
} from "@/components/agents/message-bubble";
import { ImageGrid } from "@/components/image-grid";
import { MediaPreview } from "@/components/media-preview";
import { UploadedFiles } from "@/components/uploads-block";
import { MarkdownRenderer } from "@/components/ui/markdown-renderer";
import { Citations, type CitationItem } from "@/components/agents/citations";
import { FileDiff, type FileDiffLine } from "@/components/agents/file-diff";
import { IconSwap } from "@/components/agents/icon-swap";
import { Tooltip } from "@/components/motion/tooltip";
import { AgentActivity } from "@/components/agents/agent-activity";
import { ThinkingShimmer } from "@/components/agents/loading-states/thinking-shimmer";
import {
  ToolResult,
  ToolResultOutput,
  type ToolResultStatus,
} from "@/components/agents/tool-result";
import { useSmoothText } from "@/hooks/use-smooth-text";
import { additionsRows, diffStats, unifiedDiffRows, type DiffRow } from "@/lib/diff";
import { langFor } from "@/lib/code-lang";
import { fileUrlToPath } from "@/lib/files";
import {
  bashOutput,
  errorHeadline,
  formatDurationMs,
  toolDetail,
  toolGroupSummary,
  toolPresentation,
} from "@/lib/tool-labels";
import { EASE_OUT, SPRING_PRESS, SPRING_SWAP } from "@/lib/ease";
import { cn } from "@/lib/utils";
import {
  messageText,
  useSession,
  type ChatMessage,
  type MessagePart,
  type ToolCard,
} from "@/stores/session";
import { FILE_TOOLS, useFilePanel } from "@/stores/file-panel";

/** Estado de la tool en el vocabulario de `ToolResult` (beUI). */
const TOOL_STATUS: Record<ToolCard["status"], ToolResultStatus> = {
  running: "running",
  done: "success",
  error: "error",
};

/**
 * Entrada suave de una pieza del turno (tool, fila «escribiendo…», error,
 * fuentes, acciones): fundido y una caída corta. Solo anima lo que nace en
 * directo; el historial se pinta quieto, sin cascadas al abrir una sesión.
 */
function Appear({
  live,
  className,
  children,
}: {
  live: boolean;
  className?: string;
  children: ReactNode;
}) {
  const reduce = useReducedMotion() ?? false;
  // Se decide al montar: si nació en directo, anima una vez.
  const [animateIn] = useState(live);
  return (
    <motion.div
      className={className}
      initial={animateIn ? (reduce ? { opacity: 0 } : { opacity: 0, y: 6, filter: "blur(2px)" }) : false}
      animate={reduce ? { opacity: 1 } : { opacity: 1, y: 0, filter: "blur(0px)" }}
      transition={{ duration: reduce ? 0.12 : 0.32, ease: EASE_OUT }}
    >
      {children}
    </motion.div>
  );
}

/**
 * Llamada a herramienta con `ToolResult` (beUI): se abre mientras corre, se
 * pliega sola al terminar y lleva copiar. La fila se lee como una acción
 * («leyendo archivo · src/App.tsx · 1.2s»), igual que en el CLI; el nombre
 * crudo queda en el tooltip.
 *
 * Tools de escritura: la fila no despliega nada, abre el panel lateral (el
 * diff/archivo se ve ahí, en vivo y con comentarios para el agente). Por eso
 * ese `ToolResult` va controlado y cerrado.
 */
/** Tope de líneas del diff en el hilo; el resto, en el panel lateral. */
const MAX_DIFF_LINES = 400;

/**
 * Líneas del diff de una tool de archivo para `FileDiff` (beUI): `patch_file`
 * trae el antes y el después; `write_file` escribe el archivo entero, así que
 * todo son líneas añadidas. Sin argumentos legibles, `null` (fila normal).
 */
function fileDiffLines(
  name: string,
  args: Record<string, unknown> | undefined,
  moreLabel: (count: number) => string,
): { lines: FileDiffLine[]; additions: number; deletions: number; text: string } | null {
  let rows: DiffRow[] | null = null;
  if (name === "patch_file") {
    const before = args?.old_content;
    const after = args?.new_content;
    if (typeof before === "string" && typeof after === "string") rows = unifiedDiffRows(before, after);
  } else if (name === "write_file" && typeof args?.content === "string") {
    rows = additionsRows(args.content);
  }
  if (!rows || rows.length === 0) return null;
  const lines: FileDiffLine[] = rows.slice(0, MAX_DIFF_LINES).map((row, i) => ({
    id: String(i),
    type: row.kind === "add" ? "added" : row.kind === "del" ? "removed" : "context",
    oldLine: row.oldLine,
    newLine: row.newLine,
    content: row.text,
  }));
  if (rows.length > MAX_DIFF_LINES) {
    lines.push({ id: "more", type: "context", content: moreLabel(rows.length - MAX_DIFF_LINES) });
  }
  // Los totales salen de todas las filas, no solo de las que se muestran.
  const { adds, dels } = diffStats(rows);
  // El texto para copiar sale de TODAS las filas (sin el aviso «N líneas más»).
  const text = rows
    .map((row) =>
      row.kind === "hunk"
        ? row.text
        : (row.kind === "add" ? "+" : row.kind === "del" ? "-" : " ") + row.text,
    )
    .join("\n");
  return { lines, additions: adds, deletions: dels, text };
}

/**
 * `write_file` / `patch_file` con `FileDiff` (beUI): el cambio se lee en el
 * propio hilo (resaltado, `+N −M` y barra de proporción). Abierto mientras se
 * aplica y plegado al terminar; el historial llega plegado. El panel lateral
 * (archivo completo, vista previa) se abre con el botón de al lado.
 */
function FileDiffRow({
  tool,
  messageId,
  diff,
  path,
}: {
  tool: ToolCard;
  messageId: string;
  diff: { lines: FileDiffLine[]; additions: number; deletions: number; text: string };
  path: string;
}) {
  const { lines } = diff;
  const { t } = useTranslation("chat");
  const sessionId = useSession((s) => s.activeKey);
  const openFilePanel = useFilePanel((s) => s.open);
  const presentation = useMemo(() => toolPresentation(tool.name, t), [tool.name, t]);
  const Icon = presentation.icon;
  const running = tool.status === "running";
  const duration = !running && tool.durationMs ? formatDurationMs(tool.durationMs) : undefined;
  return (
    <div className="my-0.5">
      <FileDiff
        file={
          <>
            <span className="font-sans text-sm font-medium text-foreground">{presentation.verb}</span>{" "}
            <span className="text-muted-foreground">{path}</span>
          </>
        }
        icon={<Icon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />}
        lines={lines}
        stats={diff}
        status={running ? "streaming" : "complete"}
        defaultOpen={running}
        language={langFor(path)}
        maxHeight={320}
        copyText={diff.text}
        actions={
          <>
            {duration ? (
              <span className="text-xs tabular-nums text-muted-foreground/60">{duration}</span>
            ) : null}
            {sessionId ? (
              <Tooltip content={t("message.openFilePanel")} side="top">
                <button
                  type="button"
                  aria-label={t("message.openFilePanel")}
                  onClick={() => openFilePanel({ sessionId, messageId, toolId: tool.id })}
                  className="grid size-7 place-items-center rounded-full text-muted-foreground outline-none transition-colors hover:bg-foreground/[0.06] hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <PanelRightOpen className="size-3.5" />
                </button>
              </Tooltip>
            ) : null}
          </>
        }
      />
    </div>
  );
}

function ToolRow({ tool, messageId }: { tool: ToolCard; messageId: string }) {
  const { t } = useTranslation("chat");
  const toolArgs = tool.args as Record<string, unknown> | undefined;
  const diff = useMemo(
    () =>
      tool.status === "error"
        ? null
        : fileDiffLines(tool.name, toolArgs, (count) => t("tools.diffMore", { count })),
    [tool.status, tool.name, toolArgs, t],
  );
  const diffPath = typeof toolArgs?.path === "string" ? toolArgs.path : undefined;
  if (diff && diffPath) {
    return <FileDiffRow tool={tool} messageId={messageId} diff={diff} path={diffPath} />;
  }
  return <ToolResultRow tool={tool} messageId={messageId} />;
}

/** Cualquier otra tool (o una de archivo que falló): fila de `ToolResult`. */
function ToolResultRow({ tool, messageId }: { tool: ToolCard; messageId: string }) {
  const { t } = useTranslation("chat");
  const [open, setOpen] = useState(false);
  const isFileTool = FILE_TOOLS.has(tool.name);
  const sessionId = useSession((s) => s.activeKey);
  const openFilePanel = useFilePanel((s) => s.open);
  const args = tool.args as Record<string, unknown> | undefined;
  const filePath = typeof args?.path === "string" ? args.path : undefined;
  // `view_media` (antes `view_image`) recibe la ruta en los args (el resultado
  // de la tool solo lleva texto), así que la previsualización se resuelve desde
  // aquí. Puede llegar como `file://…` (menciones): se normaliza a ruta local
  // para leerla y abrirla.
  const isMediaViewer = tool.name === "view_media" || tool.name === "view_image";
  const imagePath = isMediaViewer && filePath ? fileUrlToPath(filePath) : undefined;
  // El verbo viene del catálogo, así que `t` entra en las dependencias: al
  // cambiar de idioma se recalcula.
  const presentation = useMemo(() => toolPresentation(tool.name, t), [tool.name, t]);
  const detail = useMemo(() => toolDetail(tool.name, args), [tool.name, args]);
  // `bash` como en el CLI: sin escapes de terminal. El resto, tal cual.
  const output = useMemo(() => {
    if (tool.error) return tool.error;
    if (!tool.result) return "";
    return tool.name === "bash" ? bashOutput(tool.result).all.join("\n") : tool.result;
  }, [tool.error, tool.result, tool.name]);
  const ToolIcon = presentation.icon;
  // Como en el CLI: la duración cierra la fila (0 = desconocida).
  const duration =
    tool.status !== "running" && tool.durationMs ? formatDurationMs(tool.durationMs) : undefined;

  return (
    <div className="my-0.5" title={isFileTool ? t("message.openFilePanel") : tool.name}>
      <ToolResult
        title={presentation.verb}
        tool={detail}
        meta={duration}
        status={TOOL_STATUS[tool.status]}
        kind={tool.name === "bash" ? "terminal" : "custom"}
        icon={isFileTool ? <PanelRightOpen className="size-3.5" /> : <ToolIcon className="size-3.5" />}
        // El historial llega cerrado; una tool en curso se abre y se pliega al acabar.
        defaultOpen={!isFileTool && tool.status === "running"}
        {...(isFileTool
          ? {
              open: false,
              // Solo el clic pide `true`; un cambio de estado puede pedir `false`.
              onOpenChange: (next: boolean) => {
                if (next && sessionId) openFilePanel({ sessionId, messageId, toolId: tool.id });
              },
            }
          : { onOpenChange: setOpen })}
        maxHeight={288}
        copyText={output || undefined}
      >
        {imagePath ? <MediaPreview path={imagePath} /> : null}
        {output ? (
          <ToolResultOutput language="text" className={cn(tool.error && "text-destructive")}>
            {output}
          </ToolResultOutput>
        ) : null}
      </ToolResult>
      {/* El fallo se lee sin desplegar: su primera línea bajo la fila (CLI). */}
      {tool.status === "error" && tool.error && !open ? (
        <p className="truncate pr-2 pl-6 font-mono text-[0.7rem] text-destructive" title={tool.error}>
          {errorHeadline(tool.error)}
        </p>
      ) : null}
    </div>
  );
}

/** Racha de tools consecutivas (entre dos trozos de texto del agente). */
type MessageSegment =
  | { kind: "text"; text: string; index: number }
  | { kind: "tools"; tools: ToolCard[]; index: number };

/** Agrupa las partes en texto y rachas de tools, conservando el orden. */
const segmentParts = (parts: MessagePart[]): MessageSegment[] => {
  const out: MessageSegment[] = [];
  parts.forEach((part, index) => {
    const prev = out[out.length - 1];
    if (part.kind === "text") out.push({ kind: "text", text: part.text, index });
    else if (prev?.kind === "tools") prev.tools.push(part.tool);
    else out.push({ kind: "tools", tools: [part.tool], index });
  });
  return out;
};

/**
 * Racha de tools: mientras corre (o si es una sola) se ve llamada a llamada; una
 * vez cerrada se pliega en una línea, como el modo `summary` del `/details` del
 * CLI: «⚙ 4 herramientas usadas · bash ×2, read_file, grep · ✗ 1 error · 3.2s».
 * Al desplegarla vuelven las filas de cada llamada.
 */
function ToolGroup({
  tools,
  closed,
  messageId,
  live,
}: {
  tools: ToolCard[];
  closed: boolean;
  messageId: string;
  /** El turno está en curso: las filas nuevas entran con `Appear`. */
  live: boolean;
}) {
  const { t } = useTranslation("chat");
  const reduce = useReducedMotion() ?? false;
  const [open, setOpen] = useState(false);
  const foldable = closed && tools.length > 1 && tools.every((tool) => tool.status !== "running");
  const summary = useMemo(() => toolGroupSummary(tools), [tools]);
  const expanded = !foldable || open;
  // La misma estructura antes y después de plegarse: al terminar el turno las
  // filas se recogen (altura animada) bajo el resumen en vez de desaparecer de
  // golpe y dar un salto en el hilo.
  return (
    <div className="my-0.5">
      <AnimatePresence initial={false}>
        {foldable ? (
          <motion.div
            key="summary"
            initial={reduce ? { opacity: 0 } : { opacity: 0, height: 0 }}
            animate={reduce ? { opacity: 1 } : { opacity: 1, height: "auto" }}
            exit={reduce ? { opacity: 0 } : { opacity: 0, height: 0 }}
            transition={{ duration: reduce ? 0.12 : 0.28, ease: EASE_OUT }}
            className="overflow-hidden"
          >
            <button
              type="button"
              onClick={() => setOpen((o) => !o)}
              aria-expanded={open}
              className="group flex h-7 w-full min-w-0 items-center gap-1.5 rounded-full text-left text-sm font-medium text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
            >
              <Wrench className="size-3.5 shrink-0" aria-hidden />
              <span className="shrink-0">{t("tools.group", { count: summary.count })}</span>
              <span className="min-w-0 truncate font-mono text-[11px] font-normal text-muted-foreground/55">
                {summary.names.join(", ")}
              </span>
              {summary.errors > 0 ? (
                <span className="inline-flex shrink-0 items-center gap-1 text-[11px] text-destructive">
                  <CircleX className="size-3" aria-hidden />
                  {t("tools.errors", { count: summary.errors })}
                </span>
              ) : null}
              {summary.totalMs > 0 ? (
                <span className="shrink-0 text-xs font-normal tabular-nums text-muted-foreground/60">
                  {formatDurationMs(summary.totalMs)}
                </span>
              ) : null}
              <motion.span
                aria-hidden
                animate={{ rotate: open ? 180 : 0 }}
                transition={reduce ? { duration: 0 } : SPRING_SWAP}
                className="inline-flex shrink-0 text-muted-foreground/70 group-hover:text-foreground"
              >
                <ChevronDown className="size-3.5" />
              </motion.span>
            </button>
          </motion.div>
        ) : null}
      </AnimatePresence>
      <motion.div
        initial={false}
        animate={reduce ? { opacity: expanded ? 1 : 0 } : { height: expanded ? "auto" : 0, opacity: expanded ? 1 : 0 }}
        transition={{ duration: reduce ? 0 : expanded ? 0.26 : 0.32, ease: EASE_OUT }}
        className={cn("overflow-hidden", reduce && !expanded && "hidden")}
        aria-hidden={!expanded}
        inert={!expanded}
      >
        <div
          className={cn(
            "border-l pl-0 transition-[margin,padding,border-color] duration-300",
            foldable ? "ml-1.5 border-border/60 pl-3" : "ml-0 border-transparent",
          )}
        >
          {tools.map((tool, i) => (
            <Appear key={`tool-${tool.id}-${i}`} live={live}>
              <ToolRow tool={tool} messageId={messageId} />
            </Appear>
          ))}
        </div>
      </motion.div>
    </div>
  );
}

/**
 * «✍ escribiendo archivo…»: el modelo está redactando una llamada a tool.
 *
 * Mientras genera argumentos largos (un `write_file` de 200 líneas, un `bash`
 * enorme) el engine no emite nada visible hasta que la tool arranca; el evento
 * `AgentToolComposingEvent` (I-128) solo trae el nombre, y con él se da
 * feedback real en vez de dejar la respuesta muda. Si es una tool de escritura,
 * la fila abre el panel lateral (que enganchará con la tool en cuanto exista).
 */
function ComposingRow({ tool, messageId }: { tool: string; messageId: string }) {
  const { t } = useTranslation("chat");
  const sessionId = useSession((s) => s.activeKey);
  const openFilePanel = useFilePanel((s) => s.open);
  const { verb, icon: Icon } = toolPresentation(tool, t);
  const isFileTool = FILE_TOOLS.has(tool);

  // `ToolResult` en curso, como la tool que está por nacer; aún no hay salida,
  // así que no despliega nada. En tools de escritura, el clic abre el panel.
  return (
    <div className="my-0.5" title={isFileTool ? t("message.openFilePanel") : tool}>
      <ToolResult
        title={verb}
        tool={tool}
        status="running"
        icon={isFileTool ? <PanelRightOpen className="size-3.5" /> : <Icon className="size-3.5" />}
        open={false}
        onOpenChange={(next) => {
          if (next && isFileTool && sessionId) openFilePanel({ sessionId, messageId });
        }}
      >
        {null}
      </ToolResult>
    </div>
  );
}

/**
 * Acción discreta por mensaje (copiar / regenerar), con el aspecto de las
 * acciones de `StreamingResponse` (beUI): botón redondo, tooltip y pulsación.
 * Sin 👍/👎: la valoración no tendría adónde ir.
 */
function MessageAction({
  label,
  onClick,
  children,
}: {
  label: string;
  onClick: () => void;
  children: ReactNode;
}) {
  const reduce = useReducedMotion() ?? false;
  return (
    <Tooltip content={label} side="top">
      <motion.button
        type="button"
        onClick={onClick}
        aria-label={label}
        whileTap={reduce ? undefined : { scale: 0.95 }}
        transition={SPRING_PRESS}
        className="grid size-7 place-items-center rounded-full text-muted-foreground outline-none transition-colors hover:bg-foreground/[0.06] hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
      >
        {children}
      </motion.button>
    </Tooltip>
  );
}

/** Botón «copiar» con confirmación breve (agente y turno del usuario). */
function CopyAction({ getText, label }: { getText: () => string; label: string }) {
  const { t } = useTranslation("common");
  const [copied, setCopied] = useState(false);
  return (
    <MessageAction
      label={copied ? t("actions.copied") : label}
      onClick={() => {
        void navigator.clipboard.writeText(getText()).then(() => {
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        });
      }}
    >
      <IconSwap id={copied ? "copied" : "copy"}>
        {copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
      </IconSwap>
    </MessageAction>
  );
}

/** Dominio legible de una URL (sin `www.`), o `null` si no es http(s). */
const hostOf = (url: string): string | null => {
  try {
    const u = new URL(url);
    return u.protocol === "http:" || u.protocol === "https:" ? u.hostname.replace(/^www\./, "") : null;
  } catch {
    return null;
  }
};

/** Ruta legible; si trae escapes `%` mal formados, se deja tal cual. */
const readablePath = (pathname: string): string => {
  try {
    return decodeURI(pathname);
  } catch {
    return pathname;
  }
};

/**
 * Fuentes web que consultó el agente en este turno: las URLs que abrió
 * (`web_fetch`) y las que devolvió la búsqueda (`web_search`, reconocidas en el
 * texto del resultado). Solo cuentan las llamadas terminadas con resultado: una
 * descarga que se pidió pero no llegó (turno interrumpido, historial sin
 * respuesta) no es una fuente consultada. Sin adivinar qué afirmación sale de
 * qué fuente.
 */
function webSources(parts: MessagePart[]): CitationItem[] {
  const urls: string[] = [];
  for (const part of parts) {
    if (part.kind !== "tool" || part.tool.status !== "done") continue;
    const { name, args, result } = part.tool;
    if (!result?.trim()) continue;
    if (name === "web_fetch") {
      const url = (args as Record<string, unknown> | undefined)?.url;
      if (typeof url === "string") urls.push(url);
    } else if (name === "web_search") {
      // Las URLs sacadas del texto pueden arrastrar la puntuación de la frase;
      // solo a estas se les recorta. La de `web_fetch` va exacta.
      urls.push(
        ...(result.match(/https?:\/\/[^\s)\]>"'`]+/g) ?? []).map((u) => u.replace(/[.,;:]+$/, "")),
      );
    }
  }
  const seen = new Set<string>();
  const sources: CitationItem[] = [];
  for (const url of urls) {
    const host = hostOf(url);
    if (!host || seen.has(url)) continue;
    seen.add(url);
    const path = readablePath(new URL(url).pathname).replace(/\/$/, "");
    sources.push({ id: `src-${sources.length}`, title: path ? `${host}${path}` : host, domain: host, url });
    if (sources.length >= 12) break;
  }
  return sources;
}

/**
 * Bloque de texto del agente. Durante el streaming el texto se revela con ritmo
 * constante (`useSmoothText`: palabra a palabra, ≤20 repintados/s) en vez de a
 * ráfagas; el valor final se pinta exacto al terminar el turno.
 */
function TextBlock({ text, streaming }: { text: string; streaming: boolean }) {
  const shown = useSmoothText(text, streaming);
  return (
    <div className="text-[0.9375rem] text-foreground">
      <MarkdownRenderer content={shown} streaming={streaming} />
    </div>
  );
}

/**
 * Tarjeta de un comando shell (`!` del composer): la línea del comando y su
 * salida cruda. Mientras corre muestra spinner; si falló (denegado, timeout,
 * spawn) pinta el error. La salida la comparte el sidecar con el agente en el
 * siguiente mensaje (contexto shell), igual que en el CLI.
 */
function ShellRunCard({ shell }: { shell: NonNullable<ChatMessage["shell"]> }) {
  const { t } = useTranslation("chat");
  const output = shell.error ? shell.error : shell.output || t("message.shellEmpty");
  // `ToolResult` en modo terminal, igual que el `bash` del agente; queda abierto
  // al terminar porque la salida es justo lo que pediste ver.
  return (
    <div className="w-full">
      <ToolResult
        kind="terminal"
        title={toolPresentation("bash", t).verb}
        tool={`!${shell.command}`}
        meta={shell.durationMs != null && !shell.running ? formatDurationMs(shell.durationMs) : undefined}
        status={shell.running ? "running" : shell.error ? "error" : "success"}
        collapseOnComplete={false}
        maxHeight={256}
        copyText={shell.running ? undefined : output}
      >
        {shell.running ? (
          <ThinkingShimmer className="text-xs">{t("message.shellRunning")}</ThinkingShimmer>
        ) : (
          <ToolResultOutput language="text" className={cn(shell.error && "text-destructive")}>
            {output}
          </ToolResultOutput>
        )}
      </ToolResult>
      <p className="mt-1 pl-6 text-[0.62rem] text-muted-foreground">{t("message.shellNote")}</p>
    </div>
  );
}

/**
 * Razonamiento del modelo con `AgentActivity` (beUI): mientras piensa, el texto
 * se desliza bajo «Pensando…»; al terminar se pliega en «Pensó durante 4 s».
 * La duración se mide aquí (el engine no la manda); en el historial no se
 * conoce, y el resumen dice «un momento», como antes.
 */
function ReasoningActivity({ text, streaming }: { text: string; streaming: boolean }) {
  const { t } = useTranslation("chat");
  const startedAt = useRef<number | null>(streaming ? Date.now() : null);
  const [seconds, setSeconds] = useState<number | null>(null);
  useEffect(() => {
    if (streaming) {
      startedAt.current ??= Date.now();
    } else if (startedAt.current != null) {
      setSeconds(Math.max(1, Math.round((Date.now() - startedAt.current) / 1000)));
      startedAt.current = null;
    }
  }, [streaming]);
  const shown = useSmoothText(text, streaming);

  return (
    <AgentActivity
      className="mb-1"
      status={streaming ? "working" : "complete"}
      duration={seconds ?? 0}
      // Sin duración medida (historial) no se inventa una cifra.
      summary={
        seconds == null
          ? t("reasoning.duration.label", { duration: t("reasoning.duration.moment") })
          : undefined
      }
      maxHeight={288}
      items={[
        {
          id: "reasoning",
          type: "text",
          content: (
            <MarkdownRenderer
              content={shown}
              streaming={streaming}
              className="text-[0.82rem] text-muted-foreground"
            />
          ),
        },
      ]}
    />
  );
}

/** ¿Merece «Ver más»? El botón de beUI sale siempre, así que solo en textos largos. */
const isLongText = (text: string) => text.length > 700 || text.split("\n").length > 8;

function MessageRowView({
  message,
  isLast,
  onRegenerate,
}: {
  message: ChatMessage;
  isLast?: boolean;
  onRegenerate?: () => void;
}) {
  const { t } = useTranslation(["chat", "common"]);
  // Antes del `return` del turno del usuario: los hooks, siempre en el mismo orden.
  const sources = useMemo(() => webSources(message.parts), [message.parts]);
  if (message.role === "user") {
    // Comando shell (`!`): tarjeta de comando+salida, no una burbuja de texto.
    if (message.shell) {
      return <ShellRunCard shell={message.shell} />;
    }
    return (
      <div data-slot="message" data-from="user" className="group/msg flex flex-col items-end gap-1">
        {message.images && message.images.length > 0 && (
          <ImageGrid paths={message.images} className="justify-end" />
        )}
        {message.uploads && message.uploads.length > 0 && (
          <UploadedFiles files={message.uploads} />
        )}
        {message.text.trim() ? (
          // `MessageBubble` (beUI) con el aspecto de siempre de Phoson: gris de
          // superficie con hairline (variante `surface`); entra con un pop al
          // enviarse. Un mensaje largo (un log pegado) no empuja la
          // conversación: la burbuja tiene alto máximo y scroll propio.
          <MessageBubble variant="surface" align="end" animateIn={isLast} className="max-w-[76%] items-end">
            <MessageBubbleContent className="max-w-full px-4 py-2.5 text-[0.9375rem] leading-[1.65]">
              {isLongText(message.text) ? (
                <div
                  // Enfocable para poder desplazarlo con el teclado.
                  tabIndex={0}
                  role="region"
                  aria-label={t("message.userLong")}
                  className="-mr-2 max-h-72 overflow-y-auto whitespace-pre-wrap break-words pr-2 outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-md"
                >
                  {message.text}
                </div>
              ) : (
                <div className="whitespace-pre-wrap break-words">{message.text}</div>
              )}
            </MessageBubbleContent>
          </MessageBubble>
        ) : null}
        {/* Acciones del turno del usuario: antes solo el agente las tenía, así que
            recopiar lo que escribiste obligaba a seleccionar el texto a mano. */}
        <div className="flex items-center gap-0.5 opacity-0 transition-opacity focus-within:opacity-100 group-hover/msg:opacity-100">
          <CopyAction getText={() => message.text} label={t("message.copyUser")} />
        </div>
      </div>
    );
  }

  // Agente: sin tarjeta. Se renderizan las partes EN ORDEN (texto y tools
  // intercalados, tal como los emite el bucle ReAct del engine).
  const lastIndex = message.parts.length - 1;
  const reasoning = message.reasoning ?? "";
  // El razonamiento precede a la acción: en cuanto aparece texto o una tool,
  // "pensar" ha terminado (y el bloque se cierra solo).
  const outputStarted = message.parts.length > 0;
  const reasoningStreaming =
    message.status === "streaming" && reasoning.length > 0 && !outputStarted;
  // Tool en redacción (`AgentToolComposingEvent`): información más concreta que
  // un "Pensando…", así que la sustituye cuando llega.
  const composing = message.status === "streaming" ? message.composingTool : undefined;
  // ¿Se ha visto este turno en directo? Lo que aparezca después (fuentes,
  // acciones, error) entra animado; en el historial, todo quieto.
  const live = message.status === "streaming";
  const sawLive = useRef(live);
  if (live) sawLive.current = true;

  return (
    <div data-slot="message" data-from="assistant" className="group/msg flex flex-col">
      {reasoning && (
        <Appear live={live}>
          <ReasoningActivity text={reasoning} streaming={reasoningStreaming} />
        </Appear>
      )}

      {message.parts.length === 0 ? (
        // Aún sin salida: o el modelo piensa de verdad, o ya está escribiendo
        // la llamada a una tool.
        composing ? (
          <Appear key="composing" live={live}>
            <ComposingRow tool={composing} messageId={message.id} />
          </Appear>
        ) : (
          message.status === "streaming" && !reasoning && (
            <Appear key="thinking" live={live} className="flex h-7 items-center text-sm text-muted-foreground">
              <span aria-live="polite">
                <ThinkingShimmer />
              </span>
            </Appear>
          )
        )
      ) : (
        <>
          {segmentParts(message.parts).map((segment, i, segments) =>
            segment.kind === "tools" ? (
              <ToolGroup
                key={`tools-${segment.tools[0].id}-${segment.index}`}
                tools={segment.tools}
                // Cerrada = ya hay texto después o el turno terminó (= CLI).
                closed={i < segments.length - 1 || message.status !== "streaming"}
                messageId={message.id}
                live={live}
              />
            ) : (
              <TextBlock
                key={`text-${segment.index}`}
                text={segment.text}
                // Solo el último bloque (el que aún llega) se renderiza en modo stream.
                streaming={message.status === "streaming" && segment.index === lastIndex}
              />
            ),
          )}
          {composing ? (
            <Appear key="composing" live={live}>
              <ComposingRow tool={composing} messageId={message.id} />
            </Appear>
          ) : null}
        </>
      )}

      {/* Fallo del turno: se pinta aparte del contenido (el error NO es texto del
          modelo) con la salida para reintentar desde el mismo sitio. */}
      {message.status === "error" && (
        <Appear live={sawLive.current}>
        <MessageBubble variant="danger" align="start" className="mt-2" role="status">
          <MessageBubbleContent className="max-w-full">
            <div className="flex items-start gap-2 text-xs">
              <AlertCircle className="mt-0.5 size-3.5 shrink-0" aria-hidden />
              <div className="min-w-0 flex-1">
                <p className="font-medium">{t("message.turnFailed")}</p>
                <p className="mt-0.5 break-words text-muted-foreground">
                  {message.error ?? t("message.noDetail")}
                </p>
              </div>
              {isLast && onRegenerate && (
                <button
                  type="button"
                  onClick={onRegenerate}
                  className="inline-flex h-7 shrink-0 items-center gap-1 rounded-full px-2.5 font-medium text-destructive transition-colors hover:bg-destructive/10"
                >
                  <RotateCcw className="size-3" aria-hidden />
                  {t("common:actions.retry")}
                </button>
              )}
            </div>
          </MessageBubbleContent>
        </MessageBubble>
        </Appear>
      )}

      {/* Turno detenido por el usuario: nota discreta (el contenido ya emitido se
          conserva). «Continuar» necesitaría un turno de continuación en el engine. */}
      {message.status === "cancelled" && (
        <div className="mt-2 flex items-center gap-2 text-xs text-muted-foreground">
          <Square className="size-3 shrink-0" aria-hidden />
          <span>{t("message.stoppedByYou")}</span>
        </div>
      )}

      {/* Fuentes web consultadas (si las hubo), plegadas en «N fuentes». */}
      {message.status !== "streaming" && sources.length > 0 && (
        <Appear live={sawLive.current}>
          <Citations citations={sources} className="mt-2" />
        </Appear>
      )}

      {/* Acciones: en el último turno, siempre a la vista (como beUI al
          terminar una respuesta); en los anteriores, al pasar el ratón. */}
      {message.status !== "streaming" && (
        <Appear
          live={sawLive.current}
          className={cn(
            "mt-1 flex items-center gap-0.5 transition-opacity",
            !isLast && "opacity-0 focus-within:opacity-100 group-hover/msg:opacity-100",
          )}
        >
          <CopyAction getText={() => messageText(message)} label={t("message.copyReply")} />
          {isLast && onRegenerate && (
            <MessageAction label={t("message.regenerate")} onClick={onRegenerate}>
              <RotateCcw className="size-3.5" />
            </MessageAction>
          )}
        </Appear>
      )}
    </div>
  );
}

/**
 * Memoizado: durante el streaming solo cambia el ÚLTIMO mensaje (el store
 * conserva la identidad del resto), así que los anteriores no se re-renderizan
 * ni vuelven a parsear su markdown en cada flush del rAF.
 */
export const MessageRow = memo(MessageRowView);
