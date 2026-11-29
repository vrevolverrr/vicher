export function mentionTrigger(text: string, cursor: number): { start: number; query: string } | null {
  const match = /(?<=^|\s)@([^\s@]*)$/.exec(text.slice(0, cursor));
  return match ? { start: match.index, query: match[1] } : null;
}

/** A token may hold spaces, so the text is matched against the known tokens, longest first. */
export function mentionTokens(text: string, tokens: readonly string[]): { start: number; end: number; token: string }[] {
  if (!tokens.length) return [];
  const names = [...tokens].sort((a, b) => b.length - a.length).map((token) => token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  const pattern = new RegExp(`(?<=^|\\s)@(?:${names.join('|')})(?=\\s|$)`, 'g');
  return Array.from(text.matchAll(pattern), (match) => ({ start: match.index, end: match.index + match[0].length, token: match[0].slice(1) }));
}

export function mentionToken(name: string, taken: ReadonlySet<string>): string {
  let token = name;
  for (let n = 2; taken.has(token); n++) token = `${name} (${n})`;
  return token;
}
