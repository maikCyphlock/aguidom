"use client";

import { useEffect, useState } from "react";
import { DEMO } from "./demo";
import type { Copa } from "./score";

export type State = { copa: Copa | null; demo: boolean; failed: boolean };

/** La copa. `every` la vuelve a pedir cada tantos milisegundos (pantalla de pista). */
export function useCopa(every?: number): State {
  const [state, setState] = useState<State>({ copa: null, demo: false, failed: false });
  useEffect(() => {
    let on = true;
    const load = async () => {
      const example = new URLSearchParams(location.search).has("demo");
      try {
        const response = example ? null : await fetch("/api/copa");
        if (!response || response.status === 503) return on && setState({ copa: DEMO, demo: true, failed: false });
        if (!response.ok) throw new Error();
        const copa = (await response.json()) as Copa;
        if (on) setState({ copa, demo: false, failed: false });
      } catch {
        if (on) setState((s) => ({ ...s, failed: true }));
      }
    };
    void load();
    const timer = every ? setInterval(load, every) : undefined;
    return () => { on = false; clearInterval(timer); };
  }, [every]);
  return state;
}
