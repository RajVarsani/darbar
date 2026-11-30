import { useState } from 'react';
import type { TaskStatus } from '../../../lib/api/types';
import { OPEN_STATUSES, STATUS_LABEL } from '../../../lib/format/labels';
import { Card } from '../../../ui/card/card';
import { MetricColumns } from '../../../ui/metrics/metric-columns';
import { Strong, TipPill } from '../../../ui/tooltip/tip-pill';
import type { ConsoleRow } from '../use-console-rows';

// open work by status across every orchestrator: hatched bars, the focused status lit
export function OpenTasksCard({ rows }: { rows: ConsoleRow[] }) {
  const counts = OPEN_STATUSES.map(s => rows.reduce((n, r) => n + (r.byStatus[s] ?? 0), 0));
  const busiest = counts.indexOf(Math.max(...counts));
  const [focus, setFocus] = useState(-1);
  const at = focus < 0 ? busiest : focus;
  const status = OPEN_STATUSES[at] as TaskStatus;
  const owners = rows.filter(r => (r.byStatus[status] ?? 0) > 0).length;
  const lanes = rows.reduce((n, r) => n + r.reviews, 0);
  const tip = (
    <TipPill parts={[
      <><Strong>{counts[at]}</Strong> {counts[at] === 1 ? 'task' : 'tasks'}</>,
      <>Orchestrators: <Strong>{owners}</Strong></>,
      ...(status === 'in_review' ? [<>Lanes open: <Strong>{lanes}</Strong></>] : []),
    ]} />
  );
  return (
    <Card title="Open tasks">
      <MetricColumns
        label="Open tasks by status"
        axis
        chartHeight={232}
        focus={at}
        onFocus={setFocus}
        tooltip={tip}
        columns={OPEN_STATUSES.map((s, i) => ({ key: s, label: STATUS_LABEL[s], value: counts[i] ?? 0 }))}
      />
    </Card>
  );
}
