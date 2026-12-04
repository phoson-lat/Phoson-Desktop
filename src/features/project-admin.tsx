/**
 * Administración del proyecto: memorias locales (Markdown, por ámbito
 * proyecto/global) y servidores MCP del workspace (aprobación explícita de
 * cada configuración). Pantalla de sección completa (no diálogo), con el
 * lenguaje de diseño del dashboard.
 *
 * Habla con el bridge existente (`memory.*`, `mcp.project.*`) enviando siempre
 * `workspace` (la ruta absoluta del proyecto): el sidecar no infiere el ámbito
 * de su cwd. Tras cada mutación se refrescan las listas.
 */

import {
  Database,
  KeyRound,
  Pencil,
  Plus,
  RefreshCw,
  Server,
  ShieldCheck,
  ShieldQuestion,
  Trash2,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";

import { phoson, type MemoryRecord, type MemoryScope } from "@/bridge/client";
import type { ProjectMcpEntry } from "@/bridge/protocol";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { ProjectMcpDialog } from "@/features/project-mcp-dialog";
import { cn } from "@/lib/utils";

/** Convierte un error RPC (o cualquier fallo) en un mensaje breve. */
const errText = (e: unknown) => String(e).replace(/^Error:\s*/, "");

export function ProjectAdmin({ workspace }: { workspace: string }) {
  const { t } = useTranslation("projectAdmin");

  const [scope, setScope] = useState<MemoryScope>("project");
  const [records, setRecords] = useState<MemoryRecord[]>([]);
  const [mcps, setMcps] = useState<ProjectMcpEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  /** Diálogo de alta de un servidor MCP del proyecto. */
  const [mcpDialogOpen, setMcpDialogOpen] = useState(false);

  // Formulario de memoria: `formOpen` lo muestra; `editingKey` distingue nuevo
  // (null) de edición (clave existente; la clave no se reedita al editar).
  const [formOpen, setFormOpen] = useState(false);
  const [editingKey, setEditingKey] = useState<string | null>(null);
  const [formKey, setFormKey] = useState("");
  const [formContent, setFormContent] = useState("");
  const [saving, setSaving] = useState(false);
  const keyRef = useRef<HTMLInputElement>(null);
  const contentRef = useRef<HTMLTextAreaElement>(null);

  const hasWorkspace = Boolean(workspace);

  const refresh = useCallback(async () => {
    if (!workspace) return;
    setLoading(true);
    setError("");
    try {
      const [memory, project] = await Promise.all([
        phoson.memoryList(workspace, scope),
        phoson.projectMcps(workspace),
      ]);
      setRecords(memory.items ?? memory.records ?? []);
      setMcps(Array.isArray(project?.mcps) ? project.mcps : []);
    } catch (e) {
      setError(errText(e));
    } finally {
      setLoading(false);
    }
  }, [workspace, scope]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  // Enfoca el campo adecuado al abrir el formulario (clave si es nueva,
  // contenido si es edición).
  useEffect(() => {
    if (!formOpen) return;
    const timer = setTimeout(() => {
      if (editingKey === null) keyRef.current?.focus();
      else contentRef.current?.focus();
    }, 0);
    return () => clearTimeout(timer);
  }, [formOpen, editingKey]);

  const startNew = () => {
    setEditingKey(null);
    setFormKey("");
    setFormContent("");
    setFormOpen(true);
  };

  const startEdit = (rec: MemoryRecord) => {
    setEditingKey(rec.key);
    setFormKey(rec.key);
    setFormContent(rec.content ?? "");
    setFormOpen(true);
  };

  const closeForm = () => {
    setFormOpen(false);
    setEditingKey(null);
    setFormKey("");
    setFormContent("");
  };

  const save = async () => {
    if (!workspace || !formKey.trim() || !formContent.trim()) return;
    setSaving(true);
    try {
      await phoson.memoryWrite(workspace, formKey.trim(), formContent, scope);
      toast.success(t("memorySaved"));
      closeForm();
      await refresh();
    } catch (e) {
      toast.error(errText(e));
    } finally {
      setSaving(false);
    }
  };

  const deleteMemory = async (rec: MemoryRecord) => {
    if (!workspace) return;
    try {
      await phoson.memoryDelete(workspace, rec.key, scope);
      toast.success(t("memoryDeleted"));
      if (editingKey === rec.key) closeForm();
      await refresh();
    } catch (e) {
      toast.error(errText(e));
    }
  };

  const approveMcp = async (m: ProjectMcpEntry) => {
    if (!workspace) return;
    try {
      await phoson.mcpApprove(workspace, m.name, m.hash);
      toast.success(t("mcpApproved"));
      await refresh();
    } catch (e) {
      // El hash ya no coincide (la configuración cambió): avisa y refresca.
      toast.error(errText(e));
      await refresh();
    }
  };

  const revokeMcp = async (m: ProjectMcpEntry) => {
    if (!workspace) return;
    try {
      await phoson.mcpRevoke(workspace, m.name, m.hash);
      toast.success(t("mcpRevoked"));
      await refresh();
    } catch (e) {
      toast.error(errText(e));
      await refresh();
    }
  };

  const removeProjectMcp = async (m: ProjectMcpEntry) => {
    if (!workspace) return;
    try {
      await phoson.mcpProjectRemove(workspace, m.name);
      toast.success(t("mcpRemoved"));
      await refresh();
    } catch (e) {
      toast.error(errText(e));
      await refresh();
    }
  };

  /** Lo usa el diálogo de alta: lanza si falla (el diálogo se mantiene abierto). */
  const saveProjectMcp = async (name: string, server: Record<string, unknown>) => {
    if (!workspace) throw new Error("workspace");
    await phoson.mcpProjectSave(workspace, name, server);
    toast.success(t("mcpSaved"));
    await refresh();
  };

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      {/* Cabecera de sección */}
      <header className="flex shrink-0 items-center gap-3 border-b border-dashboard-border-soft px-3 py-2.5 sm:px-4">
        <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-violet/10 text-violet">
          <Database className="size-4" />
        </span>
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-sm font-medium">{t("title")}</h1>
          <p className="truncate text-[0.7rem] text-muted-foreground">
            {hasWorkspace ? workspace : t("workspaceHint")}
          </p>
        </div>
        <Button
          variant="ghost"
          size="sm"
          className="h-8 shrink-0 text-muted-foreground"
          onClick={() => void refresh()}
          disabled={loading || !hasWorkspace}
          title={t("refresh")}
        >
          <RefreshCw className={cn("size-4", loading && "animate-spin")} />
          <span className="ml-1.5 hidden sm:inline">{t("refresh")}</span>
        </Button>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto max-w-3xl space-y-6 px-3 py-5 sm:px-4 sm:py-6">
          {error && (
            <div
              role="alert"
              className="rounded-xl border border-destructive/40 bg-destructive/5 px-3 py-2 text-xs text-destructive"
            >
              {error}
            </div>
          )}

          {/* ── Memoria ─────────────────────────────────────────────────── */}
          <section className="dashboard-panel rounded-2xl border p-4">
            <div className="mb-1 flex flex-wrap items-center gap-2">
              <Database className="size-4 shrink-0 text-violet" />
              <h2 className="text-sm font-medium">{t("memory")}</h2>
              <Badge variant="secondary" className="shrink-0">
                {records.length}
              </Badge>
              <div className="ml-auto flex items-center gap-2">
                {/* Conmutador de ámbito proyecto / global */}
                <div className="flex rounded-lg border border-dashboard-border-soft p-0.5 text-xs">
                  {(["project", "global"] as const).map((s) => (
                    <button
                      key={s}
                      onClick={() => setScope(s)}
                      className={cn(
                        "rounded-md px-2.5 py-1 transition-colors",
                        scope === s
                          ? "bg-violet text-white"
                          : "text-muted-foreground hover:text-foreground",
                      )}
                    >
                      {s === "project" ? t("projectScope") : t("globalScope")}
                    </button>
                  ))}
                </div>
                <Button size="sm" variant="secondary" onClick={startNew} disabled={!hasWorkspace}>
                  <Plus className="size-3.5" />
                  <span className="ml-1 hidden sm:inline">{t("createMemory")}</span>
                </Button>
              </div>
            </div>
            <p className="mb-3 text-xs text-muted-foreground">{t("memoryHint")}</p>

            {/* Formulario nueva / edición de memoria */}
            {formOpen && (
              <div className="dashboard-panel-strong mb-3 space-y-2.5 rounded-xl border border-dashboard-border-soft p-3">
                <div className="flex items-center gap-2 text-xs font-medium">
                  {editingKey === null ? (
                    <Plus className="size-3.5 text-violet" />
                  ) : (
                    <Pencil className="size-3.5 text-violet" />
                  )}
                  {editingKey === null ? t("newMemory") : t("editMemory")}
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="mem-key" className="text-xs text-muted-foreground">
                    {t("key")}
                  </Label>
                  <Input
                    id="mem-key"
                    ref={keyRef}
                    value={formKey}
                    disabled={editingKey !== null}
                    onChange={(e) => setFormKey(e.target.value)}
                    placeholder={t("keyPlaceholder")}
                    className="h-8 text-sm"
                  />
                  {editingKey === null && (
                    <p className="text-[0.65rem] text-muted-foreground">{t("keyHint")}</p>
                  )}
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="mem-content" className="text-xs text-muted-foreground">
                    {t("content")}
                  </Label>
                  <Textarea
                    id="mem-content"
                    ref={contentRef}
                    value={formContent}
                    onChange={(e) => setFormContent(e.target.value)}
                    placeholder={t("contentPlaceholder")}
                    rows={5}
                    className="resize-y text-sm"
                  />
                </div>
                <div className="flex justify-end gap-2">
                  <Button variant="ghost" size="sm" onClick={closeForm}>
                    {t("cancel")}
                  </Button>
                  <Button
                    size="sm"
                    className="bg-violet text-white hover:bg-violet/90"
                    onClick={() => void save()}
                    disabled={saving || !formKey.trim() || !formContent.trim()}
                  >
                    {editingKey === null ? t("save") : t("update")}
                  </Button>
                </div>
              </div>
            )}

            {/* Lista de memorias */}
            {records.length === 0 ? (
              <div className="grid place-items-center rounded-xl border border-dashed border-dashboard-border-soft py-8 text-center">
                <Database className="size-6 text-muted-foreground/40" />
                <p className="mt-2 px-4 text-xs text-muted-foreground">{t("memoryEmpty")}</p>
              </div>
            ) : (
              <ul className="space-y-2">
                {records.map((rec) => (
                  <li
                    key={rec.key}
                    className="group rounded-xl border border-dashboard-border-soft p-3 transition-colors hover:border-violet/30"
                  >
                    <div className="flex items-start gap-2">
                      <KeyRound className="mt-0.5 size-3.5 shrink-0 text-violet" />
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-sm font-medium">{rec.key}</div>
                        <p className="mt-0.5 line-clamp-2 whitespace-pre-wrap text-xs text-muted-foreground">
                          {rec.content}
                        </p>
                      </div>
                      <div className="flex shrink-0 gap-1">
                        <Button
                          variant="ghost"
                          size="icon"
                          className="size-7 text-muted-foreground"
                          onClick={() => startEdit(rec)}
                          title={t("edit")}
                        >
                          <Pencil className="size-3.5" />
                        </Button>
                        <AlertDialog>
                          <AlertDialogTrigger asChild>
                            <Button
                              variant="ghost"
                              size="icon"
                              className="size-7 text-muted-foreground hover:text-destructive"
                              title={t("delete")}
                            >
                              <Trash2 className="size-3.5" />
                            </Button>
                          </AlertDialogTrigger>
                          <AlertDialogContent>
                            <AlertDialogHeader>
                              <AlertDialogTitle>{t("deleteTitle")}</AlertDialogTitle>
                              <AlertDialogDescription>
                                {t("deleteDescription", { key: rec.key })}
                              </AlertDialogDescription>
                            </AlertDialogHeader>
                            <AlertDialogFooter>
                              <AlertDialogCancel>{t("cancel")}</AlertDialogCancel>
                              <AlertDialogAction
                                className="bg-destructive text-white hover:bg-destructive/90"
                                onClick={() => void deleteMemory(rec)}
                              >
                                {t("delete")}
                              </AlertDialogAction>
                            </AlertDialogFooter>
                          </AlertDialogContent>
                        </AlertDialog>
                      </div>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>

          {/* ── Servidores MCP ──────────────────────────────────────────── */}
          <section className="dashboard-panel rounded-2xl border p-4">
            <div className="mb-1 flex items-center gap-2">
              <Server className="size-4 shrink-0 text-violet" />
              <h2 className="text-sm font-medium">{t("mcps")}</h2>
              <Badge variant="secondary" className="shrink-0">
                {mcps.length}
              </Badge>
              <Button
                size="sm"
                variant="secondary"
                className="ml-auto"
                onClick={() => setMcpDialogOpen(true)}
                disabled={!hasWorkspace}
              >
                <Plus className="size-3.5" />
                <span className="ml-1 hidden sm:inline">{t("addMcp")}</span>
              </Button>
            </div>
            <p className="mb-3 text-xs text-muted-foreground">{t("mcpHint")}</p>

            {mcps.length === 0 ? (
              <div className="grid place-items-center rounded-xl border border-dashed border-dashboard-border-soft py-8 text-center">
                <Server className="size-6 text-muted-foreground/40" />
                <p className="mt-2 px-4 text-xs text-muted-foreground">{t("mcpEmpty")}</p>
              </div>
            ) : (
              <ul className="space-y-2">
                {mcps.map((m) => (
                  <li
                    key={m.name}
                    className="rounded-xl border border-dashboard-border-soft p-3"
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <Server className="size-4 shrink-0 text-violet" />
                      <span className="truncate text-sm font-medium">{m.name}</span>
                      <Badge
                        variant={m.approved ? "default" : "outline"}
                        className={cn(
                          "shrink-0 gap-1",
                          m.approved
                            ? "bg-green-600/90 hover:bg-green-600/90 text-white"
                            : "border-amber-500/40 text-amber-600",
                        )}
                      >
                        {m.approved ? (
                          <ShieldCheck className="size-3" />
                        ) : (
                          <ShieldQuestion className="size-3" />
                        )}
                        {m.approved ? t("approved") : t("pending")}
                      </Badge>
                      {!m.enabled && (
                        <Badge variant="secondary" className="shrink-0">
                          {t("disabled")}
                        </Badge>
                      )}
                      <div className="ml-auto flex shrink-0 items-center gap-1">
                        {m.approved ? (
                          <Button
                            variant="ghost"
                            size="sm"
                            className="h-7 text-muted-foreground hover:text-destructive"
                            onClick={() => void revokeMcp(m)}
                          >
                            {t("revoke")}
                          </Button>
                        ) : (
                          <AlertDialog>
                            <AlertDialogTrigger asChild>
                              <Button
                                size="sm"
                                className="h-7 bg-violet text-white hover:bg-violet/90"
                              >
                                {t("approve")}
                              </Button>
                            </AlertDialogTrigger>
                            <AlertDialogContent>
                              <AlertDialogHeader>
                                <AlertDialogTitle>{t("approveTitle")}</AlertDialogTitle>
                                <AlertDialogDescription>
                                  {t("approveDescription", { name: m.name })}
                                </AlertDialogDescription>
                              </AlertDialogHeader>
                              <AlertDialogFooter>
                                <AlertDialogCancel>{t("cancel")}</AlertDialogCancel>
                                <AlertDialogAction onClick={() => void approveMcp(m)}>
                                  {t("approve")}
                                </AlertDialogAction>
                              </AlertDialogFooter>
                            </AlertDialogContent>
                          </AlertDialog>
                        )}
                        <AlertDialog>
                          <AlertDialogTrigger asChild>
                            <Button
                              variant="ghost"
                              size="icon"
                              className="size-7 text-muted-foreground hover:text-destructive"
                              title={t("delete")}
                            >
                              <Trash2 className="size-3.5" />
                            </Button>
                          </AlertDialogTrigger>
                          <AlertDialogContent>
                            <AlertDialogHeader>
                              <AlertDialogTitle>{t("deleteMcpTitle")}</AlertDialogTitle>
                              <AlertDialogDescription>
                                {t("deleteMcpDescription", { name: m.name })}
                              </AlertDialogDescription>
                            </AlertDialogHeader>
                            <AlertDialogFooter>
                              <AlertDialogCancel>{t("cancel")}</AlertDialogCancel>
                              <AlertDialogAction
                                className="bg-destructive text-white hover:bg-destructive/90"
                                onClick={() => void removeProjectMcp(m)}
                              >
                                {t("delete")}
                              </AlertDialogAction>
                            </AlertDialogFooter>
                          </AlertDialogContent>
                        </AlertDialog>
                      </div>
                    </div>

                    {/* Detalle de la configuración (sin secretos: solo nombres) */}
                    <dl className="mt-2.5 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs">
                      <dt className="text-muted-foreground">{t("transport")}</dt>
                      <dd className="min-w-0 truncate font-mono">{m.transport}</dd>
                      {m.command ? (
                        <>
                          <dt className="text-muted-foreground">{t("command")}</dt>
                          <dd className="min-w-0 truncate font-mono">
                            {m.command}
                            {m.args.length > 0 && ` ${m.args.join(" ")}`}
                          </dd>
                        </>
                      ) : null}
                      {m.url ? (
                        <>
                          <dt className="text-muted-foreground">{t("url")}</dt>
                          <dd className="min-w-0 truncate font-mono">{m.url}</dd>
                        </>
                      ) : null}
                      {m.envKeys.length > 0 && (
                        <>
                          <dt className="text-muted-foreground">{t("envKeys")}</dt>
                          <dd className="min-w-0 truncate font-mono">{m.envKeys.join(", ")}</dd>
                        </>
                      )}
                      {m.headerKeys.length > 0 && (
                        <>
                          <dt className="text-muted-foreground">{t("headerKeys")}</dt>
                          <dd className="min-w-0 truncate font-mono">
                            {m.headerKeys.join(", ")}
                          </dd>
                        </>
                      )}
                    </dl>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      </div>

      {/* Alta de un servidor MCP del proyecto */}
      <ProjectMcpDialog
        open={mcpDialogOpen}
        onOpenChange={setMcpDialogOpen}
        onSave={saveProjectMcp}
      />
    </div>
  );
}