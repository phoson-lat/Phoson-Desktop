import { describe, expect, it } from "vitest";

import { mentionQueryAt } from "./use-file-mentions";

describe("mentionQueryAt", () => {
  it("detecta un @ al final del texto", () => {
    expect(mentionQueryAt("hola @")).toEqual({ query: "", start: 5 });
    expect(mentionQueryAt("mira @src/comp")).toEqual({ query: "src/comp", start: 5 });
  });

  it("solo mira el tramo final (el cursor va detrás)", () => {
    // Sin cursor explícito el regex ancla al final: texto posterior ⇒ no hay
    // mención activa.
    expect(mentionQueryAt("@src/foo.py y más texto")).toBeNull();
  });

  it("acepta caracteres de ruta: letras, dígitos, . _ - / y ~", () => {
    expect(mentionQueryAt("@src/lib/utils.ts")).toEqual({ query: "src/lib/utils.ts", start: 0 });
    expect(mentionQueryAt("@~/.phoson/config")).toEqual({ query: "~/.phoson/config", start: 0 });
    expect(mentionQueryAt("@mi_archivo-1.txt")).toEqual({ query: "mi_archivo-1.txt", start: 0 });
  });

  it("ignora @ dentro de palabras o tras . - @ (foo@bar.com, v1.@x)", () => {
    expect(mentionQueryAt("correo foo@bar")).toBeNull();
    expect(mentionQueryAt("versión v1.@algo")).toBeNull();
    expect(mentionQueryAt("a@b@c")).toBeNull();
  });

  it("el @ al inicio de línea sí cuenta", () => {
    expect(mentionQueryAt("@README.md")).toEqual({ query: "README.md", start: 0 });
  });

  it("un @ suelto es una query válida (vacía); @ rodeado de texto no", () => {
    // "hola @ mundo": el @ va seguido de espacio → no es mención al final.
    expect(mentionQueryAt("hola @ mundo")).toBeNull();
    // "@ solo": query vacía, popup con los candidatos iniciales.
    expect(mentionQueryAt("@")).toEqual({ query: "", start: 0 });
  });
});