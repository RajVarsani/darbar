import { config } from '@darbar/core';
import { fetchDarbar } from './agent';

const REVIEW_PROJECT = 'REV';
const ACTIVE_REVIEW_STATUSES = new Set(['todo', 'in_progress', 'in_review', 'qa', 'blocked']);
const READY = /^(?:all fixed|(?:now )?fixed(?: it| now)?|addressed(?: all)?(?: (?:the )?(?:feedback|comments|findings))?|ready for (?:re-?review|another review)|please re-?review)[.!]*$/i;
const PR_URL = /https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+(?![\w-])/gi;

interface ReviewMention {
  channel: string;
  ts: string;
  user?: string;
  thread_ts?: string;
  text?: string;
  files?: unknown[];
}

interface ReviewTask {
  shortId: string;
  origin?: string;
  status?: string;
  parentTaskId?: string | null;
  title?: string;
  description?: string;
}

function replyPermalink(origin: string | undefined, channel: string, threadTs: string, replyTs: string): string | null {
  if (!origin) return null;
  try {
    const root = new URL(origin);
    if (root.protocol !== 'https:' || !root.hostname.endsWith('.slack.com') ||
        root.pathname !== `/archives/${channel}/p${threadTs.replace('.', '')}`) return null;
    return `${root.origin}/archives/${channel}/p${replyTs.replace('.', '')}`;
  } catch {
    return null;
  }
}

// Match only a review the team already tied to this exact Slack thread and PR.
function matchReview(task: ReviewTask, message: ReviewMention, rootPRs: Set<string>) {
  if (!/^REV-\d+$/.test(task.shortId) || task.parentTaskId || !ACTIVE_REVIEW_STATUSES.has(task.status ?? '')) return null;
  const permalink = replyPermalink(task.origin, message.channel, message.thread_ts!, message.ts);
  if (!permalink) return null;
  const pr = [...`${task.title ?? ''}\n${task.description ?? ''}`.matchAll(PR_URL)]
    .find(([url]) => rootPRs.has(url.toLowerCase()))?.[0];
  return pr ? { taskRef: task.shortId, permalink, pr } : null;
}

export async function forwardPRFollowUp(
  client: { conversations: { replies(args: { channel: string; ts: string; limit: number }): Promise<{ messages?: Array<{ ts?: string; user?: string; bot_id?: string; subtype?: string; text?: string }> }> } },
  message: ReviewMention,
  selfUser: string,
  recordItem?: (summary: string, project: string) => Promise<{ reply: string | null }>,
): Promise<{ reply: string | null } | null> {
  const { channel, ts, thread_ts: threadTs, user } = message;
  const raw = message.text ?? '';
  if (!config.gabbarPRReviewChannelId || channel !== config.gabbarPRReviewChannelId ||
      !selfUser || !raw.includes(`<@${selfUser}>`) || !user || message.files?.length ||
      !threadTs || threadTs === ts || !/^\d+\.\d+$/.test(threadTs) || !/^\d+\.\d+$/.test(ts)) return null;
  const ready = raw.replace(/<@[A-Z0-9]+>/g, '').replace(/\s+/g, ' ').trim();
  if (!READY.test(ready)) return null;

  const thread = await client.conversations.replies({ channel, ts: threadTs, limit: 1 }).catch(() => null);
  const failed = (reason: string) => ({ reply: `Couldn't queue this for PR Reviews: ${reason}` });
  if (!thread) return failed('I couldn’t verify the Slack thread. Tag me again to retry.');
  const root = thread.messages?.[0];
  if (root?.ts !== threadTs || root.user !== user || root.bot_id || root.subtype) return null;
  const rootPRs = new Set([...(root.text ?? '').matchAll(PR_URL)].map(([url]) => url.toLowerCase()));
  if (!rootPRs.size) return null;

  let review: ReturnType<typeof matchReview> = null;
  for (let offset = 0; ;){
    const page = await fetchDarbar(`/tasks?project=${REVIEW_PROJECT}&open=true&offset=${offset}`);
    const data = page.reachable && page.status === 200 ? page.json : null;
    if (!Array.isArray(data?.tasks)) return failed('I couldn’t check the review board. Tag me again to retry.');
    for (const task of data.tasks as ReviewTask[]){
      const match = matchReview(task, message, rootPRs);
      if (!match) continue;
      if (review) return failed('more than one open review matches this thread.');
      review = match;
    }
    if (!data.truncated) break;
    if (typeof data.nextOffset !== 'number' || data.nextOffset <= offset) return failed('the review search was incomplete.');
    offset = data.nextOffset;
  }
  if (!review) return null;
  if (recordItem) return recordItem(`Re-review ${review.pr} (${review.taskRef}) after the author addressed the findings.`, REVIEW_PROJECT);

  const project = await fetchDarbar(`/projects/${REVIEW_PROJECT}/context`);
  const context = project.reachable && project.status === 200 ? project.json : null;
  const t3 = context?.t3 as { enabled?: boolean; dir?: string } | null;
  if (!config.t3Enabled || !t3?.enabled || !t3.dir?.startsWith('/') || !context?.t3ThreadId || context.archivedAt) {
    return failed('REV’s T3 outbox has no active destination.');
  }
  // Keep the Slack permalink as evidence without a Slack reply target for later triage.
  const payload = {
    taskRef: review.taskRef,
    type: 'idea',
    author: 'Gabbar',
    authorType: 'agent',
    body: `The Slack thread author marked ${review.pr} ready for another review on ${review.taskRef}.\nSlack user: ${user}. Reply: ${review.permalink}\n\n${ready}`,
    idempotencyKey: `gabbar:${channel}:${ts}:pr-follow-up`,
  };
  let filed = await fetchDarbar('/feedback', 'POST', payload);
  const retrying = !filed.reachable || (filed.status === 200 && typeof filed.json.shortId !== 'string');
  if (retrying) filed = await fetchDarbar('/feedback', 'POST', payload);
  if (!filed.reachable || filed.status !== 200 || typeof filed.json.shortId !== 'string') {
    return failed('the feedback write did not confirm. Check REV for this update before posting it again.');
  }
  return { reply: filed.json.idempotent && !retrying ? null : `Queued for PR Reviews (${filed.json.shortId}).` };
}
