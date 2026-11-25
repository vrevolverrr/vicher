/** The note that holds what the student knows, relative to the vault. The student owns it and may edit it freely. */
export const PROFILE_PATH = 'Vicher/Student.md';

/** Where the profile note lives: the vault in the app, a folder on disk in the eval. */
export interface ProfileStore {
  /** The note's text, or null when there is none. */
  read(): Promise<string | null>;
  /** Replaces the note's text with `next` of it, one change at a time; creates the note when there is none. */
  change(next: (text: string | null) => string): Promise<void>;
}

export interface ConceptUpdate {
  name: string;
  /** Only what the student's own words gave; left out, the concept was taught. */
  state?: 'known' | 'shaky';
}

const HEADING = '## Concepts';
const CONCEPT = /^- (.+): (met|shaky|known), (\d{4}-\d{2}-\d{2})\s*$/;
// shortcut: a turn carries at most this much of the profile and drops the oldest lines past it; merge old lines into
// coarser ones when a real profile reaches it.
const LIMIT = 6000;
const DAY = 86_400_000;

export function isoDate(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

/** One concept under any spelling of its spaces, case and dashes, which differ between models. */
const key = (name: string): string => name.trim().replace(/\s+/g, ' ').replace(/[\u2010-\u2015]/g, '-').toLowerCase();

/**
 * The profile with one concept recorded under its Concepts heading, dated `today`. A concept already listed keeps its
 * spelling. Without a state the concept was taught: a new one is met, a shaky one stays shaky, and a known one becomes
 * met, since a reply that had to explain it shows the student no longer has it. Every other line is left as the student wrote it.
 */
export function applyConcept(text: string | null, { name, state }: ConceptUpdate, today: string): string {
  const lines = (text ?? '# Student\n').replace(/\n+$/, '').split('\n');
  let heading = lines.findIndex((line) => line.trim() === HEADING);
  if (heading < 0) {
    lines.push('', HEADING);
    heading = lines.length - 1;
  }
  const next = lines.findIndex((line, index) => index > heading && line.startsWith('#'));
  const end = next < 0 ? lines.length : next;
  let last = heading;
  for (let index = heading + 1; index < end; index++) {
    const listed = CONCEPT.exec(lines[index]);
    if (!listed) continue;
    last = index;
    if (key(listed[1]) !== key(name)) continue;
    lines[index] = `- ${listed[1]}: ${state ?? (listed[2] === 'shaky' ? 'shaky' : 'met')}, ${today}`;
    return `${lines.join('\n')}\n`;
  }
  lines.splice(last + 1, 0, `- ${name.trim().replace(/\s+/g, ' ')}: ${state ?? 'met'}, ${today}`);
  return `${lines.join('\n')}\n`;
}

const SMALL_WORDS = new Set(['the', 'a', 'an', 'of', 'for', 'and', 'in', 'on', 'to']);
const stems = (text: string): string[] => text.toLowerCase().replace(/['’]/g, '').split(/[^\p{L}\p{N}]+/u).filter((word) => word && !SMALL_WORDS.has(word)).map((word) => word.replace(/(?<=..)s$/, ''));

/**
 * Whether `message` names the concept: at least half of the name's words, whatever their plural. A model may claim the
 * student knows a concept only when the student's own message names it, since a wrong "known" hides groundwork later.
 */
export function namesConcept(message: string, name: string): boolean {
  const said = stems(message);
  const words = stems(name);
  return words.length > 0 && words.filter((word) => said.some((other) => other === word)).length * 2 >= words.length;
}

function age(date: string, today: string): string {
  const days = Math.round((Date.parse(today) - Date.parse(date)) / DAY);
  if (days <= 0) return 'today';
  if (days < 14) return `${days} day${days === 1 ? '' : 's'} ago`;
  if (days < 63) return `${Math.round(days / 7)} weeks ago`;
  return `${Math.round(days / 30)} months ago`;
}

/**
 * What a turn carries of the profile: each concept's date as an age, which a model reads more surely than a date.
 * Past the limit the student's own text and every shaky line stay, then the newest lines that fit. Undefined for an empty note.
 */
export function profileText(text: string, today: string): string | undefined {
  const lines = text.trim().split('\n');
  const concepts = lines.flatMap((line, index) => {
    const listed = CONCEPT.exec(line);
    return listed ? [{ index, state: listed[2], date: listed[3], line: `- ${listed[1]}: ${listed[2]}, ${age(listed[3], today)}` }] : [];
  });
  const shown = new Map(concepts.map(({ index, line }) => [index, line]));
  let size = lines.reduce((sum, line, index) => sum + (shown.get(index) ?? line).length + 1, 0);
  const oldestFirst = concepts.filter(({ state }) => state !== 'shaky').sort((a, b) => a.date.localeCompare(b.date));
  for (const { index, line } of oldestFirst) {
    if (size <= LIMIT) break;
    shown.delete(index);
    size -= line.length + 1;
  }
  const kept = lines.flatMap((line, index) => (CONCEPT.test(line) ? (shown.has(index) ? [shown.get(index)!] : []) : [line]));
  return kept.join('\n').trim() || undefined;
}
