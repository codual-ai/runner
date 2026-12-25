import { chmod, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { startInputProgram, touchLine } from "../src/ios/input-program.js";
import { tempFolder } from "./helpers/fake-tools.js";
import { HOUR_MS, sleepForAnHour } from "./helpers/sleep.js";

/**
 * A stand-in for the input program: says `ready`, then answers each line with "ok", or with an error for a line
 * with "fail" in it, or not at all for one with `hangsOn` in it, and writes what it got to `log`.
 */
async function fakeProgram({
  ready = "ready 400 800",
  failsToStart = false,
  hangsOn = "",
} = {}): Promise<{ program: string; log: string }> {
  const folder = await tempFolder();
  const program = path.join(folder, "input");
  const log = path.join(folder, "log");
  await writeFile(
    program,
    `#!/usr/bin/env node
const fs = require("node:fs");
if (${failsToStart}) { process.stderr.write("Couldn't find simulator " + process.argv[2] + ".\\n"); process.exit(1); }
console.log(${JSON.stringify(ready)});
require("node:readline").createInterface({ input: process.stdin }).on("line", (line) => {
  fs.appendFileSync(${JSON.stringify(log)}, line + "\\n");
  if (${JSON.stringify(hangsOn)} !== "" && line.includes(${JSON.stringify(hangsOn)})) return;
  console.log(line.includes("fail") ? "error It failed." : "ok");
});
`,
  );
  await chmod(program, 0o755);
  return { program, log };
}

describe("the input program", () => {
  it("writes touches as fractions of the screen, with a second finger when there is one", () => {
    expect(touchLine("down", { x: 0.25, y: 0.5 })).toBe("touch down 0.25 0.5");
    expect(touchLine("move", { x: 0.25, y: 0.5 }, { x: 0.75, y: 0.5 })).toBe("touch move 0.25 0.5 0.75 0.5");
  });

  it("reads the screen size, sends each request in order, and stops", async () => {
    const { program, log } = await fakeProgram();
    const input = await startInputProgram(program, "SIM");
    expect(input.screenSize).toEqual({ width: 400, height: 800 });
    await Promise.all([
      input.touch("down", { x: 0.5, y: 0.5 }),
      input.sendKey(40, "down"),
      input.pressHome(),
      input.enterText('Say "hi"'),
    ]);
    await input.stop();
    expect((await readFile(log, "utf8")).trim().split("\n")).toEqual([
      "touch down 0.5 0.5",
      "key 40 down",
      "home",
      'text "Say \\"hi\\""',
    ]);
  });

  it("fails a request the program refuses, and goes on with the next", async () => {
    const { program } = await fakeProgram();
    const input = await startInputProgram(program, "SIM");
    await expect(input.enterText("fail")).rejects.toThrow("It failed.");
    await expect(input.pressHome()).resolves.toBeUndefined();
    await input.stop();
  });

  it("fails with the program's reason when it can't start", async () => {
    const { program } = await fakeProgram({ failsToStart: true });
    await expect(startInputProgram(program, "SIM")).rejects.toThrow("Couldn't find simulator SIM.");
  });

  it("refuses a program that says something other than that it's ready", async () => {
    const { program } = await fakeProgram({ ready: "hello" });
    await expect(startInputProgram(program, "SIM")).rejects.toThrow(
      'said "hello" instead of "ready <width> <height>"',
    );
  });

  it("refuses a screen with no size", async () => {
    const { program } = await fakeProgram({ ready: "ready 0 0" });
    await expect(startInputProgram(program, "SIM")).rejects.toThrow('said "ready 0 0"');
  });

  it("fails requests, without crashing, once the program has ended", async () => {
    const { program } = await fakeProgram();
    const input = await startInputProgram(program, "SIM");
    await expect(input.enterText("x")).resolves.toBeUndefined();
    await input.stop();
    expect(input.isRunning()).toBe(false);
    await expect(input.pressHome()).rejects.toThrow("The input program stopped.");
  });

  it("stops the program when a request goes unanswered", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "setInterval", "clearInterval", "performance"] });
    try {
      const { program } = await fakeProgram({ hangsOn: "home" });
      const input = await startInputProgram(program, "SIM");
      const pressing = input.pressHome();
      const failed = expect(pressing).rejects.toThrow("didn't answer in time");
      await vi.advanceTimersByTimeAsync(15_000);
      await failed;
      expect(input.isRunning()).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it("doesn't count the time the computer slept toward a request's time limit", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "setInterval", "clearInterval"] });
    const { program, log } = await fakeProgram({ hangsOn: "home" });
    const input = await startInputProgram(program, "SIM");
    try {
      const pressing = input.pressHome();
      const outcome = pressing.then(
        () => "answered",
        (error: unknown) => String(error),
      );
      await vi.waitFor(async () => expect(await readFile(log, "utf8")).toContain("home"), 5_000);
      sleepForAnHour();
      // On waking, Node fires every timer that came due while the computer slept.
      await vi.advanceTimersByTimeAsync(HOUR_MS);
      expect(input.isRunning()).toBe(true);
      vi.useRealTimers();
      await input.stop();
      expect(await outcome).toContain("The input program stopped.");
    } finally {
      vi.useRealTimers();
      vi.restoreAllMocks();
      await input.stop();
    }
  });
});
