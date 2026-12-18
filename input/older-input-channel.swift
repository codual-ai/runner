// The simulator's older input channel, which input went through before Xcode 27. Simulators from earlier Xcodes have
// no input service, but take touches here, live, as mouse presses turned into touches, and keys and buttons as
// presses and releases. Once Xcode 27 is installed, simulators ignore keys and buttons sent here.
import AppKit
import Foundation

final class OlderInputChannel: InputChannel {
  /// The channel's target for the touch screen.
  private static let touchScreen: UInt32 = 0x32
  /// The channel's target for hardware buttons, and its number for the Home button.
  private static let hardwareButtons: UInt32 = 0x33
  private static let homeButton: UInt32 = 0x0
  /// The channel's numbers for pressing and releasing.
  private static let down: UInt32 = 1
  private static let up: UInt32 = 2

  /// `initWithDevice:error:`, which takes over the allocation it's sent to and returns an object the caller owns.
  private typealias MakeClient = @convention(c) (
    AnyObject, Selector, AnyObject, OpaquePointer?
  ) -> Unmanaged<AnyObject>?
  private typealias MakeMessage = @convention(c) (
    UnsafePointer<CGPoint>, UnsafePointer<CGPoint>?, UInt32, UInt, CGSize, UInt32
  ) -> UnsafeMutableRawPointer?
  private typealias MakeKeyMessage = @convention(c) (UInt32, UInt32) -> UnsafeMutableRawPointer?
  private typealias MakeButtonMessage = @convention(c) (UInt32, UInt32, UInt32) -> UnsafeMutableRawPointer?
  private typealias Send = @convention(c) (
    AnyObject, Selector, UnsafeMutableRawPointer, Bool, DispatchQueue?, (@convention(block) (NSError?) -> Void)?
  ) -> Void

  private static let sendSelector = NSSelectorFromString("sendWithMessage:freeWhenDone:completionQueue:completion:")

  let takesTwoFingers = false
  private let client: NSObject
  private let makeMessage: MakeMessage
  private let makeKeyMessage: MakeKeyMessage
  private let makeButtonMessage: MakeButtonMessage
  private let send: Send

  init?(device: NSObject) {
    let makeSelector = NSSelectorFromString("initWithDevice:error:")
    // Each method is checked before it's called, so a SimulatorKit without it makes this channel unavailable rather
    // than crashing.
    guard let kit = loadSimulatorKit(),
      let makeMessage = dlsym(kit, "IndigoHIDMessageForMouseNSEvent"),
      let makeKeyMessage = dlsym(kit, "IndigoHIDMessageForKeyboardArbitrary"),
      let makeButtonMessage = dlsym(kit, "IndigoHIDMessageForButton"),
      let clientClass = NSClassFromString("SimulatorKit.SimDeviceLegacyHIDClient") as? NSObject.Type,
      clientClass.instancesRespond(to: makeSelector),
      clientClass.instancesRespond(to: OlderInputChannel.sendSelector),
      // Unretained: the initializer takes over this allocation.
      let blank = clientClass.perform(NSSelectorFromString("alloc"))?.takeUnretainedValue(),
      let made = unsafeBitCast(clientClass.instanceMethod(for: makeSelector), to: MakeClient.self)(
        blank, makeSelector, device, nil),
      let client = made.takeRetainedValue() as? NSObject
    else { return nil }
    let send = client.method(for: OlderInputChannel.sendSelector)
    self.client = client
    self.makeMessage = unsafeBitCast(makeMessage, to: MakeMessage.self)
    self.makeKeyMessage = unsafeBitCast(makeKeyMessage, to: MakeKeyMessage.self)
    self.makeButtonMessage = unsafeBitCast(makeButtonMessage, to: MakeButtonMessage.self)
    self.send = unsafeBitCast(send, to: Send.self)
  }

  /// Takes only the first finger; `takesTwoFingers` says so, and simulators that take two use the input service.
  func touch(_ phase: TouchPhase, at ratio: CGPoint, second: CGPoint?) {
    var point = ratio
    // A size of 1 by 1 makes the point a share of the screen, which is what `ratio` already is.
    deliver(
      makeMessage(
        &point, nil, OlderInputChannel.touchScreen, OlderInputChannel.eventType(phase).rawValue,
        CGSize(width: 1, height: 1), 0))
  }

  func press(_ press: Press, isDown: Bool) {
    let state = isDown ? OlderInputChannel.down : OlderInputChannel.up
    switch press {
    case .key(let usage):
      deliver(makeKeyMessage(usage, state))
    case .home:
      deliver(makeButtonMessage(OlderInputChannel.homeButton, state, OlderInputChannel.hardwareButtons))
    }
  }

  /// Sends a message the channel made; the client frees it once sent.
  private func deliver(_ message: UnsafeMutableRawPointer?) {
    guard let message else { return }
    send(client, OlderInputChannel.sendSelector, message, true, nil, nil)
  }

  private static func eventType(_ phase: TouchPhase) -> NSEvent.EventType {
    switch phase {
    case .down: .leftMouseDown
    case .move: .leftMouseDragged
    case .up: .leftMouseUp
    }
  }
}

/// Loads SimulatorKit from the Xcode in use; Xcode keeps it in one of two places, depending on its version.
private func loadSimulatorKit() -> UnsafeMutableRawPointer? {
  let developer = developerFolder()
  let places = [
    "\(developer)/../SharedFrameworks/SimulatorKit.framework/SimulatorKit",
    "\(developer)/Library/PrivateFrameworks/SimulatorKit.framework/SimulatorKit",
  ]
  return places.lazy.compactMap { dlopen($0, RTLD_NOW) }.first
}
