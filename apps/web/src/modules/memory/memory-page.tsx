import { useOrchestrators } from '../../lib/queries/use-orchestrators';
import { MemoryBrowser } from './browser/memory-browser';
import styles from './memory-page.module.css';

export function MemoryPage() {
  const { data } = useOrchestrators();
  return (
    <div className={styles.page}>
      <header className={styles.header}><h1 className={styles.title}>Memory</h1></header>
      <MemoryBrowser orchestrators={data ?? []} initialQuery={new URLSearchParams(location.search).get('q') ?? ''} />
    </div>
  );
}
