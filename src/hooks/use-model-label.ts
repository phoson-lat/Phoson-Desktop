/**
 * Nombre legible de un modelo (`label` de `models.list`) en lugar de su id.
 *
 * Los ids (`anthropic/claude-sonnet-5-5`, `gpt-5.2-codex-2026-11-01`…) son
 * poco amables para la UI; el catálogo del proveedor trae un `label`. Se guarda
 * en una caché de módulo compartida para que el composer y el medidor de
 * contexto lo muestren sin parpadeo al remontarse. La clave es proveedor + id:
 * dos proveedores pueden servir el mismo id con nombres distintos y uno no debe
 * pisar al otro. El bridge ya cachea `models.list` por proveedor, así que
 * pedirlo al montar es barato.
 */

import { useEffect, useSyncExternalStore } from "react"

import { phoson } from "@/bridge/client"
import type { ModelOption } from "@/bridge/protocol"

const labels = new Map<string, string>()
const listeners = new Set<() => void>()
// Proveedores ya consultados (o en vuelo): una sola petición por proveedor.
const requested = new Set<string>()

const keyOf = (provider: string | null | undefined, id: string) => `${provider ?? ""}\u0000${id}`

const subscribe = (fn: () => void) => {
  listeners.add(fn)
  return () => listeners.delete(fn)
}

/** Registra los labels de un catálogo (lo llama también el `ModelPicker`). */
export function rememberModelLabels(models: ModelOption[]) {
  let changed = false
  for (const m of models) {
    if (!m.id || !m.label) continue
    const key = keyOf(m.provider, m.id)
    if (labels.get(key) !== m.label) {
      labels.set(key, m.label)
      changed = true
    }
  }
  if (changed) listeners.forEach((fn) => fn())
}

/** Fallback sin catálogo: el último segmento del id (`proveedor/modelo` → `modelo`). */
export const shortModelId = (id: string) => id.split("/").pop() ?? id

/** Label del catálogo de `provider` (id exacto o sin prefijo), si se conoce. */
function cachedLabel(id: string, provider: string | null | undefined): string | undefined {
  return labels.get(keyOf(provider, id)) ?? labels.get(keyOf(provider, shortModelId(id)))
}

/** Nombre legible de `id` en el catálogo de `provider`; si no, el id corto. */
export function modelLabel(id: string, provider?: string | null): string {
  return cachedLabel(id, provider) ?? shortModelId(id)
}

/**
 * Devuelve el nombre legible de `modelId` del proveedor `provider`. Con
 * `sessionId` consulta ese catálogo (una vez por proveedor); sin él solo lee
 * la caché.
 */
export function useModelLabel(
  modelId: string | null | undefined,
  provider?: string | null,
  sessionId?: string | null,
): string | null {
  // El snapshot es el propio label: solo re-renderiza si cambia el de este id.
  const label = useSyncExternalStore(subscribe, () => (modelId ? modelLabel(modelId, provider) : null))

  useEffect(() => {
    if (!modelId || !sessionId) return
    const key = provider ?? ""
    if (cachedLabel(modelId, provider) || requested.has(key)) return
    requested.add(key)
    // Se pide el catálogo de ESE proveedor: el marcador `requested` es por
    // proveedor y el de la sesión puede haber cambiado entretanto.
    phoson
      .listModels(sessionId, provider ?? undefined)
      .then((r) => {
        rememberModelLabels(r.models ?? [])
        // Catálogo vacío (con o sin error): permitir reintentar más tarde.
        if (!r.models?.length) requested.delete(key)
      })
      .catch(() => {
        // Sin red / proveedor caído: se queda el id corto y se reintenta luego.
        requested.delete(key)
      })
  }, [modelId, sessionId, provider])

  return label
}
