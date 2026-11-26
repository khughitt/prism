// How a change that fanned out to the sinks reaches the terminal.

export const UNCHANGED = { applied: [], failed: [] };

// Under --json the one value is the keys that changed and the sinks that took them;
// pretty mode stays silent on success as it always has. Failures are the error object
// (json) or one `prism: <sink>: <error>` line per sink.
export function report({ applied, failed }, { print, eprint, json, fail }, changedKeys) {
  if (failed.length === 0) {
    if (json) print(`${JSON.stringify({ changed: changedKeys, applied })}\n`);
    return 0;
  }
  const messages = failed.map((failure) => `${failure.sink}: ${failure.error}`);
  if (json) return fail(messages.join('; '));
  for (const message of messages) eprint(`prism: ${message}\n`);
  return 1;
}
