# Changelog

All notable changes to `@codual/runner` are listed here, newest first. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow
[Semantic Versioning](https://semver.org/).

## 0.13.0 - 2026-12-31

### Added

- `openApp(folder, { onStep })` reports each step of opening the app as it starts: `packages`, `compile`, `install`
  and `open`. Steps that are skipped aren't reported. The `OpenStep` and `StepOptions` types are exported, and
  `Device.install` takes an optional callback for when an install starts.

## 0.12.0 - 2026-12-30

### Added

- `createRunner({ name, quietWaitMs })` sets how long the screen driver waits for the app to go quiet before and
  after each tap, swipe or typing: 2000 ms by default, from 500 to 60000. The `Owner` type has a new
  `quietWaitMs` field.
- `openApp(folder, { sourceStamp })` uses the last good build's app again when it had the same stamp and the app is
  untouched since.
- `openApp(folder, { captureLaunchScreen: false })` skips the picture taken right after launch.

### Changed

- An app the same as the one installed isn't installed again.
- Apps that pin their Swift packages share one checkout of each set of versions in the cache.
- The app and scheme found in a folder are remembered until its projects change.
- Booting no longer waits for the status bar to be fixed.

### Fixed

- A tap, swipe or typing on a screen that never goes quiet, such as one that keeps loading or moving, returns in
  about 4 seconds instead of about a minute.

## 0.11.0 - 2026-12-27

### Added

- Several devices at once: `createRunner({ name, slots: 3 })` lets a tool run up to three apps at the same time.
  Each `openApp` or `openDevice` takes the first free slot, creating its device the first time, and closing frees it
  for the next run. Slots 2 and up are named like the first plus their number, such as `Codual <name> iPhone · 2`;
  `slot` and `deviceName` on an open app or device say which one it got. Without `slots`, a runner keeps its one
  device, its names and its files as before.
- `runner.removeDevice(slot)` deletes a later slot's device and its files, for a tool that needs fewer; it refuses
  while a run holds that slot, and for slot 1. A runner has at most 16 slots.

## 0.10.2 - 2026-12-26

### Fixed

- A computer going to sleep no longer ends a run: time asleep doesn't count toward a wait's time limit, so a request,
  a tool or a screen still settling picks up again on waking instead of timing out.
- In a project with a desktop app and a phone app, Runner builds the phone app's scheme, one named after the
  project such as `MyApp-iOS`, when the scheme named like the project builds the desktop app. It says plainly when
  no scheme it checked builds an app that runs on the iOS Simulator.

## 0.10.1 - 2026-12-21

### Fixed

- Reading the screen and tapping keep working in an app that's been left open for more than 10 minutes.

## 0.10.0 - 2026-12-18

### Added

- Live input on a running app: `doubleTap`, `longPress`, `drag`, `pinch` and `rotate` on the screen, `pressKey` for
  keyboard keys such as Return, `pressHome`, and `enterText`, which types text as a person would, or pastes what a
  keyboard can't type. They're sent live, without waiting for the app, through a small input program Runner builds
  with Xcode's Swift compiler the first time it's needed, once per version. Two-finger gestures need Xcode 27 or
  later.
- The `Platform` type has a new `startInput` method, and the `DeviceInput`, `Gestures`, `KeyName`, `PressPhase`,
  `ScreenFraction` and `TouchPhase` types are exported.

## 0.9.0 - 2026-12-18

### Added

- `restart()` on a running app quits it and launches it again, without building or installing, so it starts over
  as a fresh launch. A `launch` function is called again for fresh options.
- `waitUntilSettled()` on a running app returns once the screen stops changing, such as after a tap opens a screen,
  and gives up after 5 seconds.

### Changed

- When several elements share a name, `findElement` and `tapElement` take the only one a person can tap, such as a
  button beside a heading of the same name, instead of refusing. Text inside a button or cell counts as part of it.

## 0.8.0 - 2026-12-13

### Added

- `createRunner({ name, model })` runs on a chosen iPhone model, such as `"iPhone 17 Pro"`, on a simulator of its
  own named `Codual <name> iPhone 17 Pro`. Each model keeps its own app data; models share the tool's builds and
  one run at a time. Without `model`, it's the iPhone 16 and the names it always had.
- The `Owner` type has a new optional `model` field.

## 0.7.1 - 2026-12-10

### Added

- A quick start in the README that you can copy and run.

### Changed

- The `Owner` type has a new `simulatorRecord` field: where the runner records its simulator's id.

### Fixed

- The runner reuses only the simulator it created, recorded by its id, and no longer one someone else named like
  it. The first time, a lone available simulator with its name, likely made by an earlier version, is adopted.
- When the simulator is busy as the UI-test helper starts, the helper is started again, up to 3 times, 10 seconds
  apart.
- The simulator is shut down at the end even after someone renamed it.
- A mistyped app folder says there's no folder at that path, instead of "ENOENT".
- A step no longer fails when the UI-test helper answers and then exits straight away.

## 0.7.0 - 2026-12-10

### Added

- `RunningApp.deviceId`: the device the app runs on, such as the simulator's UDID.

## 0.6.0 - 2026-12-09

### Added

- `findApp` finds the app in the folder's `ios` folder when the folder has no Xcode project or workspace, where
  cross-platform apps keep their iOS app. The app's `folder` stays the one given.
- `projectFolder` for `findApp` and `openApp`: another folder inside the app's folder to look in, such as `iosApp` or
  `ios/App`.

### Fixed

- `show()` works with Xcode 27, which has no Simulator app: it opens DeviceHub there, which shows the simulator.

## 0.5.0 - 2026-12-07

### Added

- `device.sendToBackground()` sends the app on screen to the background, as leaving it does, and the app keeps
  running. On the iOS Simulator it opens Settings over the app. Use it to let an app finish work it does when it
  goes to the background, such as sending queued requests, before you quit it.
- `sendToBackground(signal?)` on the `Device` type: a platform you implement must add it, so this is a breaking
  change for custom platforms.

## 0.4.0 - 2026-12-06

### Added

- Names that fit any platform: `runner.openDevice()`, `runner.deviceName`, `runner.findApp(folder)`,
  `device.id`, `device.startDriver(appId)`, and `appId` on the built and running app.
- The `Device`, `ScreenDriver`, `PreparedDriver`, `AppBuilder`, `Platform`, `Owner` and `OpenedDevice` types.
- `isPassword` on screen elements; password checks read it, and still accept the `secureTextField` role.

### Deprecated

- `runner.openSimulator()`, `runner.simulatorName`, `simulator.udid`, `simulator.startHelper()`, `bundleId`, the
  free `findApp(folder)` and the `Simulator` type. They still work; use the new names above.

### Changed

- Runner moved to its own repo, `codual-ai/runner`.
- The unreleased UIKit current-screen reader moved to Constellation's code linking, where it's used.

## 0.3.1 - 2026-12-05

### Added

- `simulator.launch(bundleId, onLine, { arguments, environment })` launches the app with arguments and environment
  variables, as `openApp` does; variable names are checked, and are only set for the app.
- `adviseOnXcode(tool, stderr)`: what to install or select when a tool failed because Xcode isn't there, the same
  advice the runner gives for its own tools.

### Changed

- Messages say "your mobile app", and a folder with no app says so plainly.

## 0.3.0 - 2026-12-02

### Added

- `openApp`'s `launch` may be a function, called as the app is launched.
- A tool that fails because Xcode is missing, or only its command-line tools are in use, says what to install or
  select.

### Changed

- `openApp` finds the app in the folder before claiming or creating the simulator.
- A tool that leaves a process holding its output open no longer keeps the runner waiting.
- The UI-test helper's bundle id is now `ai.codual.runner.helper`, as it serves every tool.

## 0.2.0 - 2026-12-02

### Added

- `openApp(folder, { launch: { arguments, environment } })` launches the app with arguments and environment
  variables.
- Sign-in checks shared by Codual's tools: `isPasswordField` and `hasPasswordField` find a password field by its
  element type, and `checkTyping(text, screen, { into })` says why text may not be typed (`"password-field"` or
  `"field-hop"`).

### Changed

- Installs keep the app already there, and what it stored.

### Security

- Xcode no longer saves the terminal's environment when the UI-test helper is built or run, nor the variables named
  in `createRunner({ secretVariables })` when an app is built. Other variables are still saved when an app is built.
  Older versions may have saved any of them: deleting the runner's whole cache folder while nothing is running clears
  them, and the next builds start fresh.

## 0.1.0 - 2026-11-30

### Added

- First release, published for Codual's other tools too: `createRunner({ name })` builds an iOS app and runs it on
  that tool's own simulator, with a lock so one run holds it at a time. It launches the app with its printed output
  passed on line by line, reads the screen, taps, swipes, types and takes settled screenshots through a UI-test
  helper that ships inside the package, and stops every tool it starts when its process ends, even when killed.
