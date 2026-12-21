/**
 * Catálogo de OpenUI para el engine: firmas y descripciones generadas desde
 * la librería (`library.toSpec()`), más un ejemplo. Se envía en `session.new` /
 * `session.open` (`openuiCatalog`) y el engine lo inserta en el prompt del
 * sistema, así que el modelo siempre ve exactamente los componentes que esta
 * versión de Desktop sabe renderizar (antes la lista estaba copiada a mano en
 * el engine y se desincronizaba).
 *
 * Las reglas generales de sintaxis (comillas rectas, argumentos posicionales,
 * `root`) las pone el engine; aquí solo va lo que depende de los componentes.
 */

import { phosonOpenUiLibrary } from "./library"

/** Ejemplo canónico: se valida en `catalog.test.ts` con el parser real. */
export const OPENUI_EXAMPLE = [
  'root = Stack("col", "md", [kpis, details, next])',
  'kpis = Stack("row", "sm", [s1, s2, s3])',
  's1 = Stat("Tests", 128, "+12", "good", "all passing")',
  's2 = Stat("Bundle", "412 KB", "-3%", "good")',
  's3 = Stat("Build", "48 s", "+6 s", "bad")',
  'details = Card("Release v0.2.0", [status, files, plan], "3 commits since v0.1.9")',
  'status = Stack("row", "sm", [Badge("CI green", "success"), Badge("1 warning", "warn")])',
  'files = FileChanges([{path: "src/app.tsx", added: 24, removed: 3}, {path: "src/new.ts", added: 40, status: "added"}])',
  'plan = Steps([{title: "Build", status: "done"}, {title: "Sign", status: "active"}, {title: "Publish"}])',
  'next = FollowUps(["Show the warning", "Publish the release"])',
].join("\n")

/** Texto del catálogo (Markdown compacto) agrupado por categoría. */
export function buildOpenUiCatalog(): string {
  const spec = phosonOpenUiLibrary.toSpec()
  const groups = spec.componentGroups?.length
    ? spec.componentGroups
    : [{ name: "Components", components: Object.keys(spec.components) }]
  const lines: string[] = [`Root component: \`${spec.root ?? "Stack"}\`.`]
  for (const group of groups) {
    lines.push("", `${group.name}:`)
    for (const name of group.components) {
      const c = spec.components[name]
      if (!c) continue
      lines.push(`- \`${c.signature}\`${c.description ? ` — ${c.description}` : ""}`)
    }
  }
  lines.push("", "Example:", "```openui", OPENUI_EXAMPLE, "```")
  return lines.join("\n")
}

/** Se calcula una vez: es constante para una build de Desktop. */
export const OPENUI_CATALOG = buildOpenUiCatalog()
