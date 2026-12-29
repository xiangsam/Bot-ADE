// What the lock screen's card knows: how the flock stands, as the Mac last said it. Built into both the app
// (which starts and updates it) and the extension (which draws it).
import ActivityKit
import Foundation

@available(iOS 16.2, *)
struct FlockAttributes: ActivityAttributes {
  struct ContentState: Codable, Hashable {
    /// When it was so.
    var at: Date
    /// How many wait for the user, and how many work.
    var needs: Int
    var working: Int
    /// The one to name: who asks, else who has worked the longest.
    var title: String?
    var place: String?
    /// What it asks for, in a few words.
    var ask: String?
    var since: Date?
    /// What a press opens (the app's own link).
    var link: String?
  }
}
