import type { App } from 'obsidian';
import { Modal, Notice } from 'obsidian';
import { mount, unmount } from 'svelte';

import type { ChatId, ChatSummary } from '@/chat/ChatRecord';
import ChatPickerList from '@/chat/view/ChatPickerList.svelte';
import { messageOf } from '@/shared/messageOf';

export interface ChatPickerActions {
  open(chatId: ChatId): void;
  deleteChat(chatId: ChatId): Promise<void>;
}

export class ChatPicker extends Modal {
  private list?: ReturnType<typeof ChatPickerList>;

  constructor(
    app: App,
    private readonly chats: ChatSummary[],
    private readonly actions: ChatPickerActions,
  ) {
    super(app);
  }

  onOpen(): void {
    this.modalEl.removeClass('modal');
    this.modalEl.addClass('prompt', 'vicher-chat-modal');
    this.modalEl.empty();
    this.modalEl.setAttribute('aria-label', 'All chats');
    this.list = mount(ChatPickerList, {
      target: this.modalEl,
      props: {
        chats: this.chats,
        host: {
          open: (chatId: ChatId) => {
            this.close();
            this.actions.open(chatId);
          },
          deleteChat: async (chatId: ChatId) => {
            try {
              await this.actions.deleteChat(chatId);
              return 'deleted';
            } catch (error) {
              new Notice(`Could not delete the chat: ${messageOf(error)}`);
              return 'failed';
            }
          },
          close: () => this.close(),
        },
      },
    });
    this.contentEl = this.modalEl.querySelector<HTMLElement>('.vicher-chat-list')!;
  }

  onClose(): void {
    if (this.list) void unmount(this.list);
    this.list = undefined;
    this.modalEl.empty();
  }
}
