import type { Ref } from "react";

type Cleanup = () => void;

/**
 * Apunta un ref (callback u objeto) a `value`. Phoson: si el callback devuelve
 * una función de limpieza (React 19), se devuelve para que quien envuelve el
 * ref la ejecute al desmontar en vez de llamar con `null`.
 */
export function assignRef<T>(ref: Ref<T> | undefined, value: T | null): Cleanup | void {
  if (typeof ref === "function") {
    const cleanup = ref(value);
    return typeof cleanup === "function" ? cleanup : undefined;
  }
  if (ref) ref.current = value;
}

/**
 * Un ref callback que fija todos los que recibe. Devuelve una limpieza (React
 * 19) que ejecuta las de los callbacks que la dieron y pone a `null` el resto.
 */
export function mergeRefs<T>(...refs: Array<Ref<T> | undefined>) {
  return (node: T | null): Cleanup | void => {
    const cleanups = refs.map((ref) => assignRef(ref, node));
    if (node === null) return;
    return () => {
      refs.forEach((ref, i) => {
        const cleanup = cleanups[i];
        if (cleanup) cleanup();
        else assignRef(ref, null);
      });
    };
  };
}
