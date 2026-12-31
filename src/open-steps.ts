/**
 * A step of opening an app, reported as it starts, in this order: `packages` (getting the app's packages), `compile`
 * (building the app), `install` (putting it on the device), `open` (launching it). A step that isn't needed is
 * skipped and never reported: packages already checked out, or fetched as part of the build; a build reused for the
 * same `sourceStamp`; an app the same as the one installed. So a run reports from one to four steps, always `open`.
 */
export type OpenStep = "packages" | "compile" | "install" | "open";

export interface StepOptions {
  /**
   * Called as each step starts, to show how far the run has got. It can't slow or break the run: what it throws,
   * or the promise it returns rejects with, is ignored.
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
