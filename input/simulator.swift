// Finds a simulator through the simulator frameworks Xcode ships but doesn't publish.
import Foundation

/// The folder of the Xcode in use, which holds the simulator frameworks.
func developerFolder() -> String {
  let process = Process()
  process.executableURL = URL(fileURLWithPath: "/usr/bin/xcode-select")
  process.arguments = ["-p"]
  let pipe = Pipe()
  process.standardOutput = pipe
  try? process.run()
  process.waitUntilExit()
  return String(data: pipe.fileHandleForReading.readDataToEndOfFile(), encoding: .utf8)!
    .trimmingCharacters(in: .whitespacesAndNewlines)
}

/// Loads CoreSimulator, which finds simulators and reads their screens.
func loadSimulatorFrameworks() {
  dlopen("/Library/Developer/PrivateFrameworks/CoreSimulator.framework/CoreSimulator", RTLD_NOW)
}

/// The simulator with this id.
func findDevice(id: String) -> NSObject? {
  guard let contextClass = NSClassFromString("SimServiceContext") as? NSObject.Type,
    let context = contextClass.perform(
      NSSelectorFromString("sharedServiceContextForDeveloperDir:error:"), with: developerFolder(), with: nil)?
      .takeUnretainedValue() as? NSObject,
    let deviceSet = context.perform(NSSelectorFromString("defaultDeviceSetWithError:"), with: nil)?
      .takeUnretainedValue() as? NSObject,
    let devices = deviceSet.value(forKey: "devices") as? [NSObject]
  else { return nil }
  return devices.first { ($0.value(forKey: "UDID") as? NSUUID)?.uuidString == id }
}

/// The screen's size in points, upright, from the simulator's kind of device.
func screenSize(of device: NSObject) -> CGSize? {
  guard let deviceType = device.value(forKey: "deviceType") as? NSObject,
    let pixels = (deviceType.value(forKey: "mainScreenSize") as? NSValue)?.sizeValue,
    let scale = (deviceType.value(forKey: "mainScreenScale") as? NSNumber)?.doubleValue, scale > 0
  else { return nil }
  return CGSize(width: pixels.width / scale, height: pixels.height / scale)
}
