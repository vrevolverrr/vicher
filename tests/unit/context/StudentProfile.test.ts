import { applyConcept, isoDate, namesConcept, profileText } from '@/context/StudentProfile';

const TODAY = '2026-11-12';
const NOTE = `# Student

Year 4 computer science. I like short answers.

## Concepts
- Chinese remainder theorem: met, 2026-10-08
- modular arithmetic: known, 2026-09-01

## My own notes
- not a concept: just text
`;

describe('applyConcept', () => {
  it('starts the note when there is none', () => {
    expect(applyConcept(null, { name: 'chain rule' }, TODAY)).toBe('# Student\n\n## Concepts\n- chain rule: met, 2026-11-12\n');
  });

  it('adds a taught concept after the last one, and leaves every other line alone', () => {
    expect(applyConcept(NOTE, { name: '  Pohlig-Hellman   algorithm ' }, TODAY)).toBe(
      NOTE.replace('- modular arithmetic: known, 2026-09-01\n', '- modular arithmetic: known, 2026-09-01\n- Pohlig-Hellman algorithm: met, 2026-11-12\n'),
    );
  });

  it('adds the heading to a note the student wrote without one', () => {
    expect(applyConcept('I am a physics student.\n', { name: 'curl', state: 'shaky' }, TODAY)).toBe('I am a physics student.\n\n## Concepts\n- curl: shaky, 2026-11-12\n');
  });

  it('keeps the listed spelling of a concept taught again, whatever its case, spaces or dashes', () => {
    const next = applyConcept(NOTE.replace('modular arithmetic', 'Pohlig–Hellman attack'), { name: 'POHLIG-hellman  attack' }, TODAY);

    expect(next).toContain('- Pohlig–Hellman attack: met, 2026-11-12');
    expect(next.match(/pohlig/gi)).toHaveLength(1);
  });

  it('makes a known concept met when a reply had to teach it again, and leaves a shaky one shaky', () => {
    expect(applyConcept(NOTE, { name: 'modular arithmetic' }, TODAY)).toContain('- modular arithmetic: met, 2026-11-12');
    expect(applyConcept(NOTE.replace('theorem: met', 'theorem: shaky'), { name: 'Chinese remainder theorem' }, TODAY)).toContain('- Chinese remainder theorem: shaky, 2026-11-12');
  });

  it('takes a state from the student over the one listed, in both directions', () => {
    expect(applyConcept(NOTE, { name: 'modular arithmetic', state: 'shaky' }, TODAY)).toContain('- modular arithmetic: shaky, 2026-11-12');
    expect(applyConcept(NOTE, { name: 'Chinese remainder theorem', state: 'known' }, TODAY)).toContain('- Chinese remainder theorem: known, 2026-11-12');
  });

  it('matches a name that holds a colon, and ignores a look-alike line outside the Concepts section', () => {
    const once = applyConcept(NOTE, { name: 'RSA: decryption' }, TODAY);
    expect(applyConcept(once, { name: 'rsa: decryption', state: 'shaky' }, TODAY).match(/RSA/g)).toHaveLength(1);
    expect(applyConcept(NOTE, { name: 'not a concept' }, TODAY)).toContain('- not a concept: just text');
  });

  it('gives the same note when the same update is applied twice', () => {
    const once = applyConcept(NOTE, { name: 'curl' }, TODAY);
    expect(applyConcept(once, { name: 'curl' }, TODAY)).toBe(once);
  });
});

describe('namesConcept', () => {
  it.each([
    ['the name itself', 'I already know the chain rule well. How does backprop work?', 'chain rule'],
    ['a plural for a singular', 'I already know gradients, skip that.', 'gradient'],
    ['a singular for a plural', 'I know what a linked list is', 'linked lists'],
    ['a possessive', "I've done Euler's theorem before", 'Euler’s theorem'],
    ['half of a long name', 'I know confidence intervals', '95% confidence interval for a mean'],
    ['a hyphen for a dash', 'I know Pohlig-Hellman', 'Pohlig–Hellman attack'],
  ])('finds %s in the message', (_, message, name) => {
    expect(namesConcept(message, name)).toBe(true);
  });

  it.each([
    ['thanks', 'Thanks, got it.', '95% confidence interval for a mean'],
    ['another concept', 'I already know the chain rule', 'product rule for derivatives'],
    ['a word inside another word', 'I know the rulebook', 'rule'],
    ['an empty name', 'I know it', '—'],
  ])('finds no concept in %s', (_, message, name) => {
    expect(namesConcept(message, name)).toBe(false);
  });
});

describe('profileText', () => {
  it('shows each date as an age and keeps the student\'s own text', () => {
    expect(profileText(NOTE, TODAY)).toBe(`# Student

Year 4 computer science. I like short answers.

## Concepts
- Chinese remainder theorem: met, 5 weeks ago
- modular arithmetic: known, 2 months ago

## My own notes
- not a concept: just text`);
  });

  it('words an age by its size', () => {
    const aged = (date: string): string => profileText(`- x: met, ${date}`, TODAY)!;
    expect([aged('2026-11-12'), aged('2026-11-11'), aged('2026-11-02'), aged('2026-10-29'), aged('2026-05-12')]).toEqual([
      '- x: met, today', '- x: met, 1 day ago', '- x: met, 10 days ago', '- x: met, 2 weeks ago', '- x: met, 6 months ago',
    ]);
  });

  it('carries nothing for an empty note', () => {
    expect(profileText(' \n', TODAY)).toBeUndefined();
  });

  it('drops the oldest lines past the limit, never a shaky one or the student\'s text', () => {
    const day = (n: number): string => isoDate(new Date(2026, 0, 1 + n));
    const lines = Array.from({ length: 300 }, (_, n) => `- concept number ${n} of the course: ${n === 0 ? 'shaky' : 'known'}, ${day(n)}`);
    const text = profileText(`Background stays.\n\n## Concepts\n${lines.join('\n')}`, TODAY)!;
    expect(text.length).toBeLessThanOrEqual(6000);
    expect(text).toContain('Background stays.');
    expect(text).toContain('concept number 0 of the course: shaky');
    expect(text).toContain('concept number 299 of');
    expect(text).not.toContain('concept number 1 of');
  });
});
