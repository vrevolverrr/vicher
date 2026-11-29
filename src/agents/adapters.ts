import * as path from 'path';

import type { AgentEvent, AgentQuestion, AgentTool, Effort, ModelOption, QuestionAnswers, ToolApprovalRequest } from '@/agents/types';

export interface AgentModelSelection {
  model?: string;
  effort?: Effort;
}

export interface AgentModelAdapter {
  listModels(): Promise<ModelOption[]>;
  setModel(model?: string, effort?: Effort): Promise<AgentModelSelection>;
}

interface VersionedModel {
  id: string;
  name: string;
  /** Dotted version such as "5.5"; empty when the CLI gives none. */
  version: string;
  efforts: string[];
}

export function latestPerFamily(models: VersionedModel[], defaultId: string | undefined): ModelOption[] {
  const defaultName = models.find((model) => model.id === defaultId)?.name;
  const latest = new Map<string, VersionedModel>();
  for (const model of models) {
    const kept = latest.get(model.name);
    if (!kept || compareVersions(model.version, kept.version) > 0) latest.set(model.name, model);
  }
  return [...latest.values()].map(({ id, name, efforts }) => ({ id, name, efforts, isDefault: name === defaultName }));
}

function compareVersions(a: string, b: string): number {
  const left = a.split('.').map(Number);
  const right = b.split('.').map(Number);
  for (let i = 0; i < Math.max(left.length, right.length); i++) {
    const diff = (left[i] || 0) - (right[i] || 0);
    if (diff) return diff;
  }
  return 0;
}

export interface AgentToolCall {
  name: string;
  input: unknown;
}

export interface AgentToolResult {
  text: string;
  success: boolean;
}

export interface AgentToolAdapter<NativeEvent> {
  events(event: NativeEvent): Iterable<Extract<AgentEvent, { type: 'tool' }>>;
  run(call: AgentToolCall): Promise<AgentToolResult>;
}

function argumentOf(tool: AgentTool, input: unknown): string {
  const value = (input as Record<string, unknown> | null | undefined)?.[tool.argument.name];
  return typeof value === 'string' ? value : '';
}

export function titleOf(tools: readonly AgentTool[], name: string, input: unknown): string | undefined {
  const tool = tools.find((candidate) => candidate.name === name);
  return tool?.title(argumentOf(tool, input));
}

export async function runTool(tools: readonly AgentTool[], call: AgentToolCall): Promise<AgentToolResult> {
  const tool = tools.find((candidate) => candidate.name === call.name);
  if (!tool) return { text: 'No tool named ' + call.name + '.', success: false };
  return { text: tool.run(argumentOf(tool, call.input)), success: true };
}

export function displayPath(filePath: string, cwd: string): string {
  const relative = path.relative(cwd, filePath);
  return relative && !relative.startsWith('..') && !path.isAbsolute(relative) ? relative : path.basename(filePath);
}

export function displayCommand(command: string, cwd: string): string {
  return cwd ? command.split(`${cwd}/`).join('') : command;
}

export interface AgentApprovalContext {
  signal: AbortSignal;
  push: (event: AgentEvent) => void;
}

export interface AgentPermissionAdapter<NativeRequest> {
  request(request: NativeRequest, turn: AgentApprovalContext): Promise<boolean>;
}

export function askApproval(push: (event: AgentEvent) => void, request: ToolApprovalRequest, signal: AbortSignal): Promise<boolean> {
  return ask(signal, false, (answer) => push({ type: 'approval', request, signal, answer }));
}

export function askQuestions(push: (event: AgentEvent) => void, questions: readonly AgentQuestion[], signal: AbortSignal): Promise<QuestionAnswers | undefined> {
  return ask<QuestionAnswers | undefined>(signal, undefined, (answer) => push({ type: 'question', questions, signal, answer }));
}

function ask<T>(signal: AbortSignal, cancelled: T, emit: (answer: (value: T) => void) => void): Promise<T> {
  if (signal.aborted) return Promise.resolve(cancelled);
  return new Promise((resolve) => {
    const settle = (value: T): void => {
      signal.removeEventListener('abort', cancel);
      resolve(signal.aborted ? cancelled : value);
    };
    const cancel = (): void => settle(cancelled);
    signal.addEventListener('abort', cancel, { once: true });
    emit(settle);
  });
}
