/**
 * Demo interactiva de los componentes de beUI (solo desarrollo).
 *
 * Se activa con `?beui-demo` en la URL del servidor de Vite (modo navegador,
 * sin Tauri). Sustituye las acciones del store de sesión por un guion: al
 * enviar un mensaje, el «agente» razona en streaming, corre tools, pide aprobar
 * un comando, hace preguntas y responde. Así se prueban `AgentActivity`,
 * `ToolResult`, `ToolApproval`, `ApprovalCard`, `TodoList`, `MessageScroller`,
 * `MessageBubble` y `ContextMeter` (con «Compactar») sin engine.
 */

import type { ConfirmRequest, PluginBlock } from "@/bridge/protocol";
import { useSession, type ChatMessage, type MessagePart, type ToolCard } from "@/stores/session";

const WINDOW = 200_000;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

let turn = 0;
let cancelled = false;
let confirmWaiter: ((decision: string) => void) | null = null;
let interactionWaiter: ((payload: Record<string, unknown>) => void) | null = null;

/** Parchea la vista activa. */
function patch(fn: (v: ReturnType<typeof view>) => Partial<ReturnType<typeof view>>) {
  const key = useSession.getState().activeKey;
  if (!key) return;
  useSession.setState((s) => {
    const v = s.sessions[key];
    return { sessions: { ...s.sessions, [key]: { ...v, ...fn(v) } } };
  });
}
const view = () => {
  const s = useSession.getState();
  return s.sessions[s.activeKey!];
};

function patchMessage(id: string, fn: (m: ChatMessage) => Partial<ChatMessage>) {
  patch((v) => ({ messages: v.messages.map((m) => (m.id === id ? { ...m, ...fn(m) } : m)) }));
}

function patchTool(msgId: string, toolId: string, fn: (t: ToolCard) => Partial<ToolCard>) {
  patchMessage(msgId, (m) => ({
    parts: m.parts.map((p) =>
      p.kind === "tool" && p.tool.id === toolId ? { ...p, tool: { ...p.tool, ...fn(p.tool) } } : p,
    ),
  }));
}

function addPart(msgId: string, part: MessagePart) {
  patchMessage(msgId, (m) => ({ parts: [...m.parts, part] }));
}

function setMetrics(tokens: number, running: boolean) {
  patch((v) => ({
    metrics: {
      ...(v.metrics ?? {}),
      contextTokens: tokens,
      contextWindow: WINDOW,
      isRunning: running,
      model: "demo/beui",
      provider: "demo",
    } as NonNullable<typeof v.metrics>,
  }));
}

function setTodos(done: number) {
  const titles = ["Leer la configuración", "Buscar el error", "Correr el build", "Preguntar preferencias", "Responder"];
  const block: PluginBlock = {
    type: "TodoListBlock",
    id: "demo-plan",
    title: "Plan del agente",
    items: titles.map((title, i) => ({ id: String(i), title, completed: i < done })),
  };
  patch((v) => ({ pluginBlocks: { ...v.pluginBlocks, [block.id]: block } }));
}

/** Escribe `text` poco a poco en el campo que devuelva `apply`. */
async function stream(text: string, apply: (chunk: string) => void, step = 3, ms = 18) {
  for (let i = step; i < text.length + step; i += step) {
    if (cancelled) return;
    apply(text.slice(0, i));
    await wait(ms);
  }
}

async function runTool(msgId: string, tool: Omit<ToolCard, "status">, output: string, ms: number) {
  const started = Date.now();
  addPart(msgId, { kind: "tool", tool: { ...tool, status: "running" } });
  const lines = output.split("\n");
  for (let i = 1; i <= lines.length; i++) {
    if (cancelled) return;
    patchTool(msgId, tool.id, () => ({ result: lines.slice(0, i).join("\n") }));
    await wait(ms / lines.length);
  }
  patchTool(msgId, tool.id, () => ({ status: "done", durationMs: Date.now() - started }));
}

