import { describe, expect, it, vi } from "vitest";

import { bridge, installBridge, isRemoteMode, normalizeAttachment, openPath, resetBridge } from "./client";

describe("mock bridge RPC contract", () => {
  it("ofrece candidatos de rewind con preview y texto completo", async () => {
    const res = await bridge.rpc<{ candidates: Array<{ userNodeId: string; preview: string; text: string }> }>(
      "session.jumpCandidates",
      { sessionId: "demo" },
    );
    expect(res.candidates.length).toBeGreaterThan(0);
    expect(res.candidates[0]).toHaveProperty("userNodeId");
    expect(res.candidates[0]).toHaveProperty("preview");
    expect(res.candidates[0]).toHaveProperty("text");
  });

  it("ejecuta un comando shell y devuelve su salida", async () => {
    await expect(bridge.rpc("shell.run", { sessionId: "demo", command: "echo hi" }))
      .resolves.toMatchObject({ ok: true, command: "echo hi" });
  });

  it("añade y borra MCPs del proyecto (mock)", async () => {
    const saved = await bridge.rpc<{ ok: boolean; mcps: Array<{ name: string; approved: boolean }> }>(
      "mcp.project.save",
      { workspace: "/w", name: "nuevo", server: { transport: "stdio", command: "npx" } },
    );
    expect(saved.ok).toBe(true);
    const nuevo = saved.mcps.find((m) => m.name === "nuevo");
    expect(nuevo).toBeDefined();
    expect(nuevo!.approved).toBe(false); // nace sin aprobar
    const removed = await bridge.rpc<{ mcps: Array<{ name: string }> }>(
      "mcp.project.remove",
      { workspace: "/w", name: "nuevo" },
    );
    expect(removed.mcps.some((m) => m.name === "nuevo")).toBe(false);
  });

  it("devuelve un plan no aplicable para una sesión sin historial", async () => {
    await expect(bridge.rpc("session.planCompact", { sessionId: "demo" }))
      .resolves.toMatchObject({
        type: "CompactPlan", ok: false, total_messages: 0,
        summarize_messages: 0, keep_messages: 0, estimated_tokens: 0, profile: "balanced",
      });
  });

  it("permite cerrar una sesión", async () => {
    await expect(bridge.rpc("session.close", { sessionId: "demo" }))
      .resolves.toMatchObject({ ok: true });
  });

  it("ofrece candidatos @ filtrados por query", async () => {
    const all = await bridge.rpc<{ candidates: Array<{ path: string }> }>("fs.mentions", { query: "" });
    expect(all.candidates.some((c) => c.path === "src/App.tsx")).toBe(true);
    const filtered = await bridge.rpc<{ candidates: Array<{ path: string }> }>("fs.mentions", { query: "bridge" });
    expect(filtered.candidates.length).toBeGreaterThan(0);
    expect(filtered.candidates.every((c) => c.path.toLowerCase().includes("bridge"))).toBe(true);
  });

  it("cambia el modo de permisos y lo refleja en la config", async () => {
    await expect(bridge.rpc("permissions.setMode", { sessionId: "demo", mode: "yolo" }))
      .resolves.toEqual({ ok: true, mode: "yolo", permissionMode: "yolo" });
    const config = await bridge.rpc<{ permissionMode?: string }>("config.get", { sessionId: "demo" });
    expect(config.permissionMode).toBe("yolo");
  });
});

describe("aislamiento remoto", () => {
  it("bloquea operaciones nativas y administrativas sin enviarlas al servidor", async () => {
    const rpc = vi.fn().mockResolvedValue({ ok: true });
    installBridge({ rpc, onNotify: async () => () => {} }, "/servidor");
    try {
      expect(isRemoteMode()).toBe(true);
      for (const method of ["stt.start", "auth.login", "auth.logout", "config.set", "permissions.setMode", "plugins.install", "plugins.set", "mcp.save", "mcp.remove", "fs.setCwd"]) {
        await expect(bridge.rpc(method)).rejects.toThrow();
      }
      await expect(openPath("/servidor/archivo.txt")).rejects.toThrow();
      expect(rpc).not.toHaveBeenCalled();
      await expect(bridge.rpc("fs.read", { path: "/servidor/archivo.txt" }, "/servidor")).resolves.toEqual({ ok: true });
      expect(rpc).toHaveBeenCalledOnce();
    } finally {
      resetBridge();
    }
    expect(isRemoteMode()).toBe(false);
    await expect(bridge.rpc("session.close", { sessionId: "demo" })).resolves.toMatchObject({ ok: true });
    expect(rpc).toHaveBeenCalledOnce();
  });
});

describe("normalizeAttachment", () => {
  it("deduce tipo y nombre del bloque nativo del engine", () => {
    expect(normalizeAttachment({ path: "/tmp/imagen.png", block: { type: "ImageBlock" } })).toEqual({
      path: "/tmp/imagen.png",
      name: "imagen.png",
      kind: "image",
    });
  });

  it("respeta la normalización que ya hizo el sidecar", () => {
    expect(normalizeAttachment({ path: "/tmp/doc.pdf", name: "doc.pdf", kind: "file" })).toEqual({
      path: "/tmp/doc.pdf",
      name: "doc.pdf",
      kind: "file",
    });
  });
});
