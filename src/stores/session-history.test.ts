/**
 * Pruebas del parseo de historial (`historyToMessages`): en particular del
 * mensaje de media que el engine inserta tras un `ToolResultBlock` desde la
 * 0.71.0 — una nota `untrusted` + el bloque de media — que no debe pintarse
 * como un mensaje del usuario.
 */
import { describe, expect, it } from "vitest";
import { historyToMessages } from "./session";

const base = { toolDurations: {} };

describe("historyToMessages: media de tools", () => {
  it("suprime la nota untrusted de view_media tras un ToolResultBlock", () => {
    const messages = historyToMessages({
      ...base,
      messages: [
        {
          role: "assistant",
          content: [
            { type: "ToolUseBlock", tool_call_id: "t1", tool_name: "view_media", args: {} },
          ],
        },
        {
          role: "user",
          content: [
            { type: "ToolResultBlock", tool_call_id: "t1", result: "screenshot.png" },
          ],
        },
        {
          role: "user",
          content: [
            { type: "TextBlock", text: "[Content of a file returned by the tool call above.]", untrusted: true },
            { type: "ImageBlock", source: "file:///tmp/screenshot.png" },
          ],
        },
      ],
    });
    // La nota de procedencia nunca aparece como texto del usuario…
    expect(messages.some((m) => m.role === "user" && m.text.includes("[Content of a file"))).toBe(false);
    // …y la tool quedó adjuntada al turno del asistente.
    expect(JSON.stringify(messages)).toContain("view_media");
  });

  it("conserva un resumen de compacción (untrusted, pero no tras una tool)", () => {
    const messages = historyToMessages({
      ...base,
      messages: [
        {
          role: "user",
          content: [{ type: "TextBlock", text: "Resumen de la conversación", untrusted: true }],
        },
      ],
    });
    expect(messages).toHaveLength(1);
    expect(messages[0].text).toBe("Resumen de la conversación");
  });
});
