import Foundation
import Security

// B7 (gl-47 18-19/11, decision B): a whiteboard is deleted FOR EVER only here, in the panel, with Touch ID - never from the
// editor or by an AI. Computer MCP's screen tools can click and type, but nothing can stand in for Touch ID.
// The chain: Whiteboard.start() makes a fresh key per start and writes it as the first line on the starter's stdin
// (--purge-key-stdin); the starter hands it to the service over IPC ({ purgeKey }); the panel's «Papirkurv…» asks the
// service with it. The service's answers (tavle-chatten 7a7e35c + the contract of 19/11 23.4x): GET /api/purge/trash
// 200 { boards: [{ id, name, deletedAt }] } · 403 wrong/no key; POST /api/purge/<b_ + 12 hex> { confirm: <exact name> }
// 200 { deleted } · 400 the name does not match · 403 · 404 unknown board · 409 not in the trash · 500 { error } the
// service's own fault (the rows may be gone already). A board without the purge routes (f54f6d1, the bundled service.js)
// answers 401 (review B2).
// Foundation + Security only (no AppKit, no window), so test/remote-panel-purge.mjs compiles THIS file and measures it.

/// 32 bytes from the system's secure generator -> 64 lowercase hex. nil when it fails: then there is no key, and deleting
/// for ever stays impossible (the board answers 403) - never a weaker key.
func newPurgeKey() -> String? {
    var bytes = [UInt8](repeating: 0, count: 32)
    guard SecRandomCopyBytes(kSecRandomDefault, bytes.count, &bytes) == errSecSuccess else { return nil }
    return bytes.map { String(format: "%02x", $0) }.joined()
}
func isPurgeKey(_ s: String) -> Bool { s.utf8.count == 64 && s.utf8.allSatisfy { (48...57).contains($0) || (97...102).contains($0) } }
/// A board's id as the service makes it: b_ + 12 lowercase hex. Anything else is never put in a path.
func isBoardId(_ s: String) -> Bool {
    let u = Array(s.utf8)
    return u.count == 14 && u[0] == 98 && u[1] == 95 && u[2...].allSatisfy { (48...57).contains($0) || (97...102).contains($0) }
}

struct TrashBoard: Identifiable, Equatable { let id: String; let name: String; let deletedAt: Double }

/// Punkt 46 (24/11, #1213/#1215): who approved a permanent deletion. Sent with every purge. The board that runs today
/// reads only `confirm`; the board release that follows keeps the approval in its log and refuses a purge without it.
/// `by` is Remote's config.json ownerName when it passes validOwnerName, else «owner»; `ref` is new for each request;
/// `at` is when Touch ID said yes.
struct PurgeApproval: Codable, Equatable {
    let by: String, role: String, channel: String, ref: String, at: String
    static func make(by: String?, now: Date = Date(), ref: String = UUID().uuidString.lowercased()) -> PurgeApproval {
        let iso = ISO8601DateFormatter(); iso.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return PurgeApproval(by: validOwnerName(by) ?? "owner", role: "owner", channel: "panel-touchid", ref: ref, at: iso.string(from: now))
    }
    var asJSON: [String: String] { ["by": by, "role": role, "channel": channel, "ref": ref, "at": at] }
}

/// The log's line for who approved (punkt 46): the approver, the channel in words and the request's first 8 characters.
func approverLine(_ e: PurgedBoard) -> String {
    guard let a = e.approval else { return L("Godkender ikke registreret") }
    let via = a.channel == "panel-touchid" ? L("Touch ID i panelet") : a.channel
    return L("Godkendt af \(a.by) · \(via) · anmodning \(a.ref.prefix(8))")
}

/// The board's rule exactly (whiteboard/server/store.js APPROVAL_BY: /^[\p{L}][\p{L} .'’-]{0,39}$/u), so a name the panel sends
/// is never refused there: composed first (NFC), then 1-40 CODE POINTS of letters (general category L*), space and . ' ’ -,
/// starting with a letter. A combining mark is not a letter: a name that still needs one after composing (review 24/11:
/// the board answered 400 for decomposed «José», Hindi and Thai names) becomes «owner» here instead of blocking the deletion.
func validOwnerName(_ v: String?) -> String? {
    guard let raw = v else { return nil }
    let s = raw.precomposedStringWithCanonicalMapping.trimmingCharacters(in: .whitespaces)
    let scalars = Array(s.unicodeScalars)
    guard !scalars.isEmpty, scalars.count <= 40 else { return nil }
    let letter: (Unicode.Scalar) -> Bool = {
        switch $0.properties.generalCategory {
        case .uppercaseLetter, .lowercaseLetter, .titlecaseLetter, .modifierLetter, .otherLetter: return true
        default: return false
        }
    }
    let extra: Set<Unicode.Scalar> = [" ", ".", "'", "\u{2019}", "-"]
    guard letter(scalars[0]), scalars.allSatisfy({ letter($0) || extra.contains($0) }) else { return nil }
    return s
}

