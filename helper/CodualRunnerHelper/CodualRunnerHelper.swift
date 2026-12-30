import XCTest

private struct Request: Decodable {
  let id: Int
  let command: String
  let x: Double?
  let y: Double?
  let toX: Double?
  let toY: Double?
  let text: String?
}

private struct Element: Encodable {
  let type: UInt
  let label: String
  let identifier: String
  let value: String?
  let frame: [Double]
  let children: [Element]

  init(_ snapshot: XCUIElementSnapshot) {
    type = snapshot.elementType.rawValue
    label = snapshot.label
    identifier = snapshot.identifier
    value = (snapshot.value as? String) ?? (snapshot.value as? NSNumber)?.stringValue
    let edges = [snapshot.frame.minX, snapshot.frame.minY, snapshot.frame.width, snapshot.frame.height]
    // An empty frame has infinite edges, which JSON can't hold.
    frame = edges.map { $0.isFinite ? Double($0) : 0 }
    children = snapshot.children.map(Element.init)
  }
}

private struct Response: Encodable {
  let id: Int
  let error: String?
  let screen: Element?
}

private func isRunning(_ pid: pid_t) -> Bool {
  kill(pid, 0) == 0 || errno == EPERM
}

/// Limits how long XCTest waits for the app to go quiet before and after each tap, swipe or typing, which otherwise
/// runs to about a minute on a screen that never goes quiet, such as a live feed. XCTest has no public setting for
/// this, so its own private setter is looked up by name; if a later Xcode drops it, the wait stays as XCTest has it.
private func limitQuietWait(toMilliseconds milliseconds: Int) {
  typealias SetTimeout = @convention(c) (Double) -> Void
  // RTLD_DEFAULT, which Swift doesn't import: search every image already loaded.
  guard let setter = dlsym(UnsafeMutableRawPointer(bitPattern: -2), "_XCTSetApplicationStateTimeout") else {
    NSLog("CodualRunnerHelper: XCTest has no quiet-wait setting here, so its own wait is kept.")
    return
  }
  unsafeBitCast(setter, to: SetTimeout.self)(Double(milliseconds) / 1000)
}

/// Serves the runner's requests against the app under exploration until it asks to stop or the process that started it
/// is gone. Between requests it waits for as long as it takes: a tool can leave its app open for hours.
final class CodualRunnerHelper: XCTestCase {
  func testServe() throws {
    let environment = ProcessInfo.processInfo.environment
    let folder = URL(fileURLWithPath: try XCTUnwrap(environment["CODUAL_RUNNER_HELPER_DIR"]))
    let app = XCUIApplication(bundleIdentifier: try XCTUnwrap(environment["CODUAL_RUNNER_BUNDLE_ID"]))
    let parent = try XCTUnwrap(pid_t(environment["CODUAL_RUNNER_PARENT_PID"] ?? ""))
    limitQuietWait(toMilliseconds: try XCTUnwrap(Int(environment["CODUAL_RUNNER_QUIET_WAIT_MS"] ?? "")))
    var lastId = -1
    while isRunning(parent) {
      guard
        let data = try? Data(contentsOf: folder.appendingPathComponent("request.json")),
        let request = try? JSONDecoder().decode(Request.self, from: data),
        request.id != lastId
      else {
        Thread.sleep(forTimeInterval: 0.05)
        continue
      }
      lastId = request.id
      if request.command == "stop" { return }
      let response = answer(request, app)
      let scratch = folder.appendingPathComponent("response.tmp")
      try JSONEncoder().encode(response).write(to: scratch)
      rename(scratch.path, folder.appendingPathComponent("response.json").path)
    }
  }

  private func answer(_ request: Request, _ app: XCUIApplication) -> Response {
    let done = Response(id: request.id, error: nil, screen: nil)
    switch request.command {
    case "describe":
      do {
        return Response(id: request.id, error: nil, screen: Element(try app.snapshot()))
      } catch {
        return Response(id: request.id, error: error.localizedDescription, screen: nil)
      }
    case "tap":
      guard let x = request.x, let y = request.y else { break }
      point(app, x, y).tap()
      return done
    case "swipe":
      guard let x = request.x, let y = request.y, let toX = request.toX, let toY = request.toY else { break }
      point(app, x, y).press(forDuration: 0.05, thenDragTo: point(app, toX, toY))
      return done
    case "type":
      guard let text = request.text else { break }
      // Typing with nothing focused fails the test, which would end the helper.
      let focused = app.descendants(matching: .any).matching(NSPredicate(format: "hasKeyboardFocus == true"))
      if focused.count == 0 { return Response(id: request.id, error: "Nothing has keyboard focus.", screen: nil) }
      app.typeText(text)
      return done
    default:
      break
    }
    return Response(id: request.id, error: "Unknown request \(request.command).", screen: nil)
  }

  private func point(_ app: XCUIApplication, _ x: Double, _ y: Double) -> XCUICoordinate {
    app.coordinate(withNormalizedOffset: .zero).withOffset(CGVector(dx: x, dy: y))
  }
}
