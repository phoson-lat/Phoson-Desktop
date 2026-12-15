import { Loader2, MessageSquare, X } from "lucide-react";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";

import { MessageScroller } from "@/components/agents/message-scroller";
import { Composer } from "@/features/composer";
import { MessageRow } from "@/features/message";
import { PendingRequests } from "@/features/pending-requests";
import { PluginBlocks } from "@/features/plugin-blocks";
import { SubagentPanel } from "@/features/subagent-panel";
import { Button } from "@/components/ui/button";
import { agentRolePrompt, mentionsAgent, peerMessagePrompt } from "@/lib/teams";
import { cn } from "@/lib/utils";
import { useSession } from "@/stores/session";
import type { TeamAgent } from "@/stores/teams";

interface TeamChatPaneProps {
  agent: TeamAgent;
  teamName: string;
  teamAgents: TeamAgent[];
  draft: string;
  onDraftChange: (text: string) => void;
  connecting?: boolean;
  split?: boolean;
  onClose?: () => void;
}

/** Chat completo de un agente; cada instancia opera sobre su propia sessionKey. */
export function TeamChatPane({
  agent,
  teamName,
  teamAgents,
  draft,
  onDraftChange,
  connecting = false,
  split = false,
  onClose,
}: TeamChatPaneProps) {
  const { t } = useTranslation(["teams", "common", "chrome"]);
  const key = agent.sessionKey;
  const ready = useSession((state) => state.ready);
  const view = useSession((state) => (key ? state.sessions[key] : undefined));
  const send = useSession((state) => state.send);
  const cancel = useSession((state) => state.cancel);
  const regenerate = useSession((state) => state.regenerate);
  const respondConfirm = useSession((state) => state.respondConfirm);
  const respondInteraction = useSession((state) => state.respondInteraction);
  const addFiles = useSession((state) => state.addFiles);
  const removeAttachment = useSession((state) => state.removeAttachment);
  const removeUpload = useSession((state) => state.removeUpload);
  const messages = useMemo(() => view?.messages ?? [], [view?.messages]);
  const [followSignal, setFollowSignal] = useState(0);
  const activate = () => {
    if (key) useSession.getState().setActive(key);
  };

  const submit = (domText?: string) => {
    if (!view || view.sending || view.compacting) return;
    const text = (domText ?? draft).trim();
    if (!text) return;
    const mentioned = teamAgents.find(
      (candidate) => candidate.id !== agent.id && mentionsAgent(text, candidate.name),
    );
    const firstPrompt = view.messages.length === 0 ? agentRolePrompt(agent, teamName, text) : text;
    onDraftChange("");
    activate();
    // Enviar implica querer ver la respuesta: el scroller vuelve al final.
    setFollowSignal((n) => n + 1);
    void send(text, undefined, {
      prompt: mentioned ? peerMessagePrompt(mentioned.name, firstPrompt) : firstPrompt,
    });
  };

  return (
    <section
      data-request-scope
      aria-label={agent.name}
      className="relative flex h-full min-h-0 min-w-0 flex-col overflow-hidden"
      onPointerDown={activate}
    >
      {split && (
        <>
          <div className="pointer-events-none absolute left-3 top-2 z-10 flex items-center gap-1.5 rounded-full bg-[var(--background)]/85 px-2 py-1 text-[0.65rem] font-medium backdrop-blur-sm">
            <span className="grid size-4 place-items-center rounded-full bg-violet/15 text-[0.5rem] uppercase text-violet">
              {agent.name.slice(0, 2)}
            </span>
            <span className="max-w-32 truncate">{agent.name}</span>
            {view?.sending && <Loader2 className="size-3 animate-spin text-violet" />}
          </div>
          {onClose && (
            <Button
              variant="ghost"
              size="icon"
              className="absolute right-2 top-1.5 z-10 size-7 bg-[var(--background)]/85 backdrop-blur-sm"
              title={t("split.close", { name: agent.name })}
              aria-label={t("split.close", { name: agent.name })}
              onClick={onClose}
            >
              <X className="size-3.5" />
            </Button>
          )}
        </>
      )}

      {messages.length === 0 ? (
        <div className={cn("flex min-h-0 flex-1 flex-col items-center justify-center px-6 text-center", split && "pt-8")}>
          <MessageSquare className="mb-3 size-7 text-violet" />
          <h2 className="text-sm font-medium">{t("emptyChat.title", { name: agent.name })}</h2>
          <p className="mt-1 max-w-md text-xs text-muted-foreground">{t("emptyChat.hint")}</p>
        </div>
      ) : (
        // `MessageScroller` (beUI) sigue el final mientras el agente escribe y
        // muestra «ir al final» si subes a leer. `key`: cada agente sigue lo suyo.
        <MessageScroller
          key={key ?? "none"}
          className="flex-1"
          viewportClassName={cn(split && "pt-8")}
          contentClassName={cn(
            "mx-auto flex flex-col px-4 py-6",
            split ? "max-w-none gap-4 px-3 py-4" : "max-w-3xl gap-6",
          )}
          busy={Boolean(view?.sending)}
          label={agent.name}
          followSignal={followSignal}
        >
          {messages.map((message, index) => (
            <MessageRow
              key={message.id}
              message={message}
              isLast={index === messages.length - 1}
              onRegenerate={() => {
                activate();
                void regenerate();
              }}
            />
          ))}
        </MessageScroller>
      )}

      <SubagentPanel tasks={view?.subagents ?? []} />
      <PluginBlocks
        blocks={Object.values(view?.pluginBlocks ?? {})}
        compact={(view?.confirmations.length ?? 0) > 0}
      />
      <PendingRequests
        requests={view?.confirmations ?? []}
        onConfirm={(requestId, answer) => {
          activate();
          void respondConfirm(requestId, answer);
        }}
        onInteract={(requestId, payload) => {
          activate();
          void respondInteraction(requestId, payload);
        }}
      />
      <Composer
        value={draft}
        onChange={onDraftChange}
        onSend={submit}
        onStop={() => {
          activate();
          void cancel();
        }}
        sending={Boolean(view?.sending)}
        disabled={!ready || connecting || !key}
        sessionId={key ?? null}
        model={view?.metrics?.model}
        provider={view?.metrics?.provider}
        attachments={view?.attachments ?? []}
        uploads={view?.uploads ?? []}
        onAddFiles={(files) => {
          activate();
          void addFiles(files);
        }}
        onRemoveAttachment={(path) => {
          activate();
          void removeAttachment(path);
        }}
        onRemoveUpload={(path) => {
          activate();
          removeUpload(path);
        }}
        dense={split}
      />
      {!split && (
        <div className="-mt-2 px-5 pb-2 text-center text-[0.65rem] text-muted-foreground">
          {t("mentionHint")}
        </div>
      )}
    </section>
  );
}