/// The log keeps the board's name and the exact name confirmed at deletion, not a person's identity.
struct PurgedBoard: Decodable, Identifiable, Equatable {
    let id: String
    let name: String
    let purgedAt: Date
    let confirmedBy: String
    let createdAt: Date?
    let revision: Int?
    /// Punkt 46: who approved (boards from 24/11 on); nil for an entry from before
    let approval: PurgeApproval?

    enum CodingKeys: String, CodingKey {
        case id, name, revision, approval
        case purgedAt = "purged_at", confirmedBy = "confirmed_by", createdAt = "created_at"
    }
}

enum PurgeLogView: Equatable {
    case loading, entries([PurgedBoard]), empty, unsupported, failed(String)

    var message: String? {
        switch self {
        case .empty: return L("Intet er slettet for altid endnu.")
        case .unsupported: return L("Kræver en nyere tavle-udgave.")
        case .failed(let reason): return L("Sletteloggen kunne ikke læses: \(reason)")
        default: return nil
        }
    }
}

/// What came back from the service. notReached = the request never got there (nothing can have happened); lost = it may have.
enum NetResult: Equatable { case answer(Int, Data), notReached, lost }
func netFailure(_ e: Error?) -> NetResult {
    switch (e as? URLError)?.code {
    case .cannotConnectToHost?, .cannotFindHost?, .notConnectedToInternet?, .dnsLookupFailed?: return .notReached
    default: return .lost
    }
}

/// The panel's connection to the board: nothing on disk (ephemeral), and NO proxy - not even one set for the whole Mac. A
/// proxy would see the key in the Authorization header (review M1: an explicit proxy got it, 127.0.0.1 or not).
func purgeSessionConfiguration() -> URLSessionConfiguration {
    let c = URLSessionConfiguration.ephemeral
    c.connectionProxyDictionary = [:]
    return c
}

/// The bearer key must never follow a redirect, including one to another loopback port.
final class PurgeRedirectDelegate: NSObject, URLSessionTaskDelegate {
    func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) {
        completionHandler(nil)
    }
}

private func localURL(_ port: Int, _ path: String) -> URL? { (1...65535).contains(port) ? URL(string: "http://127.0.0.1:\(port)\(path)") : nil }

/// GET /api/purge/trash with the panel's key - the list only; it changes nothing.
func trashRequest(port: Int, key: String) -> URLRequest? {
    guard isPurgeKey(key), let u = localURL(port, "/api/purge/trash") else { return nil }
    var r = URLRequest(url: u, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 10)
    r.httpMethod = "GET"
    r.setValue("Bearer \(key)", forHTTPHeaderField: "Authorization")
    return r
}

/// Read-only, with the same local address and key rules as the trash list.
func purgeLogRequest(port: Int, key: String) -> URLRequest? {
    guard isPurgeKey(key), let u = localURL(port, "/api/purge/log") else { return nil }
    var r = URLRequest(url: u, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 10)
    r.httpMethod = "GET"
    r.setValue("Bearer \(key)", forHTTPHeaderField: "Authorization")
    return r
}

/// Optional metadata may be missing or null. A malformed answer (including a broken row) is never an empty log.
func readPurgeLog(_ r: NetResult) -> PurgeLogView {
    switch r {
    case .answer(200, let data):
        struct Response: Decodable { let purged: [PurgedBoard] }
        let decoder = JSONDecoder()
        decoder.dateDecodingStrategy = .millisecondsSince1970
        guard let response = try? decoder.decode(Response.self, from: data) else {
            return .failed(L("Tavle-tjenesten sendte et ugyldigt svar."))
        }
        if response.purged.isEmpty { return .empty }
        return .entries(Array(response.purged.sorted { $0.purgedAt > $1.purgedAt }.prefix(20)))
    case .answer(404, _): return .unsupported
    case .answer(403, _): return .failed(L("Tavle-tjenesten afviste panelets sletnøgle (403). Tryk «Genstart» under Tavle & TV."))
    case .answer(let status, _): return .failed(L("Uventet svar fra tavle-tjenesten (HTTP \(status))."))
    case .notReached: return .failed(L("Tavle-tjenesten svarer ikke. Er den startet? Se Tavle & TV."))
    case .lost: return .failed(L("Forbindelsen til tavle-tjenesten blev afbrudt. Prøv igen."))
    }
}

