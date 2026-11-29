// How a change that fanned out to the sinks reaches the terminal.

export const UNCHANGED = { applied: [], failed: [], notes: [] };

// Under --json the one value is the keys that changed, the sinks that took them and
// any notices they gave; pretty mode prints only a sink's notices on success, one
// `prism: <sink>: <notice>` line each. Failures are the error object (json) or one
// `prism: <sink>: <error>` line per sink.
export function report({ applied, failed, notes = [] }, { print, eprint, json, fail }, changedKeys) {
  if (failed.length === 0) {
    if (json) {
      print(`${JSON.stringify({ changed: changedKeys, applied, ...(notes.length ? { notes } : {}) })}\n`);
    } else {
      for (const { sink, note } of notes) print(`prism: ${sink}: ${note}\n`);
    }
    return 0;
  }
  const messages = failed.map((failure) => `${failure.sink}: ${failure.error}`);
  if (json) return fail(messages.join('; '));
  for (const message of messages) eprint(`prism: ${message}\n`);
  return 1;
}
