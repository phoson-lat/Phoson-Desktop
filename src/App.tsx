import { Folder, Menu } from "lucide-react";
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { ProjectAdmin } from "@/features/project-admin";
import { toast } from "sonner";
import { getCurrentWindow } from "@tauri-apps/api/window";

import { isTauri, isRemoteMode, onTerminated, openExternal, phoson } from "@/bridge/client";
import { remoteUrl, remoteConnected } from "@/bridge/connection";
import { MessageScroller } from "@/components/agents/message-scroller";
import { ErrorBoundary } from "@/components/error-boundary";
import { Button } from "@/components/ui/button";
import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { Composer } from "@/features/composer";
import { ContextMeter } from "@/features/context-meter";
import { CronMenu } from "@/features/cron-menu";
import { GoalsMenu } from "@/features/goals-menu";
import { GitStatus } from "@/features/git-status";
import { WorkspaceActions } from "@/features/workspace-actions";
import { PendingRequests } from "@/features/pending-requests";
import { PluginBlocks } from "@/features/plugin-blocks";
import { MessageRow } from "@/features/message";
import { CommandPalette } from "@/features/command-palette";
import { RewindDialog } from "@/features/rewind-dialog";
import { SubagentPanel } from "@/features/subagent-panel";
import { Sidebar } from "@/features/sidebar";
import { Welcome } from "@/features/welcome";
import { useIsMobile } from "@/hooks/use-mobile";
import { useMediaQuery } from "@/hooks/use-media-query";
import { useTurnNotifications } from "@/hooks/use-notifications";
import { syncCloseToTray } from "@/lib/desktop";
import i18n from "@/lib/i18n";
import { logAction, logError, setLogContext } from "@/lib/log";
import { isModalOpen } from "@/lib/platform";
import { checkForUpdates } from "@/lib/updater";
import { demoUser } from "@/lib/demo-content";
import { mark, record, uptime } from "@/lib/perf";
import { cleanSessionTitle } from "@/lib/session-title";
import { loadDrafts, saveDrafts } from "@/lib/drafts";
import { remapRecordKeys } from "@/lib/recovery";
import { extraInstallBlockText, useExtras } from "@/stores/extras";
import { useSession } from "@/stores/session";
import { useFilePanel } from "@/stores/file-panel";
import { OpenUiActionsContext, type OpenUiActions } from "@/components/openui/actions";

const basename = (p: string) => p.split("/").filter(Boolean).pop() ?? p;

/* Ventanas/dialogos que no se ven al arrancar: se cargan (chunk aparte) en su
   primera apertura. `CommandPalette` queda eager porque registra el atajo
   Ctrl+K aunque esté cerrado, y el resto del chat es la ruta crítica. */
const SettingsDialog = lazy(() =>
  import("@/features/settings-dialog").then((m) => ({ default: m.SettingsDialog })),
);
const CodeViewer = lazy(() =>
  import("@/features/code-viewer").then((m) => ({ default: m.CodeViewer })),
);
const FileExplorer = lazy(() =>
  import("@/features/file-explorer").then((m) => ({ default: m.FileExplorer })),
);
const FilePanel = lazy(() =>
  import("@/features/file-panel").then((m) => ({ default: m.FilePanel })),
);
const Onboarding = lazy(() =>
  import("@/features/onboarding").then((m) => ({ default: m.Onboarding })),
);
const TeamsView = lazy(() =>
  import("@/features/teams-view").then((m) => ({ default: m.TeamsView })),
);

