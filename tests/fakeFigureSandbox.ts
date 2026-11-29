const FAILS = '!';

export const figureSandbox = {
  warm: vi.fn(),
  run: vi.fn((source: string) => Promise.resolve(source.startsWith(FAILS) ? { ok: false, error: source.slice(FAILS.length), repairable: true } : { ok: true, payload: JSON.parse(source) as unknown })),
};

export const figureFence = (payload: unknown): string => '```figure\n' + JSON.stringify(payload) + '\n```';
export const failingFigureFence = (error: string): string => '```figure\n' + FAILS + error + '\n```';
