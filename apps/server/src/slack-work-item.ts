import { createHash } from 'node:crypto';
import type { SlackThreadDoc } from '@darbar/core';

type Ticket = Pick<SlackThreadDoc, 'messages' | 'taskRef' | 'threadTs'>;
type Project = { prefix: string; capId: string };

function linkRef(input: string, projects: ReadonlyMap<string, Project>): string | null {
  const url = URL.parse(input, 'http://localhost');
  if (!url || !['http:', 'https:'].includes(url.protocol)) return null;
  const path = url.pathname.replace(/\/$/, '');
  if (url.host === 'github.com') {
    const match = path.match(/^\/([\w.-]+\/[\w.-]+)\/(pull|issues)\/(\d+)(?:\/(?:files|commits|checks))?$/i);
    if (match) return `github:${match[1]!.toLowerCase()}:${match[2]!.toLowerCase()}:${match[3]}`;
  }
  if (url.host === 'linear.app') {
    const match = path.match(/^\/([\w-]+)\/issue\/([a-z][\w]*-\d+)(?:\/[^/]+)?$/i);
    if (match) return `linear:${match[1]!.toLowerCase()}:${match[2]!.toUpperCase()}`;
  }
  if (url.protocol === 'https:' && /^[a-z0-9-]+\.slack\.com$/.test(url.host)) {
    const match = path.match(/^\/archives\/([CDG][A-Z0-9]+)\/p(\d{10})(\d{6})$/);
    if (match) return `slack:${match[1]}:${match[2]}.${match[3]}`;
  }
  const board = path.match(/^\/p\/([^/]+)$/);
  const task = url.hash.match(/^#\/t\/(([A-Z][A-Z0-9]*)-\d+)$/i);
  const project = task && projects.get(task[2]!.toUpperCase());
  if (board && task && project?.capId === board[1]) return `darbar:${task[1]!.toUpperCase()}`;
  return null;
}

function parseAsk(text: string, projects: ReadonlyMap<string, Project>, taskRef?: string | null) {
  const refs = new Set<string>();
  if (taskRef) refs.add(`darbar:${taskRef.toUpperCase()}`);
  const ask = text.replace(
    /<((?:https?:\/\/|\/p\/)[^>|\s]+)(?:\|[^>]*)?>|(?:https?:\/\/|\/p\/)[^<>\s|]+|\b([A-Z][A-Z0-9]*)-\d+\b/gi,
    (token: string, target: string | undefined, prefix: string | undefined) => {
      if (prefix) {
        if (projects.has(prefix.toUpperCase())) {
          refs.add(`darbar:${token.toUpperCase()}`);
          return ' ';
        }
        return token;
      }
      const ref = linkRef(target ?? token.replace(/[.,!?;:)\]]+$/, ''), projects);
      if (!ref) return token;
      refs.add(ref);
      return ' ';
    },
  );
  const intent = ask.replace(/^(?:\s*<@[A-Z0-9]+(?:\|[^>]*)?>)+/i, '')
    .trim().toLowerCase().replace(/\s+/g, ' ').replace(/[.!?:]+$/, '').trim();
  const action = intent.match(/^(?:(?:please|pls|can you|could you) )?(review|approve|merge)(?: (?:this|it|the pr|this pr))?(?: again)?(?: (?:please|pls))?$/)?.[1];
  return { refs, intent, action };
}

type Ask = ReturnType<typeof parseAsk>;
const followUp = /^(?:(?:just )?(?:following up|checking in)|any (?:news|update|updates)) on (?:this|the) (pr|pull request|issue|ticket|task|thread|message)$/;
const shortStatusCheck = /^any (?:news|update|updates)$/;
const slackPointer = /^(?:same (?:(?:ask|issue|request|work item) )?as|(?:just )?following up on)$/;

function permalinkAsk(ask: Ask) {
  return !ask.intent || slackPointer.test(ask.intent);
}

function continuesRoot(current: Ask, root: Ask, ref: string) {
  if (current.action && current.action === root.action && /\b(?:this|it|the pr|again)\b/.test(current.intent)) return true;
  if (shortStatusCheck.test(current.intent)) return !ref.startsWith('slack:') || permalinkAsk(root);
  const subject = current.intent.match(followUp)?.[1];
  if (!subject) return false;
  if (ref.startsWith('slack:')) return /^(?:thread|message)$/.test(subject) && permalinkAsk(root);
  if (/^github:[^:]+:pull:/.test(ref)) return (!root.intent || Boolean(root.action)) && /^(?:pr|pull request)$/.test(subject);
  return /^(?:issue|ticket|task)$/.test(subject);
}

