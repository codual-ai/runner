// Touches and key presses on the simulator, sent the way a person at the simulator sends them: no waiting for the app
// to settle, a drag is a moving finger, and each key is pressed and released as it happens. Simulators from Xcode 27
// on take them through an input service inside the simulator; earlier ones through the simulator's older input
// channel.
import AppKit
import Foundation
import XPC

/// A finger starting, moving and ending.
enum TouchPhase: String {
  case down, move, up
}

/// Something pressed on the phone: a key of a keyboard, by its USB HID usage, or the Home button.
enum Press {
  case key(usage: UInt32)
  case home
}

/// A way into the simulator that puts a finger on its screen and presses its keys and buttons.
protocol InputChannel {
  /// Whether it takes a second finger, for a pinch or twist.
  var takesTwoFingers: Bool { get }
  /// Puts the finger down, moves it or lifts it at `ratio` of the screen, 0 to 1 from the top left, with a second
  /// finger at `second` for a pinch or twist.
  func touch(_ phase: TouchPhase, at ratio: CGPoint, second: CGPoint?)
  /// Presses or releases a key or button.
  func press(_ press: Press, isDown: Bool)
}

/// The keyboard's usages from a and A to the right ⌘ key; below are error codes.
let keyUsages: ClosedRange<UInt32> = 0x04...0xE7

/// Input through the simulator's input service when it runs one, else through its older input channel; nil when it
/// has neither.
func openInputChannel(device: NSObject) -> InputChannel? {
  InputService(device: device) ?? OlderInputChannel(device: device)
}

/// The input service that simulators from Xcode 27 on run inside them. Touches, keys and buttons all go to it, each
/// as its own kind of message.
private final class InputService: InputChannel {
  private static let serviceName = "com.apple.coredevice.feature.remote.hid.digitizer"
  /// The Home button's usage, on the consumer controls page: Menu.
  private static let homeUsage: (page: UInt64, code: UInt64) = (0x0C, 0x40)

  private let connection: xpc_connection_t
  let takesTwoFingers = true

  init?(device: NSObject) {
    guard let connection = connectToService(InputService.serviceName, on: device) else { return nil }
    self.connection = connection
    xpc_connection_set_event_handler(connection) { event in
      guard xpc_get_type(event) == XPC_TYPE_ERROR else { return }
      // Ended rather than going on with input that reaches nothing, so whoever started it can start it again.
      FileHandle.standardError.write(Data("The input service connection ended.\n".utf8))
      exit(1)
    }
    xpc_connection_resume(connection)
  }

  /// {pointOne: {x, y}, pointTwo: {x, y} for a second finger, eventType, edge, target}; the event types are 0 down,
  /// 1 move, 2 up.
  func touch(_ phase: TouchPhase, at ratio: CGPoint, second: CGPoint?) {
    let payload = xpc_dictionary_create_empty()
    xpc_dictionary_set_value(payload, "pointOne", InputService.point(ratio))
    if let second { xpc_dictionary_set_value(payload, "pointTwo", InputService.point(second)) }
    xpc_dictionary_set_uint64(payload, "eventType", InputService.eventType(phase))
    xpc_dictionary_set_uint64(payload, "edge", 0)
    xpc_dictionary_set_uint64(payload, "target", 0)
    send("IndigoDigitizerEvent", payload)
  }

  /// A key is {usageCode, state}; a button {usagePage, usageCode, state}. The states are 1 down and 2 up.
  func press(_ press: Press, isDown: Bool) {
    let payload = xpc_dictionary_create_empty()
    xpc_dictionary_set_uint64(payload, "state", isDown ? 1 : 2)
    switch press {
    case .key(let usage):
      xpc_dictionary_set_uint64(payload, "usageCode", UInt64(usage))
      send("IndigoKeyboardButtonEvent", payload)
    case .home:
      xpc_dictionary_set_uint64(payload, "usagePage", InputService.homeUsage.page)
      xpc_dictionary_set_uint64(payload, "usageCode", InputService.homeUsage.code)
      send("IndigoButtonEvent", payload)
    }
  }

  /// {messageType, isBarrier, featureIdentifier, payload}
  private func send(_ messageType: String, _ payload: xpc_object_t) {
    let message = xpc_dictionary_create_empty()
    xpc_dictionary_set_string(message, "messageType", messageType)
    xpc_dictionary_set_bool(message, "isBarrier", false)
    xpc_dictionary_set_string(message, "featureIdentifier", InputService.serviceName)
    xpc_dictionary_set_value(message, "payload", payload)
    xpc_connection_send_message(connection, message)
  }

  private static func point(_ ratio: CGPoint) -> xpc_object_t {
    let point = xpc_dictionary_create_empty()
    xpc_dictionary_set_double(point, "x", ratio.x)
    xpc_dictionary_set_double(point, "y", ratio.y)
    return point
  }

  private static func eventType(_ phase: TouchPhase) -> UInt64 {
    switch phase {
    case .down: 0
    case .move: 1
    case .up: 2
    }
  }
}

/// A connection to a service running inside the simulator: the simulator hands out the service's port, and three
/// system functions made for simulators turn it into a connection.
private func connectToService(_ name: String, on device: NSObject) -> xpc_connection_t? {
  typealias Lookup = @convention(c) (AnyObject, Selector, NSString, OpaquePointer?) -> mach_port_t
  typealias EndpointFromPort = @convention(c) (mach_port_t, UInt64, UInt64) -> Unmanaged<AnyObject>?
  typealias ConnectionFromEndpoint = @convention(c) (xpc_object_t) -> Unmanaged<AnyObject>?
  typealias AllowSimulatorToHost = @convention(c) (xpc_connection_t) -> Void

  let lookupSelector = NSSelectorFromString("lookup:error:")
  guard device.responds(to: lookupSelector), let handle = dlopen(nil, RTLD_NOW),
    let endpointFromPort = systemFunction(handle, "xpc_endpoint_create_mach_port_4sim", as: EndpointFromPort.self),
    let connectionFromEndpoint = systemFunction(
      handle, "xpc_connection_create_from_endpoint", as: ConnectionFromEndpoint.self),
    let allowSimulatorToHost = systemFunction(
      handle, "xpc_connection_enable_sim2host_4sim", as: AllowSimulatorToHost.self)
  else { return nil }
  let lookup = unsafeBitCast(device.method(for: lookupSelector), to: Lookup.self)
  // No error slot: a missing service is only a port of zero.
  let port = lookup(device, lookupSelector, name as NSString, nil)
  guard port != MACH_PORT_NULL,
    let endpoint = endpointFromPort(port, 0, 0)?.takeRetainedValue() as? xpc_object_t,
    let connection = connectionFromEndpoint(endpoint)?.takeRetainedValue() as? xpc_connection_t
  else { return nil }
  allowSimulatorToHost(connection)
  return connection
}

private func systemFunction<T>(_ handle: UnsafeMutableRawPointer, _ name: String, as type: T.Type) -> T? {
  dlsym(handle, name).map { unsafeBitCast($0, to: type) }
}
