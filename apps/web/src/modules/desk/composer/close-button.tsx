import { Button } from '@heroui/react';
import styles from './composer.module.css';

export const CloseButton = ({ onClose }: { onClose: () => void }) => (
  <Button variant="outline" size="sm" className={styles.close} onPress={onClose} aria-label="Close">Esc</Button>
);
