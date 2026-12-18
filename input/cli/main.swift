// Runner's input program: puts fingers on a simulator's screen and presses its keys and buttons, as asked one line at
// a time on its input, and answers each line with "ok" or "error <reason>". It exits when its input ends, so it never
// outlives the program that started it.
// Usage: codual-runner-input <device id>. Prints "ready <width> <height>", the screen's size in points, once it can
// take input. The lines it takes:
//   touch down|move|up <x> <y> [<x2> <y2>]  a finger at a fraction of the screen from the top left, 0 to 1, with a
//                                           second finger at x2, y2 for a pinch or twist
//   key <USB HID usage> down|up             a key pressed or released, such as 40 for Return
//   home                                    the Home button, pressed and released
//   text <JSON string>                      text entered as a person would: typed, or pasted when it can't be typed
import Foundation

guard CommandLine.arguments.count == 2 else { fail("Usage: codual-runner-input <device id>", code: 2) }
let deviceId = CommandLine.arguments[1]
// A closed pipe, such as a clipboard copy that ended early, is a failed write rather than the end of the program.
signal(SIGPIPE, SIG_IGN)
loadSimulatorFrameworks()
guard let device = findDevice(id: deviceId) else { fail("Couldn't find simulator \(deviceId).") }
guard let channel = openInputChannel(device: device) else {
  fail("Simulator \(deviceId) takes input in no way this program knows.")
}
guard let size = screenSize(of: device) else { fail("Couldn't read the screen size of simulator \(deviceId).") }
answer("ready \(Int(size.width)) \(Int(size.height))")
while let line = readLine() {
  answer(run(line, on: channel))
}

/// Does what `line` asks; "ok", or "error" and why not.
func run(_ line: String, on channel: InputChannel) -> String {
  let words = line.split(separator: " ", maxSplits: 1).map(String.init)
  let command = words.first ?? ""
  let rest = words.count > 1 ? words[1] : ""
  switch command {
  case "touch":
    let parts = rest.split(separator: " ").map(String.init)
    let numbers = parts.dropFirst().compactMap(Double.init)
    guard let phase = parts.first.flatMap(TouchPhase.init(rawValue:)), numbers.count == parts.count - 1,
      numbers.count == 2 || numbers.count == 4, numbers.allSatisfy((0...1).contains)
    else { return "error Expected touch down|move|up <x> <y> [<x2> <y2>], each 0 to 1." }
    let second = numbers.count == 4 ? CGPoint(x: numbers[2], y: numbers[3]) : nil
    if second != nil && !channel.takesTwoFingers {
      return "error This simulator takes one finger at a time; two-finger gestures need Xcode 27 or later."
    }
    channel.touch(phase, at: CGPoint(x: numbers[0], y: numbers[1]), second: second)
  case "key":
    let parts = rest.split(separator: " ")
    guard parts.count == 2, let usage = UInt32(parts[0]), keyUsages.contains(usage), ["down", "up"].contains(parts[1])
    else { return "error Expected key <usage> down|up, with a keyboard usage from 4 to 231." }
    channel.press(.key(usage: usage), isDown: parts[1] == "down")
  case "home" where rest.isEmpty:
    channel.press(.home, isDown: true)
    channel.press(.home, isDown: false)
  case "text":
    guard let data = rest.data(using: .utf8), let text = try? JSONDecoder().decode(String.self, from: data) else {
      return "error Expected text <JSON string>."
    }
    guard enterText(text, on: channel, deviceId: deviceId) else {
      return "error Couldn't put the text on the phone's clipboard."
    }
  default:
    return "error Unknown request: \(line)"
  }
  return "ok"
}

func answer(_ text: String) {
  print(text)
  fflush(stdout)
}

func fail(_ message: String, code: Int32 = 1) -> Never {
  FileHandle.standardError.write(Data("\(message)\n".utf8))
  exit(code)
}
