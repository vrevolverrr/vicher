import type { AgentAdapter, AgentEvent, AgentId, NoticeEvent, AgentQuestion, AgentSession, BackgroundTask, ModelOption, PermissionPolicy, QuestionAnswers, SkillOption, SkillSyntax, ToolApprovalRequest, TurnStatus } from '@/agents/types';
import { AGENT_IDS } from '@/agents/providers';
import type { ChatContext } from '@/context/ChatContext';
import { turnImages } from '@/context/ChatAttachment';
import { quoteOf } from '@/context/NoteContext';
import { turnText } from '@/context/turnText';
import type { ChatDefaults, ModelChoice } from '@/chat/ChatDefaults';
import { addPart, type AgentTurn, type AgentTurnStatus, type ChatRecord, type ChatTurn, type Rating, rateTurn, recordEvent, type ToolPart, type TourStep, turnTitle, type UserTurn } from '@/chat/ChatRecord';
import { ChatSession } from '@/chat/ChatSession';
import type { ChatStore } from '@/chat/ChatStore';
import { applyFixes, type FigureFailure, repairFixes, repairMessage } from '@/chat/figureRepair';
import { ReplyActions, type ShownPart } from '@/chat/ReplyActions';
import { SerialQueue } from '@/chat/SerialQueue';
import { messageOf } from '@/shared/messageOf';

/** Asked in the turn, not the system prompt: Codex's default model skips it far more often there. */
const TITLE_REQUEST = '<naming>After your answer, add a blank line and a last line @Title("<at most six words>") naming this conversation, for example @Title("Eigenvalues of symmetric matrices"). The app hides that line from the student.</naming>';

export interface ChatEvents {
  /** Working, failed, the background tasks, the agent, its model or the permission policy changed. */
  changed(): void;
  /** The chat moved to another agent, whose session starts without the earlier messages. */
  switched(): void;
  /** The CLI no longer has this chat's conversation, so the agent starts without the earlier messages. */
  lost(): void;
  /** Something to show in the transcript. */
  notice(text: string): void;
  /** Something to show for a moment, outside the transcript. */
  warn(text: string): void;
}

/** What draws the chat's turns as they happen. Every call has already been filtered and recorded. */
export interface ChatView {
  /** A message was sent and waits for the agent to take it in; `queued` when it waits behind other work. */
  pending(id: string, context: ChatContext, queued: boolean): void;
  /** The agent took the message in; its turn is in the record. */
  user(id: string, turn: UserTurn): void;
  /** The message will never reach the agent; `stopped` when the student's Stop ended it. */
  dropped(id: string, error: string, stopped?: boolean): void;
  agentStart(): void;
  appendText(delta: string): void;
  /** The agent pointed at text in a note; its line has just ended, and the step is already in the record. */
  act(step: TourStep): void;
  tool(part: ToolPart): void;
  thinking(): void;
  usage(used: number, window: number): void;
  notice(event: NoticeEvent): void;
  /** Asks the student; drops the question once `signal` aborts. The turn keeps streaming meanwhile. */
  approve(request: ToolApprovalRequest, signal: AbortSignal): Promise<boolean>;
  /** Like `approve`, for the agent's questions; undefined when the student declines. */
  ask(questions: readonly AgentQuestion[], signal: AbortSignal): Promise<QuestionAnswers | undefined>;
  /** The agent turn ended; `index` is its place in the record. With `repairing`, the reply stays open to the three calls below until `settle`. */
  agentEnd(turn: AgentTurn, index: number, repairing: boolean): void;
  /** Waits for every figure of the reply that just ended; lists them in figure order. */
  repairableFailures(): Promise<FigureFailure[]>;
  /** Draws `fixes` in that reply, showing the error card of any that fails, and returns those that drew. */
  repair(fixes: ReadonlyMap<number, string>): Promise<ReadonlyMap<number, string>>;
  /** That reply is over: its held failures show their error cards and its footer appears. */
  settle(): void;
  background(tasks: readonly BackgroundTask[]): void;
}

