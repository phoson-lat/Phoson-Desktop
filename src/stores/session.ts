/**
 * Store multi-sesión (zustand). Traduce las notificaciones del bridge a estado de
 * UI, enrutando por `sessionId` (decisión #5: N sesiones concurrentes, cada una
 * con su propio `PhosonRepl` en el sidecar).
 *
 * Nota: `AgentTokenEvent` llega a alta frecuencia; se acumula por sesión y se
 * hace flush por rAF para no re-renderizar por token.
 */

import { create } from "zustand";
import { isRemoteMode, remoteWorkspace, remoteUrl } from "../bridge/connection";
import { useProjects, normalizeEndpoint, normalizeWorkspace } from "./projects";

import { phoson, bindSessionWorkspace, unbindSessionWorkspace, setCurrentWorkspace, getCurrentWorkspace } from "../bridge/client";
import { logAction, logError, logEvent } from "../lib/log";
import i18n from "../lib/i18n";
import { basenameOf, fileUrlToPath, isImageFile, isInlineSource } from "../lib/files";
import { cleanSessionTitle } from "../lib/session-title";
import { withBackoff } from "../lib/recovery";
import type {
  AgentEvent,
  Attachment,
  InitResult,
  ConfirmRequest,
  NotifyMessage,
  PluginBlock,
  PeerSessionOptions,
  RunMetrics,
  SubagentTask,
  ToolCatalog,
  UploadedFile,
  JumpCandidate,
} from "../bridge/protocol";

export interface ToolCard {
  id: string;
  name: string;
  args?: unknown;
  result?: string;
  error?: string | null;
  status: "running" | "done" | "error";
  /**
   * Duración de la llamada en ms (`duration_ms` del evento; en un replay, la
   * que el engine guardó en el árbol). 0/ausente = desconocida (sesiones
   * anteriores a que se persistieran): la fila no la pinta, como el CLI.
   */
  durationMs?: number;
}

/**
 * Parte de un mensaje del agente, **en orden de llegada**: el engine emite
 * texto y tools intercalados (iteraciones del ReAct), y hay que respetarlo.
 */
export type MessagePart =
  | { kind: "text"; text: string }
  | { kind: "tool"; tool: ToolCard };

/**
 * Comando shell (`!` del composer, como el CLI): se ejecuta fuera del turno
 * del agente y su salida queda en cola para acompañar el siguiente mensaje.
 * Se pinta como una tarjeta propia (comando + salida), no como un turno.
 */
export interface ShellRun {
  command: string;
  /** Salida cruda (stdout+stderr); ausente mientras corre o si falló. */
  output?: string;
  /** Motivo del fallo (denegado / timeout / spawn); ausente si salió bien. */
  error?: string;
  durationMs?: number;
  /** Aún en ejecución: la tarjeta muestra spinner en vez de salida. */
  running?: boolean;
}

/**
 * Une bloques de texto **adyacentes** en uno solo (nunca a través de una tool).
 *
 * El engine/el replay pueden emitir varios `TextBlock` seguidos para un mismo
 * turno; sin fusionarlos, cada uno se renderiza como su propio bloque markdown
 * (párrafos cortados, y solo el último en modo stream). Es puramente cosmético:
 * no altera el orden respecto a las tool calls.
 */
export function mergeTextParts(parts: MessagePart[]): MessagePart[] {
  const out: MessagePart[] = [];
  for (const part of parts) {
    const prev = out[out.length - 1];
    if (part.kind === "text" && prev?.kind === "text") {
      out[out.length - 1] = { kind: "text", text: prev.text + part.text };
    } else {
      out.push(part);
    }
  }
  return out;
}

export interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  /** Texto del turno del usuario (el agente usa `parts`). */
  text: string;
  /** Contenido del agente en orden: texto y tool calls intercalados. */
  parts: MessagePart[];
  reasoning?: string;
  /** Archivos subidos al workspace referenciados en este turno (mensajes de usuario). */
  uploads?: UploadedFile[];
  /**
   * Comando shell (`!`) ejecutado desde este mensaje de usuario: tarjeta de
   * comando + salida. Ausente en los turnos normales.
   */
  shell?: ShellRun;
  /**
   * Imágenes adjuntadas por el usuario en este turno (rutas locales del engine).
   * Se previsualizan como miniaturas en el mensaje.
   */
  images?: string[];
  /**
   * Tool que el modelo está redactando en este momento
   * (`AgentToolComposingEvent`): se muestra «escribiendo archivo…» mientras
   * llegan los argumentos, antes de que la tool exista como tarjeta.
   */
  composingTool?: string;
  /** Índice del slot de la llamada en redacción (el modelo puede redactar dos). */
  composingIndex?: number;
  status: "streaming" | "done" | "error" | "cancelled";
  /**
   * Motivo del fallo del turno (`AgentErrorEvent`, `errorCode` del engine o la
   * RPC rota). Se pinta como bloque aparte bajo el contenido: no es texto del
   * modelo y no debe confundirse con su respuesta.
   */
  error?: string;
}

/** Texto plano de un mensaje (usado para títulos y previews). */
export const messageText = (m: ChatMessage): string =>
  m.role === "user" ? m.text : m.parts.filter((p) => p.kind === "text").map((p) => p.text).join("");

export interface SessionView {
  key: string;
  /** Título de la sesión (heurístico al primer mensaje y, luego, del modelo). */
  title?: string;
  engineId?: string;
  messages: ChatMessage[];
  metrics: RunMetrics | null;
  confirmations: ConfirmRequest[];
  notifications: NotifyMessage[];
  attachments: Attachment[];
  sending: boolean;
  /**
   * Compactación en curso. Mientras dura no se envían turnos: el bridge los
   * rechazaría y el historial compactado borraría luego el mensaje de la vista.
   */
  compacting?: boolean;
  /** Workspace (cwd del sidecar) al que pertenece esta sesión. */
  workspace: string;
  /** Identidad peers si la sesión pertenece a Equipos. */
  peer?: PeerSessionOptions;
  /** Subtareas (subagentes) en curso o finalizadas de este turno. */
  subagents: SubagentTask[];
  /**
   * Bloques de UI vivos publicados por plugins (`UiBlock`), por `blockId`:
   * se actualizan en sitio y se limpian al empezar un turno nuevo.
   */
  pluginBlocks: Record<string, PluginBlock>;
  /** Archivos no nativos subidos al workspace (se referencian en el prompt). */
  uploads: UploadedFile[];
  /**
   * Adjuntos aún en vuelo (`addFiles` antes de que el engine o el workspace
   * los acepten): todavía no están en `attachments`/`uploads`, pero se
   * pegarán al siguiente turno, así que cuentan como pendientes.
   */
  attaching?: number;
}

