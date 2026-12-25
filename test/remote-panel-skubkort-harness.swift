import Foundation

// PANEL24 LUK-RET (P2): what the panel's own logic makes of ONE real answer of the measuring code. The test (remote-panel-skubkort.mjs)
// runs the real measure() against a small local repository and writes its answer (refs, stat, diff) to a file; this harness reads that
// file, builds the PushRequest straight from it (the memberwise init - no request file, no signature, no decision, no network) and prints
// one JSON line: the branch line of every ref (pushRefLine) and the line over the files (pushTotalLine, null when it is nil), the diff in a
// person's form (readableLines, null when the source has none: it is then compiled without HAS_READABLE), and what the pure functions make
// of the data the test gives in "syn": a branch line for a branch and for a tag, pushShortIds on commit ids, in a file name and in a stat line,
// and the person's form of "quotedDiff" (a real git diff whose headers git quotes: a path with a space and a non-ASCII letter).
// It is compiled together with the panel's own push-card logic (and I18n.swift) from the panel's own sources, so a change to that logic
// changes the output. No window is opened and no panel is started.
//   --maalt <file>   the answer of measure(): {"refs": [...], "stat": "...", "diff": "...", "syn": {...}}

@main struct SkubkortHarness {
    static func main() {
        let args = CommandLine.arguments
        guard let i = args.firstIndex(of: "--maalt"), i + 1 < args.count,
              let data = FileManager.default.contents(atPath: args[i + 1]),
              let obj = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any],
              let raw = obj["refs"] as? [[String: Any]] else {
            FileHandle.standardError.write(Data("STOP: --maalt <fil med målingens svar> mangler eller kan ikke læses\n".utf8))
            exit(2)
        }
        let stat = obj["stat"] as? String ?? "", diff = obj["diff"] as? String ?? ""
        let refs = raw.map { r in
            PushRef(src: r["src"] as? String ?? "", dst: r["dst"] as? String ?? "", srcSha: r["srcSha"] as? String,
                    remoteSha: r["remoteSha"] as? String, baseWhy: r["baseWhy"] as? String ?? "",
                    del: r["del"] as? Bool ?? false, force: r["force"] as? Bool ?? false, commits: r["commits"] as? Int ?? 0)
        }
        func request(_ diff: String) -> PushRequest {
            PushRequest(id: "p_0123456789abcdef", repo: "eksempel/skubkort", refs: refs, stat: stat, diff: diff, cwd: "~/eksempel",
                        binaries: [], createdAt: 1_800_000_000_000, expiresAt: 1_800_000_900_000,
                        digest: String(repeating: "0", count: 64), lines: diff.components(separatedBy: "\n"))
        }
        let syn = obj["syn"] as? [String: Any] ?? [:]
        func word(_ k: String) -> String { syn[k] as? String ?? "" }
        func refLine(_ dst: String) -> String {
            let r = PushRef(src: "", dst: dst, srcSha: nil, remoteSha: nil, baseWhy: "", del: false, force: false, commits: 1)
            return pushRefLine(r, digest: pushStatDigest("", branches: [r.shortDst]))
        }
        let real = request(diff)
        let digest = pushStatDigest(real.stat, branches: refs.map(\.shortDst))
        let total: Any = pushTotalLine(real, digest: digest).map { $0 as Any } ?? NSNull()
        #if HAS_READABLE
        let readable: Any = real.readableLines, synReadable: Any = request(word("diff")).readableLines
        let quotedReadable: Any = request(word("quotedDiff")).readableLines
        #else
        let readable: Any = NSNull(), synReadable: Any = NSNull(), quotedReadable: Any = NSNull()
        #endif
        let out: [String: Any] = ["lines": refs.map { pushRefLine($0, digest: digest) }, "total": total, "readable": readable, "synReadable": synReadable, "quotedReadable": quotedReadable,
                                  "headLine": refLine(word("headDst")), "tagLine": refLine(word("tagDst")),
                                  "hex40": pushShortIds(word("hex40")), "hex64": pushShortIds(word("hex64")), "hexName": pushShortIds(word("hexName")),
                                  "hexSentence": pushShortIds(word("hexSentence")), "hexStat": pushStatDigest(word("hexStat"), branches: []).files.first ?? ""]
        let json = try! JSONSerialization.data(withJSONObject: out, options: [.sortedKeys])
        print(String(data: json, encoding: .utf8)!)
    }
}