interface ChatDeps {
  defaults: ChatDefaults;
  agents: Record<AgentId, AgentAdapter>;
  models: Record<AgentId, Promise<ModelOption[]>>;
  store: ChatStore;
  cwd: string;
}

interface Outgoing {
  context: ChatContext;
  resolve: (turns: AgentTurn[]) => void;
  reject: (error: Error) => void;
  deliver: (id: string) => Promise<void>;
  inFlight: boolean;
}

type OpenTurn =
  | { kind: 'reply'; turn: AgentTurn; filter: ReplyActions; first: boolean; written?: string }
  | { kind: 'repair'; turn: AgentTurn; repair: Repair };

type OpenReply = Extract<OpenTurn, { kind: 'reply' }>;

interface Repair {
  replyIndex: number;
  messageId: string;
  text: string;
  stopped: boolean;
  resolveReply: (reply?: string) => void;
}

/** One chat: its record, its agent session and its turns, built from the session's events. It is the only writer of the record. */
export class Chat {
  private chat: ChatRecord;
  private choices: Record<AgentId, ModelChoice>;
  private session!: ChatSession;
  private current: AgentId;
  private lastSentSession: AgentSession | null = null;
  private ownSession: AgentSession | null = null;
  private view: ChatView | null = null;
  private readonly outgoing = new Map<string, Outgoing>();
  private answered: { index: number; resolve: (turns: AgentTurn[]) => void }[] = [];
  private held: string[] = [];
  private readonly outbox = new SerialQueue();
  /** Agent, model and permission changes; one made during another applies after it, so the student's last pick wins. */
  private readonly changes = new SerialQueue();
  private writingTurn: OpenTurn | null = null;
  private cliTurn = false;
  private takenNotePath: string | undefined;
  private tasks: readonly BackgroundTask[] = [];
  private titleAsked: boolean;
  private idleWaiters: (() => void)[] = [];
  private settleWaiters: (() => void)[] = [];
  private replacing = 0;
  /** The store saves in order, so this ends after every earlier save. */
  private lastSave: Promise<void> = Promise.resolve();
  private titling: Promise<void> = Promise.resolve();
  private restartAtIdle = false;
  private closed = false;
  private hasFailed = false;
  private repair: Repair | null = null;

  constructor(record: ChatRecord, private readonly deps: ChatDeps, private readonly events: ChatEvents) {
    const { defaults } = deps;
    this.chat = record;
    this.current = record.agent;
    this.titleAsked = record.turns.length > 0;
    this.choices = Object.fromEntries(AGENT_IDS.map((id) => [
      id, id === record.agent ? record.choice ?? defaults.choice(id) : defaults.choice(id),
    ])) as Record<AgentId, ModelChoice>;
  }

  get record(): ChatRecord { return this.chat; }
  get turns(): readonly ChatTurn[] { return this.chat.turns; }
  /** Messages sent and not yet taken in, in send order. */
  get pending(): readonly ChatContext[] { return [...this.outgoing.values()].map(({ context }) => context); }
  get background(): readonly BackgroundTask[] { return this.tasks; }
  get agent(): AgentId { return this.current; }
  /** A CLI turn or repair runs, or a message is on its way to the agent. */
  get running(): boolean { return !this.idle; }
  get failed(): boolean { return this.hasFailed; }
  get permissionPolicy(): PermissionPolicy { return this.chat.permissionPolicy ?? 'inherit'; }
  get skillSyntax(): SkillSyntax { return this.deps.agents[this.current].skillSyntax; }

  models(agent: AgentId): Promise<ModelOption[]> { return this.deps.models[agent]; }
  choice(agent: AgentId): ModelChoice { return this.choices[agent]; }
  skills(): Promise<SkillOption[]> { return this.session.skills(); }

  /** Opens the session, resuming the saved conversation, and moves a saved model to its newest version. */
  open(): void {
    void this.replaceSession(this.current, this.chat.sessionId);
    void this.upgradeChoice();
  }

