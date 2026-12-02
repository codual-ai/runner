import { describe, expect, it } from "vitest";
import { lineSplitter, startTool } from "../src/tool-process.js";
import { HANG, isRunning, waitUntil } from "./helpers/processes.js";

describe("lines from a tool", () => {
  it("splits chunks into lines, keeps a last line with no newline, and cuts endless ones", () => {
    const lines: string[] = [];
    const splitter = lineSplitter((line) => lines.push(line));
    splitter.write("one\ntw");
    splitter.write("o\nthree");
    splitter.end();
    expect(lines).toEqual(["one", "two", "three"]);
    lines.length = 0;
    splitter.write("x".repeat(2_500_000));
    expect(lines.map((line) => line.length)).toEqual([1_000_000, 1_000_000]);
  });
});

describe("a tool the runner starts", () => {
  it("passes each stdout line on and reports how it exited", async () => {
    const lines: string[] = [];
    const tool = startTool(
      process.execPath,
      ["-e", "console.log('a\\nb'); console.error('bad'); process.exit(3)"],
      (line) => lines.push(line),
    );
    expect(await tool.exited).toEqual({ code: 3, stderr: "bad" });
    expect(lines).toEqual(["a", "b"]);
  });

  it("reports the exit of a tool that left a process holding its output open", async () => {
    const lines: string[] = [];
    // The process left behind is in a group of its own, as a daemon is, and ends by itself after the test.
    const leaving = `require("node:child_process").spawn("sleep", ["8"], { detached: true, stdio: "inherit" }).unref();
      console.log("done");`;
    const tool = startTool(process.execPath, ["-e", leaving], (line) => lines.push(line));
    expect(await tool.exited).toEqual({ code: 0, stderr: "" });
    expect(lines).toEqual(["done"]);
  });

  it("stops when asked, and stopping again is harmless", async () => {
    let pid = 0;
    const tool = startTool(process.execPath, ["-e", `console.log(process.pid); ${HANG}`], (line) => {
      pid = Number(line);
    });
    expect(await waitUntil(() => pid > 0, 5_000)).toBe(true);
    await tool.stop();
    await tool.stop();
    expect(isRunning(pid)).toBe(false);
  });

  it("kills a tool that ignores being stopped at once when hurried, instead of giving it time", async () => {
    let pid = 0;
    const stubborn = `process.on("SIGTERM", () => {}); console.log(process.pid); ${HANG}`;
    const tool = startTool(process.execPath, ["-e", stubborn], (line) => {
      pid = Number(line);
    });
    expect(await waitUntil(() => pid > 0, 5_000)).toBe(true);
    const hurry = new AbortController();
    hurry.abort();
    const started = Date.now();
    await tool.stop(hurry.signal);
    // Without hurrying, the supervisor would wait its three-second grace period first.
    expect(Date.now() - started).toBeLessThan(2_000);
    expect(isRunning(pid)).toBe(false);
  });
});
