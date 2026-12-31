/**
 * A step of opening an app, reported as it starts, in this order: `packages` (getting the app's packages), `compile`
 * (building the app), `install` (putting it on the device), `open` (launching it). A step that isn't needed is
 * skipped and never reported: packages already checked out, or fetched as part of the build; an app found before,
 * so not looked up again; a build reused for the same `sourceStamp`; an app the same as the one installed. So a run
 * that opens the app reports from one to four steps, ending with `open`; one that fails stops reporting there.
 */
export type OpenStep = "packages" | "compile" | "install" | "open";

export interface StepOptions {
  /**
   * Called as each step starts, to show how far the run has got; the run waits for nothing it returns. What it
   * throws, or the promise it returns rejects with, is ignored, so it never breaks the run.
   */
  onStep?: ((step: OpenStep) => void) | undefined;
}

/** `onStep`, made safe to call from inside a run; none when none is given. */
export function safeOnStep(onStep: StepOptions["onStep"]): StepOptions["onStep"] {
  if (onStep === undefined) return undefined;
  return (step) => {
    try {
      // An async callback's failure would otherwise be an unhandled rejection.
      Promise.resolve(onStep(step)).catch(() => undefined);
    } catch {
      // The run carries on whatever the caller's callback does.
    }
  };
}