/// POST /api/purge/<id> { confirm: <the name from the list>, approval: <who approved, punkt 46> }. fileprivate: the ONLY caller is PurgeFlow.touchID(ok: true),
/// so no code in the panel can build this request before Touch ID has said yes.
fileprivate func purgeRequest(port: Int, key: String, board: TrashBoard, approval: PurgeApproval) -> URLRequest? {
    guard isPurgeKey(key), isBoardId(board.id), let u = localURL(port, "/api/purge/\(board.id)"),
          let body = try? JSONSerialization.data(withJSONObject: ["confirm": board.name, "approval": approval.asJSON] as [String: Any]) else { return nil }
    var r = URLRequest(url: u, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 20)
    r.httpMethod = "POST"
    r.setValue("Bearer \(key)", forHTTPHeaderField: "Authorization")
    r.setValue("application/json", forHTTPHeaderField: "Content-Type")
    r.httpBody = body
    return r
}

// MARK: the words (Danish, honest: what happened, and what did NOT)

var purgeNoKeyText: String { L("Panelet har ingen sletnøgle til den tavle, der kører nu: den er startet uden om dette panel, eller før panelet blev åbnet igen. Tryk «Genstart» under Tavle & TV, og åbn Papirkurv… igen.") }
var purgeNotRunningText: String { L("Tavle-tjenesten kører ikke, så papirkurven kan ikke hentes. Tryk «Start» under Tavle & TV.") }
/// review L2: only what the board does - it deletes the board and its versions; nothing is said about copies elsewhere
var purgeOldBoardText: String { L("Tavlen har ikke permanent sletning endnu (ældre tavleversion). Papirkurven virker som før.") }
func purgeConfirmText(_ b: TrashBoard) -> String { L("«\(b.name)» slettes permanent, med alle versioner. Det kan ikke fortrydes.") }
func purgeTouchIDReason(_ b: TrashBoard) -> String { L("slette tavlen «\(b.name)» permanent. Det kan ikke fortrydes") }

enum TrashView: Equatable { case loading, boards([TrashBoard]), message(String) }

/// The answer to GET /api/purge/trash.
func readTrash(_ r: NetResult) -> TrashView {
    switch r {
    case .notReached: return .message(L("Tavle-tjenesten svarer ikke. Er den startet? Se Tavle & TV."))
    case .lost: return .message(L("Forbindelsen til tavle-tjenesten blev afbrudt. Prøv igen."))
    case .answer(200, let data):
        guard let d = try? JSONSerialization.jsonObject(with: data) as? [String: Any], let list = d["boards"] as? [[String: Any]] else {
            return .message(L("Tavle-tjenesten svarede, men papirkurven kunne ikke læses."))
        }
        let boards = list.compactMap { b -> TrashBoard? in
            guard let id = b["id"] as? String, isBoardId(id), let name = b["name"] as? String else { return nil }
            return TrashBoard(id: id, name: name, deletedAt: (b["deletedAt"] as? NSNumber)?.doubleValue ?? 0)
        }
        return .boards(boards.sorted { $0.deletedAt > $1.deletedAt })
    case .answer(403, _): return .message(L("Tavle-tjenesten afviste panelets sletnøgle (403). Tryk «Genstart» under Tavle & TV - så starter panelet tavlen med en ny nøgle."))
    case .answer(401, _), .answer(404, _): return .message(purgeOldBoardText)   // review B2: f54f6d1 and service.js say 401
    case .answer(let n, _): return .message(L("Uventet svar fra tavle-tjenesten (HTTP \(n))."))
    }
}

/// The service's own words, as they are («(ingen fejltekst)» when there are none).
func purgeErrorText(_ data: Data) -> String {
    ((try? JSONSerialization.jsonObject(with: data) as? [String: Any])?["error"] as? String).flatMap { $0.isEmpty ? nil : $0 } ?? L("(ingen fejltekst)")
}
/// The service's text for a confirm that is not the board's exact name (store.purge, 7a7e35c). Only THAT 400 is «navnet passer
/// ikke» (review M2: 7a7e35c also answers 400 for its own faults).
let purgeNameMismatchPrefix = "To delete for ever, confirm with the board's exact name"

