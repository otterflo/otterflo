import { useEffect, useMemo, useRef, useState } from "react";
import { prefersReducedMotion } from "@otterflo/ui/lib/halftone-sea";
import { frameLoaderPhases, stepFrameLoaders, type FrameLoaderPhase, type FrameLoaderStep } from "./frame-loaders";

/**
 * The canvas's frame loaders (frame-loaders.ts) for the artboards being designed now: working
 * while an agent writes one, then flat, then fading, each step on a timer.
 */
export function useFrameLoaders(designing: ReadonlySet<string>): ReadonlyMap<string, FrameLoaderPhase> {
  const reducedMotion = useMemo(prefersReducedMotion, []);
  const [step, setStep] = useState<FrameLoaderStep>({ loaders: new Map(), wakeAt: null });
  const latest = useRef(designing);
  latest.current = designing;

  useEffect(() => {
    setStep((current) => stepFrameLoaders(current.loaders, designing, Date.now(), { reducedMotion }));
  }, [designing, reducedMotion]);

  useEffect(() => {
    if (step.wakeAt === null) return;
    const timer = setTimeout(
      () => setStep((current) => stepFrameLoaders(current.loaders, latest.current, Date.now(), { reducedMotion })),
      Math.max(0, step.wakeAt - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [step.wakeAt, reducedMotion]);

  return useMemo(() => frameLoaderPhases(step.loaders), [step.loaders]);
}
