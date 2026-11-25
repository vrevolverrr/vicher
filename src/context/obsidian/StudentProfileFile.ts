import type { Vault } from 'obsidian';

import { PROFILE_PATH, type ProfileStore } from '@/context/StudentProfile';

/** The student's profile as a note in the vault, where the student reads and edits it. */
export class StudentProfileFile implements ProfileStore {
  /** One change at a time, so two chats that record a concept at once both land. */
  private last: Promise<void> = Promise.resolve();

  constructor(private readonly vault: Vault) {}

  async read(): Promise<string | null> {
    const file = this.vault.getFileByPath(PROFILE_PATH);
    return file ? this.vault.cachedRead(file) : null;
  }

  change(next: (text: string | null) => string): Promise<void> {
    const done = this.last.then(async () => {
      const file = this.vault.getFileByPath(PROFILE_PATH);
      // `process` reads and writes in one step, so an edit the student saves meanwhile is not lost.
      if (file) return void await this.vault.process(file, next);
      const folder = PROFILE_PATH.slice(0, PROFILE_PATH.lastIndexOf('/'));
      if (!this.vault.getFolderByPath(folder)) await this.vault.createFolder(folder);
      await this.vault.create(PROFILE_PATH, next(null));
    });
    this.last = done.catch(() => undefined);
    return done;
  }
}
