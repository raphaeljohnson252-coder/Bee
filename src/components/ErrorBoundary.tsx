import { Component, type ErrorInfo, type ReactNode } from 'react';

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    let readable = error.message || 'Something went wrong.';
    try {
      const parsed = JSON.parse(readable) as { error?: string; operationType?: string };
      if (parsed?.error) {
        readable = `Sync error (${parsed.operationType || 'request'}): ${parsed.error}`;
      }
    } catch {
      // Keep original message
    }
    return { hasError: true, message: readable };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('[Achievers Ai ErrorBoundary]', error, info);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen w-full bg-white flex items-center justify-center p-6">
          <div className="max-w-md w-full border border-[#EAECEF] rounded-2xl p-6 space-y-4 text-center">
            <h1 className="text-lg font-bold text-[#111827]">Achievers Ai</h1>
            <p className="text-sm text-[#4B5563] leading-relaxed">{this.state.message}</p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="px-4 py-2 text-xs font-medium bg-[#111827] text-white rounded-full hover:bg-[#1F2937] transition-colors cursor-pointer"
            >
              Reload workspace
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
