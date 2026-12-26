import { Component } from 'react';

// One broken screen must not leave a counter phone blank mid-service. Saved
// orders live in the outbox, so reloading here never loses them. This also
// covers a tab whose lazy-loaded screen was replaced by a newer deploy.
export class ErrorBoundary extends Component {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch(error, info) { console.error('Screen crashed', error, info?.componentStack); }
  render() {
    if (!this.state.failed) return this.props.children;
    return <div role="alert" className="app-crash">
      <h1>This screen stopped working</h1>
      <p>Changes already saved on this device are safe. Reload to continue.</p>
      <button type="button" onClick={() => window.location.reload()}>Reload</button>
    </div>;
  }
}
