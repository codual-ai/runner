import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setAwakeTimeout, startTimeLimit } from "../src/clock.js";
import { HOUR_MS } from "./helpers/sleep.js";

/** A clock that only moves when told to, with the timers it drives: awake, both move; asleep, only the clock. */
function fakeComputer() {
  let now = 0;
  return {
    clock: () => now,
    stayAwake(ms: number) {
      for (let passed = 0; passed < ms; passed += 250) {
        now += 250;
        vi.advanceTimersByTime(250);
      }
    },
    sleep(ms: number) {
      now += ms;
    },
  };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
});

afterEach(() => {
  vi.useRealTimers();
});

describe("an awake timeout", () => {
  it("fires once its time has passed while awake", () => {
    const computer = fakeComputer();
    const onTimeout = vi.fn();
    setAwakeTimeout(onTimeout, 10_000, computer.clock);
    computer.stayAwake(9_750);
    expect(onTimeout).not.toHaveBeenCalled();
    computer.stayAwake(250);
    expect(onTimeout).toHaveBeenCalledOnce();
  });

  it("doesn't count the time the computer was asleep, even close to the limit", () => {
    const computer = fakeComputer();
    const onTimeout = vi.fn();
    setAwakeTimeout(onTimeout, 10_000, computer.clock);
    computer.stayAwake(9_750);
    computer.sleep(HOUR_MS);
    // The tick after waking counts nothing, as it can't tell how much of the gap was awake.
    computer.stayAwake(250);
    expect(onTimeout).not.toHaveBeenCalled();
    computer.stayAwake(250);
    expect(onTimeout).toHaveBeenCalledOnce();
  });

  it("never fires once cancelled", () => {
    const computer = fakeComputer();
    const onTimeout = vi.fn();
    const cancel = setAwakeTimeout(onTimeout, 1_000, computer.clock);
    cancel();
    computer.stayAwake(2_000);
    expect(onTimeout).not.toHaveBeenCalled();
  });
});

describe("a time limit", () => {
  it("runs out once its time has passed while awake, and not after it's stopped", () => {
    const computer = fakeComputer();
    const limit = startTimeLimit(1_000, computer.clock);
    computer.sleep(HOUR_MS);
    computer.stayAwake(1_000);
    expect(limit.hasRunOut()).toBe(false);
    computer.stayAwake(250);
    expect(limit.hasRunOut()).toBe(true);
    const stopped = startTimeLimit(1_000, computer.clock);
    stopped.stop();
    computer.stayAwake(2_000);
    expect(stopped.hasRunOut()).toBe(false);
  });

  it("counts the time since its last tick, so it runs out on time between ticks", () => {
    const computer = fakeComputer();
    const limit = startTimeLimit(1_000, computer.clock);
    computer.stayAwake(750);
    expect(limit.hasRunOut()).toBe(false);
    computer.sleep(250); // Awake, but before the next tick.
    expect(limit.hasRunOut()).toBe(true);
  });
});
