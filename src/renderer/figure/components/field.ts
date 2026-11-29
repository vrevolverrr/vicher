import * as z from 'zod/mini';

import { ID, LIMITS, type Point, type Range } from '@/renderer/figure/FigureData';
import { texProblems } from '@/renderer/figure/figureTex';
import { formatFigure } from '@/renderer/figure/formatFigure';
import { type State, STATES } from '@/renderer/figure/marks';
import { count, isObject, over } from '@/renderer/figure/plain';

type PlainKind = 'id' | 'tex' | 'group' | 'groups' | 'state' | 'states' | 'target' | 'ref' | 'point' | 'range' | 'number' | 'boolean' | 'literal' | 'refused' | 'sampled';

type Shape =
  | { readonly kind: PlainKind }
  | { readonly kind: 'text'; readonly anchorsClaimedElsewhere: boolean }
  | { readonly kind: 'choice'; readonly values: readonly unknown[] }
  | { readonly kind: 'optional' | 'list'; readonly of: Field }
  | { readonly kind: 'object'; readonly shape: Fields }
  | { readonly kind: 'either'; readonly options: readonly Field[] };

export type Field<Value = unknown, Optional extends boolean = boolean> = Shape & {
  readonly schema: z.ZodMiniType;
  readonly optional: Optional;
  readonly promptNote?: string;
  withPromptNote(note: string): Field<Value, Optional>;
  /** Never set: carries `Value` for the node types. */
  readonly out?: Value;
};

export type Fields = Readonly<Record<string, Field>>;

export type Out<F> = F extends Field<infer Value> ? Value : never;

type RefusedKeys<F extends Fields> = { [K in keyof F]: F[K] extends Field<never> ? K : never }[keyof F];
type RequiredKeys<F extends Fields> = { [K in keyof F]: F[K] extends Field<unknown, false> ? K : never }[keyof F];

export type Read<F extends Fields> = Flat<
  { readonly [K in Exclude<RequiredKeys<F>, RefusedKeys<F>>]: Out<F[K]> }
  & { readonly [K in Exclude<keyof F, RequiredKeys<F> | RefusedKeys<F>>]?: Out<F[K]> }
>;
type Flat<T> = { [K in keyof T]: T[K] } & {};

const isNumber = (value: unknown): value is number => typeof value === 'number';

function make<Value, Optional extends boolean>(shape: Shape, schema: z.ZodMiniType, optional: Optional, promptNote?: string): Field<Value, Optional> {
  return { ...shape, schema, optional, ...(promptNote === undefined ? {} : { promptNote }), withPromptNote: (note) => make(shape, schema, optional, note) };
}

/** Messages are predicates the validator puts after the prop's name: "must be text". */
function leaf<Value>(
  kind: PlainKind | Shape,
  guard: (value: unknown) => boolean,
  wrong: string,
  { problem, read = (value) => value }: { problem?: (value: never) => string | undefined; read?: (value: never) => Value } = {},
): Field<Value, false> {
  const schema = z.pipe(
    z.custom((value) => guard(value), { error: (issue) => (issue.input === undefined ? `is required and ${wrong}` : wrong) }),
    z.transform((value, payload) => {
      const message = problem?.(value as never);
      if (message === undefined) return read(value as never);
      payload.issues.push({ code: 'custom', message, input: value, params: RIGHT_TYPE_FAULT });
      return z.NEVER;
    }),
  );
  return make(typeof kind === 'string' ? { kind } : kind, schema, false);
}

const RIGHT_TYPE_FAULT = { rightTypeFault: true };

const lengthProblem = (value: string): string | undefined =>
  (value.length > LIMITS.string ? `is ${count(value.length)} characters; the limit is ${count(LIMITS.string)}` : undefined);

const texRuleProblem = (tex: string): string | undefined => {
  const problem = texProblems(tex);
  return problem && `breaks the TeX rule: ${problem}`;
};

export function textProblem(value: string): string | undefined {
  // Renderers pair `$` signs differently, so a forbidden command anywhere in a string with maths fails, whatever the pairing.
  return lengthProblem(value) ?? (value.includes('$') ? texRuleProblem(value) : undefined);
}

const isPoint = (value: unknown): boolean => Array.isArray(value) && (value.length === 2 || value.length === 3) && value.every(isNumber);

