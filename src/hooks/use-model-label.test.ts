import { describe, expect, it, vi } from "vitest"

// El hook importa el cliente del bridge (Tauri); aquí solo se prueban los helpers puros.
vi.mock("@/bridge/client", () => ({ phoson: { listModels: vi.fn() } }))

import { modelLabel, rememberModelLabels, shortModelId } from "./use-model-label"

const option = (id: string, label: string, provider = "test") => ({ id, label, provider })

describe("model labels", () => {
  it("sin catálogo cae al id corto", () => {
    expect(shortModelId("anthropic/claude-x")).toBe("claude-x")
    expect(modelLabel("anthropic/claude-unknown", "anthropic")).toBe("claude-unknown")
  })

  it("usa el label del catálogo del mismo proveedor por id exacto", () => {
    rememberModelLabels([option("openai/gpt-z", "GPT Z", "openrouter")])
    expect(modelLabel("openai/gpt-z", "openrouter")).toBe("GPT Z")
  })

  it("resuelve un id con prefijo de proveedor contra el id corto del catálogo", () => {
    rememberModelLabels([option("claude-y", "Claude Y", "anthropic")])
    expect(modelLabel("anthropic/claude-y", "anthropic")).toBe("Claude Y")
  })

  it("no mezcla labels de proveedores distintos para el mismo id", () => {
    rememberModelLabels([option("shared", "Shared A", "a"), option("shared", "Shared B", "b")])
    expect(modelLabel("shared", "a")).toBe("Shared A")
    expect(modelLabel("shared", "b")).toBe("Shared B")
    expect(modelLabel("shared", "c")).toBe("shared")
  })

  it("ignora entradas sin label", () => {
    rememberModelLabels([option("bare-model", "")])
    expect(modelLabel("bare-model", "test")).toBe("bare-model")
  })
})
