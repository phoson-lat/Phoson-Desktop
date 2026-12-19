/**
 * Acciones de OpenUI: lo que un bloque puede pedirle a la app (hoy, enviar un
 * mensaje de seguimiento al chat, siempre como texto literal: nunca pasa por
 * los atajos del composer como `!comando`). Lo provee la vista de chat; fuera de ella
 * (p. ej. la vista previa de un `.md` en el panel de archivos) no hay proveedor
 * y los componentes interactivos se muestran deshabilitados.
 */

import { createContext, useContext } from "react"

export interface OpenUiActions {
  /** Envía `text` como mensaje del usuario en la sesión activa. */
  sendPrompt?: (text: string) => void
  /** El agente está trabajando: no se aceptan mensajes nuevos. */
  busy?: boolean
  /** Hay adjuntos esperando en el composer (se irían con el seguimiento). */
  pendingAttachments?: boolean
}

export const OpenUiActionsContext = createContext<OpenUiActions>({})

export const useOpenUiActions = () => useContext(OpenUiActionsContext)
