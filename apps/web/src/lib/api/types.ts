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
  entity?: 'issue' | 'project';
  slugId?: string;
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
  // DAR-546: metadata only; image bytes come from slackFileUrl
  files?: SlackFile[];
  // DAR-553: Slack's rich_text elements (lists, quotes, code blocks, inline styles); text is the fallback
  blocks?: SlackRichElement[];
}

export type SlackRichInline = { type: string; text?: string; url?: string; user_id?: string; usergroup_id?: string; channel_id?: string; name?: string; range?: string; timestamp?: number; fallback?: string; value?: string; style?: { bold?: boolean; italic?: boolean; strike?: boolean; code?: boolean } };
export type SlackRichElement =
  | { type: 'rich_text_section' | 'rich_text_quote' | 'rich_text_preformatted'; elements: SlackRichInline[] }
  | { type: 'rich_text_list'; style: 'ordered' | 'bullet'; indent?: number; offset?: number; elements: { type: 'rich_text_section'; elements: SlackRichInline[] }[] };

export interface SlackFile { id: string; name: string; mimetype: string; size: number }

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
  // DAR-521: the AI topic (2-6 words), the living one-line summary and who owes the next move; present once the server half lands
  topic?: string | null;
  nextOwner?: string | null;
  summaryAt?: string | null; // set when topic/summary/nextOwner were written; then `summary` is the living one
  askSummary?: string;
  // DAR-540: what finishes the matter; doneWhenBy 'raj' when Raj wrote it (the AI never replaces it)
  doneWhen?: string | null;
  doneWhenBy?: 'ai' | 'raj' | null;
  raisedBy?: string | null;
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

// DAR-550: open tickets per status from GET /orchestrators, review children excluded
export type OpenCounts = Record<'todo' | 'in_progress' | 'in_review' | 'blocked', number>;

export interface Orchestrator {
  _id: string;
  name: string;
  prefix: string;
  capId: string;
  repos: string[];
  crew?: CrewMember[];
  pipeline?: { autoAdvance?: boolean; reviews?: ReviewLane[] };
  counts: { tasks: number; done: number; cancelled: number; pendingFb: number; open?: OpenCounts };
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

// DAR-508: GET /desk/items/:id/sources/:sourceId/pr (local only). Fields may be missing on older servers.
export interface PrPerson { login: string; avatarUrl: string | null }
export interface PrReviewComment { id: string; author: PrPerson; body: string; createdAt: string; url: string; diffHunk: string }
export interface PrReviewThread { id: string; path: string; line: number | null; startLine: number | null; resolved: boolean; outdated: boolean; comments: PrReviewComment[] }
export type PrReviewState = 'approved' | 'changes_requested' | 'commented' | 'dismissed' | 'pending';
export type PrTimelineEntry =
  | { type: 'comment'; id: string; at: string; author: PrPerson; body: string; url: string }
  | { type: 'review'; id: string; at: string; author: PrPerson; state: PrReviewState; body: string; url: string; threads: PrReviewThread[] }
  | { type: 'review_threads'; id: string; at: string; threads: PrReviewThread[] }
  | { type: 'commit'; at: string; sha: string; message: string; author: PrPerson; url: string }
  | { type: 'force_push'; at: string; actor: PrPerson; before: string | null; after: string | null }
  | { type: 'merged' | 'closed' | 'reopened' | 'ready_for_review' | 'converted_to_draft'; at: string; actor: PrPerson | null; commit?: string | null };
export interface PrDetail {
  pr: {
    repo: string; number: number; url: string; title: string; body: string;
    state: 'open' | 'draft' | 'merged' | 'closed'; draft: boolean; merged: boolean;
    author: PrPerson; mergedBy: PrPerson | null; base: string; head: string;
    createdAt: string; updatedAt: string; mergedAt: string | null; closedAt: string | null;
    additions: number; deletions: number; changedFiles: number; labels?: { name: string; color: string }[];
  };
  timeline?: PrTimelineEntry[];
  files?: { path: string; additions: number; deletions: number; changeType: string }[];
  checks?: { state: string | null; total: number; runs: { name: string; status: string; conclusion: string | null; url: string | null }[] };
  truncated?: Partial<Record<'comments' | 'reviews' | 'threads' | 'commits' | 'files' | 'events', boolean>>;
  fetchedAt?: string;
}

// DAR-517: GET /desk/items/:id/sources/:sourceId/linear (local only). Every field may be missing on an older server.
export interface LinPerson { name: string; avatarUrl: string | null }
export interface LinState { name: string; type: string; color: string | null }
export interface LinLabel { name: string; color: string | null }
export interface LinIssueRef { identifier: string; title: string; url: string | null; state: LinState | null; assignee: LinPerson | null }
export type LinChange =
  | { field: 'state'; from: LinState | null; to: LinState | null }
  | { field: 'assignee'; from: LinPerson | null; to: LinPerson | null }
  | { field: 'priority' | 'title' | 'project' | 'cycle' | 'parent' | 'dueDate'; from: string | null; to: string | null }
  | { field: 'estimate'; from: number | null; to: number | null }
  | { field: 'labels'; added: LinLabel[]; removed: LinLabel[] }
  | { field: 'archived'; to: boolean };
export interface LinReply { id: string; at: string; author: LinPerson | null; body: string; url: string | null; editedAt: string | null }
export type LinTimelineEntry =
  | ({ type: 'comment'; replies: LinReply[] } & LinReply)
  | { type: 'history'; id: string; at: string; actor: LinPerson | null; changes: LinChange[] };
export interface LinearIssueDetail {
  kind: 'issue'; id: string; identifier: string; url: string | null; title: string; description: string;
  state: LinState | null; priority?: { value: number | null; label: string | null };
  assignee: LinPerson | null; creator?: LinPerson | null;
  team?: { key: string; name: string } | null;
  project?: { name: string; slugId: string; url: string | null } | null;
  cycle?: { number: number | null; name: string | null; startsAt: string | null; endsAt: string | null } | null;
  labels?: LinLabel[]; estimate?: number | null; dueDate?: string | null;
  createdAt?: string | null; updatedAt?: string | null; completedAt?: string | null; canceledAt?: string | null;
  parent?: LinIssueRef | null; children?: LinIssueRef[];
  attachments?: { id: string; title: string; subtitle: string | null; url: string | null; sourceType: string | null; createdAt: string | null }[];
  linkedPrs?: { repo: string; number: number; url: string; title: string }[];
  timeline?: LinTimelineEntry[];
  truncated?: Record<string, boolean>;
}
export type LinHealth = 'onTrack' | 'atRisk' | 'offTrack';
export interface LinearProjectDetail {
  kind: 'project'; id: string; slugId: string; name: string; url: string | null; description: string; content: string;
  color: string | null; icon: string | null; status: LinState | null; priority: number | null; progress: number; health: LinHealth | null;
  startDate: string | null; targetDate: string | null; createdAt?: string | null; updatedAt?: string | null; completedAt?: string | null;
  lead: LinPerson | null; members?: LinPerson[]; teams?: { key: string; name: string }[];
  milestones?: { id: string; name: string; description: string | null; targetDate: string | null }[];
  updates?: { id: string; body: string; health: LinHealth | null; createdAt: string | null; url: string | null; author: LinPerson | null }[];
  issues?: LinIssueRef[];
  truncated?: Record<string, boolean>;
}
export type LinearDetail = LinearIssueDetail | LinearProjectDetail;