async function demoTurn(text: string) {
  cancelled = false;
  turn += 1;
  const id = `demo-${turn}`;
  const baseTokens = view().metrics?.contextTokens ?? 0;
  // Arranca alto (≈48 %) y sube ~30 % por turno: al segundo, «Compactar».
  const start = Math.max(baseTokens, 96_000);

  patch((v) => ({
    sending: true,
    messages: [
      ...v.messages,
      { id: `${id}-u`, role: "user", text, parts: [], status: "done" },
      { id, role: "assistant", text: "", parts: [], reasoning: "", status: "streaming" },
    ],
  }));
  setMetrics(start, true);
  setTodos(0);
  await wait(600);

  // 1. Razonamiento en streaming (AgentActivity «Pensando…»).
  await stream(
    `El usuario pide: "${text.slice(0, 80)}". Primero reviso **package.json** para ver los scripts, ` +
      "luego busco dónde se rompe el build y lo corro para confirmar. Antes de decidir el gestor de " +
      "paquetes y los checks, le pregunto al usuario.",
    (chunk) => patchMessage(id, () => ({ reasoning: chunk })),
  );
  await wait(400);

  // 2. Tools que corren y se pliegan (ToolResult).
  await runTool(
    id,
    { id: `${id}-t1`, name: "read_file", args: { path: "package.json" } },
    '{\n  "name": "phoson-desktop",\n  "scripts": {\n    "build": "tsc && vite build",\n    "test": "vitest run"\n  }\n}',
    900,
  );
  setTodos(1);
  await runTool(
    id,
    { id: `${id}-t2`, name: "grep", args: { pattern: "useCallback", path: "src" } },
    "src/App.tsx:2: import { lazy, useCallback } from \"react\";\nsrc/hooks/use-mobile.ts:4: useCallback(() => …)",
    700,
  );
  setTodos(2);
  setMetrics(start + 18_000, true);
  if (cancelled) return;

  // 3. Aprobación de un comando (ToolApproval).
  const confirm: ConfirmRequest = {
    sessionId: useSession.getState().activeKey!,
    requestId: `${id}-c`,
    kind: "bash",
    command: "pnpm build",
  };
  patch((v) => ({ confirmations: [...v.confirmations, confirm] }));
  const decision = await new Promise<string>((r) => (confirmWaiter = r));
  if (cancelled) return;
  if (decision === "no") {
    addPart(id, {
      kind: "tool",
      tool: { id: `${id}-t3`, name: "bash", args: { command: "pnpm build" }, status: "error", error: "Denegado por el usuario", durationMs: 1 },
    });
  } else {
    await runTool(
      id,
      { id: `${id}-t3`, name: "bash", args: { command: "pnpm build" } },
      "> tsc && vite build\nvite v7.3.6 building for production...\ntransforming...\n✓ 2841 modules transformed.\nrendering chunks...\n✓ built in 5.98s",
      2200,
    );
  }
  setTodos(3);
  setMetrics(start + 34_000, true);
  addPart(id, { kind: "text", text: "" });
  await stream("Antes de seguir necesito un par de datos.", (chunk) =>
    patchMessage(id, (m) => ({ parts: m.parts.map((p, i) => (i === m.parts.length - 1 && p.kind === "text" ? { ...p, text: chunk } : p)) })),
  );

  // 4. Preguntas (ApprovalCard).
  patch((v) => ({
    confirmations: [
      ...v.confirmations,
      {
        sessionId: useSession.getState().activeKey!,
        requestId: `${id}-q`,
        kind: "questions",
        title: "El agente pregunta",
        questions: [
          {
            id: "pm",
            header: "Gestor",
            question: "¿Qué gestor de paquetes usas?",
            options: [
              { id: "pnpm", label: "pnpm", description: "El del lockfile del repo" },
              { id: "npm", label: "npm" },
              { id: "bun", label: "bun" },
            ],
            allow_other: true,
          },
          {
            id: "checks",
            header: "Checks",
            question: "¿Qué checks corro antes del PR?",
            multi_select: true,
            options: [
              { id: "build", label: "pnpm build" },
              { id: "i18n", label: "pnpm check:i18n" },
              { id: "cargo", label: "cargo check" },
            ],
          },
        ],
      },
    ],
  }));
  const answer = await new Promise<Record<string, unknown>>((r) => (interactionWaiter = r));
  if (cancelled) return;
  setTodos(4);

  // 5. Respuesta final en streaming.
  const sel = (answer.selections ?? {}) as Record<string, string[]>;
  const other = (answer.other ?? {}) as Record<string, string>;
  const pm = other.pm || sel.pm?.[0] || "—";
  const checks = sel.checks?.join(", ") || "ninguno";
  const final = answer.cancelled
    ? "Vale, lo dejo aquí sin correr más checks."
    : `Listo. Con **${pm}** el build pasa:\n\n` +
      "- Quité el `useCallback` sin uso de `src/App.tsx`.\n" +
      `- Checks a correr: \`${checks}\`.\n\n` +
      "```ts\nimport { lazy, Suspense, useEffect } from \"react\";\n```\n\n" +
      "Escribe otro mensaje para un nuevo turno: el contexto sube y, cerca del límite, el medidor de arriba ofrece **Compactar**.";
  const intro = "Antes de seguir necesito un par de datos.\n\n";
  await stream(final, (chunk) =>
    patchMessage(id, (m) => ({ parts: m.parts.map((p, i) => (i === m.parts.length - 1 && p.kind === "text" ? { ...p, text: intro + chunk } : p)) })),
  );
  setTodos(5);
  patchMessage(id, () => ({ status: "done" }));
  patch(() => ({ sending: false }));
  setMetrics(Math.min(WINDOW - 4_000, start + 60_000), false);
}

/** Sustituye las acciones del store por las del guion. */
export function install() {
  const apply = () => {
    useSession.setState({
      send: async (text: string) => {
        if (view()?.sending) return;
        await demoTurn(text);
      },
      respondConfirm: async (requestId: string, decision: string) => {
        patch((v) => ({ confirmations: v.confirmations.filter((c) => c.requestId !== requestId) }));
        confirmWaiter?.(decision);
        confirmWaiter = null;
      },
      respondInteraction: async (requestId: string, payload: Record<string, unknown>) => {
        patch((v) => ({ confirmations: v.confirmations.filter((c) => c.requestId !== requestId) }));
        interactionWaiter?.(payload);
        interactionWaiter = null;
      },
      cancel: async () => {
        cancelled = true;
        confirmWaiter?.("no");
        interactionWaiter?.({ cancelled: true });
        const last = view().messages.at(-1);
        if (last?.status === "streaming") patchMessage(last.id, () => ({ status: "cancelled" }));
        patch(() => ({ sending: false, confirmations: [] }));
        setMetrics(view().metrics?.contextTokens ?? 0, false);
      },
      compactContext: async () => {
        const before = view().metrics?.contextTokens ?? 0;
        await wait(1200);
        const after = Math.round(before * 0.25);
        setMetrics(after, false);
        return { before, after };
      },
    } as Partial<ReturnType<typeof useSession.getState>>);
  };
  // Espera a que haya sesión activa (el arranque demo la crea).
  if (useSession.getState().activeKey) apply();
  else {
    const off = useSession.subscribe((s) => {
      if (s.activeKey) {
        off();
        apply();
      }
    });
  }
}
