import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/i18n", () => ({
  default: {
    t: (key: string) => ({
      "system:permission.ask": "Ask",
      "system:permission.auto": "Automatic",
      "system:permission.yolo": "YOLO",
    }[key] ?? key),
  },
}));

import {
  PERMISSION_COLORS,
  PERMISSION_MODES,
  permissionModeColor,
  permissionModeLabel,
} from "./permissions";

describe("selector de modo de permisos", () => {
  it("expone los modos soportados en el orden del ciclo del engine", () => {
    expect(PERMISSION_MODES).toEqual(["ask", "auto", "yolo"]);
  });

  it("resuelve la etiqueta asociada a cada modo soportado", () => {
    expect(PERMISSION_MODES.map(permissionModeLabel)).toEqual(["Ask", "Automatic", "YOLO"]);
  });

  it("trata el modo ausente como el valor seguro ask y conserva modos desconocidos", () => {
    expect(permissionModeLabel(undefined)).toBe(permissionModeLabel("ask"));
    expect(permissionModeLabel(null)).toBe(permissionModeLabel("ask"));
    expect(permissionModeLabel("future-mode")).toBe("future-mode");
  });

  it("asigna color a cada modo y usa ask como fallback", () => {
    expect(PERMISSION_MODES.map(permissionModeColor)).toEqual([
      PERMISSION_COLORS.ask,
      PERMISSION_COLORS.auto,
      PERMISSION_COLORS.yolo,
    ]);
    expect(permissionModeColor(undefined)).toBe(PERMISSION_COLORS.ask);
    expect(permissionModeColor("future-mode")).toBe(PERMISSION_COLORS.ask);
  });
});
