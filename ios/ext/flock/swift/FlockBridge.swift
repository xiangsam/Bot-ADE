// The app's side: the one activity for all agents, started, updated and ended. Called from Rust (src/lib.rs)
// with plain C types; the state comes as JSON.
import ActivityKit
import Foundation

/// How long the card is taken at its word (minutes), unless the state says. Later it says how old it is.
private var freshMinutes = 30.0

private struct Wire: Decodable {
  struct Row: Decodable {
    var title: String
    var place: String?
    var ask: String?
    var failed: Bool?
    var wait: String?
    var since: Double?
    var link: String?
  }
  var at: Double
  var needs: Int
  var working: Int
  var rows: [Row]
  var link: String?
  var ended: Double?
  var fresh: Double?
}

@available(iOS 16.2, *)
private func state(_ json: String) -> FlockAttributes.ContentState? {
  guard let data = json.data(using: .utf8), let w = try? JSONDecoder().decode(Wire.self, from: data) else { return nil }
  freshMinutes = w.fresh ?? 30
  let date = { (ms: Double) in Date(timeIntervalSince1970: ms / 1000) }
  let rows = w.rows.map { FlockState.Row(title: $0.title, place: $0.place, ask: $0.ask, failed: $0.failed, wait: $0.wait, since: $0.since.map(date), link: $0.link) }
  return .init(at: date(w.at), needs: w.needs, working: w.working, rows: rows, link: w.link, ended: w.ended.map(date))
}

@available(iOS 16.2, *)
private func content(_ s: FlockAttributes.ContentState) -> ActivityContent<FlockAttributes.ContentState> {
  // (Who asks comes before other apps' cards.)
  ActivityContent(state: s, staleDate: s.at.addingTimeInterval(freshMinutes * 60), relevanceScore: s.needs > 0 ? 100 : 50)
}

@available(iOS 16.2, *)
private func shown() -> [Activity<FlockAttributes>] {
  Activity<FlockAttributes>.activities.filter { $0.activityState == .active || $0.activityState == .stale }
}

/// Runs `work` and waits for it: the app may be asleep again right after it was woken by a push.
private func finish(_ work: @escaping @Sendable () async -> Void) {
  let done = DispatchSemaphore(value: 0)
  Task.detached {
    await work()
    done.signal()
  }
  _ = done.wait(timeout: .now() + 5)
}

/// 0: this iOS has none; 1: turned off by the user; 2: they can show.
@_cdecl("flock_available")
public func flockAvailable() -> Int32 {
  guard #available(iOS 16.2, *) else { return 0 }
  return ActivityAuthorizationInfo().areActivitiesEnabled ? 2 : 1
}

/// Whether the card is up.
@_cdecl("flock_showing")
public func flockShowing() -> Bool {
  guard #available(iOS 16.2, *) else { return false }
  return !shown().isEmpty
}

/// Brings the card up to date, or starts it when `start` (iOS allows that only with the app in front).
/// Whether it is up afterwards.
@_cdecl("flock_show")
public func flockShow(_ json: UnsafePointer<CChar>, _ start: Bool) -> Bool {
  guard #available(iOS 16.2, *), let s = state(String(cString: json)) else { return false }
  let up = shown()
  if let first = up.first {
    finish {
      // Never back to an older state: pushes may come out of order.
      if first.content.state.at <= s.at { await first.update(content(s)) }
      for extra in up.dropFirst() { await extra.end(nil, dismissalPolicy: .immediate) }
    }
    return true
  }
  guard start, ActivityAuthorizationInfo().areActivitiesEnabled else { return false }
  // (One iOS has ended may still stand on the lock screen: the new one takes its place.)
  let ended = Activity<FlockAttributes>.activities.filter { $0.activityState == .ended }
  if !ended.isEmpty { finish { for a in ended { await a.end(nil, dismissalPolicy: .immediate) } } }
  return (try? Activity.request(attributes: FlockAttributes(), content: content(s))) != nil
}

/// Ends it: with a last state it stays on the lock screen for a while, else it goes at once.
@_cdecl("flock_end")
public func flockEnd(_ json: UnsafePointer<CChar>?) {
  guard #available(iOS 16.2, *) else { return }
  let last = json.flatMap { state(String(cString: $0)) }
  let up = shown()
  finish {
    for a in up {
      if let last { await a.end(ActivityContent(state: last, staleDate: nil), dismissalPolicy: .after(Date().addingTimeInterval(15 * 60))) } else { await a.end(nil, dismissalPolicy: .immediate) }
    }
  }
}

/// The app's bundle id as it was signed (nsh.json's may be a stand-in); the caller frees it.
@_cdecl("flock_app_id")
public func flockAppId() -> UnsafeMutablePointer<CChar>? { strdup(Bundle.main.bundleIdentifier ?? "") }

/// Signed for development: its push token is for Apple's sandbox.
@_cdecl("flock_sandbox")
public func flockSandbox() -> Bool {
  guard let url = Bundle.main.url(forResource: "embedded", withExtension: "mobileprovision"), let data = try? Data(contentsOf: url) else { return false }
  let text = String(decoding: data, as: UTF8.self)
  guard let key = text.range(of: "<key>aps-environment</key>") else { return false }
  return text[key.upperBound...].prefix(80).contains("development")
}
