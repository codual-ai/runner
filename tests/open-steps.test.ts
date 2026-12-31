import { describe, expect, it } from "vitest";
import type { OpenStep } from "../src/open-steps.js";
import { runnerOn } from "../src/runner.js";
import { type OpenOptions, openApp } from "../src/running-app.js";
import { fakePlatform } from "./helpers/fake-platform.js";
import { testOwner } from "./helpers/fake-tools.js";

/** The fake platform, doing each step it's told to do rather than skip, and recording each call it gets. */
function platformDoing(done: readonly OpenStep[]) {
  const fake = fakePlatform();
  const { platform, calls } = fake;
  const does = (step: OpenStep) => done.includes(step);
  const doing: typeof platform = {
    ...platform,
    builder: (owner) => ({
      find: async (folder, signal, options) => {
        if (does("packages")) options?.onStep?.("packages");
        return platform.builder(owner).find(folder, signal, options);
      },
      build: async (app, signal, options) => {
        if (does("compile")) options?.onStep?.("compile");
        return platform.builder(owner).build(app, signal, options);
      },
    }),
    ownDevice: async (...args) => {
      const device = await platform.ownDevice(...args);
      return {
        ...device,
        install: async (app, signal, onInstalling) => {
          if (does("install")) onInstalling?.();
          await device.install(app, signal);
        },
      };
    },
  };
  return { platform: doing, calls };
}

describe("the steps of opening an app", () => {
  it("are each reported as they start, in order", async () => {
    const { platform, calls } = platformDoing(["packages", "compile", "install"]);
    const running = await openApp([await testOwner()], platform, "/habits", {
      onStep: (step) => calls.push(`step: ${step}`),
    });
    await running.close();
    const steps = calls.filter(
      (call) => call.startsWith("step: ") || ["build", "install", "launch"].includes(call),
    );
    expect(steps).toEqual([
      "step: packages",
      "step: compile",
      "build",
      "step: install",
      "install",
      "step: open",
      "launch",
    ]);
  });

  it("leave out the steps that are skipped, always reporting the opening", async () => {
    const { platform } = platformDoing([]);
    const steps: OpenStep[] = [];
    const running = await openApp([await testOwner()], platform, "/habits", {
      onStep: (step) => steps.push(step),
    });
    await running.close();
    expect(steps).toEqual(["open"]);
  });

  it("aren't reported again on a restart, which only launches", async () => {
    const { platform } = platformDoing(["packages", "compile", "install"]);
    const steps: OpenStep[] = [];
    const running = await openApp([await testOwner()], platform, "/habits", {
      onStep: (step) => steps.push(step),
    });
    await running.restart();
    await running.close();
    expect(steps).toEqual(["packages", "compile", "install", "open"]);
  });

  it("open the app even when the callback throws or rejects", async () => {
    const throwing = () => {
      throw new Error("The caller's bug");
    };
    const rejecting = () => Promise.reject(new Error("The caller's bug"));
    for (const onStep of [throwing, rejecting]) {
      const { platform, calls } = platformDoing(["packages", "compile", "install"]);
      const running = await openApp([await testOwner()], platform, "/habits", { onStep });
      await running.close();
      expect(calls).toContain("launch");
    }
  });

  it("aren't reported by finding an app on its own, even when given options meant for opening it", async () => {
    const { platform } = platformDoing(["packages"]);
    const steps: OpenStep[] = [];
    const options: OpenOptions = { projectFolder: "iosApp", onStep: (step) => steps.push(step) };
    await runnerOn(platform, { name: "Test" }).findApp("/habits", undefined, options);
    expect(steps).toEqual([]);
  });
});