interface SessionState {
  ready: boolean;
  activeKey: string | null;
  order: string[];
  sessions: Record<string, SessionView>;
  /** Nombres de las tools que el engine ofrece (de `initialize`), sin duplicados. */
  availableTools: string[];
  /** Cuántas tools quedaron enmascaradas: si >0, `availableTools` está recortada. */
  maskedTools: number;
  /**
   * Refresca el catálogo de tools sin reiniciar. Lo usan las secciones que
   * cambian plugins (Ajustes › Plugins): el sidecar reconstruye los engines y
   * devuelve el catálogo al día, en vez de dejar el del arranque.
   */
  applyToolCatalog: (tools: ToolCatalog) => void;
  init: () => Promise<void>;
  /**
   * Rearma el sidecar de un workspace y reabre sus sesiones persistidas.
   * Devuelve el mapa id efímero anterior → nuevo para conservar los borradores;
   * `null` indica que el health check no llegó a responder.
   */
  recoverWorkspace: (workspace: string) => Promise<Record<string, string> | null>;
  /**
   * Envía un turno. `reattach` son rutas de imágenes que hay que volver a
   * adjuntar antes de arrancarlo (al regenerar, el engine ya las consumió).
   */
  send: (text: string, reattach?: string[], options?: SendOptions) => Promise<void>;
  /**
   * Ejecuta un comando shell (`!` del composer, como el CLI): pinta una tarjeta
   * de comando+salida y, en el sidecar, deja la salida en cola para acompañar el
   * siguiente mensaje del agente. No es un turno: no marca `sending`.
   */
  runShell: (command: string) => Promise<void>;
  cancel: () => Promise<void>;
  /** Repite el último turno de usuario (undo en el engine + reenvío). */
  regenerate: () => Promise<void>;
  /** Deshace el último turno de usuario. Devuelve `true` si se hizo. */
  undoLastTurn: () => Promise<boolean>;
  /** Salta a un turno de usuario previo (rewind). */
  jumpToTurn: (userNodeId: string) => Promise<boolean>;
  /**
   * Turnos de usuario del camino activo (más nuevo primero) para el picker de
   * rewind (ESC×2). Cada uno trae `preview` (lista) y `text` (prefill de
   * "editar mensaje"). `[]` si la sesión aún no tiene turnos rewindables.
   */
  rewindCandidates: () => Promise<JumpCandidate[]>;
  /** Compacta el contexto; devuelve before/after (o null si falló). */
  compactContext: (profile?: string) => Promise<{ before: number; after: number } | null>;
  newSession: (workspace?: string | null, peer?: PeerSessionOptions) => Promise<string>;
  openSession: (engineId: string, workspace?: string | null, peer?: PeerSessionOptions) => Promise<string>;
  closeSession: (key: string) => Promise<void>;
  setActive: (key: string) => void;
  respondConfirm: (requestId: string, decision: "yes" | "always" | "no") => Promise<void>;
  /**
   * Responde una interacción de plugin (`questions`/`select`/`form`); el payload
   * se interpreta en `GuiConfirmation` según el `kind` de la petición.
   */
  respondInteraction: (requestId: string, payload: Record<string, unknown>) => Promise<void>;
  /** Adjuntos: pegar, arrastrar o elegir archivos. */
  loadAttachments: () => Promise<void>;
  addFiles: (files: File[]) => Promise<void>;
  removeAttachment: (path: string) => Promise<void>;
  /** Quita de la lista un archivo subido al workspace. */
  removeUpload: (path: string) => void;
  /** Primer arranque sin proveedor configurado. */
  onboardingNeeded: boolean;
  /** Vuelve a abrir el onboarding (limpia el flag de "ya visto"). */
  startOnboarding: () => void;
  /** Error de arranque (si `initialize` falló tras los reintentos). */
  bootError: string | null;
  /** Workspace del agente activo (cwd del sidecar de esa sesión). */
  cwd: string;
  /** Refresca el workspace del sidecar activo. */
  loadCwd: () => Promise<void>;
  /** Activa una conversación del workspace o crea una si no hay ninguna abierta. */
  setWorkspace: (path: string) => Promise<string>;
  finishOnboarding: () => void;
}

const uid = () => Math.random().toString(36).slice(2, 10);

/** Catálogo de tools sin repetidos (dos plugins pueden aportar la misma). */
const dedupeTools = (visible: string[]) => Array.from(new Set(visible));

/** Recuerda el último workspace para reabrirlo al arrancar. */
const rememberWorkspace = (path: string) => {
  // Abrir una conversación ajena al proyecto vuelve a «todas» sin reasignarla.
  const endpoint = normalizeEndpoint(isRemoteMode() ? remoteUrl() ?? "remote" : "local");
  const catalog = useProjects.getState();
  const selected = catalog.projects.find(p => p.id === catalog.selectedProjectIds[endpoint]);
  if (selected && normalizeWorkspace(selected.workspace) !== normalizeWorkspace(path)) {
    catalog.selectProject(null, endpoint);
  }
  if (!path || isRemoteMode()) return;
  try {
    localStorage.setItem("phoson.workspace", path);
  } catch {
    /* almacenamiento no disponible */
  }
};

const emptyView = (key: string): SessionView => ({
  key,
  title: "",
  messages: [],
  metrics: null,
  confirmations: [],
  notifications: [],
  attachments: [],
  sending: false,
  workspace: "",
  subagents: [],
  pluginBlocks: {},
  uploads: [],
});

/** Convierte un File a base64 (sin el prefijo data:). */
const fileToBase64 = (file: File) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",")[1] ?? "");
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });

/**
 * Reconstruye el historial del replay (`print_history`) **respetando el orden**:
 * texto y tool calls intercalados, y los `ToolResultBlock` (que el engine manda
 * en mensajes de usuario) se enganchan a su tool por `tool_call_id`.
 *
 * Los bloques llegan con los campos del dataclass del engine (`to_jsonable`):
 * `ToolUseBlock{tool_call_id, tool_name, args}` y
 * `ToolResultBlock{tool_call_id, result, error}`. `toolDurations` trae la
 * duración de cada llamada (`{tool_call_id: ms}`), como el `/details` del CLI.
 */
export function historyToMessages(payload: {
  messages?: unknown[];
  toolDurations?: Record<string, number>;
}): ChatMessage[] {
  const durations = payload.toolDurations ?? {};
  const out: ChatMessage[] = [];
  let assistant: ChatMessage | null = null;
  /** El mensaje anterior era un `ToolResultBlock`: las imágenes que vengan
   * justo después las añadió una tool, no el usuario (ver más abajo). */
  let afterToolResult = false;

  const flush = () => {
    if (assistant && assistant.parts.length > 0)
      out.push({ ...assistant, parts: mergeTextParts(assistant.parts) });
    assistant = null;
  };
  const blocksOf = (content: unknown): Record<string, unknown>[] => {
    if (typeof content === "string") return [{ type: "TextBlock", text: content }];
    return Array.isArray(content) ? (content as Record<string, unknown>[]) : [];
  };

  for (const raw of payload.messages ?? []) {
    const m = raw as { role?: string; content?: unknown };
    const blocks = blocksOf(m.content);

    if (m.role === "user") {
      // Tool results llegan como mensajes de usuario: se adjuntan a su tool.
      for (const b of blocks) {
        if (b.type !== "ToolResultBlock") continue;
        const id = String(b.tool_call_id ?? "");
        const text = typeof b.result === "string" ? b.result : "";
        // Igual que el replay del CLI: un resultado con `error` es el fallo de
        // la tool (✗ y su mensaje), no su salida.
        const failed = b.error === true;
        // El turno del asistente aún no se ha volcado (`flush` lo hace al
        // llegar texto del usuario), así que la tool vive en `assistant`.
        const target: ChatMessage | null = assistant ?? out[out.length - 1] ?? null;
        if (!target) continue;
        target.parts = target.parts.map((part) =>
          part.kind === "tool" && part.tool.id === id
            ? {
                kind: "tool",
                tool: {
                  ...part.tool,
                  result: failed ? "" : text,
                  error: failed ? text || "error" : null,
                  status: failed ? "error" : "done",
                },
              }
            : part,
        );
      }
      const text = blocks
        .filter((b) => b.type === "TextBlock" && typeof b.text === "string")
        .map((b) => b.text as string)
        .join("");
      // Las imágenes del turno viajan como `ImageBlock` con `source: file://…`
      // (adjuntos nativos y `@menciones`) o ya resueltas (`data:`, `http…`), y
      // se recuperan para poder previsualizarlas también al reabrir una sesión.
      // La tool que devuelve media (`view_media`, antes `view_image`) la manda
      // en su propio mensaje de usuario justo después del `ToolResultBlock`
      // (desde 0.71.0 con una nota `untrusted` delante); ese no es un adjunto
      // del usuario y se omite para no pintarlo como suyo. La nota también
      // protege los resúmenes de compacción, que van igualmente marcados pero
      // NO tras una tool: la condición exige `afterToolResult` para no ocultarlos.
      const mediaTextUntrusted = blocks
        .filter((b) => b.type === "TextBlock")
        .every((b) => b.untrusted === true);
      const toolImage =
        afterToolResult && (text.trim().length === 0 || mediaTextUntrusted);
      const images = toolImage
        ? []
        : blocks
            .filter(
              (b) =>
                (b.type === "ImageBlock" || b.type === "Image") && typeof b.source === "string",
            )
            .map((b) => fileUrlToPath(b.source as string))
            .filter((p) => p.length > 0);
      if (!toolImage && (text.trim() || images.length > 0)) {
        flush();
        out.push({
          id: uid(),
          role: "user",
          text,
          parts: [],
          status: "done",
          images: images.length > 0 ? images : undefined,
        });
      }
      afterToolResult = blocks.some(
        (b) => typeof b.type === "string" && b.type.includes("ToolResult"),
      );
      continue;
    }

    if (!assistant) {
      assistant = { id: uid(), role: "assistant", text: "", parts: [], status: "done" };
    }
    for (const b of blocks) {
      if (b.type === "TextBlock" && typeof b.text === "string" && b.text) {
        assistant.parts.push({ kind: "text", text: b.text });
      } else if (b.type === "ToolUseBlock") {
        const id = String(b.tool_call_id ?? uid());
        assistant.parts.push({
          kind: "tool",
          tool: {
            id,
            name: String(b.tool_name ?? "tool"),
            args: b.args,
            status: "done",
            durationMs: durations[id] || undefined,
          },
        });
      }
    }
    afterToolResult = false;
  }
  flush();
  return out;
}

