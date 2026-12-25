import { afterEach, describe, expect, it, vi } from "vitest";
import { deadline, setAwakeTimeout } from "../src/clock.js";
import { HOUR_MS } from "./helpers/sleep.js";

/** A clock that only moves when told to, as a computer's clock does while it's awake or asleep. */
function fakeClock() {
  let now = 0;
  return { clock: () => now, pass: (ms: number) => (now += ms) };
}

afterEach(() => {
  vi.useRealTimers();
});

describe("a deadline", () => {
  it("passes once the wait has used up its limit", () => {
    const { clock, pass } = fakeClock();
    const limit = deadline(1_000, clock);
    pass(600);
    expect(limit.hasPassed()).toBe(false);
    pass(400);
    expect(limit.hasPassed()).toBe(true);
  });

  it("doesn't count the time the computer was asleep", () => {
    const { clock, pass } = fakeClock();
    const limit = deadline(10_000, clock);
    pass(HOUR_MS);
    expect(limit.hasPassed()).toBe(false);
    for (let second = 0; second < 8; second += 1) {
      pass(1_000);
      expect(limit.hasPassed()).toBe(false);
    }
    pass(1_000);
    expect(limit.hasPassed()).toBe(true);
  });

  it("counts a slow step while awake, up to a second", () => {
    const { clock, pass } = fakeClock();
    const limit = deadline(3_000, clock);
    for (let step = 0; step < 3; step += 1) {
      pass(900);
      expect(limit.hasPassed()).toBe(false);
    }
    pass(300);
    expect(limit.hasPassed()).toBe(true);
  });
});

describe("an awake timeout", () => {
  it("fires once its time has passed while awake, not right after the computer wakes", () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    const { clock, pass } = fakeClock();
    const onTimeout = vi.fn();
    setAwakeTimeout(onTimeout, 10_000, clock);
    const tick = () => {
      pass(250);
      vi.advanceTimersByTime(250);
    };
    pass(HOUR_MS);
    tick();
    expect(onTimeout).not.toHaveBeenCalled();
    // The wake counted at most a second; the other nine pass in quarter seconds.
    for (let step = 0; step < 35; step += 1) tick();
    expect(onTimeout).not.toHaveBeenCalled();
    tick();
    expect(onTimeout).toHaveBeenCalledOnce();
  });

  it("never fires once cancelled", () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    const { clock, pass } = fakeClock();
    const onTimeout = vi.fn();
    const cancel = setAwakeTimeout(onTimeout, 1_000, clock);
    cancel();
    pass(2_000);
    vi.advanceTimersByTime(2_000);
    expect(onTimeout).not.toHaveBeenCalled();
  });
});
