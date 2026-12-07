import { describe, expect, it } from "vitest";
import { launch, ownSimulator, pickRuntime, type Runtime, shutdown } from "../../src/ios/simctl.js";
import { devicesReply, fakeTools, TEST_SIMULATOR } from "../helpers/fake-tools.js";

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

describe("the runner's own simulator", () => {
  it("reuses the simulator with its name", async () => {
    const calls = await fakeTools([
      devicesReply(SOMEONE_ELSES, { ...SOMEONE_ELSES, udid: "MINE", name: SIMULATOR_NAME }),
    ]);
    expect(await ownSimulator(SIMULATOR_NAME)).toBe("MINE");
    expect((await calls()).some((call) => call[2] === "create")).toBe(false);
  });

  it("creates one with its name on the newest runtime this Xcode can test on, touching no other", async () => {
    const calls = await fakeTools([
      devicesReply(SOMEONE_ELSES, {
        ...SOMEONE_ELSES,
        udid: "GONE",
        name: SIMULATOR_NAME,
        isAvailable: false,
      }),
      { call: ["xcrun", "simctl", "list", "runtimes"], stdout: JSON.stringify({ runtimes: RUNTIMES }) },
      { call: ["xcrun", "--sdk"], stdout: "18.5\n" },
      { call: ["xcrun", "simctl", "create"], stdout: "NEW\n" },
    ]);
    expect(await ownSimulator(SIMULATOR_NAME)).toBe("NEW");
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

  it("only shuts down its own booted simulator", async () => {
    const calls = await fakeTools([
      devicesReply(SOMEONE_ELSES, { ...SOMEONE_ELSES, udid: "MINE", name: SIMULATOR_NAME }),
    ]);
    await shutdown(SOMEONE_ELSES.udid, SIMULATOR_NAME);
    expect((await calls()).some((call) => call[2] === "shutdown")).toBe(false);
    await shutdown("MINE", SIMULATOR_NAME);
    expect(await calls()).toContainEqual(["xcrun", "simctl", "shutdown", "MINE"]);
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
