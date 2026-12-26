import Foundation

// Compiled by test/remote-panel-purge.mjs with the panel's OWN Control.swift, Panel.swift, ApprovalLogic.swift,
// Whiteboard.swift and PurgeLogic.swift, -D CMCP_PURGE_HARNESS, and an embedded Info.plist whose CMCPWhiteboardScript is a
// stand-in board (written by the test). No window. It drives the real Whiteboard.start()/restart()/stop() and the real
// PurgeStore - the «Papirkurv…» sheet's model - against that board over 127.0.0.1, and answers Touch ID in place of a person:
// panel.authenticate calls purgeHarnessTouchID (only under CMCP_PURGE_HARNESS; build.sh never defines it).
// Prints ONE JSON object.
var harnessAnswer = false
var harnessReasons: [String] = []
func purgeHarnessTouchID(_ reason: String) -> Bool { harnessReasons.append(reason); return harnessAnswer }

@MainActor func wait(_ secs: Double, _ cond: () -> Bool) -> Bool {
    let end = Date().addingTimeInterval(secs)
    while Date() < end {
        Whiteboard.shared.refresh()
        if cond() { return true }
        RunLoop.main.run(until: Date().addingTimeInterval(0.05))
    }
    Whiteboard.shared.refresh()
    return cond()
}
func step(_ s: PurgeStep) -> String {
    switch s {
    case .list: "list"; case .confirming(let b): "confirming \(b.id)"; case .waitingTouchID(let b): "waitingTouchID \(b.id)"
    case .sending(let b): "sending \(b.id)"; case .done(let t): "done: \(t)"; case .failed(let t): "failed: \(t)"
    default: "\(s)"   // a step this harness does not name (it also compiles against older panel sources)
    }
}
func trash(_ t: TrashView) -> Any {
    switch t {
    case .loading: "loading"; case .message(let m): "message: \(m)"
    case .boards(let b): b.map { ["id": $0.id, "name": $0.name] }
    }
}
func logState(_ view: PurgeLogView) -> Any {
    switch view {
    case .loading: return "loading"
    case .entries(let entries): return entries.map { ["id": $0.id, "name": $0.name, "confirmedBy": $0.confirmedBy] }
    default: return view.message ?? ""
    }
}
@MainActor func settled() -> Bool {
    if case .loading = PurgeStore.shared.trash { return false }
    if case .loading = PurgeStore.shared.purgeLog { return false }
    return true
}
@MainActor func finished() -> Bool { switch PurgeStore.shared.flow.step { case .done, .failed: true; default: false } }

@main
struct PurgeChainHarness {
    @MainActor static func main() {
        guard let dir = ProcessInfo.processInfo.environment["CMCP_WHITEBOARD_DIR"],
              FileManager.default.fileExists(atPath: dir + "/purge-chain-fixture") else {
            fputs("refusing: CMCP_WHITEBOARD_DIR is not a marked temporary fixture\n", stderr); exit(2)
        }
        let wb = Whiteboard.shared, store = PurgeStore.shared
        var out: [String: Any] = [:]
        // 1 · the panel starts the board: a key of its own, on the board's stdin
        out["keyBefore"] = wb.purgeKey ?? NSNull()
        wb.start()
        let key1 = wb.purgeKey
        out["key1"] = key1 ?? NSNull()
        out["running1"] = wait(15) { wb.snap.running && wb.snap.port > 0 }
        let pid1 = Int(wb.snap.pid)
        out["pid1"] = pid1; out["port1"] = wb.snap.port
        // 2 · «Papirkurv…»: the list with the key
        store.open(); _ = wait(10, settled)
        out["trash1"] = trash(store.trash)
        out["log1"] = logState(store.purgeLog)
        // the board to delete: b_0123456789ab in the stand-in; PURGE_CHAIN_TARGET when run against the real service
        let target = ProcessInfo.processInfo.environment["PURGE_CHAIN_TARGET"] ?? "b_0123456789ab"
        guard case .boards(let boards) = store.trash, let first = boards.first(where: { $0.id == target }) else {
            out["error"] = "no list"; out["pid1"] = Int(wb.snap.pid)
            wb.stop(); out["stopped"] = wait(10) { !wb.snap.running }   // never leave the board running
            emit(out); return
        }
        // 3 · Touch ID says NO: nothing is sent
        harnessAnswer = false
        store.ask(first); out["stepAsk"] = step(store.flow.step)
        store.confirm(); _ = wait(10, finished)
        out["stepNo"] = step(store.flow.step)
        // 4 · Touch ID says YES: one POST, confirm = the name from the list
        harnessAnswer = true
        store.ask(first); store.confirm(); _ = wait(10, finished)
        out["stepYes"] = step(store.flow.step)
        _ = wait(10, settled)   // after «done» the store fetches the list again
        out["trashAfter"] = trash(store.trash)
        out["logAfter"] = logState(store.purgeLog)
        // 5 · a name that no longer matches (as if the board was renamed after the list was fetched): 400 - nothing deleted
        if case .boards(let bs) = store.trash, let other = bs.first(where: { $0.id != target && $0.id != "b_bbbbbbbbbbbb" }) {
            store.ask(TrashBoard(id: other.id, name: other.name + " (old name)", deletedAt: other.deletedAt)); store.confirm(); _ = wait(10, finished)
            out["stepRenamed"] = step(store.flow.step)
        }
        // 5b · the service's own fault (500, the contract of 19/11 23.4x): its words as they are, and the trash read again so
        // the person sees the actual state (the stand-in removes the board's rows, then fails, as a failed file removal does)
        _ = wait(10, settled)   // every answer fetches the list again
        if case .boards(let bs) = store.trash, let fault = bs.first(where: { $0.id == "b_bbbbbbbbbbbb" }) {
            store.ask(fault); store.confirm(); _ = wait(10, finished)
            out["stepFault"] = step(store.flow.step)
            _ = wait(10, settled)
            out["trashAfterFault"] = trash(store.trash)
        }
        out["reasons"] = harnessReasons
        // 6 · Restart: a NEW key; the old one is dead
        wb.restart()
        out["running2"] = wait(20) { wb.snap.running && wb.snap.pid != 0 && Int(wb.snap.pid) != pid1 }
        let key2 = wb.purgeKey
        out["key2"] = key2 ?? NSNull(); out["pid2"] = Int(wb.snap.pid); out["port2"] = wb.snap.port
        store.open(); _ = wait(10, settled)
        out["trash2"] = trash(store.trash)
        out["log2"] = logState(store.purgeLog)
        out["stopIdentityKnown"] = isBoard(wb.snap.pid, wb.snap.code)
        // 7 · the panel stops the board (as when it quits): no key left
        wb.stop()
        out["keyAfterStop"] = wb.purgeKey ?? NSNull()
        out["stopped"] = wait(10) { !wb.snap.running }
        emit(out)
    }
    static func emit(_ out: [String: Any]) {
        let data = (try? JSONSerialization.data(withJSONObject: out, options: [.sortedKeys])) ?? Data("{}".utf8)
        FileHandle.standardOutput.write(data); print("")
    }
}
