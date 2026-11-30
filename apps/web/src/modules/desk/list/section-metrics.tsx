import type { InboxItem, ItemState } from '../../../lib/api/types';
import { SECTION_LABEL, SECTIONS } from '../../../lib/format/labels';
import { MetricColumns } from '../../../ui/metrics/metric-columns';

type Props = { items: InboxItem[]; section: ItemState; onPick: (s: ItemState) => void };

// the five sections as metric columns; the current one reads black
export function SectionMetrics({ items, section, onPick }: Props) {
  const columns = SECTIONS.map((s, i) => ({
    key: s,
    label: SECTION_LABEL[s],
    value: items.filter(x => x.state === s).length,
    title: `${SECTION_LABEL[s]} (${i + 1})`,
  }));
  return <MetricColumns label="Desk sections" columns={columns} focus={SECTIONS.indexOf(section)} onPick={i => onPick(SECTIONS[i]!)} />;
}
