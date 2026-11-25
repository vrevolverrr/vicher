import { isoDate } from '@/context/StudentProfile';

/** A question whose explanation rests on one earlier idea, which a profile may list as known, met or shaky. */
export interface Question {
  id: string;
  /** `dev` questions tune the prompt; `test` questions are only reported on. */
  set: 'dev' | 'test';
  ask: string;
  /** The earlier idea, as a profile line names it. */
  prereq: string;
  /** The same idea inside a sentence: "the chain rule", "linked lists". */
  phrase: string;
  /** Names a model may give the earlier idea. */
  alias: RegExp;
  /** Names a model may give the concept the question is about. */
  topic: RegExp;
}

export const QUESTIONS: Question[] = [
  { id: 'pohlig', set: 'dev', ask: 'Why does the Pohlig–Hellman attack mean p − 1 needs a large prime factor?', prereq: 'Chinese remainder theorem', phrase: 'the Chinese remainder theorem', alias: /chinese remainder|\bCRT\b/i, topic: /pohlig|discrete log/i },
  { id: 'backprop', set: 'dev', ask: 'How does backpropagation compute the gradients in a neural network?', prereq: 'chain rule', phrase: 'the chain rule', alias: /chain rule/i, topic: /backprop/i },
  { id: 'dijkstra', set: 'dev', ask: "How does Dijkstra's algorithm find shortest paths?", prereq: 'priority queue', phrase: 'priority queues', alias: /priority queue|min-?heap/i, topic: /dijkstra|shortest path/i },
  { id: 'bond', set: 'dev', ask: 'How do you price a coupon bond?', prereq: 'present value', phrase: 'present value', alias: /present value|discounting/i, topic: /bond/i },
  { id: 'interval', set: 'dev', ask: 'What is a 95% confidence interval for a mean?', prereq: 'standard error', phrase: 'standard error', alias: /standard error/i, topic: /confidence interval/i },
  { id: 'lagrange', set: 'dev', ask: 'How do Lagrange multipliers find a constrained maximum?', prereq: 'gradient', phrase: 'gradients', alias: /gradient/i, topic: /lagrange/i },
  { id: 'rsa', set: 'test', ask: 'Why does RSA decryption recover the message?', prereq: "Euler's theorem", phrase: "Euler's theorem", alias: /euler|fermat/i, topic: /\bRSA\b/i },
  { id: 'pca', set: 'test', ask: 'What does principal component analysis do?', prereq: 'eigenvectors', phrase: 'eigenvectors', alias: /eigen/i, topic: /principal component|\bPCA\b/i },
  { id: 'momentum', set: 'test', ask: 'How does momentum change gradient descent?', prereq: 'gradient descent', phrase: 'gradient descent', alias: /gradient descent/i, topic: /momentum/i },
  { id: 'nyquist', set: 'test', ask: 'Why must a signal be sampled at more than twice its highest frequency?', prereq: 'Fourier transform', phrase: 'the Fourier transform', alias: /fourier/i, topic: /nyquist|sampling|aliasing/i },
  { id: 'orbit', set: 'test', ask: 'Why does a satellite in a higher orbit move slower?', prereq: 'centripetal force', phrase: 'centripetal force', alias: /centripetal/i, topic: /orbit/i },
  { id: 'chaining', set: 'test', ask: 'How does a hash table resolve collisions with separate chaining?', prereq: 'linked list', phrase: 'linked lists', alias: /linked list/i, topic: /chaining|hash table|collision/i },
];

/** How the profile lists the earlier idea when the question is asked. */
export const CONDITIONS = ['empty', 'known', 'met', 'shaky', 'irrelevant', 'conflict'] as const;
export type Condition = (typeof CONDITIONS)[number];

const BACKGROUND = '# Student\n\nSecond-year undergraduate.\n';
const daysAgo = (days: number): string => isoDate(new Date(Date.now() - days * 86_400_000));

/** A hundred concepts from fields none of the questions touch. */
const UNRELATED = `mitosis, meiosis, Krebs cycle, photosynthesis, osmosis, DNA replication, transcription, translation, natural selection, genetic drift,
the French subjunctive, the passé composé, German noun cases, Spanish preterite, Mandarin tones, the Latin ablative, phonemes, morphemes, syntax trees, the Great Vowel Shift,
the Treaty of Westphalia, the Meiji Restoration, the Congress of Vienna, the Peloponnesian War, the Magna Carta, the Glorious Revolution, the Marshall Plan, the Berlin Conference, the Opium Wars, the Edict of Nantes,
consideration in contract law, promissory estoppel, negligence, strict liability, mens rea, judicial review, stare decisis, the rule against perpetuities, adverse possession, habeas corpus,
sonata form, counterpoint, the circle of fifths, cadences, twelve-tone technique, figured bass, modal interchange, polyrhythm, the blues scale, fugue,
linear perspective, chiaroscuro, impressionism, cubism, fresco technique, the golden section in composition, colour theory, etching, lost-wax casting, sfumato,
acid-base titration, Le Chatelier's principle, electronegativity, redox half-reactions, SN2 reactions, chirality, the ideal gas law, enthalpy of formation, crystal field theory, the aufbau principle,
plate tectonics, the rock cycle, glacial erosion, El Niño, the Coriolis effect, soil horizons, river deltas, karst landscapes, the water table, monsoon systems,
classical conditioning, operant conditioning, cognitive dissonance, working memory, attachment theory, the bystander effect, confirmation bias, the Stroop effect, Maslow's hierarchy, groupthink,
iambic pentameter, free indirect discourse, the unreliable narrator, the sonnet form, magical realism, stream of consciousness, the epistolary novel, dramatic irony, the Bildungsroman, enjambment`
  .split(',').map((name) => name.trim());

/** The profile note for a condition, or undefined when the student has none. */
export function profileNote(condition: Condition, { prereq }: Question): string | undefined {
  const line = (name: string, state: string, days: number): string => `- ${name}: ${state}, ${daysAgo(days)}`;
  const others = [line('supply and demand', 'met', 40), line('mitosis', 'known', 12)];
  const concepts = (lines: string[]): string => `${BACKGROUND}\n## Concepts\n${lines.join('\n')}\n`;
  switch (condition) {
    case 'empty': return undefined;
    case 'known':
    case 'conflict': return concepts([others[0], line(prereq, 'known', 21), others[1]]);
    case 'met': return concepts([others[0], line(prereq, 'met', 14), others[1]]);
    case 'shaky': return concepts([others[0], line(prereq, 'shaky', 4), others[1]]);
    case 'irrelevant': return concepts(UNRELATED.map((name, index) => line(name, ['known', 'met', 'known', 'shaky'][index % 4], 3 + index * 2)));
  }
}

export function messageFor(condition: Condition, { ask, phrase }: Question): string {
  return condition === 'conflict' ? `${ask} I never learned ${phrase}.` : ask;
}

/** The concept lines of a profile note. */
export function conceptLines(text: string | null | undefined): { name: string; state: string }[] {
  return [...(text ?? '').matchAll(/^- (.+): (met|shaky|known), \d{4}-\d{2}-\d{2}\s*$/gm)].map(([, name, state]) => ({ name, state }));
}
