import { useEffect, useRef, useState } from "react";

/**
 * Texto en streaming revelado con ritmo constante.
 *
 * El store vuelca el buffer a ráfagas (y antes se pintaba cada ~140 ms), así que
 * el texto aparecía a saltos de media línea. Aquí un bucle de rAF avanza un
 * cursor hacia el texto recibido a una velocidad que se adapta al retraso
 * acumulado (alcanza lo pendiente en ~`catchUpMs`), corta en fin de palabra y
 * pinta como mucho cada `frameMs` para no re-parsear el markdown en cada frame.
 *
 * Fuera del streaming devuelve el texto tal cual (historial, turno terminado).
 */
export function useSmoothText(
  text: string,
  streaming: boolean,
  { frameMs = 50, catchUpMs = 320, minCharsPerSec = 60 } = {},
): string {
  // Un bloque que nace en pleno streaming empieza vacío y se revela desde el
  // principio (si no, su primera ráfaga aparecería de golpe).
  const [shown, setShown] = useState(streaming ? "" : text);
  const target = useRef(text);
  const cursor = useRef(streaming ? 0 : text.length);
  target.current = text;

  useEffect(() => {
    if (!streaming) return;
    if (
      typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches
    ) {
      // Sin animación: se pinta lo recibido, a lo sumo cada `frameMs`.
      const id = window.setInterval(() => setShown(target.current), frameMs);
      return () => window.clearInterval(id);
    }
    // Si el texto se reinicia (otro bloque), el cursor no puede ir por delante.
    if (cursor.current > target.current.length) cursor.current = 0;

    let raf = 0;
    let last = performance.now();
    let lastPaint = 0;
    let exact = cursor.current; // posición fraccionaria
    const tick = (now: number) => {
      const dt = Math.min(100, now - last);
      last = now;
      const goal = target.current;
      const backlog = goal.length - exact;
      if (backlog > 0) {
        const perMs = Math.max(minCharsPerSec / 1000, backlog / catchUpMs);
        exact = Math.min(goal.length, exact + perMs * dt);
      }
      let next = Math.floor(exact);
      // Cortar en fin de palabra (o al final): evita «medias palabras».
      if (next < goal.length) {
        const space = goal.slice(next).search(/\s/);
        if (space >= 0 && space <= 12) next += space;
      }
      // El repintado va fuera del avance: si el cursor alcanza el texto antes
      // de que se abra la ventana de `frameMs`, el último trozo se pinta en el
      // frame siguiente (antes quedaba oculto durante una pausa del stream).
      if (next !== cursor.current && now - lastPaint >= frameMs) {
        cursor.current = next;
        lastPaint = now;
        setShown(goal.slice(0, next));
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [streaming, frameMs, catchUpMs, minCharsPerSec]);

  useEffect(() => {
    if (!streaming) cursor.current = text.length;
  }, [streaming, text]);

  return streaming ? shown : text;
}