  /** Attaches the one view; attaching another detaches the first. Returns the detach. */
  attach(view: ChatView): () => void {
    this.view = view;
    return () => {
      if (this.view === view) this.view = null;
    };
  }

  /**
   * Sends one message. Resolves when the chat is idle, with the agent turns between this message and the next one.
   * Rejects when the message is dropped or the chat is closed.
   */
  send(context: ChatContext): Promise<AgentTurn[]> {
    return this.enqueue(context, async (id) => {
      const session = await this.session.open();
      const agent = this.deps.agents[this.current];
      const text = await turnText(context, { skillSyntax: agent.skillSyntax, fileMention: agent.fileMention, vaultRoot: this.deps.cwd });
      const asked = !this.titleAsked && !session.title;
      this.titleAsked = true;
      this.lastSentSession = session;
      this.chat = { ...this.chat, sessionId: session.id };
      session.send({ id, text: asked ? `${text}\n\n${TITLE_REQUEST}` : text, images: turnImages(context.attachments, this.deps.cwd) });
    });
  }

  /** Sends like `send`, for a caller that does not wait: a dropped message still reaches the view as `dropped`. */
  submit(context: ChatContext): void {
    this.send(context).catch(() => undefined);
  }

  /** Sends `context` to a session the caller made, whose events the chat records as it does its own session's. */
  play(context: ChatContext, session: AgentSession): Promise<AgentTurn[]> {
    return this.enqueue(context, async (id) => {
      const unsubscribe = session.subscribe((event) => this.receive(event, undefined));
      void this.whenSettled().then(unsubscribe);
      this.lastSentSession = session;
      session.send({ id, text: context.message });
    });
  }

  /** Resolves when no CLI turn or repair runs, no message is pending and no background task runs. */
  settled(): Promise<void> {
    return this.whenSettled();
  }

  /** Ends the running CLI turn, with any message already taken into it. Pending messages still run; background tasks keep running. */
  stop(): void {
    if (this.repair) this.repair.stopped = true;
    this.lastSentSession?.interrupt();
  }

  async stopTask(id: string): Promise<void> {
    await this.lastSentSession?.stopTask(id);
  }

  /** Saves the choice. The same agent takes it from its next turn; another agent gets a new session, without the old conversation, once the chat is idle. */
  async switchAgentAndChoose(agent: AgentId, choice: ModelChoice): Promise<void> {
    if (this.closed) return;
    this.choices = { ...this.choices, [agent]: choice };
    await this.changing(async () => {
      await this.deps.defaults.setChoice(agent, choice);
      if (this.closed) return;
      if (agent === this.current) return this.applyChoice(choice);
      await this.whileReplacing(async () => {
        await this.deps.defaults.setAgent(agent);
        if (this.closed) return;
        this.current = agent;
        this.chat = { ...this.chat, agent, choice, sessionId: undefined };
        this.events.switched();
        this.events.changed();
        const closed = this.replaceSession(agent);
        await this.saveUnlessEmpty();
        void this.upgradeChoice();
        await closed;
      });
    });
  }

  /** A running session keeps the overrides it was given, so returning to Inherit needs a new session that reads native settings again. */
  async choosePermission(permissionPolicy: PermissionPolicy): Promise<void> {
    if (this.closed || permissionPolicy === this.permissionPolicy) return;
    this.chat = { ...this.chat, permissionPolicy };
    this.events.changed();
    await this.changes.run(async () => {
      try {
        const restarted = this.restart();
        await this.saveUnlessEmpty();
        await restarted;
      } catch (error) {
        this.events.warn(`Could not change the permission policy: ${messageOf(error)}`);
      }
    });
  }

  async rate(index: number, rating: Rating | undefined): Promise<void> {
    if (this.chat.turns[index]?.role !== 'agent') return;
    const next = rateTurn(this.chat, index, rating);
    this.chat = next;
    try {
      await this.deps.store.save(next);
    } catch (error) {
      this.events.warn(`Could not save this rating: ${messageOf(error)}`);
    }
  }

