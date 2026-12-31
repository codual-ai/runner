# @codual/runner

Builds your mobile app and runs it on a simulator of its own: launch it and read what it prints, read its screen,
tap, swipe and type, and take screenshots. It powers Codual Replay, Codual Constellation and other Codual tools.

It creates and uses its own simulator, named after your tool (`Codual <name> iPhone`), and never boots, changes
or shuts down any other. One run at a time holds it; a second run fails with a plain message until the first is
done.

It runs on an iPhone 16 unless you choose another model: `createRunner({ name, model: "iPhone 17 Pro" })` uses a
simulator of its own named `Codual <name> iPhone 17 Pro`. Each model keeps its own app data; they share your
tool's builds, and one run at a time unless you give it slots.

To run several apps at once, such as one per open session, pass how many devices it may use: `createRunner({ name,
slots: 3 })`. Each `openApp` or `openDevice` takes the first free slot, like a parking spot: slot 1 is the device
above, and slots 2 and up get their own, such as `Codual <name> iPhone · 2`, made the first time they're needed. Closing
a run frees its slot and keeps the device for the next run; `app.slot` and `app.deviceName` say which one it got.
`runner.removeDevice(3)` deletes slot 3's device when you need fewer (slots 2 and up; slot 1 is kept); it refuses while
a run holds it. Slots share your tool's builds, so give each run at once its own copy of the project, such as a git
worktree: two builds of one folder at once would get in each other's way.

## Install

```sh
npm install @codual/runner
```

Needs macOS with Xcode and an iOS simulator runtime, and Node.js 22.12 or later.

## Quick start

Install it in an empty folder as above, and save this there as `try.mjs`:

```js
import { createRunner, formatScreen } from "@codual/runner";

const runner = createRunner({ name: "Try" });
const app = await runner.openApp(process.argv[2] ?? ".");
try {
  console.log(formatScreen(await app.describeScreen()));
  await app.screenshot("screen.png");
} finally {
  await app.close();
}
```

Then run it with your app's folder:

```sh
node try.mjs path/to/MyApp
```

It builds your app, opens it on a simulator named `Codual Try iPhone`, prints what's on the screen, saves
`screen.png` and shuts the simulator down. The first run takes a few minutes; later builds are faster.

## Example

```ts
import { createRunner, formatScreen } from "@codual/runner";

const runner = createRunner({ name: "MyTool" }); // runner.deviceName is "Codual MyTool iPhone"
const app = await runner.findApp("path/to/MyApp");
const device = await runner.openDevice();
try {
  const built = await device.build(app);
  await device.boot();
  await device.install(built);
  const launched = device.launch(built.appId, (line) => console.log(line));
  const driver = await device.startDriver(built.appId);
  try {
    console.log(formatScreen(await driver.describeScreen()));
    await driver.tapElement("Continue");
    await device.screenshot("screen.png");
  } finally {
    await driver.stop();
    await launched.stop();
  }
} finally {
  await device.release();
}
```

The names from 0.3 (`openSimulator`, `simulatorName`, `startHelper`, `udid`, `bundleId` and the free `findApp`)
still work, and are deprecated.

`runner.openApp(folder)` does all of this in one call and shuts the simulator down on `close()`. Pass
`{ launch: { arguments, environment } }` to launch the app with arguments and environment variables, or a function
that makes them as the app is launched (for a value that must be fresh, such as a short-lived token). A folder with
no Xcode project of its own is looked in at its `ios` folder; pass `{ projectFolder: "iosApp" }` (to `openApp`, or
as `findApp`'s third argument) to look in another. New builds
install over the app already there, so what it stored, such as a signed-in session, is kept; an app the same as
the one installed isn't installed again.

Pass `{ sourceStamp }` to `openApp` to skip a build: a fingerprint of everything the build reads that you may change,
such as your code and build variables. When the last good build had the same one and its app is untouched, that app
is used as it is. Pass `{ captureLaunchScreen: false }` to skip the picture taken right after launch. Apps that pin
their Swift packages share one checkout of each set of versions in the cache.
Pass `{ onStep }` to hear each step as it starts, to show progress: `"packages"`, `"compile"`, `"install"`, then
`"open"`. A step that isn't needed, such as a build skipped for the same `sourceStamp`, isn't reported, so a run
that opens the app reports from one to four steps. What the callback throws, or its promise rejects with, is ignored.
`device.launch(appId, onLine, { arguments, environment })` takes the same options; the variables are set for
the app only.

`device.sendToBackground()` sends the app on screen to the background, as leaving it does; it keeps running, so
work it does on the way out, such as sending queued requests, can finish before you `terminate` it. On the iOS
Simulator it opens Settings over the app.

Before and after each `tap`, `tapElement`, `swipe` or `typeText`, the screen driver waits up to 2 seconds for the
app to go quiet; on a screen that keeps moving or loading, that's about 4 seconds per action. `createRunner({ name,
quietWaitMs })` sets the wait in milliseconds, from 500 to 60000. With an Xcode that doesn't allow setting
it, the wait stays at Xcode's own, which can be about a minute on such a screen.

Builds and the UI-test helper live in `~/Library/Caches/codual-<name>` unless you pass `cacheDir`; the lock
always lives in `~/Library/Caches/codual-runner/locks`, so it holds whatever the cache. Every tool the runner
starts stops with your process, even when it is killed; it needs Node.js to supervise them.

Xcode saves the environment of every build in its build folder, so the UI-test helper is built and run with only
the few variables Xcode needs. Your app's build scripts may need any variable, so the app is built with them all
except the ones named in `createRunner({ name, secretVariables: ["MY_TOKEN"] })`. **Any other secret in your terminal
is still saved in the cache when your app is built.** Older versions may have saved any of them: deleting the whole
cache folder while nothing is running clears them, and the next builds start fresh.

## Sign-in

Never type into a password field. Use these checks to pause and let the user sign in on the simulator:

- `hasPasswordField(screen)`: is this a sign-in screen?
- `checkTyping(text, screen)`: is this text safe to type here?

```ts
import { checkTyping, hasPasswordField } from "@codual/runner";

const screen = await driver.describeScreen();
if (hasPasswordField(screen)) {
  // ask the user to sign in on the simulator
}
const refusal = checkTyping("hello", screen); // "password-field", "field-hop" or undefined
```

A password field is known by the `isPassword` flag the screen reader sets (`isPasswordField`), whatever its label
says. `checkTyping` refuses
text after a return or tab, since it could reach the next field (`"field-hop"`), and any typing on a screen with a
password field (`"password-field"`). Pass `{ into: field }`, one of this
screen's own elements, to allow a plain text field beside a password field, with no return or tab at all; a
password field, or a field that isn't on this screen, is refused. Read the screen just before typing. If you only
know the element that was tapped earlier, check `isPasswordField(target)` yourself first.

## Platforms

iOS, on the iOS Simulator, today.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md); report security problems as [SECURITY.md](SECURITY.md) says.

## License

Apache-2.0. See [LICENSE](LICENSE) and [NOTICE](NOTICE).
