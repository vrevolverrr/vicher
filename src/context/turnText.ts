import type { AgentAdapter } from '@/agents/types';
import type { ChatContext } from '@/context/ChatContext';
import { buildTurn, type TurnInput } from '@/context/buildTurn';
import { readTexts, turnFiles } from '@/context/ChatAttachment';

interface TurnAgent extends Pick<TurnInput, 'skillSyntax'>, Pick<AgentAdapter, 'fileMention'> {
  vaultRoot: string;
}

export async function turnText({ message, attachments, note, selection }: ChatContext, { skillSyntax, fileMention, vaultRoot }: TurnAgent): Promise<string> {
  const files = turnFiles(attachments, vaultRoot, fileMention);
  const fileTexts = await readTexts(files.filter(({ mention }) => mention === undefined).map(({ path }) => path));
  return buildTurn({ message, skillSyntax, note, selection, files, fileTexts });
}
