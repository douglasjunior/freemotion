import { Component, Suspense, type ReactNode } from 'react';


/** Keeps a sequence that fails or waits for something from hiding the others while the Studio looks for them. */
export class DiscoveryBoundary extends Component<{ readonly children?: ReactNode }, { readonly failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    return this.state.failed ? null : <Suspense>{this.props.children}</Suspense>;
  }
}
