// Fixture-only guard. Any accidental real network request fails the test process.
// eslint-disable-next-line @typescript-eslint/no-require-imports -- Node --require preloads are CommonJS.
const net = require('node:net');
net.Socket.prototype.connect = function () { throw new Error('Fixture tests prohibit network access.'); };
globalThis.fetch = async function () { throw new Error('Fixture tests require an injected fetch.'); };
