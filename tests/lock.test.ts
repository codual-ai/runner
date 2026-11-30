import { readFile, utimes, writeFile } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { busyMessage, lockSimulator, removeStaleLock } from "../src/lock.js";
import { tempFolder } from "./helpers/fake-tools.js";

const NO_SUCH_PROCESS = "2147483646";
const BUSY = busyMessage("Test");

describe("the simulator lock", () => {
  it("refuses a second run while the first holds it, naming the tool, and lets the next one in after", async () => {
    const folder = await tempFolder();
    const release = await lockSimulator(path.join(folder, "run.lock"), "Test");
    await expect(lockSimulator(path.join(folder, "run.lock"), "Test")).rejects.toThrow(
      "Another Test run is using the simulator.",
    );
    await release();
    await (await lockSimulator(path.join(folder, "run.lock"), "Test"))();
  });

  it("takes over a lock left by a run that died", async () => {
    const folder = await tempFolder();
    await writeFile(path.join(folder, "run.lock"), NO_SUCH_PROCESS);
    await lockSimulator(path.join(folder, "run.lock"), "Test");
    expect(await readFile(path.join(folder, "run.lock"), "utf8")).toBe(String(process.pid));
  });

  it("leaves alone a lock a live run took after the old one was found stale", async () => {
    const lock = path.join(await tempFolder(), "run.lock");
    await writeFile(lock, String(process.pid));
    await removeStaleLock(lock, NO_SUCH_PROCESS);
    expect(await readFile(lock, "utf8")).toBe(String(process.pid));
  });

  it("waits while a live run reclaims, however long it takes, and clears a reclaim lock left by a dead one", async () => {
    const folder = await tempFolder();
    const reclaiming = path.join(folder, "run.lock.reclaim");
    await writeFile(path.join(folder, "run.lock"), NO_SUCH_PROCESS);
    await writeFile(reclaiming, String(process.pid));
    const longAgo = new Date(Date.now() - 60_000);
    await utimes(reclaiming, longAgo, longAgo);
    await expect(lockSimulator(path.join(folder, "run.lock"), "Test")).rejects.toThrow(BUSY);
    expect(await readFile(reclaiming, "utf8")).toBe(String(process.pid));
    await writeFile(reclaiming, NO_SUCH_PROCESS);
    await expect(lockSimulator(path.join(folder, "run.lock"), "Test")).rejects.toThrow(BUSY);
    await lockSimulator(path.join(folder, "run.lock"), "Test");
    expect(await readFile(path.join(folder, "run.lock"), "utf8")).toBe(String(process.pid));
  });
});
