import Foundation

/// C4 (7/12-2026, Browser MCP's fund): `computer_find app=Google Chrome contains="1.3"` brugte sine 10 s i et ANDET
/// Chrome-vindue (et claude.ai-artefakt) og naaede aldrig konsollens vindue (`stopped_early`). Med `window` gaar
/// soegningen kun ned i de vinduer, hvis titel indeholder teksten - samme titel som `computer_windows` viser
/// (kAXTitleAttribute), store og smaa bogstaver ens. I en browser baerer titlen fanegruppens navn («… Claude 2 …»).
///
/// Ren funktion uden AppKit, saa proeven (test/vindue-filter.mjs) kan oversaette den alene med swiftc.
enum Vindue {
    /// nil eller tom tekst = intet filter. Et vindue uden titel passer aldrig til et filter.
    static func passer(titel: String?, oensket: String?) -> Bool {
        guard let o = oensket, !o.isEmpty else { return true }
        guard let t = titel, !t.isEmpty else { return false }
        return t.lowercased().contains(o.lowercased())
    }
}
