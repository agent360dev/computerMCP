import Foundation

// Compiled by test/remote-panel-runcli.mjs together with the panel's own remote-panel/Sources/ProcessRun.swift - the
// function runCLI uses - and nothing else. `harness <timeout s> <exe> [args…]` runs it once and prints ONE JSON line:
// how many bytes of stdout came back, the exit status, the error, how long the answer took, and how many times `done` was
// called (it waits 3 s after the first answer to catch a second one). No answer within timeout + 10 s: {"answered":false}.
@main
struct RunCLIHarness {
    static func main() {
        let a = CommandLine.arguments
        guard a.count >= 3, let timeout = Double(a[1]) else { fputs("usage: harness <timeout> <exe> [args…]\n", stderr); exit(2) }
        let lock = NSLock()
        var calls = 0
        var first: ProcessResult? = nil
        var ms = 0
        let sem = DispatchSemaphore(value: 0)
        let t0 = Date()
        runProcess(a[2], Array(a.dropFirst(3)), timeout: timeout) { r in
            lock.lock(); calls += 1; let isFirst = calls == 1; if isFirst { first = r; ms = Int(Date().timeIntervalSince(t0) * 1000) }; lock.unlock()
            if isFirst { sem.signal() }
        }
        if sem.wait(timeout: .now() + timeout + 10) == .timedOut { print("{\"answered\":false}"); exit(3) }
        Thread.sleep(forTimeInterval: 3)
        lock.lock(); let n = calls, r = first!; lock.unlock()
        let o: [String: Any] = ["answered": true, "bytes": r.out.count, "status": r.status.map { Int($0) } as Any? ?? NSNull(),
                                "error": r.error as Any? ?? NSNull(), "ms": ms, "calls": n,
                                "head": String(data: r.out.prefix(60), encoding: .utf8) ?? ""]
        let d = try! JSONSerialization.data(withJSONObject: o)
        FileHandle.standardOutput.write(d); print("")
        // the whole stdout, for the caller to parse (only when asked: CMCP_HARNESS_OUT=<file>)
        if let f = ProcessInfo.processInfo.environment["CMCP_HARNESS_OUT"] { try? r.out.write(to: URL(fileURLWithPath: f)) }
    }
}
