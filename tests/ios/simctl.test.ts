import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  deleteSimulator,
  launch,
  ownSimulator,
  pickRuntime,
  type Runtime,
  show,
  shutdown,
} from "../../src/ios/simctl.js";
import { removeSimulatorDevice } from "../../src/ios/simulator-device.js";
import { readRecordedSimulator, recordSimulator } from "../../src/ios/simulator-record.js";
import { devicesReply, fakeTools, TEST_SIMULATOR, tempFolder } from "../helpers/fake-tools.js";

const runtime = (version: string, isAvailable = true): Runtime => ({
  identifier: `SimRuntime.iOS-${version}`,
  version,
  isAvailable,
  platform: "iOS",
  supportedDeviceTypes: [{ name: "iPhone 16", identifier: "type.iPhone-16" }],
});
const RUNTIMES = [runtime("18.6"), runtime("18.10"), runtime("18.12", false), runtime("26.0")];
const SIMULATOR_NAME = TEST_SIMULATOR.name;
const SOMEONE_ELSES = { ...TEST_SIMULATOR, udid: "OTHER", name: "Codual iPhone 16" };

const touches = (calls: string[][], udid: string) => calls.some((call) => call.includes(udid));

const newRecord = async () => path.join(await tempFolder(), "simulator.json");
const CREATES_NEW = [
  { call: ["xcrun", "simctl", "list", "runtimes"], stdout: JSON.stringify({ runtimes: RUNTIMES }) },
  { call: ["xcrun", "--sdk"], stdout: "18.5\n" },
  { call: ["xcrun", "simctl", "create"], stdout: "NEW\n" },
];

describe("the runner's own simulator", () => {
  it("keeps the one an earlier version made by its name, and records it", async () => {
    const record = await newRecord();
    const calls = await fakeTools([
      devicesReply(SOMEONE_ELSES, { ...SOMEONE_ELSES, udid: "MINE", name: SIMULATOR_NAME }),
    ]);
    expect(await ownSimulator(SIMULATOR_NAME, "iPhone 16", record)).toBe("MINE");
    expect((await calls()).some((call) => call[2] === "create")).toBe(false);
    expect(await readRecordedSimulator(record)).toBe("MINE");
  });

  it("creates its own when, before any record, more than one simulator has its name", async () => {
    const record = await newRecord();
    const calls = await fakeTools([
      devicesReply(
        { ...SOMEONE_ELSES, udid: "BY HAND", name: SIMULATOR_NAME },
        { ...SOMEONE_ELSES, udid: "EARLIER", name: SIMULATOR_NAME },
      ),
      ...CREATES_NEW,
    ]);
    expect(await ownSimulator(SIMULATOR_NAME, "iPhone 16", record)).toBe("NEW");
    expect(touches(await calls(), "BY HAND") || touches(await calls(), "EARLIER")).toBe(false);
  });

  it("reuses the recorded one, even renamed, over another with its name", async () => {
    const record = await newRecord();
    await recordSimulator(record, "MINE");
    await fakeTools([
      devicesReply(
        { ...SOMEONE_ELSES, udid: "BY HAND", name: SIMULATOR_NAME },
        { ...TEST_SIMULATOR, name: "Renamed" },
      ),
    ]);
    expect(await ownSimulator(SIMULATOR_NAME, "iPhone 16", record)).toBe("MINE");
  });

  it("creates and records a new one when the recorded one is gone, never taking one by its name", async () => {
    const record = await newRecord();
    await recordSimulator(record, "DELETED");
    const calls = await fakeTools([
      devicesReply({ ...SOMEONE_ELSES, udid: "BY HAND", name: SIMULATOR_NAME }),
      ...CREATES_NEW,
    ]);
    expect(await ownSimulator(SIMULATOR_NAME, "iPhone 16", record)).toBe("NEW");
    expect(touches(await calls(), "BY HAND")).toBe(false);
    expect(await readRecordedSimulator(record)).toBe("NEW");
  });

  it("never keeps a later slot's simulator by its name alone", async () => {
    const record = await newRecord();
    const calls = await fakeTools([
      devicesReply({ ...SOMEONE_ELSES, udid: "BY HAND", name: `${SIMULATOR_NAME} · 2` }),
      ...CREATES_NEW,
    ]);
    expect(await ownSimulator(`${SIMULATOR_NAME} · 2`, "iPhone 16", record, undefined, 2)).toBe("NEW");
    expect(touches(await calls(), "BY HAND")).toBe(false);
  });

  it("creates one with its name on the newest runtime this Xcode can test on, touching no other", async () => {
    const calls = await fakeTools([
      devicesReply(SOMEONE_ELSES, {
        ...SOMEONE_ELSES,
        udid: "GONE",
        name: SIMULATOR_NAME,
        isAvailable: false,
      }),
      ...CREATES_NEW,
    ]);
    expect(await ownSimulator(SIMULATOR_NAME, "iPhone 16", await newRecord())).toBe("NEW");
    expect(await calls()).toContainEqual([
      "xcrun",
      "simctl",
      "create",
      SIMULATOR_NAME,
      "type.iPhone-16",
      "SimRuntime.iOS-18.10",
    ]);
    expect(touches(await calls(), SOMEONE_ELSES.udid)).toBe(false);
  });

  it("creates the chosen model, and says when this Xcode has none", async () => {
    const withModels = {
      ...runtime("18.10"),
      supportedDeviceTypes: [{ name: "iPhone Air", identifier: "type.Air" }],
    };
    const calls = await fakeTools([
      devicesReply(),
      { call: ["xcrun", "simctl", "list", "runtimes"], stdout: JSON.stringify({ runtimes: [withModels] }) },
      { call: ["xcrun", "--sdk"], stdout: "18.5\n" },
      { call: ["xcrun", "simctl", "create"], stdout: "NEW\n" },
    ]);
    expect(await ownSimulator("Codual Test iPhone Air", "iPhone Air", await newRecord())).toBe("NEW");
    expect(await calls()).toContainEqual([
      "xcrun",
      "simctl",
      "create",
      "Codual Test iPhone Air",
      "type.Air",
      "SimRuntime.iOS-18.10",
    ]);
    await expect(ownSimulator("Codual Test iPhone 99", "iPhone 99", await newRecord())).rejects.toThrow(
      "The iOS 18.10 simulator has no iPhone 99.",
    );
  });

  it("shuts down its own simulator when booted, even after it was renamed, and touches no other", async () => {
    const calls = await fakeTools([devicesReply(SOMEONE_ELSES, { ...TEST_SIMULATOR, name: "Renamed" })]);
    await shutdown("MINE");
    expect(await calls()).toContainEqual(["xcrun", "simctl", "shutdown", "MINE"]);
    expect(touches(await calls(), SOMEONE_ELSES.udid)).toBe(false);
  });

  it("leaves its simulator alone when it is already shut down", async () => {
    const calls = await fakeTools([devicesReply({ ...TEST_SIMULATOR, state: "Shutdown" })]);
    await shutdown("MINE");
    expect((await calls()).some((call) => call[2] === "shutdown")).toBe(false);
  });
});

