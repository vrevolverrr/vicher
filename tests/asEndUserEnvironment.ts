// Obsidian is never launched from a Claude Code session; drop that session's markers.
export function asEndUserEnvironment(): void {
  for (const key of Object.keys(process.env)) {
    if (/^CLAUDE(CODE$|_CODE_ENTRYPOINT$|_CODE_SESSION|_CODE_CHILD|_CODE_MESSAGING|_CODE_BRIDGE|_PID$)/.test(key)) delete process.env[key];
  }
}
