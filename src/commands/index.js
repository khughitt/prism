// Commands: the declared command table and one handler per top-level command, one
// module per command group. cli.js parses argv against the table and runs the handler
// its first word names.
import { set, unset, reset, get, list } from './params.js';
import { describe } from './describe.js';
import { apply, requirements } from './sinks.js';
import { doctor } from './doctor.js';
import { commit } from './commit.js';
import { migrate } from './migrate.js';
import { context } from './context.js';

export { UsageError, parseInvocation, helpText, rootHelp, candidatesFor, completionScript } from './table.js';

// Each handler takes the parsed invocation and the output channels and returns the
// exit status; a thrown Error is a failure that ran (exit 1).
export const HANDLERS = new Map(Object.entries({
  set, unset, reset, get, list, describe, apply, requirements, doctor, commit, migrate, context,
}));
