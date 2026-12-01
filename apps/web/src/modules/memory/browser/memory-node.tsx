import { motion } from 'motion/react';
import { useState } from 'react';
import { row } from '../../../lib/motion/spec';
import { errorText } from '../../../lib/api/client';
import { post } from '../../../lib/api/fetcher';
import type { MemoryNode as Node } from '../../../lib/api/types';
import { ago, isoSeconds } from '../../../lib/format/time';
import { Button } from '../../../ui/button/button';
import { Pressable } from '../../../ui/pressable/pressable';
import { Check, X } from '@phosphor-icons/react';
import styles from './memory.module.css';

type Props = { node: Node; scope: string; onChanged: () => void };

export function MemoryNode({ node, scope, onChanged }: Props) {
  const [open, setOpen] = useState(node.trust === 'observed');
  const [error, setError] = useState<string | null>(null);
  const obs = node.observations.toSorted((a, b) => b.at.localeCompare(a.at));
  const latest = obs[0];
  async function review(id: string, action: 'verify' | 'dismiss') {
    setError(null);
    try { await post(`/memory/${action}`, { kind: 'observation', id }); onChanged(); } catch (e) { setError(errorText(e)); }
  }
  return (
    <motion.li layout="position" initial={row.initial} animate={row.animate} exit={row.exit} transition={row.transition} className={styles.node} data-observed={node.trust === 'observed' || undefined}>
      <Pressable className={styles.nodeHead} onPress={() => setOpen(v => !v)} aria-expanded={open}>
        <span className={styles.name}>{node.name}</span>
        <span className={styles.type}><i style={{ background: `var(--graph-${node.type}, var(--text-tertiary))` }} />{node.type}</span>
        <span className={styles.scope}>{scope}</span>
        <span className={styles.trust} data-trust={node.trust}><i aria-hidden="true" />{node.trust === 'observed' ? 'Needs review' : 'Verified'}</span>
        <span className={styles.meta}>{obs.length} {obs.length === 1 ? 'fact' : 'facts'}</span>
        <time className={styles.meta}>{latest ? ago(isoSeconds(latest.at)) : ''}</time>
      </Pressable>
      {!open && latest ? <p className={styles.preview}>{latest.text}</p> : null}
      {open ? (
        <ol className={styles.observations}>
          {obs.map(o => (
            <li key={o.id} data-trust={o.trust}>
              <p className={styles.obsText}>{o.text}</p>
              <p className={styles.obsFoot}>
                <span>{o.source ?? ''}</span>
                <time>{new Date(o.at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}</time>
                {o.trust === 'observed' ? (
                  <span className={styles.reviewBtns}>
                    <Button tone="primary" size="sm" icon={<Check />} onPress={() => void review(o.id, 'verify')}>Verify</Button>
                    <Button size="sm" icon={<X />} onPress={() => void review(o.id, 'dismiss')}>Dismiss</Button>
                  </span>
                ) : <span />}
              </p>
            </li>
          ))}
        </ol>
      ) : null}
      {error ? <p className={styles.error} role="alert">{error}</p> : null}
    </motion.li>
  );
}
