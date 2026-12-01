import { api } from './client';
import type { ItemMessage } from './types';

// DAR-504: Raj replies and reacts in Slack from the Desk. The paths and guard header follow DAR-504's
// description; `READY` stays false until DAR-504 lands and its notes confirm them. Vite dev can preview
// the UI with localStorage darbar.slackActions = 'preview' (requests still go to these paths).
const READY = false;
export const SLACK_ACTIONS = {
  reply: '/desk/slack/reply',
  reaction: '/desk/slack/reaction',
  // CSRF: the server requires this header plus JSON content type and a same-origin Origin
  header: { 'x-darbar-intent': 'raj-send' },
} as const;

const preview = () => {
  if (!import.meta.env.DEV) return false;
  try { return localStorage.getItem('darbar.slackActions') === 'preview'; } catch { return false; }
};
export const slackActionsOn = () => READY || preview();

export type ReplyBody = { itemId: string; sourceKey: string; text: string; alsoToChannel?: boolean };
export type ReactionBody = { itemId: string; sourceKey: string; ts: string; name: string };

export const sendReply = (body: ReplyBody) =>
  api.post<{ message?: ItemMessage }>(SLACK_ACTIONS.reply, body, { headers: SLACK_ACTIONS.header }).then(r => r.data);

export const setReaction = (on: boolean, body: ReactionBody) =>
  (on
    ? api.post(SLACK_ACTIONS.reaction, body, { headers: SLACK_ACTIONS.header })
    : api.delete(SLACK_ACTIONS.reaction, { data: body, headers: SLACK_ACTIONS.header })
  ).then(r => r.data as unknown);
