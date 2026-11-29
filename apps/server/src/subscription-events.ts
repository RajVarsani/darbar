export interface SubscriptionEvent {
  provider: string;
  providerEventId: string;
  sourceKey: string;
  sourceUrl: string;
  actor: { id: string; login: string };
  occurredAt: string;
  kind: 'review_submitted';
  verdict: 'approved' | 'changes_requested' | 'commented' | 'dismissed';
}

export interface SubscriptionDestination {
  ownerId: string;
  workItemId: string;
  projectId: string;
}

/** Resolve the current private project thread at delivery time. */
export function subscriptionDeliveryKey(destination: SubscriptionDestination, event: SubscriptionEvent): string {
  return JSON.stringify([
    destination.ownerId, destination.projectId, destination.workItemId, event.provider, event.providerEventId,
  ]);
}
