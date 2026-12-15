/**
 * `console.warn` solo en desarrollo. Phoson: con Vite, `import.meta.env.DEV`
 * (en el navegador no existe `process`, y el aviso nunca salía); en producción
 * se elimina del bundle.
 */
export function devWarn(...args: unknown[]) {
  if (!import.meta.env.DEV) return;
  console.warn(...args);
}