describe("pickRuntime", () => {
  it("explains when no installed runtime is old enough for this Xcode", () => {
    expect(() => pickRuntime([runtime("26.0"), runtime("18.6", false)], "18.5")).toThrow(
      /No iOS 18 simulator/,
    );
  });
});

describe("launch", () => {
  it.each(["", "1ST", "MY-VAR", "A=B", "DÉJÀ"])("refuses %j as an app environment variable", async (name) => {
    const calls = await fakeTools([]);
    await expect(launch("MINE", "ai.habits", undefined, { environment: { [name]: "1" } })).rejects.toThrow(
      "use letters, digits and underscores, not starting with a digit",
    );
    expect(await calls()).toEqual([]);
  });
});

describe("showing the simulator", () => {
  it("opens the Simulator app on the simulator", async () => {
    const calls = await fakeTools([]);
    await show("MINE");
    expect(await calls()).toEqual([["open", "-a", "Simulator", "--args", "-CurrentDeviceUDID", "MINE"]]);
  });

  it("opens DeviceHub where Xcode 27 has no Simulator app", async () => {
    const calls = await fakeTools([
      {
        call: ["open", "-a", "Simulator"],
        stderr: "Unable to find application named 'Simulator'",
        exitCode: 1,
      },
    ]);
    await show("MINE");
    expect(await calls()).toEqual([
      ["open", "-a", "Simulator", "--args", "-CurrentDeviceUDID", "MINE"],
      ["open", "-a", "DeviceHub", "--args", "-CurrentDeviceUDID", "MINE"],
    ]);
  });

  it("names the Simulator app's error when neither app opens", async () => {
    await fakeTools([
      {
        call: ["open", "-a", "Simulator"],
        stderr: "Unable to find application named 'Simulator'",
        exitCode: 1,
      },
      {
        call: ["open", "-a", "DeviceHub"],
        stderr: "Unable to find application named 'DeviceHub'",
        exitCode: 1,
      },
    ]);
    await expect(show("MINE")).rejects.toThrow("Unable to find application named 'Simulator'");
  });

  it("rejects with the stop's reason when stopped while opening DeviceHub", async () => {
    await fakeTools([
      {
        call: ["open", "-a", "Simulator"],
        stderr: "Unable to find application named 'Simulator'",
        exitCode: 1,
      },
      { call: ["open", "-a", "DeviceHub"], hangMs: 60_000 },
    ]);
    const stop = new AbortController();
    const showing = show("MINE", stop.signal);
    setTimeout(() => stop.abort(new Error("stopped")), 500);
    await expect(showing).rejects.toThrow("stopped");
  });
});

describe("removing the runner's own simulator", () => {
  it("shuts it down if booted, then deletes it, touching no other", async () => {
    const calls = await fakeTools([devicesReply(SOMEONE_ELSES, TEST_SIMULATOR)]);
    await deleteSimulator("MINE");
    const changes = (await calls()).filter((call) => call[2] !== "list");
    expect(changes).toEqual([
      ["xcrun", "simctl", "shutdown", "MINE"],
      ["xcrun", "simctl", "delete", "MINE"],
    ]);
  });

  it("leaves one already gone alone", async () => {
    const calls = await fakeTools([devicesReply(SOMEONE_ELSES)]);
    await deleteSimulator("MINE");
    expect((await calls()).filter((call) => call[2] !== "list")).toEqual([]);
  });

  it("deletes only the recorded one and its record, never one by its name", async () => {
    const record = await newRecord();
    await recordSimulator(record, "MINE");
    const calls = await fakeTools([
      devicesReply(
        { ...TEST_SIMULATOR, state: "Shutdown" },
        { ...SOMEONE_ELSES, udid: "BY HAND", name: SIMULATOR_NAME },
      ),
    ]);
    await removeSimulatorDevice({ simulatorRecord: record });
    expect(await calls()).toContainEqual(["xcrun", "simctl", "delete", "MINE"]);
    expect(touches(await calls(), "BY HAND")).toBe(false);
    expect(await readRecordedSimulator(record)).toBeUndefined();
  });

  it("deletes nothing before it has recorded one", async () => {
    const calls = await fakeTools([
      devicesReply({ ...SOMEONE_ELSES, udid: "BY HAND", name: SIMULATOR_NAME }),
    ]);
    await removeSimulatorDevice({ simulatorRecord: await newRecord() });
    expect(await calls()).toEqual([]);
  });
});
