"use client";

import {
  type CSSProperties,
  Fragment,
  useEffect,
  useState,
} from "react";
import { ensureLanguage, getHighlighter, HIGHLIGHT_THEMES } from "@/lib/highlighter";
import { cn } from "@/lib/utils";

// Phoson: cualquier lenguaje (o alias) que soporte `@/lib/highlighter`; los
// literales quedan para el autocompletado.
export type AgentCodeLanguage =
  | "bash"
  | "diff"
  | "json"
  | "text"
  | "tsx"
  | "typescript"
  | (string & {});

export interface AgentCodeToken {
  content: string;
  offset: number;
  light?: string;
  dark?: string;
}

export type AgentCodeTokenLines = AgentCodeToken[][];

export interface AgentCodeProps {
  code: string;
  language?: AgentCodeLanguage;
  className?: string;
}

export interface AgentCodeLineProps {
  code: string;
  tokens?: AgentCodeToken[];
  className?: string;
}


// Streamed code changes on every chunk, and each version is a new key, so the
// cache keeps only the most recently used entries.
const TOKEN_CACHE_LIMIT = 50;
const tokenCache = new Map<string, AgentCodeTokenLines>();

function readTokens(key: string) {
  const lines = tokenCache.get(key);
  if (lines) {
    tokenCache.delete(key);
    tokenCache.set(key, lines);
  }
  return lines;
}

function storeTokens(key: string, lines: AgentCodeTokenLines) {
  tokenCache.delete(key);
  tokenCache.set(key, lines);
  while (tokenCache.size > TOKEN_CACHE_LIMIT) {
    const oldest = tokenCache.keys().next().value;
    if (oldest === undefined) break;
    tokenCache.delete(oldest);
  }
}

// Phoson: en vez del bundle completo de shiki (todas las gramáticas y el WASM
// de Oniguruma), el resaltador de grano fino de la app: motor de regex en JS y
// lenguajes bajo demanda. Mismos temas que el resto del código de la app.
async function tokenize(code: string, language: AgentCodeLanguage) {
  const core = await getHighlighter();
  const lang = await ensureLanguage(core, language);
  // Sin gramática: el código se pinta como texto plano.
  if (!lang) return null;
  return core
    .codeToTokensWithThemes(code, { lang, themes: HIGHLIGHT_THEMES })
    .map((line) =>
      line.map((token) => ({
        content: token.content,
        offset: token.offset,
        light: token.variants.light?.color,
        dark: token.variants.dark?.color,
      })),
    );
}

function tokenCacheKey(code: string, language: AgentCodeLanguage) {
  return `${language}\u0000${code}`;
}

export function useAgentCodeTokens(
  code: string,
  language: AgentCodeLanguage,
) {
  const key = tokenCacheKey(code, language);
  const cached = tokenCache.get(key);
  const [result, setResult] = useState<{
    key: string;
    code: string;
    language: AgentCodeLanguage;
    lines: AgentCodeTokenLines;
  } | null>(cached ? { key, code, language, lines: cached } : null);

  useEffect(() => {
    const current = readTokens(key);
    if (current) {
      setResult({ key, code, language, lines: current });
      return;
    }

    let cancelled = false;
    tokenize(code, language).then((lines) => {
      if (cancelled || !lines) return;
      storeTokens(key, lines);
      setResult({ key, code, language, lines });
    }, () => {
      // Highlighting is decoration: the code still renders as plain text.
    });
    return () => {
      cancelled = true;
    };
  }, [code, key, language]);

  if (result?.key === key) return result.lines;
  if (result?.language === language && code.startsWith(result.code)) {
    return result.lines;
  }
  return null;
}

export function AgentCodeLine({
  code,
  tokens,
  className,
}: AgentCodeLineProps) {
  // While code streams, the tokens can lag a few characters behind the line.
  // Keep the coloured part and show the new characters plain after it: the
  // text is always current, and nothing already coloured flashes back to plain.
  const tokenText = tokens?.map((token) => token.content).join("") ?? "";
  const usable = tokens && code.startsWith(tokenText) ? tokens : undefined;
  const rest = usable ? code.slice(tokenText.length) : "";
  return (
    <span className={className}>
      {usable
        ? usable.map((token) => (
            <span
              key={`${token.offset}-${token.content}`}
              style={
                {
                  "--agent-code-light": token.light ?? "currentColor",
                  "--agent-code-dark": token.dark ?? token.light ?? "currentColor",
                } as CSSProperties
              }
              className="text-[var(--agent-code-light)] dark:text-[var(--agent-code-dark)]"
            >
              {token.content}
            </span>
          ))
        : code}
      {rest}
    </span>
  );
}

export function AgentCode({
  code,
  language = "bash",
  className,
}: AgentCodeProps) {
  const tokens = useAgentCodeTokens(code, language);
  let offset = 0;
  const lines = code.split("\n").map((content) => {
    const line = { content, offset };
    offset += content.length + 1;
    return line;
  });

  return (
    <pre
      className={cn(
        "m-0 overflow-x-auto whitespace-pre font-mono text-xs leading-5 text-foreground/85",
        className,
      )}
    >
      <code>
        {lines.map((line, index) => (
          <Fragment key={line.offset}>
            <AgentCodeLine code={line.content} tokens={tokens?.[index]} />
            {index < lines.length - 1 ? "\n" : null}
          </Fragment>
        ))}
      </code>
    </pre>
  );
}