  /**
   * Opens a new session, so the agent starts with the settings now in force, and resumes this chat's conversation in it.
   * It waits until the chat is idle, not for background tasks, which end with the old process.
   */
  async restart(): Promise<void> {
    if (this.closed || !this.session) return;
    await this.whileReplacing(() => this.replaceSession(this.current, this.chat.sessionId));
  }

  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    const error = new Error('The chat is closed');
    for (const { reject } of this.outgoing.values()) reject(error);
    this.outgoing.clear();
    this.held = [];
    if (this.writingTurn || this.cliTurn) this.endTurn('interrupted', this.session?.promptId);
    this.repair?.resolveReply();
    this.repair = null;
    this.cliTurn = false;
    this.checkIdle();
    await this.outbox.idle();
    await this.titling;
    await this.lastSave;
    await this.session?.close();
  }

  private enqueue(context: ChatContext, deliver: (id: string) => Promise<void>): Promise<AgentTurn[]> {
    if (this.closed) return Promise.reject(new Error('The chat is closed'));
    const id = crypto.randomUUID();
    return new Promise((resolve, reject) => {
      const queued = this.cliTurn || this.outgoing.size > 0 || this.replacing > 0 || this.repair !== null;
      this.outgoing.set(id, { context, resolve, reject, deliver, inFlight: false });
      this.hasFailed = false;
      this.view?.pending(id, context, queued);
      this.held.push(id);
      this.flush();
      this.events.changed();
    });
  }

  private flush(): void {
    if (this.replacing || this.repair) return;
    const ids = this.held;
    this.held = [];
    for (const id of ids) {
      const entry = this.outgoing.get(id);
      if (!entry) continue;
      entry.inFlight = true;
      void this.outbox.run(() => entry.deliver(id)).catch((error: unknown) => {
        this.hasFailed = true;
        this.events.notice(`Could not send this message: ${messageOf(error)}`);
        this.receive({ type: 'dropped', ids: [id], error: messageOf(error) }, undefined);
      });
    }
  }

  private receive(event: AgentEvent, promptId: string | undefined): void {
    if (this.closed) return;
    const before = this.changeKey();
    switch (event.type) {
      case 'user':
        if (event.id === this.repair?.messageId) this.repairTaken(this.repair);
        else this.taken(event.id);
        break;
      case 'dropped':
        if (this.repair && event.ids.includes(this.repair.messageId)) this.repair.resolveReply();
        for (const id of event.ids) {
          const entry = this.outgoing.get(id);
          if (!entry) continue;
          this.outgoing.delete(id);
          entry.reject(new Error(event.error));
          this.view?.dropped(id, event.error, event.stopped);
        }
        break;
      case 'text': {
        const open = this.openTurnForOutput(promptId);
        if (open.kind === 'repair') open.repair.text += event.delta;
        else this.show(open, open.filter.push(event.delta));
        break;
      }
      case 'tool': {
        const open = this.openTurnForOutput(promptId);
        open.turn = recordEvent(open.turn, event);
        this.view?.tool(event);
        break;
      }
      case 'thinking':
        if (this.openTurnForOutput(promptId).kind === 'reply') this.view?.thinking();
        break;
      case 'approval': {
        this.openTurnForOutput(promptId);
        const asked = this.view?.approve(event.request, event.signal) ?? Promise.resolve(false);
        void asked.then(event.answer, () => event.answer(false));
        break;
      }
      case 'question': {
        this.openTurnForOutput(promptId);
        const asked = this.view?.ask(event.questions, event.signal) ?? Promise.resolve(undefined);
        void asked.then(event.answer, () => event.answer(undefined));
        break;
      }
      case 'usage':
        this.view?.usage(event.used, event.window);
        break;
      case 'notice':
        this.view?.notice(event);
        break;
      case 'done': {
        const repairTurn = this.writingTurn?.kind === 'repair';
        this.cliTurn = false;
        if (event.detail) console.error(`Vicher: ${event.error ?? 'the agent failed'}\n${event.detail}`);
        if (this.writingTurn || event.status !== 'completed') this.endTurn(event.status, promptId, event.error);
        if (event.status === 'failed') {
          if (!repairTurn) this.hasFailed = true;
          // The CLI may have died with the turn, which Chat cannot see, so a new process resumes the conversation.
          this.restartAtIdle = true;
        }
        break;
      }
      case 'background':
        this.tasks = event.tasks;
        this.view?.background(event.tasks);
        break;
    }
    this.checkIdle();
    if (this.changeKey() !== before) this.events.changed();
  }

  private changeKey(): string {
    return `${this.running} ${this.hasFailed} ${this.tasks.map(({ id }) => id).join()}`;
  }

  private taken(id: string): void {
    const entry = this.outgoing.get(id);
    if (!entry) return;
    if (this.writingTurn) this.endTurn('steered');
    this.outgoing.delete(id);
    const { context } = entry;
    const turn: UserTurn = {
      role: 'user',
      message: context.message,
      ...(quoteOf(context.selection) ? { quote: quoteOf(context.selection) } : {}),
      ...(context.attachments.length ? { attachments: [...context.attachments] } : {}),
      at: Date.now(),
    };
    const first = !this.chat.turns.length;
    this.commit({
      ...this.chat,
      choice: this.choices[this.current],
      title: first ? turnTitle(turn) : this.chat.title,
      turns: [...this.chat.turns, turn],
    });
    this.answered.push({ index: this.chat.turns.length - 1, resolve: entry.resolve });
    this.cliTurn = true;
    this.takenNotePath = context.note?.path;
    this.view?.user(id, turn);
  }

  private openTurnForOutput(promptId: string | undefined): OpenTurn {
    this.cliTurn = true;
    return this.startTurn(promptId);
  }

  private startTurn(promptId: string | undefined): OpenTurn {
    if (!this.writingTurn) {
      const first = !this.chat.turns.some((turn) => turn.role === 'agent');
      this.writingTurn = { kind: 'reply', turn: { role: 'agent', parts: [], status: 'interrupted', at: 0, ...(promptId ? { prompt: promptId } : {}) }, filter: new ReplyActions(), first };
      this.view?.agentStart();
    }
    return this.writingTurn;
  }

  private show(open: OpenReply, parts: ShownPart[]): void {
    for (const part of parts) {
      if ('text' in part) {
        open.turn = recordEvent(open.turn, { type: 'text', delta: part.text });
        this.view?.appendText(part.text);
      } else if (part.action.name === 'Title') {
        if (open.first) open.written ??= part.action.params.text;
      } else {
        const path = part.action.params.path ?? this.takenNotePath;
        if (!path) continue;
        const step: TourStep = { ...part.action.params, path };
        open.turn = addPart(open.turn, { type: 'highlight', step });
        this.view?.act(step);
      }
    }
  }

  private endTurn(status: AgentTurnStatus | TurnStatus, promptId?: string, error?: string): void {
    const open = this.startTurn(promptId);
    if (open.kind === 'repair') {
      this.writingTurn = null;
      this.changeTurn(open.repair.replyIndex, () => open.turn);
      open.repair.resolveReply(status === 'completed' ? open.repair.text : undefined);
      return;
    }
    this.show(open, open.filter.flush());
    this.writingTurn = null;
    const turn: AgentTurn = { ...open.turn, status, ...(error ? { error } : {}), at: Date.now() };
    this.commit({ ...this.chat, turns: [...this.chat.turns, turn] });
    const index = this.chat.turns.length - 1;
    const repairing = this.mayRepair(status);
    this.view?.agentEnd(turn, index, repairing);
    if (open.first) this.titling = this.retitle(open.written);
    if (repairing) this.startRepair(index);
  }

  private mayRepair(status: AgentTurnStatus): boolean {
    return status === 'completed' && !this.repair && this.view !== null && !this.tasks.length
      && this.lastSentSession === this.ownSession && !this.anyInFlight && !this.continuesSteered;
  }

  /** The last reply continues a steered one. The CLI may count the two as one reply, so a figure number could name the wrong figure. */
  private get continuesSteered(): boolean {
    const earlier = this.chat.turns.slice(0, -1).findLast((turn) => turn.role === 'agent');
    return earlier?.role === 'agent' && earlier.status === 'steered';
  }

  /** Set in the tick the reply ends, so the chat never reads as idle between the reply and its repair. */
  private startRepair(index: number): void {
    const repair: Repair = { replyIndex: index, messageId: crypto.randomUUID(), text: '', stopped: false, resolveReply: () => undefined };
    this.repair = repair;
    void this.runRepair(repair, this.view!);
  }

  private async runRepair(repair: Repair, view: ChatView): Promise<void> {
    try {
      await this.repairFigures(repair, view);
    } catch (error) {
      console.error('Vicher: the figure repair failed', error);
    }
    if (!this.closed) this.endRepair();
  }

  private async repairFigures(repair: Repair, view: ChatView): Promise<void> {
    const attached = (): boolean => !this.closed && this.view === view;
    const failures = await view.repairableFailures();
    if (!attached() || !failures.length || repair.stopped) return;
    const reply = await this.hiddenTurn(repair, failures);
    if (reply === undefined || !attached()) return;
    const fixes = repairFixes(reply, failures);
    if (!fixes) return;
    const drawn = await view.repair(fixes);
    if (attached()) this.changeTurn(repair.replyIndex, (turn) => applyFixes(turn, drawn));
  }

  private hiddenTurn(repair: Repair, failures: readonly FigureFailure[]): Promise<string | undefined> {
    return new Promise((resolve) => {
      repair.resolveReply = resolve;
      this.lastSentSession?.send({ id: repair.messageId, text: repairMessage(failures) });
    });
  }

  private repairTaken(repair: Repair): void {
    if (this.writingTurn) this.endTurn('steered');
    this.writingTurn = { kind: 'repair', turn: this.chat.turns[repair.replyIndex] as AgentTurn, repair };
    this.cliTurn = true;
    // A Stop before this was ignored: the CLI interrupts only a running turn.
    if (repair.stopped) this.lastSentSession?.interrupt();
  }

  private endRepair(): void {
    this.repair = null;
    // After the repair clears, so the view does not read as working and draw a waiting line for one tick.
    this.view?.settle();
    // Before the flush, so a restart at idle holds the waiting messages for the new session.
    this.checkIdle();
    this.flush();
    this.events.changed();
  }

  private changeTurn(index: number, change: (turn: AgentTurn) => AgentTurn): void {
    this.commit({ ...this.chat, turns: this.chat.turns.map((turn, i) => (i === index && turn.role === 'agent' ? change(turn) : turn)) });
  }

  private async retitle(written: string | undefined): Promise<void> {
    const title = (await this.ownSession?.title?.().catch(() => undefined)) ?? written;
    if (!title || title === this.chat.title) return;
    this.commit({ ...this.chat, title });
  }

  private commit(next: ChatRecord): void {
    this.chat = { ...next, updatedAt: Date.now() };
    const saved = this.chat;
    this.lastSave = this.deps.store.save(saved).catch((error: unknown) => this.events.warn(`Could not save this chat: ${messageOf(error)}`));
  }

  private get idle(): boolean {
    return !this.repair && !this.cliTurn && !this.anyInFlight;
  }

  private get anyInFlight(): boolean {
    return [...this.outgoing.values()].some(({ inFlight }) => inFlight);
  }

  private checkIdle(): void {
    if (!this.idle) return;
    const answered = this.answered;
    this.answered = [];
    for (const { index, resolve } of answered) {
      const after = this.chat.turns.slice(index + 1);
      const next = after.findIndex((turn) => turn.role === 'user');
      resolve((next < 0 ? after : after.slice(0, next)).filter((turn): turn is AgentTurn => turn.role === 'agent'));
    }
    const idle = this.idleWaiters;
    this.idleWaiters = [];
    for (const wake of idle) wake();
    if (this.restartAtIdle && !this.closed) {
      this.restartAtIdle = false;
      void this.restart();
    }
    if (this.tasks.length && !this.closed) return;
    const settled = this.settleWaiters;
    this.settleWaiters = [];
    for (const wake of settled) wake();
  }

  private whenIdle(): Promise<void> {
    return this.idle || this.closed ? Promise.resolve() : new Promise((resolve) => this.idleWaiters.push(resolve));
  }

  private whenSettled(): Promise<void> {
    return (this.idle && !this.tasks.length) || this.closed ? Promise.resolve() : new Promise((resolve) => this.settleWaiters.push(resolve));
  }

  private async whileReplacing(work: () => Promise<void>): Promise<void> {
    this.replacing++;
    try {
      await this.whenIdle();
      await work();
    } finally {
      this.replacing--;
      if (!this.closed) this.flush();
    }
  }

  private replaceSession(agent: AgentId, resume?: string): Promise<void> {
    const previous = this.session as ChatSession | undefined;
    this.restartAtIdle = false;
    this.ownSession = null;
    this.lastSentSession = null;
    const session: ChatSession = new ChatSession(this.deps.agents[agent], () => this.choice(agent), {
      cwd: this.deps.cwd,
      resume,
      permissionPolicy: this.permissionPolicy,
      onLost: () => {
        if (!this.closed && this.session === session) this.events.lost();
      },
      onOpen: (opened) => {
        if (this.session !== session) return;
        this.ownSession = opened;
        opened.subscribe((event) => {
          if (this.session === session) this.receive(event, session.promptId);
        });
      },
    });
    this.session = session;
    if (this.tasks.length) {
      for (const { id, description } of this.tasks) this.view?.notice({ type: 'notice', task: id, description, status: 'stopped', text: 'The agent restarted' });
      this.tasks = [];
      this.view?.background([]);
    }
    void session.open().catch((error: unknown) => {
      if (!this.closed && this.session === session) {
        this.hasFailed = true;
        this.events.notice(`Could not open the agent: ${messageOf(error)}`);
        this.events.changed();
      }
    });
    return previous?.close() ?? Promise.resolve();
  }
  private async upgradeChoice(): Promise<void> {
    const agent = this.current;
    const choice = this.choices[agent];
    const latest = (await this.models(agent)).find((option) => option.name === choice.name);
    if (!latest || latest.id === choice.model) return;
    const next = { ...choice, model: latest.id };
    await this.changing(async () => {
      const pickedMeanwhile = this.choices[agent] !== choice || agent !== this.current;
      if (pickedMeanwhile) return;
      const defaultHeldOldModel = this.deps.defaults.choice(agent).model === choice.model;
      if (defaultHeldOldModel) await this.deps.defaults.setChoice(agent, next);
      if (this.closed) return;
      await this.applyChoice(next);
    });
  }

  private async applyChoice(choice: ModelChoice): Promise<void> {
    this.choices = { ...this.choices, [this.current]: choice };
    this.chat = { ...this.chat, choice };
    this.events.changed();
    await this.session.setModel(choice);
    if (this.closed) return;
    await this.saveUnlessEmpty();
  }

  private async saveUnlessEmpty(): Promise<void> {
    if (this.chat.turns.length) await this.deps.store.save(this.chat);
  }

  private changing(work: () => Promise<void>): Promise<void> {
    return this.changes.run(async () => {
      if (this.closed) return;
      try {
        await work();
      } catch (error) {
        this.events.warn(`Could not switch the model: ${messageOf(error)}`);
      }
    });
  }
}