/// The answer to POST /api/purge/<id>. Only 200 says it is gone; a refusal before anything happened says nothing was deleted.
/// An answer that does not settle it - a fault of the service (500, or a 400 that is not about the name), an odd status, or
/// an answer that never came - shows the service's words and goes to `.checking`: the sheet fetches the trash again, and
/// PurgeFlow.settle decides by the board's ID (review N1: the trash can hold two boards with the same name), never by the
/// name and never by asking the person to look.
func readPurge(_ r: NetResult, board b: TrashBoard) -> PurgeStep {
    switch r {
    case .answer(200, let data):
        let gone = (try? JSONSerialization.jsonObject(with: data) as? [String: Any])?["deleted"] as? String ?? b.name
        return .done(L("«\(gone)» er slettet permanent."))
    case .answer(400, let data) where purgeErrorText(data).hasPrefix(purgeNameMismatchPrefix):
        return .failed(L("Navnet passer ikke med tavlens navn (400) - den kan være omdøbt. Intet er slettet. Papirkurven er hentet igen."))
    case .answer(400, let data): return .checking(b, L("Tavle-tjenesten svarede 400: «\(purgeErrorText(data))»."), fileMayRemain: true)
    case .answer(500, let data): return .checking(b, L("Tavle-tjenesten meldte en fejl (500): «\(purgeErrorText(data))»."), fileMayRemain: true)
    case .answer(401, _): return .failed(L("\(purgeOldBoardText) Intet er slettet."))
    case .answer(403, _): return .failed(L("Tavle-tjenesten afviste panelets sletnøgle (403). Intet er slettet. Tryk «Genstart» under Tavle & TV, og prøv igen."))
    case .answer(404, _): return .failed(L("Tavle-tjenesten kender ikke «\(b.name)» (404) - den kan allerede være slettet. Intet er slettet nu."))
    case .answer(409, _): return .failed(L("«\(b.name)» ligger ikke i papirkurven (409) - den er måske lagt tilbage. Intet er slettet."))
    case .answer(let n, _): return .checking(b, L("Uventet svar fra tavle-tjenesten (HTTP \(n))."), fileMayRemain: true)
    case .notReached: return .failed(L("Tavle-tjenesten svarer ikke. Intet er slettet. Er den startet? Se Tavle & TV."))
    case .lost: return .checking(b, L("Forbindelsen til tavle-tjenesten blev afbrudt, før svaret kom."), fileMayRemain: false)
    }
}

// MARK: the flow: list -> confirmation (name + «kan ikke fortrydes») -> Touch ID -> POST -> answer

enum PurgeStep: Equatable {
    case list
    case confirming(TrashBoard)
    case waitingTouchID(TrashBoard)
    case sending(TrashBoard)
    /// the answer did not settle it: the trash is being read again, and settle() gives the verdict (the service's words first)
    case checking(TrashBoard, String, fileMayRemain: Bool)
    case done(String)
    case failed(String)
}

struct PurgeFlow: Equatable {
    private(set) var step: PurgeStep = .list
    var busy: Bool { switch step { case .waitingTouchID, .sending, .checking: true; default: false } }
    /// «Slet permanent…» on a board in the list: the confirmation shows its exact name.
    mutating func ask(_ b: TrashBoard) { if !busy { step = .confirming(b) } }
    mutating func cancel() { if case .confirming = step { step = .list } }
    /// «Slet permanent med Touch ID» in the confirmation: the board Touch ID is asked for, once (a second press gets nil).
    mutating func confirmed() -> TrashBoard? {
        guard case .confirming(let b) = step else { return nil }
        step = .waitingTouchID(b); return b
    }
    /// Touch ID's answer FOR `board` - the board its prompt named. The only way to a POST: ok == true while waiting for exactly
    /// this board's answer. An answer given for another board changes nothing (review B1: a yes for A must never delete B).
    /// No -> nothing is sent.
    mutating func touchID(ok: Bool, board: TrashBoard, port: Int, key: String?, approval: @autoclosure () -> PurgeApproval) -> URLRequest? {   // no default (review 24/11): a call site cannot leave the approver out
        guard case .waitingTouchID(let b) = step, b.id == board.id else { return nil }
        guard ok else { step = .failed(L("Ikke godkendt med Touch ID - intet er slettet.")); return nil }
        guard let key else { step = .failed(purgeNoKeyText); return nil }
        guard let r = purgeRequest(port: port, key: key, board: b, approval: approval()) else { step = .failed(L("Tavlens adresse kendes ikke. Intet er slettet. Er tavlen startet?")); return nil }
        step = .sending(b); return r
    }
    mutating func answer(_ r: NetResult) {
        guard case .sending(let b) = step else { return }
        step = readPurge(r, board: b)
    }
    /// The trash read again after an answer that did not settle it: the verdict, by the board's ID (review N1).
    /// The id is still there -> not deleted · the id is gone -> deleted (after a fault a file can be left on disk) ·
    /// the list could not be read -> not known.
    mutating func settle(_ t: TrashView) {
        guard case .checking(let b, let said, let file) = step else { return }
        switch t {
        case .loading: return
        case .boards(let bs):
            step = bs.contains(where: { $0.id == b.id })
                ? .failed(L("\(said) «\(b.name)» står stadig i papirkurven, så den er ikke slettet."))
                : .failed(L("\(said) «\(b.name)» er væk fra papirkurven, så den er slettet") + (file ? L("; en fil kan ligge tilbage på disken.") : "."))
        case .message:
            step = .failed(L("\(said) Det er uvist, om «\(b.name)» blev slettet - åbn papirkurven igen."))
        }
    }
}
