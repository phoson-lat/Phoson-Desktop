import { useEffect, useState } from "react";

import { phoson } from "@/bridge/client";
import i18n from "@/lib/i18n";
import { isInlineSource } from "@/lib/files";

/**
 * Carga un archivo local (audio, vídeo o PDF) como data URL para pintarlo
 * embebido en la webview, igual que `useImageUrl` con las imágenes.
 *
 * La webview no puede abrir rutas del sistema, así que el sidecar devuelve el
 * contenido en base64 (`fs.readMedia`). A diferencia de las imágenes, aquí la
 * caché es pequeña: un clip de vídeo pesa mucho y no se vuelve a pedir.
 */

/** path → data URL (LRU, presupuesto pequeño). */
const cache = new Map<string, string>();
/** Lecturas en vuelo: dos montajes de la misma ruta comparten una sola RPC. */
const inflight = new Map<string, Promise<string>>();
let cachedBytes = 0;

/** Un vídeo embebido no debe monopolizar la memoria: solo se retiene lo último. */
const MAX_CACHE_BYTES = 64 * 1024 * 1024;
const MAX_ERROR_CHARS = 160;

const bytesOf = (dataUrl: string): number => {
  const comma = dataUrl.indexOf(",");
  const payload = comma >= 0 ? dataUrl.length - comma - 1 : dataUrl.length;
  return Math.ceil((payload * 3) / 4);
};

function messageOf(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error);
  const clean = raw.replace(/^Error:\s*/, "").trim() || i18n.t("system:images.readFailed");
  return clean.length > MAX_ERROR_CHARS ? `${clean.slice(0, MAX_ERROR_CHARS)}…` : clean;
}

function remember(path: string, url: string): void {
  const previous = cache.get(path);
  if (previous !== undefined) {
    cachedBytes -= bytesOf(previous);
    cache.delete(path);
  }
  cache.set(path, url);
  cachedBytes += bytesOf(url);
  while (cachedBytes > MAX_CACHE_BYTES && cache.size > 1) {
    const oldest = cache.keys().next();
    if (oldest.done) break;
    const evicted = cache.get(oldest.value);
    cache.delete(oldest.value);
    cachedBytes -= evicted === undefined ? 0 : bytesOf(evicted);
  }
}

function readMedia(path: string): Promise<string> {
  const hit = cache.get(path);
  if (hit !== undefined) return Promise.resolve(hit);
  const running = inflight.get(path);
  if (running !== undefined) return running;
  const pending = phoson
    .fsReadMedia(path)
    .then((r) => {
      const url = `data:${r.mediaType};base64,${r.base64}`;
      remember(path, url);
      return url;
    })
    .catch((error: unknown) => {
      throw new Error(messageOf(error));
    })
    .finally(() => inflight.delete(path));
  inflight.set(path, pending);
  return pending;
}

export interface MediaState {
  url: string | null;
  error: string | null;
  loading: boolean;
}

const IDLE: MediaState = { url: null, error: null, loading: false };

/** Data URL de un archivo local reproducible por la webview. */
export function useMediaUrl(path: string | null | undefined, enabled = true): MediaState {
  const [state, setState] = useState<MediaState>(() => {
    if (!path || !enabled) return IDLE;
    if (isInlineSource(path)) return { url: path, error: null, loading: false };
    const hit = cache.get(path);
    return hit !== undefined ? { url: hit, error: null, loading: false } : { url: null, error: null, loading: true };
  });

  useEffect(() => {
    if (!path || !enabled) {
      setState(IDLE);
      return;
    }
    if (isInlineSource(path)) {
      setState({ url: path, error: null, loading: false });
      return;
    }
    const hit = cache.get(path);
    if (hit !== undefined) {
      setState({ url: hit, error: null, loading: false });
      return;
    }
    let cancelled = false;
    setState({ url: null, error: null, loading: true });
    readMedia(path)
      .then((url) => {
        if (!cancelled) setState({ url, error: null, loading: false });
      })
      .catch((error: unknown) => {
        if (!cancelled) setState({ url: null, error: messageOf(error), loading: false });
      });
    return () => {
      cancelled = true;
    };
  }, [path, enabled]);

  return state;
}