export const groupProblem = (name: unknown): string | undefined => {
  if (isNumber(name)) return undefined;
  if (typeof name !== 'string' || !name.trim()) return 'must be a name';
  if (name.length > LIMITS.groupName) return `is ${over(name.length, 'characters', LIMITS.groupName)}`;
  return textProblem(name);
};

const groupName = (name: string | number): string => (typeof name === 'number' ? formatFigure(name) : name);

const keyed = <T extends string>(kind: PlainKind, word: string, problem: (name: unknown) => string | undefined, read: (name: never) => T = (name) => name): Field<ReadonlyMap<string, T>, false> =>
  leaf(kind, isObject, `must be an object of id: ${word}`, {
    problem: (value: Record<string, unknown>) => {
      for (const key of Object.keys(value)) {
        const wrong = value[key] === null || value[key] === undefined ? undefined : problem(value[key]);
        if (wrong) return `has a ${word} ${typeof value[key] === 'string' ? JSON.stringify(value[key].slice(0, 60)) : `of type ${typeof value[key]}`} for "${key}" that ${wrong}`;
      }
      return undefined;
    },
    read: (value: Record<string, unknown>) => new Map(Object.entries(dropAbsent(value)).map(([key, name]) => [key, read(name as never)])),
  });

const stateProblem = (name: unknown): string | undefined => ((STATES as readonly unknown[]).includes(name) ? undefined : `is not one of ${STATES.join(', ')}; a name for a kind of thing goes in groups`);

export const field = {
  id: (): Field<string, false> =>
    leaf('id', (value) => typeof value === 'string', 'must be an id', { problem: (value: string) => (ID.test(value) ? undefined : `is ${JSON.stringify(value)}, which is not an id: 1 to 64 letters, digits and _.:- starting with a letter or digit`) }),

  text: ({ anchorsClaimedElsewhere = false } = {}): Field<string, false> =>
    leaf({ kind: 'text', anchorsClaimedElsewhere }, (value) => typeof value === 'string' || isNumber(value), 'must be text', {
      problem: (value: string | number) => (typeof value === 'string' ? textProblem(value) : undefined),
      read: (value: string | number) => formatFigure(value),
    }),

  tex: (): Field<string, false> =>
    leaf('tex', (value) => typeof value === 'string' && value.trim() !== '', 'must be TeX', { problem: (value: string) => lengthProblem(value) ?? texRuleProblem(value) }),

  group: (): Field<string, false> => leaf('group', (value) => typeof value === 'string' || isNumber(value), 'must be a name', { problem: groupProblem, read: groupName }),
  groups: (): Field<ReadonlyMap<string, string>, false> => keyed('groups', 'group', groupProblem, groupName),
  state: (allowed: readonly State[] = STATES): Field<State, false> => leaf('state', (value) => (allowed as readonly unknown[]).includes(value), `must be one of ${allowed.join(', ')}`),
  states: (): Field<ReadonlyMap<string, State>, false> => keyed('states', 'state', stateProblem),

  target: (): Field<string, false> => leaf('target', (value) => typeof value === 'string', 'must be an id'),

  ref: (): Field<string, false> => leaf('ref', (value) => typeof value === 'string', 'must be a name'),

  point: (): Field<Point, false> => leaf('point', isPoint, 'must be a point [x, y], or [x, y, z] in a 3D Plot', { read: (value: number[]) => [...value] as unknown as Point }),

  range: (): Field<Range, false> => leaf('range', (value) => Array.isArray(value) && value.length === 2 && value.every(isNumber) && value[0] < value[1] && Number.isFinite(value[1] - value[0]), 'must be [low, high] with low below high', { read: (value: number[]) => [value[0], value[1]] as const }),

  number: ({ above, min, max, whole = false }: { above?: number; min?: number; max?: number; whole?: boolean } = {}): Field<number, false> => {
    const wrong = whole ? `must be a whole number from ${min} to ${max}` : above !== undefined ? `must be a number above ${above}` : 'must be a number';
    return leaf('number', (value) => isNumber(value) && (above === undefined || value > above) && (!whole || (Number.isInteger(value) && value >= min! && value <= max!)), wrong);
  },

  boolean: (): Field<boolean, false> => leaf('boolean', (value) => typeof value === 'boolean', 'must be true or false'),

  literal: <const V extends string | number | boolean | null>(value: V): Field<V, false> => leaf('literal', (given) => given === value, `must be ${JSON.stringify(value)}`),

  choice: <const V extends string>(values: readonly V[]): Field<V, false> => leaf({ kind: 'choice', values }, (value) => (values as readonly unknown[]).includes(value), `must be one of ${values.join(', ')}`),

  list: <T>(of: Field<T>, { max, min = 0, length }: { max?: number; min?: number; length?: number } = {}): Field<readonly T[], false> => {
    const schema = z.pipe(z.pipe(
      z.custom((value) => Array.isArray(value), { error: (issue) => (issue.input === undefined ? 'is required and must be a list' : 'must be a list') }),
      z.transform((value, payload) => {
        const items = value as unknown[];
        const message = max !== undefined && items.length > max ? `holds ${count(items.length)}; the limit is ${count(max)}`
          : length !== undefined && items.length !== length ? `must hold ${length}, not ${count(items.length)}`
            : items.length < min ? `needs at least ${min}` : undefined;
        if (message === undefined) return items;
        payload.issues.push({ code: 'custom', message, input: value, params: RIGHT_TYPE_FAULT });
        return z.NEVER;
      }),
    ), z.array(of.schema));
    return make({ kind: 'list', of }, schema, false);
  },

  object: <const S extends Fields>(shape: S): Field<Read<S>, false> => {
    const keys = Object.keys(shape);
    const form = `{${keys.join(', ')}}`;
    const schema = z.strictObject(Object.fromEntries(keys.map((key) => [key, shape[key].schema])), {
      error: (issue) => (issue.code === 'unrecognized_keys' ? `has unknown key ${issue.keys.map((key) => JSON.stringify(key)).join(', ')}; it takes ${keys.join(', ')}` : `must be ${form}`),
    });
    return make({ kind: 'object', shape }, z.pipe(schema, z.transform(dropAbsent)), false);
  },

  either: <A, B>(a: Field<A>, b: Field<B>, wrong: string): Field<A | B, false> =>
    make({ kind: 'either', options: [a as Field, b as Field] }, z.union([a.schema, b.schema], { error: (issue) => (issue.input === undefined ? `is required and ${wrong}` : wrong) }), false),

  optional: <T>(of: Field<T>): Field<T, true> => make({ kind: 'optional', of }, z.optional(z.nullable(of.schema)), true, of.promptNote),

  refused: (reason: string): Field<never, true> => make({ kind: 'refused' }, z.optional(leaf('refused', (value) => value === undefined || value === null, reason).schema), true),

  sampled: <T>(guard: (value: unknown) => boolean, wrong: string): Field<T, false> => leaf<T>('sampled', guard, wrong),
};

