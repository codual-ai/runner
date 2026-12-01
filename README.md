# @codual/runner

Builds your iOS app and runs it on a simulator of its own: launch it and read what it prints, read its screen,
tap, swipe and type, and take screenshots. Codual's developer tools share it.

It creates and uses its own simulator, named after your tool (`Codual <name> iPhone`), and never boots, changes
or shuts down any other. One run at a time holds it; a second run fails with a plain message until the first is
done.

## Install

```sh
npm install @codual/runner
```

Needs macOS with Xcode and an iOS simulator runtime, and Node.js 22.12 or later.

## Example

```ts
import { createRunner, findApp, formatScreen } from "@codual/runner";

const runner = createRunner({ name: "MyTool" }); // its simulator is "Codual MyTool iPhone"
const app = await findApp("path/to/MyApp");
const simulator = await runner.openSimulator();
try {
  const built = await simulator.build(app);
  await simulator.boot();
  await simulator.install(built);
  const launched = simulator.launch(built.bundleId, (line) => console.log(line));
  const helper = await simulator.startHelper(built.bundleId);
  try {
    console.log(formatScreen(await helper.describeScreen()));
    await helper.tapElement("Continue");
    await simulator.screenshot("screen.png");
  } finally {
    await helper.stop();
    await launched.stop();
  }
} finally {
  await simulator.release();
}
```

`runner.openApp(folder)` does all of this in one call and shuts the simulator down on `close()`. Pass
`{ launch: { arguments, environment } }` to launch the app with arguments and environment variables. New builds
install over the app already there, so what it stored, such as a signed-in session, is kept.

Builds and the UI-test helper live in `~/Library/Caches/codual-<name>` unless you pass `cacheDir`; the lock
always lives in `~/Library/Caches/codual-runner/locks`, so it holds whatever the cache. Every tool the runner
starts stops with your process, even when it is killed; it needs Node.js to supervise them.

Xcode saves the environment of every build in its build folder, so the UI-test helper is built and run with only
the few variables Xcode needs. Your app's build scripts may need any variable, so the app is built with them all
except the ones named in `createRunner({ name, secretVariables: ["MY_TOKEN"] })`. **Any other secret in your terminal
is still saved in the cache when your app is built.** Older versions may have saved any of them: deleting the whole
cache folder while nothing is running clears them, and the next builds start fresh.

## Platforms

iOS, on the iOS Simulator, today.

## License

Apache-2.0.
