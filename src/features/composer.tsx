import { ArrowUp, Download, FileText, Image as ImageIcon, Loader2, Mic, Paperclip, Square, Terminal, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import type { Attachment, UploadedFile } from "@/bridge/protocol";
import { AudioBars } from "@/components/audio-bars";
import { ImageThumb } from "@/components/image-grid";
import { UploadedFiles } from "@/components/uploads-block";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { FileMentionsMenu } from "@/features/file-mentions-menu";
import { ModelPicker } from "@/features/model-picker";
import { PermissionModePicker } from "@/features/permission-mode";
import { ReasoningEffortPicker } from "@/features/reasoning-effort";
import { useFileMentions } from "@/hooks/use-file-mentions";
import { useVoiceInput } from "@/hooks/use-voice-input";
import { cn } from "@/lib/utils";
import { extraPhaseText, useExtras } from "@/stores/extras";

interface ComposerProps {
  value: string;
  onChange: (v: string) => void;
  /** Recibe el texto del DOM (puede ir por delante del estado). */
  onSend: (text?: string) => void;
  onStop: () => void;
  sending: boolean;
  disabled?: boolean;
  /** Contexto para los controles del composer (modelo / razonamiento / permisos). */
  sessionId: string | null;
  model?: string;
  provider?: string;
  /** Adjuntos pendientes (pegar, arrastrar o elegir). */
  attachments: Attachment[];
  /** Archivos no nativos ya subidos al workspace (se referencian en el prompt). */
  uploads: UploadedFile[];
  onAddFiles: (files: File[]) => void;
  onRemoveAttachment: (path: string) => void;
  onRemoveUpload: (path: string) => void;
  /** Aviso puntual (p. ej. tipo de archivo no soportado). */
  notice?: string | null;
  /**
   * Variante densa para paneles estrechos (p. ej. el del swarm): menos padding,
   * sin pickers de modelo/razonamiento/permisos y con texto de ayuda más corto.
   */
  dense?: boolean;
  /**
   * Al cambiar este valor el textarea recibe el foco: lo usa App tras un
   * rewind que rellena el borrador con el mensaje a editar ("ESC×2").
   */
  focusKey?: number;
}

/**
 * Continúa listas markdown al pulsar **Shift/Ctrl/Cmd + Enter** (el salto de
 * línea manual): repite el marcador (`-`, `*`, `+`) o incrementa el número. Con
 * el marcador vacío, sale de la lista. Enter a secas envía el mensaje.
 */
function continueList(text: string, caret: number): { text: string; caret: number } | null {
  const before = text.slice(0, caret);
  const lineStart = before.lastIndexOf("\n") + 1;
  const line = before.slice(lineStart);
  const match = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/.exec(line);
  if (!match) return null;
  const [, indent, marker, rest] = match;

  if (rest.trim() === "") {
    // Marcador sin contenido → termina la lista.
    return {
      text: text.slice(0, lineStart) + indent + text.slice(caret),
      caret: lineStart + indent.length,
    };
  }

  const nextMarker = /\d/.test(marker)
    ? `${parseInt(marker, 10) + 1}${marker.replace(/^\d+/, "")}`
    : marker;
  const insert = `\n${indent}${nextMarker} `;
  return {
    text: text.slice(0, caret) + insert + text.slice(caret),
    caret: caret + insert.length,
  };
}

const kindIcon = (kind: string) => (kind === "image" ? ImageIcon : FileText);

export function Composer({
  value,
  onChange,
  onSend,
  onStop,
  sending,
  disabled,
  sessionId,
  model,
  provider,
  attachments,
  uploads,
  onAddFiles,
  onRemoveAttachment,
  onRemoveUpload,
  notice,
  dense,
  focusKey,
}: ComposerProps) {
  const { t } = useTranslation(["chat", "common"]);
  const ref = useRef<HTMLTextAreaElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  /** Aviso visible temporalmente (tipo no soportado, etc.). */
  const [shownNotice, setShownNotice] = useState<string | null>(null);
  /** Texto previo al dictado, para ir sustituyendo el resultado interino. */
  const voiceBase = useRef("");

  // Modo shell: un `!` inicial convierte el envío en un comando (T-12, como el
  // CLI). El `!` es sólo el **disparador**: no se pinta (el prompt `❯` señala
  // el modo) pero permanece en el valor para que el envío lo detecte. La pista
  // avisa de que la salida acompaña al siguiente mensaje.
  const shellMode = !dense && value.startsWith("!");
  /** Texto visible: en modo shell se oculta el `!` inicial (queda el comando). */
  const displayValue = shellMode ? value.slice(1) : value;
  /** Reincorpora el `!` disparador al texto visible (valor real a guardar). */
  const toActual = (display: string) => (shellMode ? `!${display}` : display);

  // Auto-grow (mide el texto visible: en modo shell sin el `!` inicial).
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 200)}px`;
  }, [displayValue]);

  // Foco externo (p. ej. tras un rewind que rellena el borrador para editarlo).
  useEffect(() => {
    if (focusKey === undefined) return;
    ref.current?.focus();
  }, [focusKey]);

  // Menciones `@archivo`: al escribir `@` se ofrecen rutas del workspace y al
  // elegir una se inserta la referencia; al enviar, el engine expande cada
  // mención y adjunta el contenido (ver `useFileMentions`). En modo shell no
  // aplican (es un comando, no un mensaje con referencias).
  const mentions = useFileMentions({
    sessionId,
    enabled: !dense && Boolean(sessionId) && !shellMode,
    textareaRef: ref,
    onChange,
  });

  const { supported, listening, error, status, checking, engine, missingExtra, toggle } = useVoiceInput({
    sessionId,
    onText: (text, final) => {
      if (final) {
        voiceBase.current = `${voiceBase.current} ${text}`.trimStart();
        onChange(voiceBase.current);
      } else {
        onChange(`${voiceBase.current} ${text}`.trimStart());
      }
    },
  });

  // Sin el runtime de dictado en el engine, el botón del micro lo instala (el
  // sidecar baja el extra `[stt]`; el hook re-sondea al terminar).
  const extraInstalling = useExtras((s) => s.installing);
  const extraPhase = useExtras((s) => s.phase);
  const installExtra = useExtras((s) => s.install);
  const offerInstall = Boolean(missingExtra) && !listening && Boolean(sessionId);
  const installingVoice = offerInstall && extraInstalling === missingExtra;

  // Mantén la base en sync cuando se escribe a mano (fuera del dictado).
  useEffect(() => {
    if (!listening) voiceBase.current = value;
  }, [value, listening]);

  // Muestra el aviso entrante durante unos segundos.
  useEffect(() => {
    if (!notice) return;
    setShownNotice(notice);
    const timer = setTimeout(() => setShownNotice(null), 6000);
    return () => clearTimeout(timer);
  }, [notice]);

  const submit = (text?: string) => {
    const body = (text ?? value).trim();
    // Un adjunto sin texto ya es un mensaje completo: solo se bloquea el vacío total.
    if (disabled || (!body && attachments.length === 0)) return;
    // El envío cierra el popup de menciones: lo que se manda es lo que se ve.
    mentions.close();
    // Reenvía el texto del DOM cuando lo tenemos: puede ir por delante del
    // estado de React (tecleo rápido / IME) y no debe perderse.
    onSend(text);
  };

  return (
    <div className={cn("relative shrink-0", dense ? "px-3 pb-3" : "px-4 pb-4")}>
      {/* Popup de menciones `@`: anclado arriba del panel (el panel recorta
          con overflow-hidden; ver `FileMentionsMenu`). */}
      {mentions.open && (
        <div className="absolute inset-x-0 bottom-full z-20 mb-2 flex justify-center px-4">
          <div className="w-full max-w-3xl">
            <FileMentionsMenu
              items={mentions.items}
              index={mentions.index}
              loading={mentions.loading}
              onPick={mentions.pick}
              onHover={mentions.hover}
            />
          </div>
        </div>
      )}
      <div
        onDragOver={(e) => {
          e.preventDefault();
          e.stopPropagation();
          setDragging(true);
        }}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node)) setDragging(false);
        }}
        onDrop={(e) => {
          e.preventDefault();
          // El contenedor raíz también acepta drops: lo marcamos como atendido
          // (`defaultPrevented`) en vez de frenar el evento, así el overlay de la
          // ventana se limpia sin adjuntar los archivos dos veces.
          setDragging(false);
          const files = Array.from(e.dataTransfer.files ?? []);
          if (files.length) onAddFiles(files);
        }}
        className={cn(
          "dashboard-panel relative mx-auto max-w-3xl overflow-hidden rounded-2xl border p-2 transition-[border-color,box-shadow,background-color]",
          sending && "phoson-sending",
          dragging && "border-violet",
          shellMode && "phoson-shell-mode",
        )}
      >
        {dragging && (
          <div className="pointer-events-none absolute inset-0 z-10 grid place-items-center rounded-2xl bg-[var(--background)]/85 text-xs text-violet">
            {t("composer.dropFiles")}
          </div>
        )}

        {/* Adjuntos pendientes */}
        {attachments.length > 0 && (
          <div className="flex flex-wrap gap-1.5 px-1 pb-1.5">
            {attachments.map((a) => {
              const Icon = kindIcon(a.kind);
              return (
                <span
                  key={a.path}
                  className="flex max-w-[14rem] items-center gap-1.5 rounded-lg bg-[var(--phoson-surface-2)] px-2 py-1 text-[0.68rem]"
                >
                  {a.kind === "image" ? (
                    <ImageThumb path={a.path} className="size-5 rounded" />
                  ) : (
                    <Icon className="size-3 shrink-0 text-violet" />
                  )}
                  <span className="truncate" title={a.path}>
                    {a.name}
                  </span>
                  <button
                    onClick={() => onRemoveAttachment(a.path)}
                    title={t("common:actions.remove")}
                    className="shrink-0 text-muted-foreground transition-colors hover:text-destructive"
                  >
                    <X className="size-3" />
                  </button>
                </span>
              );
            })}
          </div>
        )}

        {/* Archivos subidos al workspace (no nativos): se referencian en el prompt */}
        <UploadedFiles files={uploads} onRemove={onRemoveUpload} className="px-1 pb-1.5" />

        {/* Fila de input: en modo shell aparece el prompt de terminal `❯`
            (se desliza y el textarea gana padding + fuente mono). El prompt
            vive en absoluto sobre el textarea: el cuadro no se refluja, sólo
            su padding interno anima. */}
        <div className="relative">
          <span
            aria-hidden
            className={cn(
              "pointer-events-none absolute left-2.5 top-2 select-none font-mono text-base text-violet transition-all duration-200 ease-out md:text-sm",
              shellMode ? "translate-x-0 opacity-100" : "-translate-x-1 opacity-0",
            )}
          >
            ❯
          </span>
          <Textarea
            ref={ref}
            value={displayValue}
            disabled={disabled}
            // El composer es el destino por defecto al abrir la app o una sesión;
            // en el panel denso (swarm) no se roba el foco.
            autoFocus={!dense}
            rows={1}
            placeholder={
              listening
                ? t("composer.placeholder.listening")
                : shellMode
                  ? t("composer.placeholder.shell")
                  : dense
                    ? t("composer.placeholder.team")
                    : t("composer.placeholder.message")
            }
            onChange={(e) => {
              // Si el usuario edita a mano mientras dicta, sincroniza la base para
              // que el siguiente fragmento no sobrescriba lo escrito.
              if (listening) voiceBase.current = e.target.value;
              // En modo shell el texto visible es el comando (sin el `!`); se
              // reincorpora al valor real para que el envío lo detecte.
              onChange(toActual(e.target.value));
              // Reevalúa la mención `@` (fuera de composición IME: el texto
              // intermedio no es el definitivo).
              if (!(e.nativeEvent as InputEvent).isComposing) mentions.sync();
            }}
            onSelect={mentions.sync}
            onBlur={mentions.close}
            onPaste={(e) => {
              const files = Array.from(e.clipboardData.files ?? []);
              if (files.length) {
                e.preventDefault();
                onAddFiles(files);
              }
            }}
            onKeyDown={(e) => {
              // IME (chino, japonés, coreano…): el Enter que confirma la
              // composición del texto no es un envío. `keyCode === 229` cubre las
              // webviews donde `isComposing` aún no se ha actualizado.
              if (e.nativeEvent.isComposing || e.keyCode === 229) return;
              // Con el popup de menciones `@` abierto, ↑/↓/Enter/Tab/Esc son de
              // la lista: Enter inserta la opción en vez de enviar el mensaje.
              if (mentions.onKeyDown(e)) return;
              // Escape detiene la generación (convención de los chats de agente).
              if (e.key === "Escape" && sending) {
                e.preventDefault();
                onStop();
                return;
              }
              // En modo shell, Escape sale del modo y conserva el comando como
              // mensaje normal (el `!` oculto se descarta).
              if (e.key === "Escape" && shellMode) {
                e.preventDefault();
                onChange(value.slice(1));
                return;
              }
              // Backspace con el comando vacío sale del modo shell: el `!`
              // (que no se pinta) vuelve a quedar como texto para poder editarlo.
              if (e.key === "Backspace" && shellMode && displayValue === "") {
                e.preventDefault();
                onChange("");
                return;
              }
              if (e.key !== "Enter") return;
              const el = e.currentTarget;
              // El DOM es la fuente de verdad: el estado de React puede ir un paso
              // por detrás al teclear rápido.
              const domValue = el.value;
              const start = el.selectionStart ?? domValue.length;
              const end = el.selectionEnd ?? start;
              const base = domValue.slice(0, start) + domValue.slice(end);

              /** Salto de línea manual: Shift+Enter, Ctrl+Enter o Cmd+Enter. */
              const manualBreak = e.shiftKey || e.ctrlKey || e.metaKey;
              if (manualBreak) {
                const cont = continueList(base, start);
                if (cont) {
                  // Continúa/sale de la lista en vez del salto simple.
                  e.preventDefault();
                  onChange(toActual(cont.text));
                  requestAnimationFrame(() => {
                    const ta = ref.current;
                    if (ta) ta.selectionStart = ta.selectionEnd = cont.caret;
                  });
                } else if (e.ctrlKey || e.metaKey) {
                  // Ctrl/Cmd+Enter no inserta salto por defecto: lo hacemos aquí.
                  e.preventDefault();
                  onChange(toActual(`${base.slice(0, start)}\n${base.slice(start)}`));
                  requestAnimationFrame(() => {
                    const ta = ref.current;
                    if (ta) ta.selectionStart = ta.selectionEnd = start + 1;
                  });
                }
                return;
              }

              // Enter a secas: siempre envía. En modo shell el valor del DOM es
              // el comando visible; se reincorpora el `!` para que el envío lo
              // detecte como comando.
              e.preventDefault();
              submit(toActual(domValue));
            }}
            className={cn(
              "min-h-11 resize-none border-0 bg-transparent shadow-none focus-visible:ring-0",
              // Look de terminal: fuente mono y espacio para el prompt `❯`
              // (el padding anima; la transición incluye `padding`).
              shellMode && "font-mono pl-8 transition-[color,box-shadow,padding]",
            )}
          />
        </div>

        <div className="flex items-center justify-between gap-2 px-1 pt-1">
          {/* Grupo izquierdo (adjuntar + pickers): en modo shell se oculta
              completo — colapsa el ancho con fundido y deslizamiento. */}
          <div
            className={cn(
              "flex min-w-0 items-center gap-1 overflow-hidden transition-all duration-300 ease-out",
              shellMode
                ? "max-w-0 -translate-x-2 opacity-0"
                : "max-w-[34rem] translate-x-0 opacity-100",
            )}
          >
            <input
              ref={fileInput}
              type="file"
              multiple
              hidden
              onChange={(e) => {
                const files = Array.from(e.target.files ?? []);
                if (files.length) onAddFiles(files);
                e.target.value = "";
              }}
            />
            <Button
              variant="ghost"
              size="icon"
              className="size-8 shrink-0 text-muted-foreground"
              onClick={() => fileInput.current?.click()}
              title={t("composer.attachFiles")}
            >
              <Paperclip className="size-4" />
            </Button>
            {!dense && (
              <>
                <ModelPicker sessionId={sessionId} current={model} provider={provider} compact />
                <ReasoningEffortPicker sessionId={sessionId} />
                <PermissionModePicker sessionId={sessionId} />
              </>
            )}
          </div>

          <div className="flex shrink-0 items-center gap-1">
            <button
              onClick={() =>
                offerInstall && sessionId ? void installExtra(sessionId, missingExtra) : toggle()
              }
              disabled={offerInstall ? extraInstalling !== null : !supported}
              title={
                offerInstall
                  ? installingVoice
                    ? extraPhaseText(extraPhase)
                    : t("composer.voice.install", { extra: missingExtra })
                  : supported
                  ? listening
                    ? t("composer.voice.stop")
                    : engine
                      ? t("composer.voice.engine", {
                          detail: [
                            "Moonshine",
                            engine.model ?? t("composer.voice.defaultModel"),
                            engine.language,
                          ]
                            .filter(Boolean)
                            .join(" · "),
                        })
                      : t("composer.voice.browser")
                  : checking
                    ? t("composer.voice.checking")
                    : t("composer.voice.unsupported")
              }
              className={cn(
                "relative grid shrink-0 place-items-center rounded-md transition-all duration-300 ease-out",
                listening
                  ? "size-8"
                  : "size-8 text-muted-foreground dashboard-hover hover:text-foreground",
                !supported && !offerInstall && "opacity-40",
                // En modo shell el micrófono se retira (ancho a 0 + fundido);
                // `overflow-hidden` solo durante la retirada, para no recortar
                // el badge de instalación cuando está visible.
                shellMode && "pointer-events-none w-0 -translate-x-1 overflow-hidden opacity-0",
              )}
            >
              {listening ? (
                <AudioBars active barCount={5} height={16} />
              ) : installingVoice ? (
                <Loader2 className="size-4 animate-spin" />
              ) : offerInstall ? (
                <span className="relative">
                  <Mic className="size-4" />
                  <Download className="absolute -right-1.5 -bottom-1 size-2.5 text-violet" />
                </span>
              ) : (
                <Mic className="size-4" />
              )}
            </button>

            {sending ? (
              <Button
                size="icon"
                variant="secondary"
                className="size-8 shrink-0 rounded-full"
                onClick={onStop}
                title={t("composer.stop.title")}
                aria-label={t("composer.stop.aria")}
              >
                <Square className="size-3.5 fill-current" />
              </Button>
            ) : (
              <Button
                size="icon"
                className="size-8 shrink-0 rounded-full bg-violet text-white hover:bg-violet/90"
                onClick={() => submit()}
                disabled={!value.trim() && attachments.length === 0}
                title={shellMode ? t("composer.send.shell") : t("composer.send.title")}
                aria-label={shellMode ? t("composer.send.shell") : t("composer.send.aria")}
              >
                {shellMode ? <Terminal className="size-4" /> : <ArrowUp className="size-4" />}
              </Button>
            )}
          </div>
        </div>
      </div>

      {(!dense || error || status || shownNotice || shellMode) && (
        <p
          className={cn(
            "mt-2 text-center text-[0.7rem]",
            error || status || shownNotice
              ? "text-warning"
              : shellMode
                ? "text-violet"
                : "text-muted-foreground",
          )}
        >
          {error ??
            status ??
            shownNotice ??
            (shellMode ? t("composer.shellHint") : t("composer.disclaimer"))}
        </p>
      )}
    </div>
  );
}
