import Foundation

// From the independent review of purge-kaede (10cb413, B1). Compiled by test/rv-touchid-binding.mjs with the panel's OWN Control/Panel/ApprovalLogic/Whiteboard/PurgeLogic
// and -D CMCP_PURGE_HARNESS (as test/remote-panel-purge.mjs does). Question: is Touch ID's answer bound to the board it
// was asked for? Sequence: «Slet permanent…» on A -> «Slet permanent med Touch ID» -> while A's prompt is open the person
// closes the sheet, opens «Papirkurv…» again, picks B and presses «Slet permanent med Touch ID» (a second prompt) -> then
// answers A's prompt YES and B's prompt NO. Which board gets the POST?
var harnessReasons: [String] = []
var answered = 0
let A = "b_0123456789ab", B = "b_aaaaaaaaaaaa"
func purgeHarnessTouchID(_ reason: String) -> Bool {
    harnessReasons.append(reason)
    answered += 1
    if answered == 1 {
        // A's prompt is open: the person re-opens the sheet and confirms B (B's prompt is queued behind this one)
        MainActor.assumeIsolated {
            let s = PurgeStore.shared
            s.open()
            if case .boards(let bs) = s.trash, let b = bs.first(where: { $0.id == B }) { s.ask(b) }
            else { s.ask(TrashBoard(id: B, name: "Anden tavle", deletedAt: 0)) }
            s.confirm()
        }
        return true    // YES - to the prompt that named A
    }
    return false       // NO - to the prompt that named B
}

@MainActor func wait(_ secs: Double, _ cond: () -> Bool) -> Bool {
    let end = Date().addingTimeInterval(secs)
    while Date() < end { Whiteboard.shared.refresh(); if cond() { return true }; RunLoop.main.run(until: Date().addingTimeInterval(0.05)) }
    return cond()
}
func step(_ s: PurgeStep) -> String {
    switch s {
    case .list: "list"; case .confirming(let b): "confirming \(b.id)"; case .waitingTouchID(let b): "waitingTouchID \(b.id)"
    case .sending(let b): "sending \(b.id)"; case .done(let t): "done: \(t)"; case .failed(let t): "failed: \(t)"
    default: "\(s)"   // a step this harness does not name (it also compiles against older panel sources)
    }
}
@MainActor func settled() -> Bool { if case .loading = PurgeStore.shared.trash { return false }; return true }

@main
struct BindingHarness {
    @MainActor static func main() {
        guard let dir = ProcessInfo.processInfo.environment["CMCP_WHITEBOARD_DIR"], FileManager.default.fileExists(atPath: dir + "/purge-chain-fixture") else {
            fputs("refusing: not a marked fixture\n", stderr); exit(2)
        }
        let wb = Whiteboard.shared, store = PurgeStore.shared
        var out: [String: Any] = [:]
        wb.start()
        out["running"] = wait(15) { wb.snap.running && wb.snap.port > 0 }
        store.open(); _ = wait(10, settled)
        guard case .boards(let boards) = store.trash, let a = boards.first(where: { $0.id == A }) else { out["error"] = "no list"; out["pid"] = Int(wb.snap.pid); wb.stop(); emit(out); return }
        store.ask(a); store.confirm()
        _ = wait(5) { harnessReasons.count >= 2 }
        _ = wait(10) { switch store.flow.step { case .done, .failed: true; default: false } }
        _ = wait(3) { false }   // room for a late request
        out["reasons"] = harnessReasons
        out["step"] = step(store.flow.step)
        out["pid"] = Int(wb.snap.pid)
        wb.stop()
        emit(out)
    }
    static func emit(_ out: [String: Any]) {
        let data = (try? JSONSerialization.data(withJSONObject: out, options: [.sortedKeys])) ?? Data("{}".utf8)
        FileHandle.standardOutput.write(data); print("")
    }
}
