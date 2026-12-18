import { Clock, Trash2 } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";

import { phoson } from "@/bridge/client";
import type { CronJobView } from "@/bridge/protocol";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";

const headerButton =
  "flex items-center justify-center rounded-md text-foreground/70 transition-colors dashboard-hover hover:text-foreground disabled:opacity-40 disabled:pointer-events-none dark:text-muted-foreground";

function CronRow({
  job,
  busy,
  onRemove,
}: {
  job: CronJobView;
  busy: boolean;
  onRemove: (name: string) => void;
}) {
  const { t } = useTranslation("chrome");
  return (
    <div className="space-y-1.5 rounded-md border border-[var(--dashboard-border)] p-2">
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <p className="truncate font-mono text-[0.7rem] font-medium">{job.expression}</p>
          <p className="line-clamp-2 text-xs leading-snug text-foreground/90">{job.prompt}</p>
        </div>
        <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 text-[0.62rem] uppercase text-muted-foreground">
          {job.running ? t("cron.running") : t("cron.stopped")}
        </span>
      </div>
      <div className="flex items-center gap-2 text-[0.68rem] text-muted-foreground">
        <span className="truncate font-mono">{job.name}</span>
        <span>·</span>
        <span className="tabular-nums">
          {job.fireCount} {t("cron.fires")}
        </span>
        {job.timezone && (
          <>
            <span>·</span>
            <span className="truncate">{job.timezone}</span>
          </>
        )}
        <span className="flex-1" />
        <Button
          size="icon"
          variant="ghost"
          className="size-6"
          disabled={busy}
          title={t("cron.remove")}
          aria-label={t("cron.remove")}
          onClick={() => onRemove(job.name)}
        >
          <Trash2 className="size-3" />
        </Button>
      </div>
    </div>
  );
}

/**
 * Monitores cron en la cabecera (`/cron` del CLI; `phoson-plugin-monitor`).
 * Permite listar, crear y eliminar tareas programadas que despiertan al
 * agente mientras la sesión esté abierta.
 *
 * La lista se recarga con la notificación `cron.changed` emitida por el
 * sidecar tras cada alta o baja.
 */
export function CronMenu({ sessionId }: { sessionId: string | null }) {
  const { t } = useTranslation("chrome");
  const [open, setOpen] = useState(false);
  const [available, setAvailable] = useState(true);
  const [jobs, setJobs] = useState<CronJobView[]>([]);
  const [busy, setBusy] = useState(false);
  const [expression, setExpression] = useState("");
  const [timezone, setTimezone] = useState("");
  const [prompt, setPrompt] = useState("");

  const refresh = useCallback(async () => {
    if (!sessionId) return;
    try {
      const res = await phoson.cronList(sessionId);
      setAvailable(Boolean(res.available));
      setJobs(res.jobs ?? []);
    } catch {
      // Un sidecar antiguo no conoce `cron.list`: la lista queda vacía.
      setAvailable(false);
      setJobs([]);
    }
  }, [sessionId]);

  useEffect(() => {
    if (!open || !sessionId) return;
    void refresh();
  }, [open, sessionId, refresh]);

  useEffect(() => {
    if (!sessionId) return;
    let unlisten: (() => void) | undefined;
    let cancelled = false;
    void phoson
      .onNotify((envelope) => {
        const params = envelope.params as { sessionId?: string };
        if (envelope.method === "cron.changed" && params.sessionId === sessionId) void refresh();
      })
      .then((fn) => {
        if (cancelled) fn();
        else unlisten = fn;
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, [sessionId, refresh]);

  const add = async () => {
    if (!sessionId || !expression.trim() || !prompt.trim()) return;
    setBusy(true);
    try {
      await phoson.cronAdd(sessionId, {
        expression: expression.trim(),
        prompt: prompt.trim(),
        timezone: timezone.trim() || undefined,
      });
      setExpression("");
      setTimezone("");
      setPrompt("");
      await refresh();
    } catch (e) {
      toast.error(t("cron.addFailed"), { description: String(e).replace(/^Error:\s*/, "") });
    } finally {
      setBusy(false);
    }
  };

  const remove = async (name: string) => {
    if (!sessionId) return;
    setBusy(true);
    try {
      await phoson.cronRm(sessionId, name);
      await refresh();
    } catch (e) {
      toast.error(t("cron.removeFailed"), { description: String(e).replace(/^Error:\s*/, "") });
    } finally {
      setBusy(false);
    }
  };

  const running = jobs.filter((j) => j.running).length;

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          className={cn(headerButton, "relative size-7")}
          title={t("cron.title")}
          aria-label={t("cron.title")}
        >
          <Clock className="size-4" />
          {running > 0 && (
            <span className="absolute right-0.5 top-0.5 size-1.5 rounded-full bg-violet" aria-hidden />
          )}
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80 space-y-3 p-3.5">
        <div>
          <p className="text-xs font-medium">{t("cron.title")}</p>
          <p className="text-[0.68rem] text-muted-foreground">{t("cron.hint")}</p>
        </div>

        {!available ? (
          <p className="text-xs text-muted-foreground">{t("cron.unavailable")}</p>
        ) : (
          <>
            {jobs.length === 0 ? (
              <p className="text-xs text-muted-foreground">{t("cron.empty")}</p>
            ) : (
              <div className="max-h-60 space-y-2 overflow-y-auto">
                {jobs.map((job) => (
                  <CronRow key={job.name} job={job} busy={busy} onRemove={(n) => void remove(n)} />
                ))}
              </div>
            )}

            <div className="space-y-2 border-t border-[var(--dashboard-border)] pt-2.5">
              <Label className="text-xs" htmlFor="cron-expression">
                {t("cron.new")}
              </Label>
              <Input
                id="cron-expression"
                value={expression}
                onChange={(e) => setExpression(e.target.value)}
                placeholder={t("cron.expressionPlaceholder")}
                className="h-8 font-mono text-xs"
              />
              <Input
                id="cron-timezone"
                value={timezone}
                onChange={(e) => setTimezone(e.target.value)}
                placeholder={t("cron.timezonePlaceholder")}
                className="h-8 text-xs"
              />
              <Textarea
                id="cron-prompt"
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                placeholder={t("cron.promptPlaceholder")}
                className="min-h-14 text-xs"
              />
              <Button
                size="sm"
                className="w-full"
                disabled={busy || !sessionId || !expression.trim() || !prompt.trim()}
                onClick={() => void add()}
              >
                {t("cron.add")}
              </Button>
            </div>
          </>
        )}
      </PopoverContent>
    </Popover>
  );
}
