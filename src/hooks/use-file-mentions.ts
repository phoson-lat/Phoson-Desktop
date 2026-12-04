/**
 * Autocompletado de menciones `@archivo` en el composer (IMPROVEMENTS E3 del
 * engine, traído a la UI): al escribir `@` se ofrecen rutas del workspace y
 * al elegir una se inserta la referencia en el texto.
 *
 * La **expansión** no ocurre aquí: al enviar, el engine resuelve cada `@ruta`
 * contra el workspace y adjunta el contenido del archivo (`expand_file_mentions`
 * en `phoson_cli.file_mentions`, vía `_build_user_message`). Este hook solo
 * ofrece candidatos y escribe el texto — igual que el `PathCompleter` del TUI.
 *
 * La detección replica la regla del completer del engine: la mención es un `@`
 * seguido de caracteres de ruta al final del texto, precedido por un carácter
 * que no sea de palabra (así `foo@bar.com` y `v1.@x` quedan fuera).
 */

import { useCallback, useEffect, useRef, useState } from "react";
import type { KeyboardEvent, RefObject } from "react";

import { phoson } from "@/bridge/client";
import type { FsMentionEntry } from "@/bridge/protocol";

/** Consulta tras un `@` final (misma clase de caracteres que el engine). */
const MENTION_RE = /@([A-Za-z0-9._~/-]*)$/;

/** El carácter que precede al `@` no puede ser de palabra (regla del engine). */
const NON_MENTION_PREV = /[\w.\-@]/;

/**
 * La query de la mención `@` al final de *text*, o `null` si el texto no
 * termina en una mención. `start` es el índice del `@`.
 */
export const mentionQueryAt = (text: string): { query: string; start: number } | null => {
  const m = MENTION_RE.exec(text);
  if (!m) return null;
  const prev = m.index > 0 ? text[m.index - 1] : "";
  if (prev && NON_MENTION_PREV.test(prev)) return null;
  return { query: m[1], start: m.index };
};

/** Espera tras la última tecla antes de consultar los candidatos. */
const DEBOUNCE_MS = 120;

interface UseFileMentionsOptions {
  sessionId: string | null;
  /** Desactivado en la variante densa (swarm) y sin sesión. */
  enabled: boolean;
  textareaRef: RefObject<HTMLTextAreaElement | null>;
  /** Estado controlado del composer (el mismo setter del textarea). */
  onChange: (text: string) => void;
}

export interface FileMentionsApi {
  /** Hay una mención activa y el popup debe mostrarse. */
  open: boolean;
  items: FsMentionEntry[];
  /** Opción resaltada con ↑/↓ o el ratón. */
  index: number;
  loading: boolean;
  /** Reevalúa la mención ante el cursor (llamar en onChange/onSelect). */
  sync: () => void;
  /** Procesa una tecla con el popup abierto; `true` = la consumió el hook. */
  onKeyDown: (event: KeyboardEvent<HTMLTextAreaElement>) => boolean;
  /** El ratón sobre una opción la resalta (Enter la confirma). */
  hover: (index: number) => void;
  /** Inserta la ruta elegida en el texto (sustituye el rango `@query`). */
  pick: (entry: FsMentionEntry) => void;
  close: () => void;
}

export function useFileMentions({
  sessionId,
  enabled,
  textareaRef,
  onChange,
}: UseFileMentionsOptions): FileMentionsApi {
  /** Query tras el `@` (`null` = sin mención activa). */
  const [query, setQuery] = useState<string | null>(null);
  const [items, setItems] = useState<FsMentionEntry[]>([]);
  const [index, setIndex] = useState(0);
  const [loading, setLoading] = useState(false);
  /** Rango `@query` en el texto (para sustituirlo al elegir). */
  const rangeRef = useRef<{ start: number; end: number } | null>(null);
  /** Descarta respuestas viejas cuando la query cambió durante el vuelo. */
  const requestRef = useRef(0);

  const close = useCallback(() => {
    requestRef.current += 1; // invalida cualquier vuelo en curso
    rangeRef.current = null;
    setQuery(null);
    setItems([]);
    setLoading(false);
  }, []);

  const sync = useCallback(() => {
    // Desactivado (p. ej. modo shell): no hay menciones; cierra cualquier
    // estado residual para no dejar una query/rango fantasma.
    if (!enabled) {
      if (query !== null) close();
      return;
    }
    const el = textareaRef.current;
    if (!el) return;
    const caret = el.selectionStart ?? el.value.length;
    const found = mentionQueryAt(el.value.slice(0, caret));
    if (!found) {
      if (query !== null) close();
      return;
    }
    rangeRef.current = { start: found.start, end: caret };
    setQuery(found.query);
  }, [textareaRef, query, close, enabled]);

  // Candidatos: debounce + petición por query (el sidecar cachea el walk).
  useEffect(() => {
    if (!enabled || !sessionId || query === null) return;
    const id = ++requestRef.current;
    setLoading(true);
    const timer = setTimeout(() => {
      phoson
        .fsMentions(sessionId, query)
        .then((res) => {
          if (requestRef.current !== id) return;
          setItems(res.candidates ?? []);
          setIndex(0);
        })
        .catch(() => {
          if (requestRef.current === id) setItems([]);
        })
        .finally(() => {
          if (requestRef.current === id) setLoading(false);
        });
    }, DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [query, sessionId, enabled]);

  /** Sustituye el rango `@query` por la ruta elegida y reevalúa el cursor. */
  const pick = useCallback(
    (entry: FsMentionEntry) => {
      const el = textareaRef.current;
      const range = rangeRef.current;
      if (!el || !range) return;
      const isDir = entry.path.endsWith("/");
      // Archivos: referencia completa + espacio (mención cerrada). Directorios:
      // la ruta con "/" queda como query y el popup navega hacia dentro.
      const insertion = isDir ? entry.path : `${entry.path} `;
      onChange(`${el.value.slice(0, range.start)}@${insertion}${el.value.slice(range.end)}`);
      // El textarea es controlado: el DOM refleja el texto nuevo tras el render.
      // Igual que `continueList` en el composer, el caret se fija en el frame
      // siguiente y `sync` reevalúa la mención desde el DOM ya actualizado.
      requestAnimationFrame(() => {
        const ta = textareaRef.current;
        if (!ta) return;
        const pos = range.start + 1 + insertion.length;
        ta.focus();
        ta.selectionStart = ta.selectionEnd = pos;
        sync();
      });
    },
    [textareaRef, onChange, sync],
  );

  const onKeyDown = useCallback(
    (event: KeyboardEvent<HTMLTextAreaElement>): boolean => {
      if (query === null) return false;
      if (event.key === "Escape") {
        event.preventDefault();
        close();
        return true;
      }
      if (items.length === 0) return false;
      if (event.key === "ArrowDown") {
        event.preventDefault();
        setIndex((i) => (i + 1) % items.length);
        return true;
      }
      if (event.key === "ArrowUp") {
        event.preventDefault();
        setIndex((i) => (i - 1 + items.length) % items.length);
        return true;
      }
      if ((event.key === "Enter" && !event.shiftKey) || event.key === "Tab") {
        // Enter confirma la opción resaltada (el envío se pospone); Tab también.
        if (event.nativeEvent.isComposing) return false;
        event.preventDefault();
        const entry = items[index];
        if (entry) pick(entry);
        return true;
      }
      return false;
    },
    [query, items, index, pick, close],
  );

  return {
    open: enabled && query !== null && items.length > 0,
    items,
    index,
    loading,
    sync,
    onKeyDown,
    hover: setIndex,
    pick,
    close,
  };
}