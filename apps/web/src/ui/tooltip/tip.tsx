import { Tooltip } from '@heroui/react';
import type { ReactElement, ReactNode } from 'react';
import { OverlaySurface } from '../motion/surface';

type Placement = 'top' | 'bottom' | 'left' | 'right';

// HeroUI tooltip around a HeroUI Button, Link or other React Aria focusable
export function Tip({ content, children, placement = 'top' }: { content?: ReactNode; children: ReactElement; placement?: Placement }) {
  if (!content) return children;
  return (
    <Tooltip>
      {children}
      <TipContent placement={placement}>{content}</TipContent>
    </Tooltip>
  );
}

function TipContent({ placement, children }: { placement: Placement; children: ReactNode }) {
  return (
    <Tooltip.Content placement={placement} offset={8}>
      <OverlaySurface kind="tooltip" from={placement === 'top' ? 4 : placement === 'bottom' ? -4 : 0}>{children}</OverlaySurface>
    </Tooltip.Content>
  );
}

type HoverProps = {
  content?: ReactNode;
  children: ReactNode;
  className?: string;
  placement?: Placement;
  focusable?: boolean;
  [data: `data-${string}`]: string | boolean | undefined;
};

// tooltip on static text; a tab stop only when focusable, so it can sit inside a pressable row
export function HoverTip({ content, children, className, placement = 'top', focusable, ...data }: HoverProps) {
  if (!content) return <span className={className} {...data}>{children}</span>;
  return (
    <Tooltip>
      <Tooltip.Trigger
        render={props => <span {...(props as object)} />}
        className={className}
        tabIndex={focusable ? 0 : -1}
        role={focusable ? 'note' : 'presentation'}
        {...data}
      >
        {children}
      </Tooltip.Trigger>
      <TipContent placement={placement}>{content}</TipContent>
    </Tooltip>
  );
}
