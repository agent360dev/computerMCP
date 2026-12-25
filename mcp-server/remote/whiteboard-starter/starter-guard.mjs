// Computer MCP Remote - the guard the starter loads into the whiteboard service (node --import): when the starter is gone
// (its IPC channel closes), the service ends too. A service is never left running without its starter. node: modules only.
// review of 0783350 #5: SIGTERM to itself, so the service's own shutdown runs (the store is closed, the snapshot written)
if (typeof process.send === 'function') process.on('disconnect', () => process.kill(process.pid, 'SIGTERM'));
