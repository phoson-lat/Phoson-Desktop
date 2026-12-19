/**
 * Artifact OpenUI: renderiza bloques ```` ```openui ```` con OpenUI Lang usando
 * la librería nativa de Phoson (`library.tsx`), sin el marco de artifact de
 * HTML/Mermaid para que se lea como parte de la respuesta. Un botón discreto
 * (al pasar el ratón) alterna entre la vista y el código fuente.
 */

import { useState } from "react"
import { AlertTriangle, Code2, Eye } from "lucide-react"
import { useTranslation } from "react-i18next"
import { Renderer, type OpenUIError } from "@openuidev/react-lang"
import { CodeBlock } from "@/components/agents/code-block"
import { devWarn } from "@/lib/dev-warn"
import { cn } from "@/lib/utils"
import { phosonOpenUiLibrary } from "./library"

function SourceBlock({ code, streaming }: { code: string; streaming: boolean }) {
  return (
    <CodeBlock
      code={code}
      language="text"
      status={streaming ? "streaming" : "complete"}
      showLineNumbers={code.split("\n").length > 2}
      maxHeight={480}
    />
  )
}

export function OpenUiArtifact({ code, streaming }: { code: string; streaming: boolean }) {
  const { t } = useTranslation("chat")
  // Errores fatales ligados al código que los produjo: si llega una versión
  // corregida (otro `code`), se vuelve a intentar renderizar.
  const [failure, setFailure] = useState<{ code: string; message: string } | null>(null)
  const [showSource, setShowSource] = useState(false)

  const failed = failure?.code === code && !streaming

  if (failed) {
    return (
      <div className="my-3 space-y-1.5">
        <div className="flex items-start gap-1.5 text-[0.75rem] text-muted-foreground">
          <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-warning" />
          <span className="min-w-0 flex-1">
            {t("artifacts.openui.renderFailed")}
            {failure.message && <span className="ml-1 font-mono opacity-80">({failure.message})</span>}
          </span>
        </div>
        <SourceBlock code={code} streaming={false} />
      </div>
    )
  }

  return (
    <div className="group/openui relative my-3">
      {!streaming && (
        <button
          type="button"
          onClick={() => setShowSource((v) => !v)}
          title={showSource ? t("artifacts.openui.showView") : t("artifacts.openui.showSource")}
          aria-label={showSource ? t("artifacts.openui.showView") : t("artifacts.openui.showSource")}
          className={cn(
            "absolute -top-2 right-1 z-10 flex items-center gap-1 rounded-md border border-(--dashboard-border) bg-background px-1.5 py-0.5 text-[0.6875rem] text-muted-foreground shadow-sm transition-opacity hover:text-foreground",
            // Visible al pasar el ratón o con el foco del teclado; fijo mientras se ve el código.
            showSource ? "opacity-100" : "opacity-0 group-hover/openui:opacity-100 focus-visible:opacity-100",
          )}
        >
          {showSource ? <Eye className="size-3" /> : <Code2 className="size-3" />}
          {showSource ? t("artifacts.toggleView") : t("artifacts.toggleCode")}
        </button>
      )}
      {showSource && !streaming ? (
        <SourceBlock code={code} streaming={false} />
      ) : (
        <Renderer
          response={code}
          library={phosonOpenUiLibrary}
          isStreaming={streaming}
          onError={(errors: OpenUIError[]) => {
            const fatal = errors.filter((e) => e.severity !== "warning")
            setFailure(fatal.length ? { code, message: summarize(fatal) } : null)
          }}
        />
      )}
    </div>
  )
}

/** Resumen corto del primer error (el detalle completo va a la consola en dev). */
function summarize(errors: OpenUIError[]): string {
  devWarn("[openui] render errors", errors)
  const first = errors[0]
  const where = first.component ?? first.statementId
  const extra = errors.length > 1 ? ` +${errors.length - 1}` : ""
  return `${first.code}${where ? ` · ${where}` : ""}${extra}`
}
