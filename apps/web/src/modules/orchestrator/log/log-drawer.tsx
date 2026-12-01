import type { BoardEvent } from '../../../lib/api/types';
import { Drawer, drawerStyles as styles } from '../../../ui/drawer/drawer';
import { Markdown } from '../../../ui/markdown/markdown';

const SHOWN = 120;

// the activity log, one press away instead of on the page
export function LogDrawer({ events, isOpen, onClose }: { events: BoardEvent[]; isOpen: boolean; onClose: () => void }) {
  const rows = events.toSorted((a, b) => b.at.localeCompare(a.at)).slice(0, SHOWN);
  return (
    <Drawer title="Log" isOpen={isOpen} onClose={onClose}>
      <ol className={styles.log}>
        {rows.map(e => (
          <li key={e._id}>
            <time dateTime={e.at}>{new Date(e.at).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</time>
            <Markdown breaks text={e.text} />
          </li>
        ))}
        {!rows.length ? <li className={styles.none}>Nothing logged yet.</li> : null}
      </ol>
    </Drawer>
  );
}
