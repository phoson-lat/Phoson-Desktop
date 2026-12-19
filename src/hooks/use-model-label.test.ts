import { describe, expect, it, vi } from "vitest"

// El hook importa el cliente del bridge (Tauri); aquí solo se prueban los helpers puros.
vi.mock("@/bridge/client", () => ({ phoson: { listModels: vi.fn() } }))

import { modelLabel, rememberModelLabels, shortModelId } from "./use-model-label"

const option = (id: string, label: string) => ({ id, label, provider: "test" })

describe("model labels", () => {
  it("sin catálogo cae al id corto", () => {
    expect(shortModelId("anthropic/claude-x")).toBe("claude-x")
    expect(modelLabel("anthropic/claude-unknown")).toBe("claude-unknown")
  })

  it("usa el label del catálogo por id exacto", () => {
    rememberModelLabels([option("openai/gpt-z", "GPT Z")])
    expect(modelLabel("openai/gpt-z")).toBe("GPT Z")
  })

  it("resuelve un id con prefijo de proveedor contra el id corto del catálogo", () => {
    rememberModelLabels([option("claude-y", "Claude Y")])
    expect(modelLabel("anthropic/claude-y")).toBe("Claude Y")
  })

  it("ignora entradas sin label", () => {
    rememberModelLabels([option("bare-model", "")])
    expect(modelLabel("bare-model")).toBe("bare-model")
  })
})