function evidence(ref: string, ask: Ask, inherited: boolean) {
  if (ref.startsWith('slack:')) {
    const permalink = permalinkAsk(ask) ? ref : null;
    return { workItemKey: null, workItemPermalink: permalink, workItemInherited: inherited && permalink !== null, workItemAmbiguous: false };
  }
  const intent = ask.action ?? ask.intent
    .replace(/^(?:please|pls|can you|could you|would you)\s+/, '')
    .replace(/\s+(?:please|pls)$/, '');
  const key = `${ref}:${createHash('sha256').update(intent).digest('hex')}`;
  return { workItemKey: key, workItemPermalink: null, workItemInherited: inherited, workItemAmbiguous: false };
}

export function workItemEvidence(ticket: Ticket, projects: ReadonlyMap<string, Project>) {
  const latest = ticket.messages.at(-1);
  const current = ticket.threadTs ? ticket.messages.findLast(message => !message.via) ?? latest : latest;
  // A manual link on the whole DM can predate its current topic.
  const ask = parseAsk(current?.text ?? '', projects, ticket.threadTs ? ticket.taskRef : null);
  const [ref] = ask.refs;
  if (ref && ask.refs.size === 1) return evidence(ref, ask, false);

  if (!ref && current && ticket.threadTs && current.ts !== ticket.threadTs) {
    const rootText = ticket.messages.find(message => message.ts === ticket.threadTs)?.text;
    if (rootText) {
      const root = parseAsk(rootText, projects);
      const [rootRef] = root.refs;
      if (rootRef && root.refs.size === 1 && continuesRoot(ask, root, rootRef)) {
        const compatible = ticket.messages
          .filter(message => message.ts !== ticket.threadTs && message.ts !== current.ts)
          .every(message => {
            const earlier = parseAsk(message.text, projects);
            if ([...earlier.refs].some(other => other !== rootRef)) return false;
            const anotherAsk = /^(?:please|pls|can you|could you|would you)\b|\?$/.test(message.text.trim().toLowerCase().replace(/^(?:\s*<@[^>]+>)+\s*/, ''));
            return !anotherAsk || continuesRoot(earlier, root, rootRef);
          });
        if (compatible) return evidence(rootRef, root, true);
      }
    }
  }
  return { workItemKey: null, workItemPermalink: null, workItemInherited: false, workItemAmbiguous: ask.refs.size > 1 };
}

export function slackSourceTimestamps(text: string, channel: string): string[] {
  const prefix = `slack:${channel}:`;
  return [...new Set([...text.matchAll(/https:\/\/[^<>|\s]+/g)].flatMap(([url]) => {
    const ref = linkRef(url.replace(/[.,!?;:)\]]+$/, ''), new Map());
    return ref?.startsWith(prefix) ? [ref.slice(prefix.length)] : [];
  }))];
}

// Resolve only a task in the request itself or a link saved for this ask.
export function dmTaskEvidence(t: Pick<SlackThreadDoc, 'taskRef' | 'title'>, projects: ReadonlyMap<string, Project>): string | null {
  if (t.taskRef) return t.taskRef;
  if (/\b(?:unrelated|old context|earlier work|previous work|background|for reference|similar to|instead of)\b/i.test(t.title)) return null;
  const ask = parseAsk(t.title, projects);
  if (ask.refs.size !== 1) return null;
  const [ref] = ask.refs;
  if (!ref?.startsWith('darbar:')) return null;
  const id = ref.slice('darbar:'.length);
  const request = t.title.replace(
    /<((?:https?:\/\/|\/p\/)[^>|\s]+)(?:\|[^>]*)?>|(?:https?:\/\/|\/p\/)[^<>\s|]+/gi,
    (token: string, target: string | undefined) => linkRef(target ?? token.replace(/[.,!?;:)\]]+$/, ''), projects) === ref ? id : token,
  ).replace(/^(?:\s*<@[^>]+>)+\s*/, '').trim().split(/[.!?](?:\s|$)/, 1)[0]!;
  const target = `(?:the )?(?:ticket |task )?${id}\\b`;
  const named = new RegExp(`^${target}|^(?:(?:please|can you|could you) )?(?:check|review|fix|update|close|reopen) ${target}`, 'i');
  const scoped = new RegExp(`\\b(?:for|on|re) ${target}`, 'i');
  return named.test(request) || scoped.test(request) ? id : null;
}
