import type { NoteSelection } from '@/context/NoteContext';
import type { Viewport } from '@/shared/Viewport';
import type { ChatAttachment } from '@/context/ChatAttachment';

export interface ChatContext {
  readonly message: string;
  readonly attachments: readonly ChatAttachment[];
  readonly note?: { readonly path: string; readonly viewport?: Viewport };
  readonly selection?: NoteSelection;
}
