import { api } from './client';
import type { ItemMessage, SlackReaction } from './types';

// DAR-504: Raj replies and reacts in Slack from the Desk (apps/server/src/slack-send.ts).
// The server also needs DESK_SLACK_SEND=on; while it is off every route answers 404 and the box shows that error.
const READY = true;
export const SLACK_ACTIONS = {
  reply: '/desk/slack/reply',
  reaction: '/desk/slack/reaction',
  upload: '/desk/slack/upload',
  // CSRF: this header plus JSON; the browser adds the same-origin Origin and Sec-Fetch-Site the server checks
  headers: { 'x-darbar-intent': 'raj-send', 'content-type': 'application/json' },
} as const;

export const slackActionsOn = () => READY;

export type ReplyBody = { itemId: string; sourceKey: string; text: string; alsoToChannel?: boolean };
export type UploadBody = { itemId: string; sourceKey: string; text?: string; files: { name: string; type: string; data: string }[] };
export type ReactionBody = { itemId: string; sourceKey: string; ts: string; name: string };
export type ReplyResult = { message?: ItemMessage | null; turn?: string; turnWhy?: string; needsYou?: boolean; warning?: string };
export type ReactionResult = { ok?: boolean; ts?: string; name?: string; on?: boolean; reactions?: SlackReaction[] };

export const sendReply = (body: ReplyBody) =>
  api.post<ReplyResult>(SLACK_ACTIONS.reply, body, { headers: SLACK_ACTIONS.headers }).then(r => r.data);

export const setReaction = (on: boolean, body: ReactionBody) =>
  (on
    ? api.post<ReactionResult>(SLACK_ACTIONS.reaction, body, { headers: SLACK_ACTIONS.headers })
    : api.delete<ReactionResult>(SLACK_ACTIONS.reaction, { data: body, headers: SLACK_ACTIONS.headers })
  ).then(r => r.data);

// DAR-546: images Raj attaches post into the same thread as him; the server reads the thread from the item
export const sendImages = (body: UploadBody) =>
  api.post<ReplyResult>(SLACK_ACTIONS.upload, body, { headers: SLACK_ACTIONS.headers }).then(r => r.data);

// local-only stream of a Slack image a message on this item holds; no token anywhere in it
export const slackFileUrl = (itemId: string, fileId: string) => `${api.defaults.baseURL}/desk/slack-file/${encodeURIComponent(itemId)}/${encodeURIComponent(fileId)}`;
