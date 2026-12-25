import Foundation

// review skive 1-3 #1 (19/11): a child's output is read WHILE it runs, never only at exit. A pipe holds 64 KB; a child that
// writes more blocks until someone reads - and a reader that waits for the exit first waits for ever (the panel stood
// «busy» for good). Here both pipes are drained on their own queues from the start, a time limit ends a child that hangs,
// and `done` is called exactly once, whatever happens. Foundation only, so test/remote-panel-runcli.mjs compiles THIS file
// into a small command-line harness and measures it.

/// The two pipes' data (each written by its own reader, read after both are done) and the once-only answer.
private final class RunBox: @unchecked Sendable {
    var out = Data(), err = Data()
    private let lock = NSLock()
    private var answered = false
    func claim() -> Bool { lock.lock(); defer { lock.unlock() }; if answered { return false }; answered = true; return true }
}

struct ProcessResult {
    let out: Data
    let status: Int32?        // nil: did not start, or ended by the time limit
    let error: String?        // nil: started, ended by itself, exit 0
    var errText = ""          // r1 (tccutil, review lav 3): stderr's last 2 KB, also at exit 0 - a tool may say «no» there
}

/// Runs `exe args` and calls `done` once, on a background queue: stdout, the exit status, and an error when it did not
/// start, timed out (terminated, then killed) or exited non-zero. stderr is drained too (it is a pipe of 64 KB as well);
/// only its last line is kept, for the error.
func runProcess(_ exe: String, _ args: [String], env: [String: String]? = nil, timeout: TimeInterval = 20,
                done: @escaping (ProcessResult) -> Void) {
    let p = Process(), out = Pipe(), err = Pipe()
    p.executableURL = URL(fileURLWithPath: exe)
    p.arguments = args
    if let env { p.environment = env }
    p.standardOutput = out; p.standardError = err; p.standardInput = FileHandle.nullDevice
    let box = RunBox()
    let finish = { (r: ProcessResult) in if box.claim() { done(r) } }
    do { try p.run() } catch {
        finish(ProcessResult(out: Data(), status: nil, error: L("kunne ikke starte: \(error.localizedDescription)"))); return
    }
    let group = DispatchGroup()
    group.enter()
    DispatchQueue.global(qos: .utility).async { box.out = out.fileHandleForReading.readDataToEndOfFile(); group.leave() }
    group.enter()
    DispatchQueue.global(qos: .utility).async { box.err = err.fileHandleForReading.readDataToEndOfFile(); group.leave() }
    // both pipes at end of file (the child closed them: it ended) - then its exit status
    group.notify(queue: .global(qos: .utility)) {
        p.waitUntilExit()
        let st = p.terminationStatus
        let tail = String(data: box.err.suffix(2048), encoding: .utf8) ?? ""
        let last = tail.split(separator: "\n").last.map { String($0.prefix(200)) } ?? ""
        let e: String? = st == 0 ? nil : L("afsluttede med \(st)\(last.isEmpty ? "" : ": \(last)")")
        finish(ProcessResult(out: box.out, status: st, error: e, errText: tail))
    }
    // the time limit: terminate, and kill 2 s later if it still runs. The answer does not wait for the pipes (a no-op when
    // the run already answered; also an answer when the child ended but something else still holds its output open).
    // review r1 lav 1: the time limit answers BEFORE it terminates - otherwise the exit reader can answer first under load
    // («afsluttede med 15» instead of «svarede ikke»)
    DispatchQueue.global(qos: .utility).asyncAfter(deadline: .now() + timeout) {
        let running = p.isRunning
        finish(ProcessResult(out: Data(), status: nil, error: L("svarede ikke inden for \(Int(timeout)) s - stoppet")))
        if running {
            let pid = p.processIdentifier
            p.terminate()
            DispatchQueue.global(qos: .utility).asyncAfter(deadline: .now() + 2) { if p.isRunning { kill(pid, SIGKILL) } }
        }
    }
}
