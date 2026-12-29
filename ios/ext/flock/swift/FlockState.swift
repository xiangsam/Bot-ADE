// What the card knows. Apart from what draws it and from ActivityKit: the app's bridge, the extension and
// scripts/cards.sh all hold the same.
import Foundation

/// How the flock stands, as a Mac last said it.
struct FlockState: Codable, Hashable {
  struct Row: Codable, Hashable {
    var title: String
    var place: String?
    /// What it asks for, in a few words; nil: it works.
    var ask: String?
    var since: Date?
    /// What a press on it opens (the app's own link).
    var link: String?
  }
  /// When it was so.
  var at: Date
  /// How many wait for the user, and how many work.
  var needs: Int
  var working: Int
  /// The ones to name: who asks first, then who has worked the longest.
  var rows: [Row]
  /// What a press beside them opens.
  var link: String?
}

// A card put up by an older version of the app has no rows: it is read all the same, or it could never be
// brought up to date or taken down.
extension FlockState {
  init(from decoder: Decoder) throws {
    let c = try decoder.container(keyedBy: CodingKeys.self)
    self.init(at: try c.decode(Date.self, forKey: .at), needs: try c.decode(Int.self, forKey: .needs), working: try c.decode(Int.self, forKey: .working), rows: try c.decodeIfPresent([Row].self, forKey: .rows) ?? [], link: try c.decodeIfPresent(String.self, forKey: .link))
  }
}