export const marks = { group: field.optional(field.group()), state: field.optional(field.state()) };
export const keyedMarks = { groups: field.optional(field.groups()), states: field.optional(field.states()) };

function dropAbsent(value: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.keys(value).flatMap((key) => (value[key] === null || value[key] === undefined ? [] : [[key, value[key]]])));
}

export const accepts = (field: Field, value: unknown): boolean => z.safeParse(field.schema, value).success;

const SCHEMAS = new WeakMap<Fields, z.ZodMiniType<Record<string, unknown>>>();

export function readFields(fields: Fields, props: Record<string, unknown>): { ok: true; value: Record<string, unknown> } | { ok: false; prop: string; message: string } {
  let schema = SCHEMAS.get(fields);
  if (!schema) {
    schema = z.pipe(z.object(Object.fromEntries(Object.entries(fields).map(([key, value]) => [key, value.schema]))), z.transform(dropAbsent));
    SCHEMAS.set(fields, schema);
  }
  const result = z.safeParse(schema, props);
  if (result.success) return { ok: true, value: result.data };
  const { issue, path } = ruleIssue(result.error.issues[0]);
  const prop = path.map((part, i) => (typeof part === 'number' ? `[${part}]` : i === 0 ? String(part) : `.${String(part)}`)).join('');
  return { ok: false, prop, message: issue.message };
}

/** An either whose value had the right type but broke a rule reports that rule, not its own "must be" message. */
function ruleIssue(first: z.core.$ZodIssue): { issue: z.core.$ZodIssue; path: PropertyKey[] } {
  let issue = first;
  let path = issue.path;
  while (issue.code === 'invalid_union') {
    const inner = issue.errors.flat().find((candidate) => candidate.code === 'invalid_union' || (candidate.code === 'custom' && candidate.params?.rightTypeFault === true));
    if (!inner) break;
    issue = inner;
    path = [...path, ...inner.path];
  }
  return { issue, path };
}
