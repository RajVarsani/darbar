import styles from './skeleton.module.css';

export const SkeletonRows = ({ rows = 8, height = 44 }: { rows?: number; height?: number }) => (
  <div className={styles.rows} aria-hidden="true">
    {Array.from({ length: rows }, (_, i) => <div key={i} className={styles.row} style={{ height }} />)}
  </div>
);
