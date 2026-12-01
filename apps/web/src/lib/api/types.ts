export type ItemState = 'needs_you' | 'needs_routing' | 'with_orchestrator' | 'waiting' | 'done';
export type TaskStatus = 'backlog' | 'todo' | 'in_progress' | 'in_review' | 'qa' | 'blocked' | 'done' | 'cancelled';
export type TaskType = 'feature' | 'bug' | 'chore' | 'review' | 'regression';
export type Outcome = 'resolved' | 'rejected' | 'needs_clarification';

export interface ItemSource {
  kind: 'slack' | 'linear' | 'github' | string;
  id: string;
  label: string;
  permalink?: string;
  channel?: string;
  threadTs?: string;
  fromTs?: string;
  toTs?: string;
  identifier?: string;
  event?: string;
  detail?: string;
  // DAR-493: one source per thread / PR / issue; every field below is optional so older servers still render
  conversationId?: string;
  absorbedIds?: string[];
  intakeTs?: string[];
  repo?: string;
  prNumber?: number;
  reviewId?: string;
  prState?: string;
  author?: string;
  state?: string;
  title?: string;
  reviews?: { reviewId: string; author: string; state: string; permalink: string }[];
  issueId?: string;
  updates?: { event: string; detail: string; permalink: string }[];
}

export interface SlackReaction { name: string; users: string[]; count?: number }
export interface SlackPerson { name: string; avatarUrl: string | null }

export interface ItemMessage {
  ts: string;
  user?: string;
  userName?: string;
  text?: string;
  via?: 'raj' | 'gabbar' | null;
  sourceId?: string;
  bot?: boolean;
  reactions?: SlackReaction[];
  // DAR-493
  author?: { id: string | null; name: string; avatarUrl: string | null };
  sourceThreadTs?: string;
}

export interface ReplyDraft { sourceId: string; outcome: Outcome; text: string; sentAt?: string }

// DAR-483 fields; absent on servers older than b7f84a2, so every reader treats them as optional
export type Turn = 'you' | 'them' | 'agent' | 'none' | 'done';
export interface WaitingOn { who: string; userId: string | null; since: string }

export interface InboxItem {
  id: string;
  title: string;
  summary: string;
  why?: string | null;
  state: ItemState;
  project: string | null;
  orchestrator: string | null;
  taskRef: string | null;
  sources: ItemSource[];
  messages: ItemMessage[];
  lastActivityTs: string;
  closedAt: string | null;
  closedBy: string | null;
  replyDraft?: ReplyDraft;
  turn?: Turn;
  turnWhy?: string;
  needsYou?: boolean;
  waitingOn?: WaitingOn | null;
  openAsk?: string;
  // DAR-493: resolve <@U..> and <#C..> in message text
  users?: Record<string, SlackPerson>;
  channels?: Record<string, { name: string }>;
}

// an agent's open question to Raj (GET /desk/items `asks`, GET /desk/asks)
export interface DeskAsk {
  kind: 'ask';
  id: string;
  taskRef: string;
  itemId: string | null;
  orchestrator: string;
  orchestratorName: string;
  taskTitle: string;
  taskStatus: TaskStatus;
  text: string;
  options: string[];
  askedAt: string;
  lastActivityTs: string;
  now: TaskNow | null;
  t3Link: string | null;
}

export interface OrchestratorRef { prefix: string; name: string; capId: string }

export interface InboxStatus {
  enabled: boolean;
  lastSyncAt: string | null;
  lastError: string | null;
  backfillComplete: boolean;
  warnings?: string[];
  triage?: { untriaged?: number };
}

export interface InboxPayload {
  items: InboxItem[];
  orchestrators: OrchestratorRef[];
  status: InboxStatus;
  names: Record<string, string>;
  asks?: DeskAsk[];
}

export interface ReviewLane { lane: string; label?: string; manager: string }
export interface CrewMember { name: string; kind: string; brief?: string; trigger?: string }

export interface Orchestrator {
  _id: string;
  name: string;
  prefix: string;
  capId: string;
  repos: string[];
  crew?: CrewMember[];
  pipeline?: { autoAdvance?: boolean; reviews?: ReviewLane[] };
  counts: { tasks: number; done: number; cancelled: number; pendingFb: number };
  t3Link?: string | null;
  t3ThreadId?: string | null;
  linearUrl?: string | null;
  boardUrl?: string | null;
  archivedAt?: string | null;
  createdAt: string;
  rank?: number;
}

export interface Task {
  _id: string;
  projectId: string;
  shortId: string;
  parentTaskId: string | null;
  title: string;
  description?: string;
  status: TaskStatus;
  type: TaskType;
  lane: string | null;
  lanes?: string[];
  assignee: string | null;
  assigneeType?: 'agent' | 'human';
  blocker: string | null;
  notes?: string;
  commits?: string[];
  dispatchedAt?: string | null;
  t3Link?: string | null;
  createdAt: string;
  updatedAt: string;
  ask?: TaskAsk;
  now?: TaskNow;
}

export interface TaskAsk { text: string; options?: string[]; askedAt: string; answeredAt: string | null; answer: string | null }
export interface TaskNow { text: string; at: string }

export interface Feedback {
  _id: string;
  shortId: string;
  taskShortId?: string | null;
  author: string;
  authorType: 'human' | 'agent';
  type: string;
  body: string;
  status: string;
  createdAt: string;
  updatedAt: string;
  resolvedTaskShortId?: string | null;
}

export interface BoardEvent { _id: string; taskId?: string | null; text: string; at: string }

export interface BoardPayload {
  rev: number;
  project: Orchestrator & { stakeholders?: unknown[] };
  tasks: Task[];
  feedback: Feedback[];
  events: BoardEvent[];
}

export interface TaskPage { total: number; truncated: boolean; tasks: Task[] }

export interface SystemService { name: string; ok: boolean; detail: string }
export interface CtxThread { threadId: string; title: string; pct: number; phase: string; label: string; project: string | null; updatedAt: string }
export interface SystemPayload { at: string; services: SystemService[]; ctxwatch?: { heartbeatAgeSec: number; threads: CtxThread[] } }

export type Trust = 'observed' | 'verified';
export interface MemoryObservation { id: string; at: string; trust: Trust; text: string; source?: string }
export interface MemoryNode { id: string; trust: Trust; name: string; type: string; project: string | null; observations: MemoryObservation[] }
export interface MemoryList { nodes: MemoryNode[]; total: number; limit: number; offset: number }
