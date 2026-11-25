import type { TFile, Vault } from 'obsidian';

import { StudentProfileFile } from '@/context/obsidian/StudentProfileFile';
import { PROFILE_PATH } from '@/context/StudentProfile';

/** A vault that holds notes in memory; `process` yields before it writes, as a disk does. */
function memoryVault(): Vault & { notes: Map<string, string>; folders: Set<string> } {
  const notes = new Map<string, string>();
  const folders = new Set<string>();
  const file = (path: string): TFile => ({ path }) as TFile;
  const vault = {
    notes,
    folders,
    getFileByPath: (path: string) => (notes.has(path) ? file(path) : null),
    getFolderByPath: (path: string) => (folders.has(path) ? { path } : null),
    cachedRead: async ({ path }: TFile) => notes.get(path)!,
    process: async ({ path }: TFile, next: (text: string) => string) => {
      const text = notes.get(path)!;
      await Promise.resolve();
      notes.set(path, next(text));
    },
    createFolder: async (path: string) => {
      if (folders.has(path)) throw new Error('Folder already exists.');
      folders.add(path);
    },
    create: async (path: string, text: string) => {
      if (notes.has(path)) throw new Error('File already exists.');
      notes.set(path, text);
    },
  };
  return vault as unknown as Vault & { notes: Map<string, string>; folders: Set<string> };
}

describe('StudentProfileFile', () => {
  it('reads nothing when the student has no profile note', async () => {
    expect(await new StudentProfileFile(memoryVault()).read()).toBeNull();
  });

  it('creates the note and its folder on the first change, and reads it back', async () => {
    const vault = memoryVault();
    const profile = new StudentProfileFile(vault);

    await profile.change((text) => `${text ?? 'new'}\n`);

    expect([...vault.folders]).toEqual(['Vicher']);
    expect(await profile.read()).toBe('new\n');
  });

  it('keeps both of two changes made at once, with or without a note', async () => {
    const vault = memoryVault();
    const profile = new StudentProfileFile(vault);

    await Promise.all([profile.change((text) => `${text ?? ''}a`), profile.change((text) => `${text ?? ''}b`)]);
    await Promise.all([profile.change((text) => `${text ?? ''}c`), profile.change((text) => `${text ?? ''}d`)]);

    expect(vault.notes.get(PROFILE_PATH)).toBe('abcd');
  });

  it('goes on after a change that failed', async () => {
    const vault = memoryVault();
    const profile = new StudentProfileFile(vault);

    await expect(profile.change(() => { throw new Error('bad'); })).rejects.toThrow('bad');
    await profile.change(() => 'ok');

    expect(vault.notes.get(PROFILE_PATH)).toBe('ok');
  });
});
