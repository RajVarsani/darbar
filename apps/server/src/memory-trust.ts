import { MemoryEdges, MemoryNodes, ObjectId } from '@darbar/core';
import type { MemoryEdge, MemoryEdgeEvidence, MemoryNode, MemoryObservation } from '@darbar/core';

type Review = 'verified' | 'dismissed';

function observationsOf(node: MemoryNode) {
  return node.observations.map(observation => ({
    ...observation,
    id: observation.id ?? new ObjectId().toHexString(),
    trust: observation.trust ?? 'verified',
  }));
}

function nodeTrust(node: MemoryNode, observations: MemoryObservation[]): MemoryNode['trust'] {
  if (!observations.length) return node.trust ?? 'verified';
  if (observations.some(o => o.trust === 'verified')) return 'verified';
  return observations.some(o => o.trust === 'observed') ? 'observed' : 'dismissed';
}

export function addObservations(node: MemoryNode, added: MemoryObservation[]) {
  const facts = observationsOf(node);
  const byText = new Map(facts.map((fact, index) => [fact.text, index]));
  for (const fact of added) {
    const index = byText.get(fact.text);
    if (index === undefined) {
      byText.set(fact.text, facts.length);
      facts.push(fact);
    } else if (fact.trust === 'verified' && facts[index]!.trust !== 'verified' &&
      !facts.some(existing => existing.text === fact.text && existing.trust === 'verified')) {
      facts[index] = { ...facts[index]!, trust: 'verified' };
    }
  }
  return facts;
}

export async function updateObservations(node: MemoryNode, change: (node: MemoryNode) => MemoryObservation[] | null, updatedAt?: Date) {
  for (;;) {
    const observations = change(node);
    if (!observations) return false;
    const trust = nodeTrust(node, observations);
    if (trust === node.trust && JSON.stringify(observations) === JSON.stringify(node.observations)) return true;
    const result = await MemoryNodes.updateOne(
      { _id: node._id, observations: node.observations },
      { $set: { observations, trust, ...(updatedAt ? { updatedAt } : {}) } },
    );
    if (result.matchedCount) return true;
    const fresh = await MemoryNodes.findOne({ _id: node._id });
    if (!fresh) return false;
    node = fresh;
  }
}

function edgeEvidence(edge: MemoryEdge): MemoryEdgeEvidence[] {
  if (edge.evidence) return edge.evidence;
  const sources = edge.sources?.length ? edge.sources : Object.keys(edge.source ?? {}).length ? [edge.source] : [];
  const trust = edge.trust ?? 'verified';
  return sources.length
    ? sources.map(source => ({ trust, confidence: edge.confidence, source }))
    : [{ trust, confidence: edge.confidence }];
}

export function edgeProjection(evidence: MemoryEdgeEvidence[]) {
  const verified = evidence.filter(e => e.trust === 'verified');
  const observed = evidence.filter(e => e.trust === 'observed');
  const relevant = verified.length ? verified : observed;
  const trust = verified.length ? 'verified' as const : observed.length ? 'observed' as const : 'dismissed' as const;
  const sources = relevant.flatMap(e => e.source ? [e.source] : []);
  return {
    evidence,
    trust,
    sources,
    source: sources.at(-1) ?? {},
    confidence: relevant.reduce((max, evidence) => Math.max(max, evidence.confidence ?? 0), 0),
  };
}

export async function updateEdgeEvidence(edge: MemoryEdge, change: (evidence: MemoryEdgeEvidence[]) => MemoryEdgeEvidence[] | null) {
  for (;;) {
    const evidence = change(edgeEvidence(edge));
    if (!evidence) return null;
    const projection = edgeProjection(evidence);
    const result = await MemoryEdges.updateOne(
      { _id: edge._id, evidence: edge.evidence ?? { $exists: false } },
      { $set: projection },
    );
    if (result.matchedCount) return { ...edge, ...projection };
    const fresh = await MemoryEdges.findOne({ _id: edge._id });
    if (!fresh) return null;
    edge = fresh;
  }
}

export async function reviewMemoryFact(kind: 'observation' | 'edge', id: string, trust: Review) {
  if (kind === 'edge') {
    const edge = await MemoryEdges.findOne({ _id: new ObjectId(id) });
    return !!edge && !!await updateEdgeEvidence(edge, evidence => evidence.some(e => e.trust === 'observed')
      ? evidence.map(e => e.trust === 'observed' ? { ...e, trust } : e)
      : null);
  }
  const node = await MemoryNodes.findOne({ observations: { $elemMatch: { id, trust: 'observed' } } });
  return !!node && await updateObservations(node, current => current.observations.some(o => o.id === id && o.trust === 'observed')
    ? observationsOf(current).map(o => o.id === id ? { ...o, trust } : o)
    : null);
}

export async function backfillMemoryTrust() {
  for await (const node of MemoryNodes.find({ observations: { $elemMatch: { $or: [{ id: { $exists: false } }, { trust: { $exists: false } }] } } })) {
    await updateObservations(node, observationsOf);
  }
  for await (const edge of MemoryEdges.find({ evidence: { $exists: false } })) {
    await updateEdgeEvidence(edge, evidence => evidence);
  }
}

export type MemoryTrustFilter = 'all' | 'verified' | 'observed';
export function projectMemoryNode<T extends MemoryNode>(node: T, filter: MemoryTrustFilter): T {
  return {
    ...node,
    observations: node.observations.filter(o => filter === 'all' ? o.trust !== 'dismissed' : (o.trust ?? 'verified') === filter),
  };
}

export async function verifiedMemoryNodes(projects: (ObjectId | null)[]) {
  const docs = await MemoryNodes.find({ project: { $in: projects }, invalidAt: null, trust: { $nin: ['observed', 'dismissed'] } }).toArray();
  return docs.flatMap(n => {
    const projected = projectMemoryNode(n, 'verified');
    const at = projected.observations.at(-1)?.at ?? n.createdAt;
    return projected.observations.length || !n.observations.length ? [{ ...projected, updatedAt: at }] : [];
  });
}

export async function trustedContext(project: ObjectId | null, limit: number) {
  if (!limit) return [];
  const docs = await verifiedMemoryNodes([project]);
  return docs.filter(n => n.observations.length)
    .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime() || a._id.toHexString().localeCompare(b._id.toHexString()))
    .slice(0, limit)
    .map(n => ({ name: n.name, text: n.observations.map(o => o.text).join(' ').slice(0, 500) }));
}
