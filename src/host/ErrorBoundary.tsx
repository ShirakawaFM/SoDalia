/*
 * host/ErrorBoundary.tsx
 *
 * Catches render errors of the visualizer host page and writes them into the React-independent
 * panel (host/bootGuard.ts), where a screenshot can read them. React 19 only logs caught errors to
 * the console, so without this the real error would stay invisible in production.
 */

import React from 'react';
import { reportReactError } from './bootGuard';

interface Props {
  children: React.ReactNode;
}

interface State {
  failed: boolean;
}

export class SodaFoliaErrorBoundary extends React.Component<Props, State> {
  state: State = { failed: false };

  static getDerivedStateFromError(): State {
    return { failed: true };
  }

  componentDidCatch(error: unknown, info: React.ErrorInfo) {
    reportReactError(error, info.componentStack);
  }

  render() {
    // The panel lives outside React, so there is nothing left to draw here.
    return this.state.failed ? null : this.props.children;
  }
}
