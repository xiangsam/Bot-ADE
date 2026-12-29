// What the activity holds: nothing fixed, and how the flock stands (FlockState.swift). Built into both the app
// (which starts and updates it) and the extension (which draws it).
import ActivityKit

@available(iOS 16.2, *)
struct FlockAttributes: ActivityAttributes {
  typealias ContentState = FlockState
}
