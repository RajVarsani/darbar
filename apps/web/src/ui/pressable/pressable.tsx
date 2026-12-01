import { Button } from '@heroui/react';
import type { CSSProperties, ReactNode } from 'react';
import styles from './pressable.module.css';

type Props = {
  children: ReactNode;
  className?: string;
  style?: CSSProperties;
  onPress?: () => void;
  onHoverStart?: () => void;
  onFocus?: () => void;
  id?: string;
  isDisabled?: boolean;
  'aria-label'?: string;
  'aria-current'?: boolean | 'true';
  'aria-expanded'?: boolean;
  'aria-pressed'?: boolean;
  [data: `data-${string}`]: string | boolean | undefined;
};

// HeroUI Button with the pill look stripped, for rows, cards and other composite targets
export function Pressable({ className, ...rest }: Props) {
  return <Button variant="ghost" className={['pressable', styles.bare, className].filter(Boolean).join(' ')} {...rest} />;
}