// Buffer de streaming por sesión (texto + razonamiento) + flush coalescido.
interface PendingChunk {
  text: string;
  reasoning: string;
}
const pending = new Map<string, PendingChunk>();
/**
 * Ventana de coalescido del streaming. Antes se hacía flush por rAF (hasta 60/s);
 * agrupar en ~32 ms (≈30 fps de UI) mantiene el texto fluido y reduce a la mitad
 * los re-render del árbol durante una respuesta larga.
 */
const FLUSH_MS = 32;
let flushTimer: ReturnType<typeof setTimeout> | null = null;

/** Instante de inicio del turno en curso, por sesión (para medir su duración). */
const turnStart = new Map<string, number>();
/** Herramientas invocadas en el turno en curso, por sesión (para el resumen). */
const turnTools = new Map<string, string[]>();
/**
 * Sesiones con un envío (o una regeneración) en preparación: entre la
 * comprobación de `compacting` y el `sending: true` hay pasos asíncronos
 * (deshacer el turno, re-adjuntar imágenes) y la compactación no debe colarse
 * ahí. Se reserva de forma síncrona y se libera en cuanto `sending` protege.
 */
const sendReserved = new Set<string>();

/** Opciones de `send`. */
export interface SendOptions {
  /** Texto que va al agente en lugar de `text` (regenerar). */
  prompt?: string;
  /** Siempre un turno de chat: sin atajos del composer (`!comando`). */
  literal?: boolean;
}

/**
 * Comando shell de un envío (`!cmd` → `cmd`), o `null` si es un turno del
 * agente. Nunca hay shell al regenerar (`prompt`) ni en envíos `literal` (los
 * botones de seguimiento de OpenUI: el texto lo escribió el modelo).
 */
export function shellCommandOf(text: string, options?: SendOptions): string | null {
  if (options?.prompt || options?.literal) return null;
  const trimmed = text.trim();
  if (!trimmed.startsWith("!")) return null;
  return trimmed.slice(1).trim() || null;
}

/** Índice del slot de tool del evento: el engine emite uno por llamada. */
const toolIndex = (event: AgentEvent): number =>
  typeof event.index === "number" ? event.index : 0;

/** Apende texto a las partes sin cruzar tool calls. */
const appendTextToParts = (parts: MessagePart[], chunk: string): MessagePart[] => {
  const out = [...parts];
  const last = out[out.length - 1];
  if (last?.kind === "text") out[out.length - 1] = { kind: "text", text: last.text + chunk };
  else out.push({ kind: "text", text: chunk });
  return out;
};

/** Aplica un chunk acumulado al último mensaje del asistente de esa vista. */
const applyChunk = (view: SessionView, chunk: PendingChunk): SessionView => {
  if (!chunk.text && !chunk.reasoning) return view;
  const messages = [...view.messages];
  const idx = messages.length - 1;
  if (idx < 0 || messages[idx].role !== "assistant") return view;
  const m = messages[idx];
  messages[idx] = {
    ...m,
    reasoning: chunk.reasoning ? (m.reasoning ?? "") + chunk.reasoning : m.reasoning,
    parts: chunk.text ? appendTextToParts(m.parts, chunk.text) : m.parts,
  };
  return { ...view, messages };
};

