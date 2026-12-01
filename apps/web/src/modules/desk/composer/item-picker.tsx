import { Autocomplete, Header, ListBox, SearchField } from '@heroui/react';
import { useMemo } from 'react';
import { useFilter } from 'react-aria-components';
import type { InboxItem } from '../../../lib/api/types';
import { SECTION_LABEL } from '../../../lib/format/labels';
import { ago, slackSeconds } from '../../../lib/format/time';
import { useInbox } from '../../../lib/queries/use-inbox';
import { OverlaySurface } from '../../../ui/motion/surface';
import { headline, viewOf, whyLine } from '../model/desk-model';
import { threadKey } from '../sources/source-groups';
import styles from './composer.module.css';

type Props = { item: InboxItem; allItems: InboxItem[]; value: string; onChange: (id: string) => void };

// what two items can share: a person, a Slack channel, a PR or a Linear issue
function links(i: InboxItem): Set<string> {
  const out = new Set<string>();
  for (const s of i.sources) {
    if (s.kind === 'slack' && s.channel && !s.channel.startsWith('D')) out.add('c:' + s.channel);
    else if (s.kind !== 'slack') out.add(threadKey(s));
  }
  for (const m of i.messages) if (m.user && !m.via) out.add('u:' + m.user);
  return out;
}

// HeroUI Autocomplete over the open items: related ones first, then by last activity; searchable by topic, summary and source
export function ItemPicker({ item, allItems, value, onChange }: Props) {
  const { contains } = useFilter({ sensitivity: 'base' });
  const { data } = useInbox();
  const names = data?.names;
  const rows = useMemo(() => {
    const mine = links(item);
    return allItems
      .filter(i => i.id !== item.id && i.state !== 'done' && viewOf(i) !== 'done')
      .map(i => {
        let shared = 0;
        for (const k of links(i)) if (mine.has(k)) shared += 1;
        return { i, shared, title: headline(i, names ?? {}), line: whyLine(i, names ?? {}), ts: Number(i.lastActivityTs) };
      })
      .toSorted((a, b) => Number(b.shared > 0) - Number(a.shared > 0) || b.shared - a.shared || b.ts - a.ts);
  }, [item, allItems, names]);
  const related = rows.filter(r => r.shared > 0);
  const rest = rows.filter(r => r.shared === 0);

  const option = (r: (typeof rows)[number]) => (
    <ListBox.Item key={r.i.id} id={r.i.id} textValue={`${r.title} ${r.line} ${r.i.title} ${r.i.sources.map(s => s.label).join(' ')} ${r.i.taskRef ?? ''}`}>
      <span className={styles.pickItem}>
        <span className={styles.pickTop}>
          <span className={styles.pickTitle}>{r.title}</span>
          <span className={styles.stateChip}>{SECTION_LABEL[r.i.state]}</span>
          <span className={styles.pickAge}>{ago(slackSeconds(r.i.lastActivityTs))}</span>
        </span>
        {r.line ? <span className={styles.pickLine}>{r.line}</span> : null}
      </span>
      <ListBox.ItemIndicator />
    </ListBox.Item>
  );

  return (
    <Autocomplete aria-label="Merge into matter" placeholder="Choose an open matter" selectedKey={value || null} onSelectionChange={k => onChange(k ? String(k) : '')} fullWidth className={styles.picker}>
      <Autocomplete.Trigger>
        <Autocomplete.Value>{({ selectedText, isPlaceholder }) => (isPlaceholder ? 'Choose an open matter' : rows.find(r => r.i.id === value)?.title ?? selectedText)}</Autocomplete.Value>
        <Autocomplete.Indicator />
      </Autocomplete.Trigger>
      <Autocomplete.Popover placement="bottom start">
        <OverlaySurface className={styles.pickMenu}>
          <Autocomplete.Filter filter={contains}>
            <SearchField autoFocus aria-label="Search open matters" className={styles.pickSearch} fullWidth>
              <SearchField.Group>
                <SearchField.SearchIcon />
                <SearchField.Input placeholder="Search open matters" />
              </SearchField.Group>
            </SearchField>
            <ListBox aria-label="Open matters" className={styles.pickList} renderEmptyState={() => <p className={styles.pickEmpty}>{rows.length ? 'No open matter matches.' : 'No other open matters.'}</p>}>
              {related.length ? <ListBox.Section><Header className={styles.pickHead}>Related</Header>{related.map(option)}</ListBox.Section> : null}
              {rest.length ? <ListBox.Section><Header className={styles.pickHead}>{related.length ? 'Other open matters' : 'Open matters'}</Header>{rest.map(option)}</ListBox.Section> : null}
            </ListBox>
          </Autocomplete.Filter>
        </OverlaySurface>
      </Autocomplete.Popover>
    </Autocomplete>
  );
}
