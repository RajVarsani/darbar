import { Header, ListBox, Modal, SearchField } from '@heroui/react';
import { motion } from 'motion/react';
import { useMemo } from 'react';
import { Autocomplete, useFilter } from 'react-aria-components';
import { useLocation } from 'wouter';
import type { MemoryList } from '../../../lib/api/types';
import { STATUS_LABEL } from '../../../lib/format/labels';
import { rise } from '../../../lib/motion/spec';
import { useInbox } from '../../../lib/queries/use-inbox';
import { useOpenTasks } from '../../../lib/queries/use-orchestrators';
import { useAgentLines } from '../../../lib/work/agents';
import { headline } from '../../desk/model/desk-model';
import useSWR from 'swr';
import { fetcher } from '../../../lib/api/fetcher';
import { closePalette, usePalette } from './palette-store';
import styles from './palette.module.css';

const SHEET = rise(-8);
const MEMORY_KEY = '/memory/list?trust=all&limit=200';

// ⌘K: jump to a place, an orchestrator, a desk item, an open task or a memory fact
export function Palette() {
  const { open, scope } = usePalette();
  return (
    <Modal.Backdrop isOpen={open} onOpenChange={o => { if (!o) closePalette(); }} isDismissable className={styles.backdrop}>
      <Modal.Container placement="top" className={styles.container}>
        <Modal.Dialog aria-label="Command palette">
          {open ? <motion.div className={styles.sheet} initial={SHEET.initial} animate={SHEET.animate} transition={SHEET.transition}><Results scope={scope} /></motion.div> : null}
        </Modal.Dialog>
      </Modal.Container>
    </Modal.Backdrop>
  );
}

function Results({ scope }: { scope: 'all' | 'orchestrators' }) {
  const [, navigate] = useLocation();
  const { contains } = useFilter({ sensitivity: 'base' });
  const agents = useAgentLines();
  const { data: inbox } = useInbox();
  const { data: open } = useOpenTasks();
  const { data: memory } = useSWR<MemoryList>(scope === 'all' ? MEMORY_KEY : null, fetcher);
  const prefixOf = useMemo(() => new Map(agents.map(a => [a.o._id, a.o.prefix])), [agents]);
  const all = scope === 'all';

  function run(key: string) {
    const [kind, ...rest] = key.split(':');
    const value = rest.join(':');
    closePalette();
    if (kind === 'go') navigate(value);
    else if (kind === 'o') navigate(`/o/${value}`);
    else if (kind === 'item') navigate(`/court?item=${encodeURIComponent(value)}`);
    else if (kind === 'task') { const [projectId, ref] = value.split('/'); navigate(`/o/${prefixOf.get(projectId ?? '') ?? ''}?task=${encodeURIComponent(ref ?? '')}`); }
    else if (kind === 'mem') navigate(`/memory?q=${encodeURIComponent(value)}`);
  }

  return (
    <Autocomplete filter={contains}>
      <SearchField autoFocus aria-label="Search" className={styles.search} fullWidth>
        <SearchField.Group>
          <SearchField.SearchIcon />
          <SearchField.Input placeholder={all ? 'Search matters, tasks, orchestrators, memory…' : 'Go to orchestrator…'} />
        </SearchField.Group>
      </SearchField>
      <ListBox aria-label="Results" className={styles.list} onAction={k => run(String(k))} renderEmptyState={() => <p className={styles.empty}>No match</p>}>
        {all ? (
          <ListBox.Section>
            <Header className={styles.head}>Go to</Header>
            <ListBox.Item id="go:/court" textValue="Court"><span className={styles.ref} /><span className={styles.main}>Court</span><kbd className={styles.key}>g d</kbd></ListBox.Item>
            <ListBox.Item id="go:/memory" textValue="Memory"><span className={styles.ref} /><span className={styles.main}>Memory</span><kbd className={styles.key}>g m</kbd></ListBox.Item>
          </ListBox.Section>
        ) : null}
        <ListBox.Section>
          <Header className={styles.head}>Orchestrators</Header>
          {agents.map(a => (
            <ListBox.Item key={a.o._id} id={`o:${a.o.prefix}`} textValue={`${a.o.prefix} ${a.o.name} ${a.now ?? ''}`}>
              <span className={styles.ref}>{a.o.prefix}</span><span className={styles.main}>{a.o.name}</span><span className={styles.side}>{a.now ?? ''}</span>
            </ListBox.Item>
          ))}
        </ListBox.Section>
        {all ? (
          <ListBox.Section>
            <Header className={styles.head}>Matters</Header>
            {(inbox?.items ?? []).map(i => {
              const line = headline(i, inbox?.names ?? {});
              return (
                <ListBox.Item key={i.id} id={`item:${i.id}`} textValue={`${line} ${i.title} ${i.taskRef ?? ''} ${i.sources.map(s => s.label).join(' ')}`}>
                  <span className={styles.ref}>{i.taskRef ?? ''}</span><span className={styles.main}>{line}</span><span className={styles.side}>{i.state === 'done' ? 'Done' : i.sources[0]?.label ?? ''}</span>
                </ListBox.Item>
              );
            })}
          </ListBox.Section>
        ) : null}
        {all ? (
          <ListBox.Section>
            <Header className={styles.head}>Open tasks</Header>
            {(open?.tasks ?? []).filter(t => t.type !== 'review').map(t => (
              <ListBox.Item key={t._id} id={`task:${t.projectId}/${t.shortId}`} textValue={`${t.shortId} ${t.title}`}>
                <span className={styles.ref}>{t.shortId}</span><span className={styles.main}>{t.title}</span><span className={styles.side}>{STATUS_LABEL[t.status]}</span>
              </ListBox.Item>
            ))}
          </ListBox.Section>
        ) : null}
        {all ? (
          <ListBox.Section>
            <Header className={styles.head}>Memory</Header>
            {(memory?.nodes ?? []).map(n => (
              <ListBox.Item key={n.id} id={`mem:${n.name}`} textValue={`${n.name} ${n.observations[0]?.text ?? ''}`}>
                <span className={styles.ref} /><span className={styles.main}>{n.name}</span><span className={styles.side}>{n.type}</span>
              </ListBox.Item>
            ))}
          </ListBox.Section>
        ) : null}
      </ListBox>
    </Autocomplete>
  );
}
