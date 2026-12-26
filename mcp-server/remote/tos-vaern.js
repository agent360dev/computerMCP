// Computer MCP Remote - a guard against one crash inside Node's own fetch (3/12-2026).
//
// undici 7.x (the fetch in Node 24 and 25; 25.9.0 carries 7.24.4) calls socket.setTypeOfService() in writeH1 with no
// try/catch. On macOS setsockopt(IP_TOS) answers EINVAL when the peer has reset the connection between connect and the first
// write, and the throw comes from undici's own connect/resume path, where no fetch caller can catch it. The gateway died of
// it 3/12 (gateway.log: «setTypeOfService EINVAL … at writeH1», Node 25.9.0), and every connection went with it.
// Fixed in undici 8.8.0 (https://github.com/nodejs/undici/pull/5547), not in 7.x (https://github.com/nodejs/undici/issues/6075).
// The guard ignores exactly that error - EINVAL from setTypeOfService - and throws every other one as before. The connection
// is still gone, so the request fails the ordinary way («fetch failed», ECONNRESET/EPIPE), which its caller already handles.
// TLS sockets inherit net.Socket.prototype, so the wrapper also applies to them. Their handles have no setTypeOfService,
// so the original method just returns the socket; only plain TCP connections (http://) reach the system call.
// Node 22 (undici 6) has no such method: nothing is changed there.
import net from 'node:net';

const GUARDED = Symbol.for('computer-mcp.tos-vaern');

/// Installs the guard on net.Socket (or on `proto`, for tests). true = on; false = this Node has no setTypeOfService.
export function guardTypeOfService(proto = net.Socket.prototype) {
  const original = proto.setTypeOfService;
  if (typeof original !== 'function') return false;
  if (original[GUARDED]) return true;                      // once per process
  const guarded = function setTypeOfService(...args) {
    try { return original.apply(this, args); }
    catch (e) { if (e?.code === 'EINVAL' && e?.syscall === 'setTypeOfService') return this; throw e; }
  };
  guarded[GUARDED] = true;
  proto.setTypeOfService = guarded;
  return true;
}
