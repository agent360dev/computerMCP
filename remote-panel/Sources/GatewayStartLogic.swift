import Foundation

// Review 2/12 of the panel (REVIEW-PANEL.md fund 15, the reviewer's proposal 2): the owner switches Remote on while the previous
// gateway - one this panel did not start, typically from before the panel was reopened - is still closing. It lets go of its port
// at once (gateway.js shutdown), so a new gateway could start beside it, and the old one's cleanup (it stops the postbud it owns)
// and its last write to status.json would then hit the new one. The panel waits for it instead: it starts nothing while the process
// in status.json still lives and is the same process (pid AND its start time, so a pid the system has given to another process
// does not count) - also when its heartbeat is old. Foundation only, so test/remote-panel-port.mjs compiles THIS file with a small
// harness and measures every case.

/// What the panel does when the owner switches Remote on and no gateway of its own runs.
enum GatewayStartStep: String {
    case start              // nothing to wait for
    case external           // a gateway runs that this panel did not start (heartbeat fresh, not closing) - refused, as before
    case waitForPrevious    // the previous gateway still lives: wait, and start when it is gone
    case givenUp            // it still lives after gatewayCloseWaitSeconds: say so, start nothing
}

/// The longest the panel waits for the previous gateway, in seconds: its close takes up to 30 s (the panel that started it kills it
/// then, Panel.swift terminateChild), and a few seconds more for that to land.
let gatewayCloseWaitSeconds = 35.0

/// pid, recordedStart, closing: status.json's `pid`, `processStart` (`ps -o lstart=` of the gateway, written when it started) and
/// whether it has said it is closing (`shuttingDownAt`). liveStart: `ps -o lstart=` of that pid now - nil when no process has it.
/// ownChild: the pid is this panel's own gateway. fresh: its heartbeat is under 6 s old. waited: seconds this press has waited.
func gatewayStartStep(pid: Int32, recordedStart: String?, liveStart: String?, ownChild: Bool, fresh: Bool, closing: Bool,
                      waited: Double, maxWait: Double = gatewayCloseWaitSeconds) -> GatewayStartStep {
    guard pid > 1, !ownChild else { return .start }
    if fresh && !closing { return .external }
    // gone, or the pid belongs to another process now (another start time), or the status file cannot prove which process it was
    guard let rec = recordedStart, !rec.isEmpty, let live = liveStart, live == rec else { return .start }
    return waited < maxWait ? .waitForPrevious : .givenUp
}
