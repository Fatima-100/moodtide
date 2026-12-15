import React from 'react';
import { Phone, RefreshCw, ShieldAlert } from 'lucide-react';

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      message: error?.message || 'An unexpected rendering issue occurred.',
    };
  }

  componentDidCatch(error: Error): void {
    if (typeof console !== 'undefined') {
      console.error('[MoodTide ErrorBoundary]', error);
    }
  }

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <div
        role="alert"
        data-testid="app-error-boundary"
        className="min-h-screen bg-zinc-950 text-zinc-100 flex items-center justify-center p-6"
      >
        <div className="w-full max-w-md rounded-2xl border border-zinc-800 bg-zinc-900/90 p-6 space-y-4 shadow-2xl">
          <div className="flex items-center gap-2 text-amber-300">
            <ShieldAlert className="w-5 h-5 shrink-0" />
            <h1 className="text-lg font-bold text-white">Something went wrong</h1>
          </div>
          <p className="text-sm text-zinc-300 leading-relaxed">
            MoodTide ran into an unexpected display issue. Your session and data remain safe.
          </p>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => this.setState({ hasError: false, message: '' })}
              className="inline-flex items-center gap-1.5 rounded-xl bg-teal-500 hover:bg-teal-400 text-zinc-950 px-3.5 py-2 text-xs font-bold"
            >
              Try again
            </button>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="inline-flex items-center gap-1.5 rounded-xl border border-zinc-700 bg-zinc-950/80 hover:bg-zinc-800 text-zinc-100 px-3.5 py-2 text-xs font-medium"
            >
              <RefreshCw className="w-3.5 h-3.5" /> Reload page
            </button>
            <a
              href="tel:1122"
              className="inline-flex items-center gap-1.5 rounded-xl border border-teal-400/40 bg-teal-500/15 hover:bg-teal-500/25 text-teal-100 px-3.5 py-2 text-xs font-bold"
            >
              <Phone className="w-3.5 h-3.5" /> Emergency help (1122)
            </a>
          </div>
        </div>
      </div>
    );
  }
}