export default function App() {  const {
    ready,
    activeKey,
    order,
    sessions,
    init,
    recoverWorkspace,
    send,
    cancel,
    regenerate,
    newSession,
    openSession,
    closeSession,
    setActive,
    respondConfirm,
    respondInteraction,
    onboardingNeeded,
    bootError,
    startOnboarding,
    cwd,
    loadCwd,
    setWorkspace,
    finishOnboarding,
    loadAttachments,
    addFiles,
    removeAttachment,
    removeUpload,
  } = useSession();
  // `common` entra en el array para poder reutilizar sus claves (`common:…`).
  const { t } = useTranslation(["chrome", "common"]);
  // Borrador POR SESIÓN: cambiar de sesión no debe arrastrar (ni enviar) el
  // texto que estabas escribiendo en otra.
  const [drafts, setDrafts] = useState<Record<string, string>>(loadDrafts);
  const draft = (activeKey ? drafts[activeKey] : "") ?? "";
  const setDraft = (v: string) =>
    setDrafts((d) => (activeKey ? { ...d, [activeKey]: v } : d));
  const [navOpen, setNavOpen] = useState(false);
  const [section, setSection] = useState<"chat" | "teams" | "project">("chat");
  const [collapsed, setCollapsed] = useState(
    () => typeof localStorage !== "undefined" && localStorage.getItem("phoson.nav") === "collapsed",
  );
  const [settingsOpen, setSettingsOpen] = useState(false);
  /** Picker de rewind (ESC×2): saltar a un mensaje anterior y editarlo. */
  const [rewindOpen, setRewindOpen] = useState(false);
  /** Se incrementa para enfocar el composer tras un rewind que rellena el borrador. */
  const [composerFocus, setComposerFocus] = useState(0);
  const [connectionAlive, setConnectionAlive] = useState(remoteConnected);
  useEffect(() => {
    if (!isRemoteMode()) return;
    const timer = setInterval(() => setConnectionAlive(remoteConnected()), 1000);
    return () => clearInterval(timer);
  }, []);
  /** El dialog de ajustes se monta en su primera apertura (chunk perezoso) y a
   * partir de ahí se queda montado: su estado interno (sección, borradores de
   * claves) sobrevive a cerrarlo y volver a abrirlo. */
  const [settingsMounted, setSettingsMounted] = useState(false);
  useEffect(() => {
    if (settingsOpen) setSettingsMounted(true);
  }, [settingsOpen]);

  // ESC×2 (idle): picker de rewind, igual que el doble-Esc del TUI. Una sola
  // tecla no hace nada; un segundo ESC dentro de la ventana abre el picker.
  // Mientras corre un turno el ESC Cancela (lo gestiona el composer) y no se
  // arma el doble toque; con un modal abierto él gestiona su propio ESC.
  const lastEscAt = useRef(0);
  useEffect(() => {
    if (section !== "chat") return; // el rewind es de la conversación de chat
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      if (isModalOpen()) return;
      const state = useSession.getState();
      const view = state.activeKey ? state.sessions[state.activeKey] : undefined;
      if (view?.sending) return; // el ESC cancela la run; no se arma rewind
      const now = performance.now();
      if (now - lastEscAt.current <= 1000) {
        lastEscAt.current = 0;
        setRewindOpen(true);
        return;
      }
      lastEscAt.current = now;
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [section]);
  const [explorerOpen, setExplorerOpen] = useState(false);
  const [openFile, setOpenFile] = useState<string | null>(null);
  // Panel lateral de archivos del agente (lo abren las filas de write/patch).
  const filePanelTarget = useFilePanel((s) => s.target);

  // Rendimiento: hitos de arranque (requiere `phosonPerf` en la consola).
  useEffect(() => {
    mark("ui:app-mounted");
  }, []);
  const bootRecorded = useRef(false);
  useEffect(() => {
    if (ready && !bootRecorded.current) {
      bootRecorded.current = true;
      record("app:ready", uptime());
      logAction("app.ready", { ms: Math.round(uptime()) });
    }
  }, [ready]);
  /**
   * Viewport de la conversación (lo crea `MessageScroller`). Solo hace falta
   * para volver al final al enviar; el seguimiento del final lo lleva beUI.
   */
  const isMobile = useIsMobile();
  /** El explorador pasa a panel superpuesto en ventanas estrechas. */
  const narrow = useMediaQuery("(max-width: 1279px)");

  const view = activeKey ? sessions[activeKey] : undefined;
  const messages = view?.messages ?? [];
  const metrics = view?.metrics;
  // El workspace mostrado en la cabecera es el de la **sesión activa**, no un
  // `cwd` global que puede quedar desfasado al cambiar de sesión/proyecto.
  const workspacePath = view?.workspace || cwd;

  // Mantiene el contexto de logging (sesión/workspace activos) al día.
  useEffect(() => {
    setLogContext({ session: activeKey ?? null, workspace: view?.workspace ?? cwd ?? null });
  }, [activeKey, view?.workspace, cwd]);

  useEffect(() => {
    void init();
  }, [init]);

  // Los enlaces (markdown, settings, MCP) deben abrirse en el navegador del
  // sistema: la webview de Tauri no navega fuera de la app.
  useEffect(() => {
    const onClick = (event: MouseEvent) => {
      const anchor = (event.target as HTMLElement | null)?.closest?.(
        "a[href]",
      ) as HTMLAnchorElement | null;
      if (!anchor) return;
      const href = anchor.getAttribute("href") ?? "";
      const external =
        href.startsWith("http://") || href.startsWith("https://") || href.startsWith("mailto:");
      if (!external) return;
      event.preventDefault();
      void openExternal(href).catch(() => window.open(href, "_blank", "noopener"));
    };
    document.addEventListener("click", onClick);
    return () => document.removeEventListener("click", onClick);
  }, []);

  // Workspace del agente (cwd del sidecar): el que usan los tools.
  useEffect(() => {
    if (!ready) return;
    void loadCwd();
    void loadAttachments();
  }, [ready, loadCwd, loadAttachments]);

  const applyWorkspace = async (path: string) => {
    try {
      const next = await setWorkspace(path);
      toast.success(t("workspace.updated"), { description: next });
    } catch (e) {
      toast.error(t("workspace.updateError"), { description: String(e) });
    }
  };

  // Deep-link de demo: `?demo=1` envía el prompt de demo (se streamea igual que
  // un turno normal, para ejercitar el render incremental).
  const demoParam =
    typeof location !== "undefined" && new URLSearchParams(location.search).has("demo");
  const demoLoaded = useRef(false);
  useEffect(() => {
    if (demoParam && ready && activeKey && !demoLoaded.current) {
      demoLoaded.current = true;
      void send(demoUser());
    }
  }, [demoParam, ready, activeKey, send]);

  useEffect(() => {
    try {
      localStorage.setItem("phoson.nav", collapsed ? "collapsed" : "open");
    } catch {
      /* almacenamiento no disponible */
    }
  }, [collapsed]);

  // Persistencia local por sesión: sobrevive tanto a un reload del WebView como
  // a la rehidratación de ids efímeros tras una caída del sidecar.
  useEffect(() => saveDrafts(drafts), [drafts]);

  // Una caída dispara health checks con backoff y reabre las sesiones desde el
  // historial persistido. Las expulsiones por inactividad son silenciosas: no se
  // vuelve a gastar RAM hasta que el usuario retome ese workspace.
  useEffect(() => {
    let dispose: (() => void) | undefined;
    void onTerminated(({ workspace, idle }) => {
      if (idle) {
        logAction("engine.idle-evicted", { workspace });
        return;
      }
      const description = workspace ? basename(workspace) : undefined;
      toast.warning(t("engine.stopped"), {
        description: t("engine.recovering", { path: description }),
      });
      logError("engine.terminated", "sidecar detenido", { workspace });
      void recoverWorkspace(workspace).then((mapping) => {
        if (!mapping) {
          toast.error(t("engine.recoveryFailed"), { description });
          return;
        }
        // Los ids de SessionManager son efímeros; los borradores siguen al nuevo.
        setDrafts((current) => remapRecordKeys(current, mapping));
        toast.success(t("engine.recovered"), { description });
      });
    }).then((fn) => {
      dispose = fn;
    });
    return () => dispose?.();
  }, [recoverWorkspace, t]);

  /**
   * Vuelve al final (también al enviar un turno). El salto es instantáneo: el
   * `MessageScroller` lee ese scroll como «de vuelta al final» y retoma el
   * seguimiento aunque estuvieras leyendo hacia arriba.
   */
  /**
   * Mensajes llegados mientras lees hacia arriba: el número del botón «ir al
   * final». Se cuenta desde que el scroller deja de seguir la salida.
   */
  const [following, setFollowing] = useState(true);
  const seenCount = useRef(0);
  const [unseen, setUnseen] = useState(0);
  useEffect(() => {
    if (following) {
      seenCount.current = messages.length;
      setUnseen(0);
    } else {
      setUnseen(Math.max(0, messages.length - seenCount.current));
    }
  }, [following, messages.length]);
  // Al cambiar de sesión el scroller se remonta siguiendo el final.
  useEffect(() => setFollowing(true), [activeKey]);

  // Cada envío incrementa la señal: el scroller vuelve a seguir la salida y
  // baja al final (aunque ya estuviera al final con el seguimiento soltado).
  const [followSignal, setFollowSignal] = useState(0);
  const scrollToBottom = () => setFollowSignal((n) => n + 1);

  const title = useMemo(() => {
    // Prefiere el título del engine (heurístico → del modelo) y cae al primer
    // mensaje del usuario como respaldo inmediato. Los banners internos que el
    // engine inyecta (p. ej. el resumen de compactación) no son títulos.
    const stored = cleanSessionTitle(view?.title);
    if (stored) return stored;
    const first = cleanSessionTitle(messages.find((m) => m.role === "user")?.text);
    return first ? (first.length > 60 ? first.slice(0, 60) + "…" : first) : t("sessions.untitled");
    // `t` en las deps: al cambiar de idioma el memo debe rehacer el fallback.
  }, [view?.title, messages, t]);

  // El título de la ventana sigue a la conversación (barra de tareas, alt-tab).
  /** Preferencia «cerrar a la bandeja» → shell nativa (Windows). */
  useEffect(() => {
    syncCloseToTray();
  }, []);

  // Avisos del sistema al terminar turnos (en cualquier sesión, no solo la activa).
  useTurnNotifications(sessions, activeKey);

  /**
   * Avisos que emite el sidecar/engine (`notify`). Antes se pintaban como una
   * línea bajo el composer y solo se veía el último; ahora van a toasts apilados.
   * Se deduplican por identidad del objeto: el array se recrea en cada parche,
   * los avisos ya vistos conservan su referencia.
   */
  const toastedNotices = useRef<WeakSet<object>>(new WeakSet());
  useEffect(() => {
    for (const n of view?.notifications ?? []) {
      if (toastedNotices.current.has(n)) continue;
      toastedNotices.current.add(n);
      const emit = n.kind === "error" ? toast.error : n.kind === "warn" ? toast.warning : toast.info;
      emit(n.message);
    }
  }, [view?.notifications]);

  /**
   * Escape global: detiene la generación sin tener el foco en el composer.
   * No roba el atajo si hay un diálogo abierto ni si el agente espera una
   * confirmación (ahí Escape debe cerrar el diálogo que la contiene).
   */
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || !view?.sending) return;
      if (isModalOpen() || (view.confirmations?.length ?? 0) > 0) return;
      e.preventDefault();
      void cancel();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [view?.sending, view?.confirmations, cancel]);

  useEffect(() => {
    const label = `${title} · Phoson`;
    document.title = label;
    if (isTauri()) void getCurrentWindow().setTitle(label).catch(() => {});
  }, [title]);

  const submit = (text?: string) => {
    const value = (text ?? draft).trim();
    // Un adjunto pendiente (imagen) basta para enviar: el turno puede ir solo
    // con la imagen, sin texto.
    if ((!value && !(view?.attachments.length ?? 0)) || view?.sending) return;
    // Compactando: el mensaje se queda en el composer (con sus adjuntos) para
    // enviarlo al terminar; antes se borraba y el bridge lo rechazaba.
    if (view?.compacting) {
      toast.info(t("chrome:compose.waitCompaction"));
      return;
    }
    setDraft("");
    // Enviar implica querer ver la respuesta: se recupera el seguimiento aunque
    // estuvieras leyendo hacia arriba.
    scrollToBottom();
    void send(value);
  };

  // Botones `FollowUps` de los bloques OpenUI: envían el texto como mensaje
  // del usuario sin tocar el borrador del composer (a diferencia de `submit`).
  // Siempre como chat literal: el texto viene del modelo, así que un `!…` no
  // debe abrir la shell. Con adjuntos pendientes se desactivan (se irían con
  // este turno y no con el mensaje para el que se adjuntaron).
  const sending = !!view?.sending;
  const compacting = !!view?.compacting;
  const pendingAttachments =
    (view?.attachments.length ?? 0) + (view?.uploads.length ?? 0) + (view?.attaching ?? 0) > 0;
  const openUiActions = useMemo<OpenUiActions>(
    () => ({
      busy: sending || compacting,
      pendingAttachments,
      sendPrompt: (text: string) => {
        const value = text.trim();
        if (!value || sending || compacting || pendingAttachments) return;
        // Como `scrollToBottom`, pero con el setter estable para no recrear el valor.
        setFollowSignal((n) => n + 1);
        void send(value, undefined, { literal: true });
      },
    }),
    [sending, compacting, pendingAttachments, send],
  );

  // Al arrancar: plugins activos a los que les falta su extra (el engine los
  // salta). Un aviso por extra con el botón para instalarlo. El dictado (`stt`)
  // no avisa aquí: su botón del composer ya ofrece instalarlo.
  const missingExtrasChecked = useRef(false);
  useEffect(() => {
    if (!ready || !isTauri() || !activeKey || onboardingNeeded || missingExtrasChecked.current) return;
    missingExtrasChecked.current = true;
    const key = activeKey;
    void phoson
      .pluginsGet(key)
      .then((state) => {
        const seen = new Set<string>();
        for (const plugin of state.plugins) {
          const extra = plugin.missingExtra;
          if (!plugin.enabled || !extra || extra === "stt" || seen.has(extra)) continue;
          seen.add(extra);
          toast.warning(i18n.t("settings:plugins.extra.missingNotice", { plugin: plugin.name, extra }), {
            id: `missing-extra:${extra}`,
            duration: Infinity,
            description: state.canInstallExtras
              ? i18n.t("settings:plugins.extra.missingNoticeHint")
              : extraInstallBlockText(state.installExtrasBlocked, extra),
            action: state.canInstallExtras
              ? {
                  label: i18n.t("settings:plugins.extra.install", { extra }),
                  onClick: () => void useExtras.getState().install(key, extra),
                }
              : undefined,
          });
        }
      })
      .catch((e) => logError("extras.missing", e));
  }, [ready, activeKey, onboardingNeeded]);

  // Check silencioso de actualizaciones al arrancar (con cooldown de 12 h).
  useEffect(() => {
    if (!ready || !isTauri()) return;
    let last = 0;
    try {
      last = Number(localStorage.getItem("phoson.updateCheck") || 0);
    } catch {
      /* almacenamiento no disponible */
    }
    if (Date.now() - last < 12 * 3600 * 1000) return;
    try {
      localStorage.setItem("phoson.updateCheck", String(Date.now()));
    } catch {
      /* almacenamiento no disponible */
    }
    void checkForUpdates()
      .then((u) => {
        if (u) {
          toast.info(t("update.available", { version: u.version }), {
            description: t("update.hint"),
          });
        }
      })
      .catch(() => {
        /* sin red o feed sin configurar: silencio */
      });
  }, [ready]);

  // Drag & drop en TODA la ventana (no solo el composer).
  const [dragOver, setDragOver] = useState(false);
  /**
   * Profundidad de `dragenter`/`dragleave`: al pasar por encima de los hijos
   * llegan pares enter/leave que, contados mal, dejaban el overlay pegado. El
   * composer además frena el `drop` (él ya adjunta), así que aquí solo se baja.
   */
  const dragDepth = useRef(0);
  const hasFiles = (e: React.DragEvent) => Boolean(e.dataTransfer?.types?.includes("Files"));
  const handleDragOver = (e: React.DragEvent) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    setDragOver(true);
  };
  const handleDragEnter = (e: React.DragEvent) => {
    if (!hasFiles(e)) return;
    dragDepth.current += 1;
    setDragOver(true);
  };
  const handleDragLeave = (e: React.DragEvent) => {
    dragDepth.current = Math.max(0, dragDepth.current - 1);
    // Saliendo de la ventana no queda ningún hijo bajo el puntero: se limpia.
    if (dragDepth.current === 0 || !e.relatedTarget) setDragOver(false);
  };
  const handleDrop = (e: React.DragEvent) => {
    // El composer ya gestionó el drop (adjunta él mismo): no duplicar. Se mira
    // ANTES del `preventDefault` propio.
    const handledByComposer = e.defaultPrevented || e.nativeEvent.defaultPrevented;
    e.preventDefault();
    dragDepth.current = 0;
    setDragOver(false);
    if (handledByComposer) return;
    const files = Array.from(e.dataTransfer.files ?? []);
    if (files.length) {
      logAction("attach.drop", { count: files.length });
      void addFiles(files);
    }
  };

  return (
    <TooltipProvider delayDuration={200}>
      {/* macOS: franja propia para el título y los semáforos; el sidebar y el
          contenido empiezan debajo, sin desplazar sus cabeceras internas. */}
      <div data-window-drag className="macos-titlebar" aria-hidden="true">
        <span>{title} · Phoson</span>
      </div>
      <div
        className="app-window-shell dashboard-shell-overlay flex h-full min-h-0 w-full overflow-hidden"
        onDragOver={handleDragOver}
        onDragEnter={handleDragEnter}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
      >
        {dragOver && (
          <div className="pointer-events-none fixed inset-0 z-[90] grid place-items-center bg-[var(--background)]/70 text-sm text-violet">
            {t("drop.hint")}
          </div>
        )}
        <Sidebar
          activeKey={activeKey}
          order={order}
          sessions={sessions}
          model={metrics?.model}
          provider={metrics?.provider}
          workspace={cwd}
          mobile={isMobile}
          open={navOpen}
          collapsed={collapsed}
          onDismiss={() => setNavOpen(false)}
          teamsActive={section === "teams"}
          projectActive={section === "project"}
          onOpenProject={() => {
            setSection("project");
            setNavOpen(false);
          }}
          onOpenTeams={() => {
            setSection("teams");
            setNavOpen(false);
          }}
          onNew={() => {
            setSection("chat");
            void newSession(cwd || null);
            setNavOpen(false);
          }}
          onSelect={(k) => {
            setSection("chat");
            setActive(k);
            setNavOpen(false);
          }}
          onOpen={(id, ws) => {
            setSection("chat");
            void openSession(id, ws);
            setNavOpen(false);
          }}
          onClose={(k) => void closeSession(k)}
          onToggleCollapse={() => setCollapsed((c) => !c)}
          onOpenSettings={() => setSettingsOpen(true)}
        />

        <div className="relative flex min-h-0 min-w-0 flex-1 flex-col">
          <div className="z-10 flex shrink-0 items-center justify-between gap-3 border-b bg-background px-4 py-1 text-xs">
            <span className="truncate">{isRemoteMode() ? `${t("remote.remote")} · ${remoteUrl()} · ${workspacePath}${connectionAlive ? "" : ` · ${t("remote.reconnect")}`}` : t("remote.local")}</span>
          </div>
          <div className="relative min-h-0 flex-1">
          <div className="absolute inset-0 flex min-h-0 min-w-0">
          {section === "project" ? <ProjectAdmin workspace={cwd} /> : section === "teams" ? (
            <Suspense fallback={null}>
              <TeamsView currentWorkspace={cwd} />
            </Suspense>
          ) : (
          <main data-request-scope className="flex min-h-0 min-w-0 flex-1 flex-col">
          <header
            data-window-drag
            className="app-window-header flex items-center gap-2 border-b border-dashboard-border-soft px-3 py-2.5 sm:gap-3 sm:px-4"
          >
            {isMobile && (
              <Button
                variant="ghost"
                size="icon"
                className="size-7 shrink-0"
                onClick={() => setNavOpen(true)}
                title={t("sessions.title")}
              >
                <Menu className="size-4" />
              </Button>
            )}

            <div className="min-w-0 flex-1">
              <div className="truncate text-sm font-medium">{title}</div>
              <div className="flex min-w-0 items-center gap-1.5 text-[0.68rem] text-muted-foreground">
                <button
                  onClick={() => setExplorerOpen((o) => !o)}
                  title={t("workspace.viewFiles")}
                  className="flex min-w-0 items-center gap-1.5 truncate transition-colors hover:text-foreground"
                >
                  <Folder className="size-3 shrink-0" />
                  <span className="truncate">{workspacePath ? basename(workspacePath) : t("workspace.placeholder")}</span>
                  <span className="shrink-0 opacity-40">·</span>
                  <span className="shrink-0">{ready ? t("status.ready") : t("status.connecting")}</span>
                  {!isTauri() && <span className="shrink-0 opacity-60">· {t("status.demo")}</span>}
                </button>
                <GitStatus workspace={workspacePath} running={metrics?.isRunning} />
              </div>
            </div>

            <WorkspaceActions workspace={workspacePath} />

            <GoalsMenu sessionId={activeKey ?? null} />

            <CronMenu sessionId={activeKey ?? null} />

            <ContextMeter metrics={metrics ?? undefined} />
          </header>

          {!ready && bootError ? (
            <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 text-center">
              <p className="text-sm text-destructive">{t("engine.connectError")}</p>
              <p className="max-w-md text-xs text-muted-foreground">{bootError}</p>
              <Button size="sm" className="bg-violet text-white hover:bg-violet/90" onClick={() => void init()}>
                {t("common:actions.retry")}
              </Button>
            </div>
          ) : messages.length === 0 ? (
            <div className="flex min-h-0 flex-1 items-center justify-center overflow-hidden">
              <Welcome
                // El parámetro se llama `text` para no tapar el `t()` de traducciones.
                onPick={(text) => void send(text)}
                onOpenSession={(id, ws) => void openSession(id, ws)}
              />
            </div>
          ) : (
            // `key`: al cambiar de sesión se remonta y vuelve a seguir el final
            // (no se hereda el «estoy leyendo arriba» de la sesión anterior).
            <MessageScroller
              key={activeKey ?? "none"}
              className="flex-1"
              viewportClassName="overscroll-contain"
              contentClassName="mx-auto flex max-w-3xl flex-col gap-6 px-3 py-5 sm:px-4 sm:py-8"
              busy={!!view?.sending}
              navigation="rail"
              label={title}
              onFollowChange={setFollowing}
              followSignal={followSignal}
              jumpBadge={unseen}
            >
              <OpenUiActionsContext.Provider value={openUiActions}>
                {messages.map((m, i) => (
                  <MessageRow
                    key={m.id}
                    message={m}
                    isLast={i === messages.length - 1}
                    onRegenerate={() => void regenerate()}
                  />
                ))}
              </OpenUiActionsContext.Provider>
            </MessageScroller>
          )}

          <SubagentPanel tasks={view?.subagents ?? []} />

          {/* Bloques de UI vivos de plugins (todo/progress/kv/notice). */}
          <PluginBlocks
            blocks={Object.values(view?.pluginBlocks ?? {})}
            // Con una solicitud pendiente, el plan se pliega para dejarle sitio.
            compact={(view?.confirmations.length ?? 0) > 0}
          />

          {/* Interacciones de plugins (tool `questions` y su fallback select/form):
              el agente espera la respuesta para continuar el turno. */}
          <PendingRequests
            requests={view?.confirmations ?? []}
            onConfirm={(requestId, answer) => void respondConfirm(requestId, answer)}
            onInteract={(requestId, payload) => void respondInteraction(requestId, payload)}
          />

          <Composer
            value={draft}
            onChange={setDraft}
            onSend={(text) => submit(text)}
            onStop={() => void cancel()}
            sending={!!view?.sending}
            disabled={!ready}
            sessionId={activeKey}
            model={metrics?.model}
            provider={metrics?.provider}
            attachments={view?.attachments ?? []}
            uploads={view?.uploads ?? []}
            onAddFiles={(files) => void addFiles(files)}
            onRemoveAttachment={(path) => void removeAttachment(path)}
            onRemoveUpload={removeUpload}
            focusKey={composerFocus}
          />
          </main>
          )}

          {/* Panel de archivo del agente: entre el thread y el explorador. */}
          {filePanelTarget && (
            <Suspense fallback={null}>
              <ErrorBoundary name="FilePanel">
                <FilePanel overlay={narrow} />
              </ErrorBoundary>
            </Suspense>
          )}

          {explorerOpen && (
            <Suspense fallback={null}>
              <FileExplorer
                cwd={cwd}
                onClose={() => setExplorerOpen(false)}
                onSetCwd={(p) => void applyWorkspace(p)}
                onOpenFile={setOpenFile}
                overlay={narrow}
              />
            </Suspense>
          )}
          </div>
          </div>
        </div>
      </div>

      {settingsMounted && (
        <Suspense fallback={null}>
          <SettingsDialog
            open={settingsOpen}
            onOpenChange={setSettingsOpen}
            sessionId={activeKey}
            onRestartOnboarding={() => {
              setSettingsOpen(false);
              startOnboarding();
            }}
          />
        </Suspense>
      )}

      {/* Picker de rewind (ESC×2): elegir un mensaje anterior lo deja editable
          en el composer (el turno viejo queda como rama abandonada). */}
      <RewindDialog
        open={rewindOpen}
        onOpenChange={setRewindOpen}
        onEdit={(text) => {
          setDraft(text);
          setComposerFocus((k) => k + 1);
        }}
      />
      {openFile && (
        <Suspense fallback={null}>
          <CodeViewer path={openFile} onClose={() => setOpenFile(null)} />
        </Suspense>
      )}
      <CommandPalette
        onOpenSettings={() => setSettingsOpen(true)}
        onToggleExplorer={() => setExplorerOpen((v) => !v)}
      />
      {ready && onboardingNeeded && (
        <Suspense fallback={null}>
          <Onboarding sessionId={activeKey} onDone={finishOnboarding} />
        </Suspense>
      )}
      <Toaster position="bottom-right" />
    </TooltipProvider>
  );
}
