import type { InboxGithubSource, InboxLinearSource } from '@darbar/core';
import type { SubscriptionEvent } from './subscription-events';
import type { LinearIssue } from './linear';
import { itemKey } from './inbox-items';

export function githubReviewSource(event: SubscriptionEvent): InboxGithubSource {
  const url = new URL(event.sourceUrl);
  const [, owner, name, , number] = url.pathname.split('/');
  const repo = (owner + '/' + name).toLowerCase();
  const reviewId = url.hash.slice('#pullrequestreview-'.length);
  return { kind: 'github', id: itemKey('github', repo, number!, reviewId), repo, prNumber: Number(number),
    reviewId, author: event.actor.login, state: event.verdict, permalink: event.sourceUrl,
    label: repo + '#' + number + ' review by ' + event.actor.login };
}

export function linearUpdateSource(issue: Pick<LinearIssue, 'id' | 'identifier' | 'url'>, event: 'status' | 'mention',
  detail: string, eventId: string, permalink: string): InboxLinearSource {
  return { kind: 'linear', id: itemKey('linear', issue.id, event, eventId), issueId: issue.id,
    identifier: issue.identifier, event, detail, permalink, label: issue.identifier + ' ' + detail };
}
