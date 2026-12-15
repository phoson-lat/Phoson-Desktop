"use client";

import { animate, useInView, useReducedMotion } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { EASE_OUT } from "@/lib/ease";
import { cn } from "@/lib/utils";

export interface AnimatedNumberProps {
  /** Number to count to. Changes count from the last shown value. */
  value: number;
  /** Length of each count, in seconds. Default: 1.2 */
  duration?: number;
  /** Formats each frame's number. Defaults to a rounded, locale-grouped integer. */
  format?: (n: number) => string;
  /** Classes merged onto the root element. */
  className?: string;
  /** Wait until the number scrolls into view before counting. Default: true */
  startOnView?: boolean;
}

export function AnimatedNumber({
  value,
  duration = 1.2,
  format = (n) => Math.round(n).toLocaleString(),
  className,
  startOnView = true,
}: AnimatedNumberProps) {
  const ref = useRef<HTMLSpanElement>(null);
  const inView = useInView(ref, { once: true, amount: 0.6 });
  const reduce = useReducedMotion();
  const [display, setDisplay] = useState(0);
  const fromRef = useRef(0);

  // Phoson: la condición efectiva; con `startOnView={false}` un cambio de
  // visibilidad no debe reiniciar la cuenta en curso.
  const ready = !startOnView || inView;
  useEffect(() => {
    if (!ready) return;
    if (reduce) {
      fromRef.current = value;
      setDisplay(value);
      return;
    }
    const controls = animate(fromRef.current, value, {
      duration,
      ease: EASE_OUT,
      // Phoson: el siguiente objetivo arranca desde el último valor pintado,
      // no desde el objetivo anterior (que quizá aún no se alcanzó).
      onUpdate: (v) => {
        fromRef.current = v;
        setDisplay(v);
      },
    });
    return () => controls.stop();
  }, [value, duration, ready, reduce]);

  return (
    <span ref={ref} className={cn("tabular-nums", className)}>
      {format(display)}
    </span>
  );
}
