import { Card } from '../../../ui/card/card';
import type { ConsoleRow } from '../use-console-rows';
import { OrchestratorRow } from './orchestrator-row';
import styles from './orchestrator-table.module.css';

const HEAD = ['Orchestrator', 'Open tasks', 'Needs you', 'In review', 'Lanes', 'Blocked', 'Feedback', 'T3 context', 'Updates, 14 days', 'Last', ''];

export function OrchestratorTable({ active, idle }: { active: ConsoleRow[]; idle: ConsoleRow[] }) {
  const maxOpen = Math.max(1, ...active.map(r => r.open.length));
  return (
    <Card title="Orchestrators">
      <div className={styles.wrap}>
        <table className={styles.table}>
          <thead><tr>{HEAD.map((h, i) => <th key={i} scope="col" className={i >= 2 && i <= 6 ? styles.numHead : undefined}>{h}</th>)}</tr></thead>
          <tbody>{active.map(r => <OrchestratorRow key={r.o._id} row={r} maxOpen={maxOpen} />)}</tbody>
          {idle.length ? (
            <tbody>
              <tr className={styles.groupRow}><td colSpan={HEAD.length}>No open work</td></tr>
              {idle.map(r => <OrchestratorRow key={r.o._id} row={r} maxOpen={maxOpen} />)}
            </tbody>
          ) : null}
        </table>
      </div>
    </Card>
  );
}
