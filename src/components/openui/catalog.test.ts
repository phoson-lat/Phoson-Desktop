import { describe, expect, it } from "vitest"
import { createParser } from "@openuidev/react-lang"

import { OPENUI_CATALOG, OPENUI_EXAMPLE } from "./catalog"
import { phosonOpenUiLibrary } from "./library"
import esWelcome from "@/locales/es/welcome.json"
import enWelcome from "@/locales/en/welcome.json"

const parse = (src: string) =>
  createParser(phosonOpenUiLibrary.toJSONSchema(), phosonOpenUiLibrary.root).parse(src)

describe("OpenUI catalog", () => {
  it("lista todos los componentes de la librería", () => {
    for (const name of Object.keys(phosonOpenUiLibrary.components)) {
      expect(OPENUI_CATALOG).toContain(`\`${name}(`)
    }
  })

  it("el ejemplo enviado al modelo parsea sin errores", () => {
    const result = parse(OPENUI_EXAMPLE)
    expect(result.meta.errors).toEqual([])
    expect(result.meta.unresolved).toEqual([])
    expect(result.root).toBeTruthy()
  })

  it("sigue aceptando bloques escritos con el catálogo anterior", () => {
    // Respuestas guardadas antes de este cambio: mismas firmas posicionales.
    const legacy = [
      'root = Stack("col", "md", [header, k, t, n, kv])',
      'header = Card("Release Summary", [Text("Build status", "muted")])',
      'k = Card("Quality", [Progress("Coverage", 87, "target: 90%")])',
      't = Table(["Module", "Status"], [["Frontend", "Ready"], ["Bridge", "Pending"]])',
      'n = Notice("info", "Rendered natively.")',
      'kv = KeyValue([{key: "Version", value: "0.1.0"}])',
    ].join("\n")
    expect(parse(legacy).meta.errors).toEqual([])
  })

  it("Tabs acepta Tab(...) como hijos", () => {
    const src = 'root = Stack("col", "md", [Tabs([Tab("A", [Text("uno")]), Tab("B", [Divider()])])])'
    expect(parse(src).meta.errors).toEqual([])
  })

  it("cabe en un presupuesto razonable de prompt", () => {
    expect(OPENUI_CATALOG.length).toBeLessThan(4500)
  })

  it.each([
    ["es", esWelcome.demo.assistant],
    ["en", enWelcome.demo.assistant],
  ])("el bloque de la demo (%s) parsea sin errores", (_lang, markdown) => {
    const block = /```openui\n([\s\S]*?)```/.exec(markdown)?.[1]
    expect(block).toBeTruthy()
    const result = parse(block!)
    expect(result.meta.errors).toEqual([])
    expect(result.meta.unresolved).toEqual([])
  })
})
