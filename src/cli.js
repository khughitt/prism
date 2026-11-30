// The prism entry point: parses argv against the declared table and dispatches to the
// command's handler in commands/.
import fs from 'node:fs';
import {
  HANDLERS, UsageError, parseInvocation, helpText, rootHelp, candidatesFor, completionScript,
} from './commands/index.js';

const VERSION = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;

// A failure that ran: exit 1, the message on stderr — one error object under --json,
// `prism: <message>` otherwise. Usage errors never reach here; parseInvocation exits 2.
function failer(eprint, json) {
  return (message) => {
    eprint(json ? `${JSON.stringify({ error: { kind: 'prism', detail: message } })}\n` : `prism: ${message}\n`);
    return 1;
  };
}

export async function run(argv, opts = {}) {
  const print = opts.print ?? ((text) => process.stdout.write(text));
  const eprint = opts.eprint ?? ((text) => process.stderr.write(text));
  const env = opts.env ?? process.env;

  if (env.PRISM_COMPLETE) {
    if (argv.length === 0) { print(completionScript(env.PRISM_COMPLETE)); return 0; }
    if (argv[0] === '--') {
      for (const [v, d] of candidatesFor(argv.slice(1), Number(env.PRISM_COMPLETE_INDEX ?? argv.length - 2))) print(`${v}\t${d}\n`);
      return 0;
    }
  }

  let inv;
  try {
    inv = parseInvocation(argv, env, process.stdout.isTTY === true);
  } catch (error) {
    if (error instanceof UsageError) { eprint(`prism: ${error.message}\n`); return 2; }
    throw error;
  }
  if (inv.version) { print(`prism ${VERSION}\n`); return 0; }
  if (Object.hasOwn(inv, 'help')) { print(inv.help === null ? rootHelp() : helpText(inv.help)); return 0; }

  const json = inv.mode === 'json';
  const fail = failer(eprint, json);
  // One value in each mode: the JSON object under --json, the text lines otherwise.
  const emit = (value, text) => print(json ? `${JSON.stringify(value)}\n` : text);
  const io = { print, eprint, json, fail, emit, runner: opts.runner };

  try {
    const handler = HANDLERS.get(inv.cmd.path[0]);
    if (handler === undefined) throw new Error(`prism ${inv.cmd.path.join(' ')} is declared but not implemented`);
    return await handler(inv, io);
  } catch (error) {
    return fail(error.message);
  }
}
