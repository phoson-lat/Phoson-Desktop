/**
 * Nombre legible de un modelo (`label` de `models.list`) en lugar de su id.
 *
 * Los ids (`anthropic/claude-sonnet-5-5`, `gpt-5.2-codex-2026-11-01`…) son
 * poco amables para la UI; el catálogo del proveedor trae un `label`. Se guarda
 * en una caché de módulo compartida (id → label) para que el composer y el
 * medidor de contexto lo muestren sin parpadeo al remontarse. El bridge ya
 * cachea `models.list` por proveedor, así que pedirlo al montar es barato.
 */

import { useEffect, useSyncExternalStore } from "react"

import { phoson } from "@/bridge/client"
import type { ModelOption } from "@/bridge/protocol"

const labels = new Map<string, string>()
const listeners = new Set<() => void>()
// Proveedores ya consultados (o en vuelo): una sola petición por proveedor.
const requested = new Set<string>()

const subscribe = (fn: () => void) => {
  listeners.add(fn)
  return () => listeners.delete(fn)
}

/** Registra los labels de un catálogo (lo llama también el `ModelPicker`). */
export function rememberModelLabels(models: ModelOption[]) {
  let changed = false
  for (const m of models) {
    if (m.id && m.label && labels.get(m.id) !== m.label) {
      labels.set(m.id, m.label)
      changed = true
    }
  }
  if (changed) listeners.forEach((fn) => fn())
}

/** Fallback sin catálogo: el último segmento del id (`proveedor/modelo` → `modelo`). */
export const shortModelId = (id: string) => id.split("/").pop() ?? id

/** Busca el label exacto o el del id sin prefijo de proveedor. */
export function modelLabel(id: string): string {
  return labels.get(id) ?? labels.get(shortModelId(id)) ?? shortModelId(id)
}

/**
 * Devuelve el nombre legible de `modelId`. Con `sessionId` consulta el catálogo
 * del proveedor (una vez por proveedor); sin él solo lee la caché.
 */
export function useModelLabel(
  modelId: string | null | undefined,
  sessionId?: string | null,
  provider?: string | null,
): string | null {
  // El snapshot es el propio label: solo re-renderiza si cambia el de este id.
  const label = useSyncExternalStore(subscribe, () => (modelId ? modelLabel(modelId) : null))

  useEffect(() => {
    if (!modelId || !sessionId) return
    const key = provider ?? ""
    if (labels.has(modelId) || requested.has(key)) return
    requested.add(key)
    phoson
      .listModels(sessionId)
      .then((r) => {
        rememberModelLabels(r.models ?? [])
        // Catálogo vacío por error del proveedor: permitir reintentar después.
        if (r.error && !r.models?.length) requested.delete(key)
      })
      .catch(() => {
        // Sin red / proveedor caído: se queda el id corto y se reintenta luego.
        requested.delete(key)
      })
  }, [modelId, sessionId, provider])

  return label
}
