#!/usr/bin/env node
// Pyre server entry point.
//   node src/index.js [--port 7979] [--host 127.0.0.1] [--data ./data] [--client ../client]
// node:sqlite still prints an "experimental" notice on some Node versions; hide just that one.
const emit = process.emit;
process.emit = function (name, data, ...rest) {
  if (name === 'warning' && data && data.name === 'ExperimentalWarning' && /sqlite/i.test(String(data.message))) return false;
  return emit.call(this, name, data, ...rest);
};

const { startFromCli } = await import('./main.js');
startFromCli(process.argv.slice(2));
