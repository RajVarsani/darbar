import { Component, type ReactNode } from 'react';

type Props = { children: ReactNode; fallback: ReactNode; resetKey?: string | null };
type State = { failed: boolean; key?: string | null };

// contains a render error to its subtree; a new resetKey (the next item) tries again
export class ErrorBoundary extends Component<Props, State> {
  state: State = { failed: false, key: this.props.resetKey };

  static getDerivedStateFromError(): Partial<State> {
    return { failed: true };
  }

  static getDerivedStateFromProps(props: Props, state: State): Partial<State> | null {
    return props.resetKey !== state.key ? { failed: false, key: props.resetKey } : null;
  }

  componentDidCatch(error: unknown) {
    console.error('Desk pane render failed', error);
  }

  render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}
