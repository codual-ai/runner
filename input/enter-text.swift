// Text entered on the phone the way a person would: typed key by key when a US keyboard can type it, else put on the
// phone's clipboard and pasted with ⌘V.
import Foundation

private let commandKey = Press.key(usage: 0xE3)
private let vKey = Press.key(usage: 0x19)
private let shiftKey = Press.key(usage: 0xE1)

/// Longer text goes on the phone's clipboard instead of being typed, so typing it never holds up other input.
private let longestTypedText = 2_000

/// Enters `text` on simulator `deviceId`. Short text a keyboard can type is typed, which the phone takes like a person
/// typing; other text, such as emoji, goes on the phone's clipboard and is pasted with ⌘V, which the phone may ask
/// to allow. False when it couldn't be put on the clipboard in time.
func enterText(_ text: String, on channel: InputChannel, deviceId: String) -> Bool {
  if text.count <= longestTypedText, let strokes = keyStrokes(for: text) {
    for stroke in strokes { type(stroke, on: channel) }
    return true
  }
  guard copyToPhone(text, deviceId: deviceId) else { return false }
  pressCommandV(on: channel)
  return true
}

private func type(_ stroke: KeyStroke, on channel: InputChannel) {
  let key = Press.key(usage: stroke.usage)
  if stroke.isShifted { channel.press(shiftKey, isDown: true) }
  channel.press(key, isDown: true)
  channel.press(key, isDown: false)
  if stroke.isShifted { channel.press(shiftKey, isDown: false) }
}

/// ⌘V, with a moment between each step: pressed all at once, the phone misses the shortcut.
private func pressCommandV(on channel: InputChannel) {
  for (press, isDown) in [(commandKey, true), (vKey, true), (vKey, false), (commandKey, false)] {
    channel.press(press, isDown: isDown)
    Thread.sleep(forTimeInterval: 0.1)
  }
}

/// Copying to the phone's clipboard takes moments; one that takes longer is stopped, so input goes on.
private let copyDeadline: TimeInterval = 5

/// Puts `text` on the simulator's clipboard, the way `simctl pbcopy` does; false when it couldn't in time.
private func copyToPhone(_ text: String, deviceId: String) -> Bool {
  let process = Process()
  process.executableURL = URL(fileURLWithPath: "/usr/bin/xcrun")
  process.arguments = ["simctl", "pbcopy", deviceId]
  let input = Pipe()
  process.standardInput = input
  // Not this program's own output, which a copy left running would otherwise hold open.
  process.standardOutput = FileHandle.nullDevice
  process.standardError = FileHandle.nullDevice
  let finished = DispatchSemaphore(value: 0)
  process.terminationHandler = { _ in finished.signal() }
  guard (try? process.run()) != nil else { return false }
  // Written from elsewhere, so a copy that stops reading can't hold this up past the deadline.
  // A copy that ends early closes the pipe; the write then fails quietly rather than stopping input.
  DispatchQueue.global().async {
    try? input.fileHandleForWriting.write(contentsOf: Data(text.utf8))
    try? input.fileHandleForWriting.close()
  }
  guard finished.wait(timeout: .now() + copyDeadline) == .success else {
    process.terminate()
    // One that ignores being asked to stop is killed.
    if finished.wait(timeout: .now() + 1) != .success { kill(process.processIdentifier, SIGKILL) }
    return false
  }
  return process.terminationStatus == 0
}