export const useSession = create<SessionState>((set, get) => {
  const patchView = (key: string, patch: (v: SessionView) => SessionView) => {
    set((state) => {
      // Upsert: algunas notificaciones (p. ej. `session.history` al cargar una
      // sesión) llegan ANTES de que exista la vista, porque el sidecar las emite
      // durante la propia llamada RPC.
      const view = state.sessions[key] ?? emptyView(key);
      return { sessions: { ...state.sessions, [key]: patch(view) } };
    });
  };

  const patchLastAssistant = (key: string, patch: (m: ChatMessage) => ChatMessage) => {
    patchView(key, (v) => {
      const messages = [...v.messages];
      const idx = messages.length - 1;
      if (idx < 0 || messages[idx].role !== "assistant") return v;
      messages[idx] = patch(messages[idx]);
      return { ...v, messages };
    });
  };

  /**
   * Reemplaza los mensajes de la vista con el historial que el sidecar devuelve
   * en la respuesta RPC tras mutar el árbol (undo/rewind/compact). Aplicarlo al
   * resolver la llamada evita la carrera con un envío inmediato que tendría una
   * notificación asíncrona.
   */
  const applyHistory = (key: string, history: unknown) => {
    if (!Array.isArray(history)) return;
    patchView(key, (v) => ({ ...v, messages: historyToMessages({ messages: history }) }));
  };

  /** Buffer pendiente de una sesión (creándolo si hace falta). */
  const chunkOf = (key: string): PendingChunk => {
    let chunk = pending.get(key);
    if (!chunk) {
      chunk = { text: "", reasoning: "" };
      pending.set(key, chunk);
    }
    return chunk;
  };

  /**
   * Descarga YA el buffer de una sesión.
   *
   * Los eventos que NO son streaming (tools, error, done) se aplican de forma
   * síncrona; hay que volcar antes lo recibido o el texto acabaría renderizado
   * DESPUÉS de un evento que en realidad llegó más tarde (rompe el orden real
   * texto↔tools cuando ambos caen en el mismo frame del rAF).
   */
  const drainPending = (key: string) => {
    const chunk = pending.get(key);
    if (!chunk || (!chunk.text && !chunk.reasoning)) return;
    pending.set(key, { text: "", reasoning: "" });
    patchView(key, (v) => applyChunk(v, chunk));
  };

  const flushPending = () => {
    const affected: Array<[string, PendingChunk]> = [];
    for (const [key, chunk] of pending) {
      if (!chunk.text && !chunk.reasoning) continue;
      // Sesión cerrada: descarta el buffer huérfano en vez de resucitar la vista.
      if (!get().sessions[key]) {
        pending.delete(key);
        continue;
      }
      affected.push([key, chunk]);
      pending.set(key, { text: "", reasoning: "" });
    }
    if (affected.length === 0) return;
    // UN solo `set` para todas las sesiones con chunk nuevo (antes: uno por sesión).
    set((state) => {
      const sessions = { ...state.sessions };
      for (const [key, chunk] of affected) {
        const view = sessions[key];
        if (view) sessions[key] = applyChunk(view, chunk);
      }
      return { sessions };
    });
  };

  const scheduleFlush = () => {
    if (flushTimer !== null) return;
    flushTimer = setTimeout(() => {
      flushTimer = null;
      flushPending();
    }, FLUSH_MS);
  };

  const handleEvent = (key: string, event: AgentEvent) => {
    // Todo evento que no sea streaming va precedido por el volcado del buffer,
    // para preservar el orden real de llegada.
    if (event.type !== "AgentTokenEvent" && event.type !== "AgentReasoningEvent") {
      drainPending(key);
    }
    switch (event.type) {
      case "AgentTokenEvent":
        chunkOf(key).text += String(event.content ?? "");
        scheduleFlush();
        break;
      case "AgentReasoningEvent":
        // El razonamiento también va por el buffer: durante un "thinking" largo
        // no re-renderizamos por cada token.
        chunkOf(key).reasoning += String(event.content ?? "");
        scheduleFlush();
        break;
      case "AgentToolComposingEvent": {
        // El modelo aún está redactando los argumentos (I-128): el engine emite
        // el nombre en cuanto lo conoce (throttle ~4/s), y con él la UI muestra
        // «escribiendo archivo…» en vez de quedarse muda hasta que la tool
        // arranque. El nombre puede faltar en los primeros deltas.
        const name = String(event.tool_name ?? "").trim();
        if (!name) break;
        // Se guarda también el índice: la etiqueta es un único slot y con dos
        // llamadas en paralelo debe seguir a la última anunciada.
        const composing = toolIndex(event);
        patchLastAssistant(key, (m) =>
          m.composingTool === name && m.composingIndex === composing
            ? m
            : { ...m, composingTool: name, composingIndex: composing },
        );
        break;
      }
      case "AgentToolStartEvent": {
        const card: ToolCard = {
          id: String(event.tool_call_id ?? uid()),
          name: String(event.tool_name ?? "tool"),
          args: event.args,
          status: "running",
        };
        // Se añade como parte: mantiene el orden respecto al texto del stream.
        // La tarjeta sustituye a la etiqueta de "componiendo" **de ese índice**:
        // arrancar la primera de dos tools en paralelo no debe borrar el «…» de
        // la segunda.
        const started = toolIndex(event);
        patchLastAssistant(key, (m) => ({
          ...m,
          composingTool: m.composingIndex === started ? undefined : m.composingTool,
          composingIndex: m.composingIndex === started ? undefined : m.composingIndex,
          parts: [...m.parts, { kind: "tool", tool: card }],
        }));
        const tools = turnTools.get(key) ?? [];
        tools.push(card.name);
        turnTools.set(key, tools);
        logEvent("tool.start", { sessionId: key, tool: card.name, args: event.args }, "info", "engine");
        break;
      }
      case "AgentToolDoneEvent":
        patchLastAssistant(key, (m) => ({
          ...m,
          parts: m.parts.map((part) =>
            part.kind === "tool" && part.tool.id === String(event.tool_call_id)
              ? {
                  kind: "tool" as const,
                  tool: {
                    ...part.tool,
                    result: event.result,
                    error: event.error,
                    status: event.error ? ("error" as const) : ("done" as const),
                    durationMs: typeof event.duration_ms === "number" ? event.duration_ms : undefined,
                  },
                }
              : part,
          ),
        }));
        logEvent(
          "tool.done",
          {
            sessionId: key,
            toolCallId: event.tool_call_id,
            ok: !event.error,
            error: event.error,
            resultChars: typeof event.result === "string" ? event.result.length : undefined,
          },
          event.error ? "warn" : "info",
          "engine",
        );
        break;
      case "AgentErrorEvent":
        patchLastAssistant(key, (m) => ({
          ...m,
          status: "error",
          composingTool: undefined,
          composingIndex: undefined,
          // El error NO va a `parts`: es un fallo del turno, no contenido.
          error: String(event.message ?? "Error"),
        }));
        logError("turn.error", String(event.message ?? "Error"), { sessionId: key });
        break;
      default:
        break;
    }
  };

  // React StrictMode monta dos veces: sin este guard habría dos suscripciones
  // y cada notificación se aplicaría por duplicado (texto repetido, tools x2).
  let attached = false;
  const attach = async () => {
    if (attached) return;
    await phoson.onNotify((envelope) => {
      const params = envelope.params as Record<string, unknown>;
      const key = params.sessionId as string | undefined;
      switch (envelope.method) {
        case "agent.event":
          if (key) handleEvent(key, params.event as AgentEvent);
          break;
        case "session.metrics":
          if (key) patchView(key, (v) => ({ ...v, metrics: envelope.params as RunMetrics }));
          break;
        case "session.info": {
          if (key && typeof params.engineSessionId === "string")
            patchView(key, (v) => ({ ...v, engineId: params.engineSessionId as string }));
          // El sidecar emite aquí el cwd del workspace al que pertenece la sesión.
          if (key && typeof params.cwd === "string" && params.cwd) {
            const workspace = params.cwd as string;
            bindSessionWorkspace(key, workspace);
            patchView(key, (v) => ({ ...v, workspace }));
            if (get().activeKey === key) {
              setCurrentWorkspace(workspace);
              rememberWorkspace(workspace);
              set({ cwd: workspace });
            }
          }
          break;
        }
        case "session.title": {
          // Título generado por el engine (heurístico tras el primer turno y,
          // en background, del modelo) — mismo comportamiento que el CLI.
          // Los banners que el engine inyecta como mensajes `user` (p. ej. el
          // resumen de compactación) se descartan: no son títulos.
          const clean = typeof params.title === "string" ? cleanSessionTitle(params.title) : "";
          if (key && clean) patchView(key, (v) => ({ ...v, title: clean }));
          break;
        }
        case "session.assistant.done": {
          if (!key) break;
          // Vuelca el streaming pendiente antes de cerrar el mensaje.
          drainPending(key);
          const status = String(params.status);
          const errorCode =
            typeof params.errorCode === "string" && params.errorCode ? params.errorCode : undefined;
          patchLastAssistant(key, (m) => ({
            ...m,
            // El turno terminó: ya no queda ninguna tool en redacción.
            composingTool: undefined,
            composingIndex: undefined,
            status:
              status === "done" ? "done" : status === "cancelled" ? "cancelled" : "error",
            // El mensaje se pinta en el bloque de error del turno (texto de UI).
            error:
              status === "done" || status === "cancelled"
                ? undefined
                : (m.error ??
                  (errorCode
                    ? i18n.t("chat:errors.turnCode", { code: errorCode })
                    : i18n.t("chat:errors.turnNoDetail"))),
          }));
          patchView(key, (v) => ({ ...v, sending: false }));
          const started = turnStart.get(key);
          turnStart.delete(key);
          logEvent(
            "turn.done",
            {
              sessionId: key,
              status,
              ms: started ? Date.now() - started : undefined,
              tools: turnTools.get(key) ?? [],
            },
            status === "done" ? "info" : "warn",
            "engine",
          );
          turnTools.delete(key);
          break;
        }
        case "session.history":
          // Replay al cargar una sesión previa (sin bloques de plugins: son de
          // la ejecución, no del historial).
          if (key)
            patchView(key, (v) => ({
              ...v,
              messages: historyToMessages(params),
              pluginBlocks: {},
            }));
          break;
        case "attachments.changed":
          // El controller los volcó en el turno: ya no están pendientes.
          if (key) patchView(key, (v) => ({ ...v, attachments: [] }));
          break;
        case "notify":
          if (key) {
            patchView(key, (v) => ({
              ...v,
              notifications: [...v.notifications, envelope.params as NotifyMessage],
            }));
            const n = envelope.params as NotifyMessage;
            logEvent(
              "engine.notify",
              { sessionId: key, kind: n?.kind, message: n?.message },
              n?.kind === "error" ? "warn" : "info",
              "engine",
            );
          }
          break;
        case "confirm.request":
          if (key) {
            patchView(key, (v) => ({
              ...v,
              confirmations: [...v.confirmations, envelope.params as ConfirmRequest],
            }));
            const c = envelope.params as ConfirmRequest;
            logEvent(
              "confirm.request",
              { sessionId: key, requestId: c?.requestId, kind: c?.kind },
              "info",
              "engine",
            );
          }
          break;
        case "subagent.progress": {
          if (!key) break;
          // El sidecar manda `null` al terminar; `tasks` vacío limpia el panel.
          const progress = params.progress as { tasks?: SubagentTask[] } | null;
          patchView(key, (v) => ({ ...v, subagents: progress?.tasks ?? [] }));
          break;
        }
        case "session.user_message": {
          // Los bloques de plugins son UI efímera del turno: al empezar uno
          // nuevo se limpian (los de este turno reaparecen por `plugin.block`).
          if (!key) break;
          // Sin un envío propio en curso, el turno lo abrió el engine: un
          // monitor o job en background reactivó al agente. Se pinta como un
          // turno más (su mensaje es la cabecera `[MONITOR EVENTS]`, igual que
          // en el historial) y lo cierra el `session.assistant.done` del bridge.
          const autonomous = !(get().sessions[key]?.sending ?? false);
          patchView(key, (v) =>
            autonomous
              ? {
                  ...v,
                  pluginBlocks: {},
                  sending: true,
                  messages: [
                    ...v.messages,
                    {
                      id: uid(),
                      role: "user",
                      text: typeof params.text === "string" ? params.text : "",
                      parts: [],
                      status: "done",
                    },
                    { id: uid(), role: "assistant", text: "", parts: [], status: "streaming" },
                  ],
                }
              : { ...v, pluginBlocks: {} },
          );
          if (autonomous) {
            turnStart.set(key, Date.now());
            turnTools.set(key, []);
            logEvent("turn.wake", { sessionId: key }, "info", "engine");
          }
          break;
        }
        case "plugin.block": {
          // Publicado (`replace: false`) o actualizado en sitio (`replace: true`).
          if (!key) break;
          const block = params.block as PluginBlock | undefined;
          const blockId = String(params.blockId ?? block?.id ?? "");
          if (!block || !blockId) break;
          patchView(key, (v) => ({
            ...v,
            pluginBlocks: { ...v.pluginBlocks, [blockId]: block },
          }));
          break;
        }
        case "plugin.block.remove": {
          if (!key) break;
          const blockId = String(params.blockId ?? "");
          if (!blockId) break;
          patchView(key, (v) => {
            const rest = { ...v.pluginBlocks };
            delete rest[blockId];
            return { ...v, pluginBlocks: rest };
          });
          break;
        }
        default:
          logEvent("engine.event", { sessionId: key, method: envelope.method }, "debug", "engine");
          break;
      }
    });
    // Solo tras suscribirnos con éxito: si `onNotify` rechaza, un reintento de
    // `init` debe poder volver a intentarlo (si no, `attached` bloquearía el retry).
    attached = true;
  };

  let bootPromise: Promise<void> | null = null;
  /** Una recuperación por workspace, aunque el evento se entregue dos veces. */
  const recoveries = new Map<string, Promise<Record<string, string> | null>>();

  return {
    ready: false,
    activeKey: null,
    order: [],
    sessions: {},
    availableTools: [],
    maskedTools: 0,
    onboardingNeeded: false,
    bootError: null,
    cwd: "",

    init: () => {
      bootPromise ??= (async () => {
        try {
          await attach();
          // Reabre el último workspace usado (su propio sidecar). Si ya no existe,
          // el sidecar cae al cwd por defecto y `info.cwd` corrige el estado.
          try {
            const endpoint = normalizeEndpoint(isRemoteMode() ? remoteUrl() ?? "remote" : "local");
            const catalog = useProjects.getState();
            const project = catalog.projects.find(p => p.id === catalog.selectedProjectIds[endpoint] && !p.archived);
            const saved = isRemoteMode() ? remoteWorkspace() : project?.workspace ?? localStorage.getItem("phoson.workspace");
            if (saved) setCurrentWorkspace(saved);
          } catch {
            /* almacenamiento no disponible */
          }
          // El sidecar puede estar construyendo el engine (MCP tarda): reintenta.
          let info: InitResult | null = null;
          let lastError = "";
          for (let attempt = 0; attempt < 4 && !info; attempt++) {
            try {
              info = await phoson.initialize();
            } catch (e) {
              lastError = String(e);
              await new Promise((r) => setTimeout(r, 800 * (attempt + 1)));
            }
          }
          if (!info) {
            // El aviso se pinta en App.tsx (texto de UI) y va traducido; el log
            // se queda con el motivo en crudo, que es diagnóstico.
            set({ ready: false, bootError: lastError || i18n.t("chat:errors.engineInit") });
            logError("engine.init", lastError || "no se pudo inicializar el engine");
            return;
          }
          const key = info.defaultSessionId;
          const workspace = info.cwd ?? "";
          const dismissed =
            typeof localStorage !== "undefined" &&
            localStorage.getItem("phoson.onboarded") === "1";
          // Sin ~/.phoson/config.toml el onboarding es forzoso aunque el
          // usuario lo cerrara antes (con Escape solo se pospone si ya hay
          // una configuración con la que trabajar).
          const forceOnboarding =
            Boolean(info.onboarding?.needed) && info.onboarding?.configExists === false;
          if (workspace) {
            setCurrentWorkspace(workspace);
            bindSessionWorkspace(key, workspace);
            rememberWorkspace(workspace);
          }
          set((s) => ({
            ready: true,
            bootError: null,
            activeKey: key,
            order: [key],
            cwd: workspace || s.cwd,
            availableTools: dedupeTools(info.tools?.visible ?? s.availableTools),
            maskedTools: info.tools?.maskedCount ?? s.maskedTools,
            onboardingNeeded: !isRemoteMode() && Boolean(info.onboarding?.needed) && (!dismissed || forceOnboarding),
            sessions: {
              ...s.sessions,
              [key]: { ...emptyView(key), metrics: info.metrics, workspace },
            },
          }));
          logEvent(
            "engine.ready",
            {
              sessionId: key,
              workspace,
              onboardingNeeded: !isRemoteMode() && Boolean(info.onboarding?.needed) && (!dismissed || forceOnboarding),
              tools: info.tools?.visible?.length ?? 0,
            },
            "info",
            "engine",
          );
        } catch (e) {
          // Cualquier fallo (p. ej. `attach` rechazando) deja el estado listo
          // para reintentar, en vez de una promesa rechazada sin manejar.
          set({ ready: false, bootError: String(e) });
          logError("engine.init", e);
        } finally {
          if (!get().ready) bootPromise = null;
        }
      })();
      return bootPromise;
    },

    recoverWorkspace: (workspace) => {
      const running = recoveries.get(workspace);
      if (running) return running;

      const task = (async (): Promise<Record<string, string> | null> => {
        const snapshot = Object.entries(get().sessions).filter(
          ([, view]) => view.workspace === workspace,
        );
        if (snapshot.length === 0) return {};

        // Un turno que estaba en vuelo no se reanuda solo: podría repetir tools
        // con efectos. Se cierra como interrumpido y el usuario decide si reenvía.
        for (const [key] of snapshot) {
          drainPending(key);
          patchLastAssistant(key, (message) =>
            message.status === "streaming"
              ? {
                  ...message,
                  status: "error",
                  composingTool: undefined,
                  composingIndex: undefined,
                  error: i18n.t("chat:errors.engineInterrupted"),
                }
              : message,
          );
          patchView(key, (view) => ({
            ...view,
            sending: false,
            confirmations: [],
            subagents: [],
          }));
        }

        try {
          await withBackoff(() => phoson.health(workspace));
        } catch (error) {
          logError("engine.recovery", error, { workspace });
          for (const [key] of snapshot) {
            patchView(key, (view) => ({
              ...view,
              notifications: [
                ...view.notifications,
                {
                  sessionId: key,
                  kind: "error" as const,
                  message: i18n.t("chat:errors.engineRecoveryFailed"),
                },
              ],
            }));
          }
          return null;
        }

        const mapping: Record<string, string> = {};
        for (const [oldKey] of snapshot) {
          // Recoge el estado ya marcado como interrumpido y cualquier edición
          // que haya ocurrido mientras esperaba el backoff.
          const previous = get().sessions[oldKey];
          // Si el usuario la cerró durante el backoff, no hay nada que restaurar.
          if (!previous) continue;
          const restored = previous.engineId
            ? await phoson.openSession(previous.engineId, workspace, previous.peer)
            : await phoson.newSession(workspace, previous.peer);
          const newKey = restored.sessionId;

          // Las imágenes pendientes vivían en el controller del proceso muerto.
          // Se vuelven a adjuntar best-effort; una ruta borrada no impide volver.
          const attachments: Attachment[] = [];
          for (const attachment of previous.attachments) {
            try {
              await phoson.attachmentAdd(newKey, attachment.path);
              attachments.push(attachment);
            } catch {
              // El aviso de recuperación ya explica que hubo que reconectar.
            }
          }

          // También pudo cerrarse mientras openSession/attachmentAdd esperaban.
          // El historial de `newKey` puede haber llegado ya: se cierra para no
          // resucitar una vista que el usuario acaba de descartar.
          if (!get().sessions[oldKey]) {
            await phoson.closeSession(newKey).catch(() => {});
            continue;
          }
          bindSessionWorkspace(newKey, workspace);
          unbindSessionWorkspace(oldKey);
          mapping[oldKey] = newKey;

          set((state) => {
            const fresh = state.sessions[newKey] ?? emptyView(newKey);
            const sessions = { ...state.sessions };
            delete sessions[oldKey];
            sessions[newKey] = {
              ...fresh,
              key: newKey,
              title: previous.title || fresh.title,
              // Una sesión persistida se rehidrata desde su JSONL; una que aún no
              // tenía engineId conserva al menos lo visible en la UI.
              messages: previous.engineId ? fresh.messages : previous.messages,
              metrics: restored.metrics ?? fresh.metrics ?? previous.metrics,
              workspace: restored.cwd || workspace,
              peer: previous.peer,
              sending: false,
              confirmations: [],
              subagents: [],
              pluginBlocks: {},
              attachments,
              uploads: previous.uploads,
              notifications: [
                ...previous.notifications,
                {
                  sessionId: newKey,
                  kind: "info" as const,
                  message: i18n.t(
                    previous.engineId ? "chat:recovery.restored" : "chat:recovery.newSession",
                  ),
                },
              ],
            };
            const order = state.order
              .map((key) => (key === oldKey ? newKey : key))
              .filter((key, index, all) => all.indexOf(key) === index);
            if (!order.includes(newKey)) order.push(newKey);
            return {
              sessions,
              order,
              activeKey: state.activeKey === oldKey ? newKey : state.activeKey,
            };
          });
        }
        logAction("engine.recovered", { workspace, sessions: Object.keys(mapping).length });
        return mapping;
      })()
        .catch((error: unknown) => {
          logError("engine.recovery", error, { workspace });
          return null;
        })
        .finally(() => recoveries.delete(workspace));
      recoveries.set(workspace, task);
      return task;
    },

    send: async (text: string, reattach?: string[], options?: SendOptions) => {
      const key = get().activeKey;
      if (!key) return;
      // Sin tocar borrador ni adjuntos: el envío no llega a empezar.
      if (get().sessions[key]?.compacting) return;
      // T-12 (como el CLI): un `!` inicial con resto no vacío es un comando
      // shell, no un turno del agente. Se ejecuta directo y su salida se
      // comparte con el siguiente mensaje. `options.prompt` (regenerar) nunca
      // es shell: eso ya es un turno.
      const shellCommand = shellCommandOf(text, options);
      if (shellCommand) {
        await get().runShell(shellCommand);
        return;
      }
      // Reserva síncrona (sin `await` desde la comprobación de `compacting`).
      // Si ya la tiene quien llama (regenerar), es él quien la libera.
      const ownsReservation = !sendReserved.has(key);
      sendReserved.add(key);
      const view = get().sessions[key];
      const uploads = view?.uploads ?? [];
      // Los adjuntos pendientes se los lleva el engine al arrancar el turno
      // (deja de estar "pendientes" vía `attachments.changed`), así que las
      // rutas de las imágenes se guardan en el mensaje para poder pintarlas.
      const images = (view?.attachments ?? [])
        .filter((a) => a.kind === "image" || isImageFile(a.name))
        .map((a) => a.path)
        .filter((p) => typeof p === "string" && p.length > 0);
      // Al regenerar hay que re-adjuntar las imágenes del turno anterior: el
      // engine las consumió al enviarlo. Best-effort: una ruta borrada o no
      // soportada no puede reventar el turno, se envía sin esa imagen.
      const failed: string[] = [];
      for (const path of reattach ?? []) {
        // Las fuentes inline (`data:`, `http…`) no son rutas del engine: no hay
        // nada que re-adjuntar.
        if (images.includes(path) || isInlineSource(path)) continue;
        try {
          await phoson.attachmentAdd(key, path);
          images.push(path);
        } catch {
          failed.push(basenameOf(path));
        }
      }
      // El agente recibe una nota (en inglés) con las rutas; la UI muestra el
      // texto limpio + un componente con los archivos subidos.
      const reference = uploads.length
        ? `\n\n[Files uploaded to the workspace: ${uploads
            .map((u) => u.relative)
            .join(", ")} — read them with read_file or glob.]`
        : "";
      const outgoing = (options?.prompt ?? text) + reference;
      patchView(key, (v) => ({
        ...v,
        sending: true,
        uploads: [], // ya van referenciados en este turno
        notifications: failed.length
          ? [
              ...v.notifications,
              {
                sessionId: key,
                kind: "warn" as const,
                message: i18n.t("chat:errors.attachFailed", { names: failed.join(", ") }),
              },
            ]
          : v.notifications,
        messages: [
          ...v.messages,
          {
            id: uid(),
            role: "user",
            text,
            parts: [],
            status: "done",
            uploads,
            images: images.length > 0 ? images : undefined,
          },
          { id: uid(), role: "assistant", text: "", parts: [], status: "streaming" },
        ],
      }));
      // Desde aquí `sending` impide la compactación.
      if (ownsReservation) sendReserved.delete(key);
      try {
        logAction("turn.send", {
          sessionId: key,
          chars: text.length,
          uploads: uploads.length,
          images: images.length,
        });
        turnStart.set(key, Date.now());
        turnTools.set(key, []);
        await phoson.runTurn(key, outgoing);
      } catch (e) {
        // Si la RPC falla (sidecar caído, error del bridge) no podemos dejar la
        // sesión "enviando" y el mensaje "streaming" para siempre.
        const message = String(e).replace(/^Error:\s*/, "");
        logError("turn.send", e, { sessionId: key });
        patchLastAssistant(key, (m) => ({
          ...m,
          status: "error",
          composingTool: undefined,
          composingIndex: undefined,
          error: i18n.t("chat:errors.turnRun", { reason: message }),
        }));
        patchView(key, (v) => ({
          ...v,
          sending: false,
          notifications: [
            ...v.notifications,
            { sessionId: key, kind: "error" as const, message },
          ],
        }));
      }
    },

    runShell: async (command: string) => {
      const key = get().activeKey;
      if (!key || !command) return;
      const id = uid();
      // Tarjeta "corriendo" ya visible: un comando puede tardar (tests,
      // builds) y el usuario necesita ver que algo está pasando.
      patchView(key, (v) => ({
        ...v,
        messages: [
          ...v.messages,
          {
            id,
            role: "user",
            text: "",
            parts: [],
            status: "done",
            shell: { command, running: true },
          },
        ],
      }));
      logAction("shell.run", { sessionId: key, chars: command.length });
      try {
        const res = await phoson.shellRun(key, command);
        patchView(key, (v) => ({
          ...v,
          messages: v.messages.map((m) =>
            m.id === id
              ? {
                  ...m,
                  shell: {
                    command: res.command ?? command,
                    output: res.output ?? "",
                    error: res.error ?? undefined,
                    durationMs: res.durationMs,
                  },
                }
              : m,
          ),
        }));
      } catch (e) {
        const message = String(e).replace(/^Error:\s*/, "");
        logError("shell.run", e, { sessionId: key });
        patchView(key, (v) => ({
          ...v,
          messages: v.messages.map((m) =>
            m.id === id ? { ...m, shell: { command, error: message } } : m,
          ),
        }));
      }
    },

    cancel: async () => {
      const key = get().activeKey;
      if (key) {
        logAction("turn.cancel", { sessionId: key });
        await phoson.cancelTurn(key);
      }
    },

    undoLastTurn: async () => {
      const key = get().activeKey;
      if (!key) return false;
      try {
        const res = await phoson.sessionUndo(key);
        if (!res.ok) return false;
        // El sidecar devuelve el camino activo ya recortado.
        applyHistory(key, res.history);
        return true;
      } catch {
        return false;
      }
    },

    jumpToTurn: async (userNodeId) => {
      const key = get().activeKey;
      if (!key) return false;
      try {
        const res = await phoson.sessionRewind(key, userNodeId);
        if (!res.ok) return false;
        applyHistory(key, res.history);
        return true;
      } catch {
        return false;
      }
    },

    rewindCandidates: async () => {
      const key = get().activeKey;
      if (!key) return [];
      try {
        const res = await phoson.sessionJumpCandidates(key);
        return res.candidates ?? [];
      } catch {
        return [];
      }
    },

    compactContext: async (profile) => {
      const key = get().activeKey;
      if (!key) return null;
      // Compactar a mitad de un turno reescribiría el historial bajo la
      // respuesta en curso (el bridge también lo rechaza).
      const current = get().sessions[key];
      if (current?.sending || current?.compacting || sendReserved.has(key)) return null;
      patchView(key, (v) => ({ ...v, compacting: true }));
      try {
        const res = await phoson.sessionCompact(key, profile);
        if (!res.ok) return null;
        // El historial compactado reemplaza al original en la vista.
        applyHistory(key, res.history);
        return { before: res.before, after: res.after };
      } catch {
        return null;
      } finally {
        patchView(key, (v) => ({ ...v, compacting: false }));
      }
    },

    regenerate: async () => {
      const key = get().activeKey;
      if (!key) return;
      const view = get().sessions[key];
      const lastUser = view
        ? [...view.messages].reverse().find((m) => m.role === "user")
        : undefined;
      if (!lastUser) return;
      // Antes de deshacer: si la compactación (o un envío) está en marcha, el
      // reenvío se rechazaría y el último turno quedaría borrado sin sustituto.
      if (view?.sending || view?.compacting || sendReserved.has(key)) return;
      sendReserved.add(key);
      try {
        logAction("turn.regenerate", { sessionId: key });
        if (!(await get().undoLastTurn())) {
          patchView(key, (v) => ({
            ...v,
            notifications: [
              ...v.notifications,
              { sessionId: key, kind: "warn" as const, message: i18n.t("chat:errors.undoFailed") },
            ],
          }));
          return;
        }
        // Regenerar repite un turno de chat que ya existió: nunca es un
        // comando shell, aunque su texto empiece por `!` (p. ej. un
        // seguimiento literal de OpenUI).
        await get().send(lastUser.text, lastUser.images, { literal: true });
      } finally {
        sendReserved.delete(key);
      }
    },

    newSession: async (workspace, peer) => {
      const target = workspace ?? undefined;
      // Clave con la que se ENRUTA (no el cwd reportado): el sidecar reporta su
      // `os.getcwd()`, que puede no coincidir con la clave del mapa (p. ej. `""`
      // para el sidecar por defecto) y dejaría la sesión inalcanzable.
      const routeKey = target ?? getCurrentWorkspace() ?? "";
      const { sessionId, cwd, metrics } = await phoson.newSession(routeKey, peer);
      bindSessionWorkspace(sessionId, routeKey);
      const effective = cwd || target || get().cwd;
      if (effective) {
        setCurrentWorkspace(effective);
        rememberWorkspace(effective);
      }
      set((s) => {
        // La vista puede existir ya si llegó `session.history` antes que la respuesta.
        const base = s.sessions[sessionId] ?? emptyView(sessionId);
        return {
          activeKey: sessionId,
          order: s.order.includes(sessionId) ? s.order : [...s.order, sessionId],
          cwd: effective || s.cwd,
          sessions: {
            ...s.sessions,
            [sessionId]: {
              ...base,
              // El sidecar manda las métricas en la respuesta (con el modelo ya):
              // el chip del composer las pinta sin esperar al primer turno.
              metrics: metrics ?? base.metrics,
              workspace: effective || base.workspace || "",
              title: peer?.name ?? base.title,
              peer: peer ?? base.peer,
            },
          },
        };
      });
      logAction("session.new", { sessionId, workspace: effective || routeKey });
      return sessionId;
    },

    openSession: async (engineId, workspace, peer) => {
      const target = workspace ?? undefined;
      const routeKey = target ?? getCurrentWorkspace() ?? "";
      const { sessionId, cwd, cwdMissing, metrics } = await phoson.openSession(engineId, routeKey, peer);
      bindSessionWorkspace(sessionId, routeKey);
      const effective = cwd || target || get().cwd;
      if (effective) {
        setCurrentWorkspace(effective);
        rememberWorkspace(effective);
      }
      set((s) => {
        // El engine ya está vivo aquí, así que el sidecar devuelve las métricas
        // reales: sin ellas el chip de modelo quedaba sin valor (o con el de la
        // sesión anterior) hasta el primer turno.
        const prev = s.sessions[sessionId] ?? emptyView(sessionId);
        const base = {
          ...(metrics ? { ...prev, metrics } : prev),
          title: peer?.name ?? prev.title,
          peer: peer ?? prev.peer,
        };
        return {
          activeKey: sessionId,
          order: s.order.includes(sessionId) ? s.order : [...s.order, sessionId],
          cwd: effective || s.cwd,
          sessions: {
            ...s.sessions,
            [sessionId]: cwdMissing
              ? {
                  ...base,
                  workspace: effective || base.workspace,
                  notifications: [
                    ...base.notifications,
                    {
                      sessionId,
                      kind: "warn" as const,
                      message: i18n.t("chat:errors.originalFolderMissing"),
                    },
                  ],
                }
              : { ...base, workspace: effective || base.workspace },
          },
        };
      });
      logAction("session.open", { sessionId, engineId, workspace: effective || routeKey });
      return sessionId;
    },

    closeSession: async (key: string) => {
      await phoson.closeSession(key);
      logAction("session.close", { sessionId: key });
      unbindSessionWorkspace(key);
      // Sin esto, un flush pendiente resucitaría la vista cerrada (upsert).
      pending.delete(key);
      set((s) => {
        const sessions = { ...s.sessions };
        delete sessions[key];
        const order = s.order.filter((k) => k !== key);
        return {
          sessions,
          order,
          activeKey: s.activeKey === key ? (order[order.length - 1] ?? null) : s.activeKey,
        };
      });
      // Nunca dejar la app sin sesión: el backend también garantiza una.
      if (get().order.length === 0) await get().newSession();
    },

    setActive: (key) => {
      const workspace = get().sessions[key]?.workspace;
      if (!get().sessions[key]) return;
      if (workspace) {
        setCurrentWorkspace(workspace);
        rememberWorkspace(workspace);
      }
      logAction("session.activate", { sessionId: key });
      set((s) => ({
        activeKey: key,
        // El `cwd` mostrado es el del sidecar de la sesión **activa**, no el
        // último usado: al cambiar de sesión entre workspaces, la etiqueta debe
        // seguirla (si no, muestra un proyecto distinto al que realmente corre).
        cwd: s.sessions[key]?.workspace || s.cwd,
      }));
    },

    applyToolCatalog: (tools) =>
      set({ availableTools: dedupeTools(tools.visible), maskedTools: tools.maskedCount }),

    respondConfirm: async (requestId, decision) => {
      const key = get().activeKey;
      if (!key) return;
      patchView(key, (v) => ({
        ...v,
        confirmations: v.confirmations.filter((c) => c.requestId !== requestId),
      }));
      await phoson.respondConfirm(key, requestId, decision);
      logAction("confirm.respond", { sessionId: key, requestId, decision });
    },

    respondInteraction: async (requestId, payload) => {
      const key = get().activeKey;
      if (!key) return;
      patchView(key, (v) => ({
        ...v,
        confirmations: v.confirmations.filter((c) => c.requestId !== requestId),
      }));
      await phoson.respondInteraction(key, requestId, payload);
      logAction("interaction.respond", { sessionId: key, requestId, keys: Object.keys(payload) });
    },

    loadAttachments: async () => {
      const key = get().activeKey;
      if (!key) return;
      try {
        const res = await phoson.attachmentList(key);
        patchView(key, (v) => ({ ...v, attachments: res.attachments ?? [] }));
      } catch {
        /* sin adjuntos */
      }
    },

    addFiles: async (files) => {
      const key = get().activeKey;
      if (!key || files.length === 0) return;
      logAction("attach.add", { sessionId: key, count: files.length, names: files.map((f) => f.name) });
      const notify = (message: string, kind: "warn" | "error" = "warn") =>
        patchView(key, (v) => ({
          ...v,
          notifications: [...v.notifications, { sessionId: key, kind, message }],
        }));

      // En vuelo hasta el `finally`: los seguimientos de OpenUI esperan a que
      // los adjuntos lleguen (si no, irían a un turno que no es el suyo).
      patchView(key, (v) => ({ ...v, attaching: (v.attaching ?? 0) + 1 }));
      try {
        for (const file of files) {
          let data: string;
          try {
            data = await fileToBase64(file);
          } catch (e) {
            notify(`${file.name}: ${String(e).replace(/^Error:\s*/, "")}`, "error");
            continue;
          }
          // Solo las IMÁGENES van como adjunto nativo (el modelo puede verlas).
          if (isImageFile(file.name)) {
            try {
              const res = await phoson.attachmentPush(key, file.name, data);
              patchView(key, (v) => ({ ...v, attachments: res.attachments ?? [] }));
              continue;
            } catch {
              /* el engine lo rechazó → se sube al workspace */
            }
          }
          // PDF, vídeo, audio y cualquier otro archivo: se suben al workspace y se
          // referencian en el prompt para que el agente los lea con `read_file`.
          try {
            const up = await phoson.uploadFile(key, file.name, data);
            patchView(key, (v) => ({ ...v, uploads: [...v.uploads, up] }));
          } catch (e) {
            notify(`${file.name}: ${String(e).replace(/^Error:\s*/, "")}`, "error");
          }
        }
      } finally {
        patchView(key, (v) => ({ ...v, attaching: Math.max(0, (v.attaching ?? 0) - 1) }));
      }
    },

    removeUpload: (path) => {
      const key = get().activeKey;
      if (!key) return;
      // Solo quita la referencia (el archivo ya está en el workspace).
      patchView(key, (v) => ({ ...v, uploads: v.uploads.filter((u) => u.path !== path) }));
    },

    removeAttachment: async (path) => {
      const key = get().activeKey;
      if (!key) return;
      try {
        const res = await phoson.attachmentRemove(key, path);
        patchView(key, (v) => ({ ...v, attachments: res.attachments ?? [] }));
      } catch {
        /* ignorar */
      }
    },

    loadCwd: async () => {
      try {
        const res = await phoson.fsCwd();
        set({ cwd: res.cwd });
      } catch {
        /* sin workspace todavía */
      }
    },

    setWorkspace: async (path) => {
      // Reutiliza una conversación viva del proyecto sin cancelar las demás.
      // No cambia el enrutado hasta que el workspace se haya abierto con éxito.
      logAction("workspace.set", { path });
      const existing = [...get().order].reverse().find((key) => {
        const view = get().sessions[key];
        return view && normalizeWorkspace(view.workspace) === normalizeWorkspace(path) && !view.peer;
      });
      if (existing) {
        get().setActive(existing);
        return get().sessions[existing].workspace;
      }
      await get().newSession(path);
      return get().cwd;
    },

    startOnboarding: () => {
      try {
        localStorage.removeItem("phoson.onboarded");
      } catch {
        /* almacenamiento no disponible */
      }
      set({ onboardingNeeded: true });
      logAction("onboarding.start");
    },

    finishOnboarding: () => {
      try {
        localStorage.setItem("phoson.onboarded", "1");
      } catch {
        /* almacenamiento no disponible */
      }
      set({ onboardingNeeded: false });
      logAction("onboarding.finish");
    },
  };
});
