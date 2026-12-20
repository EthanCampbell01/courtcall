import React from 'react';
import PropTypes from 'prop-types';

/**
 * ErrorBoundary — catches any React rendering error and shows
 * a friendly recovery screen instead of a blank page.
 */
export default class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false, error: null };
  }

  static getDerivedStateFromError(error) {
    return { hasError: true, error };
  }

  componentDidCatch(error, info) {
    console.error('React ErrorBoundary caught:', error, info?.componentStack);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div style={{
          minHeight: '100dvh', display: 'flex', alignItems: 'center', justifyContent: 'center',
          padding: 24, background: 'var(--bg)', color: 'var(--text)', fontFamily: "'DM Sans', -apple-system, sans-serif",
        }}>
          <div style={{ maxWidth: 380, textAlign: 'center' }}>
            <h1 style={{ fontSize: 22, fontWeight: 700, marginBottom: 8 }}>Something went wrong</h1>
            <p style={{ fontSize: 14, color: 'var(--text-dim)', lineHeight: 1.6, marginBottom: 28 }}>
              CourtCall hit an error it didn't expect. Refresh the page; your picks are saved.
            </p>
            <button
              onClick={() => { this.setState({ hasError: false, error: null }); window.location.href = '/'; }}
              style={{
                padding: '14px 28px', borderRadius: 'var(--radius-lg)', border: 'none', cursor: 'pointer',
                background: 'var(--accent)',
                color: 'var(--bg)', fontSize: 15, fontWeight: 700,
                boxShadow: '0 4px 20px color-mix(in srgb, var(--accent) 20%, transparent)',
              }}
            >
              Back to Home
            </button>
            {!!import.meta.env?.DEV && !!this.state.error && (
              <pre style={{ marginTop: 20, padding: 12, background: 'var(--bg-raised)', borderRadius: 'var(--radius-md)', fontSize: 11, textAlign: 'left', overflow: 'auto', color: 'var(--red)' }}>
                {this.state.error.toString()}
              </pre>
            )}
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}

ErrorBoundary.propTypes = {
  children: PropTypes.node.isRequired,
};
