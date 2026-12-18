import { Pause, Play, Square, Target } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";

import { phoson } from "@/bridge/client";
import type { GoalView } from "@/bridge/protocol";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";

const headerButton =
  "flex items-center justify-center rounded-md text-foreground/70 transition-colors dashboard-hover hover:text-foreground disabled:opacity-40 disabled:pointer-events-none dark:text-muted-foreground";

/** Un goal está «en marcha» mientras no haya terminado (pausado, detenido…). */
const isLive = (g: GoalView) => g.status === "active";

const numberOrUndefined = (raw: string): number | undefined => {
  const n = Number(raw);
  return raw.trim() !== "" && Number.isFinite(n) && n >= 0 ? n : undefined;
};

function GoalRow({
  goal,
  busy,
  onAction,
}: {
  goal: GoalView;
  busy: boolean;
  onAction: (action: "pause" | "resume" | "stop", id: string) => void;
}) {
  const { t } = useTranslation("chrome");
  return (
    <div className="space-y-1.5 rounded-md border border-[var(--dashboard-border)] p-2">
      <div className="flex items-start gap-2">
        <span className="min-w-0 flex-1 text-xs font-medium leading-snug">{goal.objective}</span>
        <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 text-[0.62rem] uppercase text-muted-foreground">
          {goal.phase === "reviewing" ? t("goals.reviewing") : goal.status}
        </span>
      </div>
      <div className="flex items-center gap-2 text-[0.68rem] text-muted-foreground">
        <span className="tabular-nums">
          {goal.turns}/{goal.maxTurns} {t("goals.turns")}
        </span>
        <span>·</span>
        <span className="tabular-nums">
          ${goal.spentUsd.toFixed(4)} {t("goals.spent")}
        </span>
        <span className="flex-1" />
        {isLive(goal) ? (
          <>
            <Button size="icon" variant="ghost" className="size-6" disabled={busy}
              title={t("goals.pause")} aria-label={t("goals.pause")}
              onClick={() => onAction("pause", goal.id)}>
              <Pause className="size-3" />
            </Button>
            <Button size="icon" variant="ghost" className="size-6" disabled={busy}
              title={t("goals.stop")} aria-label={t("goals.stop")}
              onClick={() => onAction("stop", goal.id)}>
              <Square className="size-3" />
            </Button>
          </>
        ) : (
          !["done", "stopped", "exhausted", "failed"].includes(goal.status) && (
            <Button size="icon" variant="ghost" className="size-6" disabled={busy}
              title={t("goals.resume")} aria-label={t("goals.resume")}
              onClick={() => onAction("resume", goal.id)}>
              <Play className="size-3" />
            </Button>
          )
        )}
      </div>
      {goal.note && <p className="text-[0.68rem] text-muted-foreground">{goal.note}</p>}
    </div>
  );
}

/**
 * Goals de la sesión en la cabecera (`/goal` del CLI; engine ≥ 0.71): el agente
 * trabaja por su cuenta hacia un objetivo y un revisor independiente lo
 * verifica. Aquí se listan los del workspace y se pueden iniciar, pausar,
 * reanudar o detener.
 *
 * La lista se recarga con la notificación `goals.changed` que emite el sidecar
 * tras cada turno (de usuario o de wake) y tras cada acción.
 */
export function GoalsMenu({ sessionId }: { sessionId: string | null }) {
  const { t } = useTranslation("chrome");
  const [open, setOpen] = useState(false);
  const [goals, setGoals] = useState<GoalView[]>([]);
  const [busy, setBusy] = useState(false);
  const [objective, setObjective] = useState("");
  const [criteria, setCriteria] = useState("");
  const [maxTurns, setMaxTurns] = useState("");
  const [maxHours, setMaxHours] = useState("");
  const [maxCost, setMaxCost] = useState("");

  const refresh = useCallback(async () => {
    if (!sessionId) return;
    try {
      const res = await phoson.goalList(sessionId);
      setGoals(res.goals ?? []);
    } catch {
      // Un sidecar antiguo no conoce `goal.list`: la lista queda vacía.
      setGoals([]);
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
        if (envelope.method === "goals.changed" && params.sessionId === sessionId) void refresh();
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

  const act = async (action: "pause" | "resume" | "stop", id: string) => {
    if (!sessionId) return;
    setBusy(true);
    try {
      const fn = action === "pause" ? phoson.goalPause : action === "resume" ? phoson.goalResume : phoson.goalStop;
      await fn(sessionId, id);
      await refresh();
    } catch (e) {
      toast.error(t("goals.actionFailed"), { description: String(e).replace(/^Error:\s*/, "") });
    } finally {
      setBusy(false);
    }
  };

  const start = async () => {
    if (!sessionId || !objective.trim()) return;
    setBusy(true);
    try {
      await phoson.goalStart(sessionId, {
        objective: objective.trim(),
        criteria: criteria.trim() || undefined,
        maxTurns: numberOrUndefined(maxTurns),
        maxHours: numberOrUndefined(maxHours),
        maxCostUsd: numberOrUndefined(maxCost),
      });
      setObjective("");
      setCriteria("");
      await refresh();
    } catch (e) {
      toast.error(t("goals.startFailed"), { description: String(e).replace(/^Error:\s*/, "") });
    } finally {
      setBusy(false);
    }
  };

  const live = goals.filter(isLive).length;

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          className={cn(headerButton, "relative size-7")}
          title={t("goals.title")}
          aria-label={t("goals.title")}
        >
          <Target className="size-4" />
          {live > 0 && (
            <span className="absolute right-0.5 top-0.5 size-1.5 rounded-full bg-violet" aria-hidden />
          )}
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80 space-y-3 p-3.5">
        <div>
          <p className="text-xs font-medium">{t("goals.title")}</p>
          <p className="text-[0.68rem] text-muted-foreground">{t("goals.hint")}</p>
        </div>

        {goals.length === 0 ? (
          <p className="text-xs text-muted-foreground">{t("goals.empty")}</p>
        ) : (
          <div className="max-h-60 space-y-2 overflow-y-auto">
            {goals.map((g) => (
              <GoalRow key={g.id} goal={g} busy={busy} onAction={(a, id) => void act(a, id)} />
            ))}
          </div>
        )}

        <div className="space-y-2 border-t border-[var(--dashboard-border)] pt-2.5">
          <Label className="text-xs" htmlFor="goal-objective">
            {t("goals.new")}
          </Label>
          <Textarea
            id="goal-objective"
            value={objective}
            onChange={(e) => setObjective(e.target.value)}
            placeholder={t("goals.objectivePlaceholder")}
            className="min-h-14 text-xs"
          />
          <Input
            value={criteria}
            onChange={(e) => setCriteria(e.target.value)}
            placeholder={t("goals.criteria")}
            className="h-8 text-xs"
          />
          <div className="grid grid-cols-3 gap-1.5">
            <Input value={maxTurns} onChange={(e) => setMaxTurns(e.target.value)}
              placeholder={t("goals.maxTurns")} inputMode="numeric" className="h-8 text-xs" />
            <Input value={maxHours} onChange={(e) => setMaxHours(e.target.value)}
              placeholder={t("goals.maxHours")} inputMode="decimal" className="h-8 text-xs" />
            <Input value={maxCost} onChange={(e) => setMaxCost(e.target.value)}
              placeholder={t("goals.maxCostUsd")} inputMode="decimal" className="h-8 text-xs" />
          </div>
          <Button
            size="sm"
            className="w-full bg-violet text-white hover:bg-violet/90"
            disabled={busy || !objective.trim()}
            onClick={() => void start()}
          >
            {t("goals.start")}
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}
