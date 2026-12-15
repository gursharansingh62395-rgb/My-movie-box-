import { Component, type ErrorInfo, type ReactNode } from 'react';

interface Props {
  children: ReactNode;
}

interface State {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends Component<Props, State> {
  constructor(props: Props) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error): State {
    return { hasError: true, message: error.message || 'Unexpected application error' };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('MY MOVIES ErrorBoundary:', error, info);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-[#090d16] text-[#f3f5fa] flex items-center justify-center p-6">
          <div className="max-w-lg w-full bg-[#121826] border border-[#243047] rounded-2xl p-6 space-y-4">
            <h1 className="text-xl font-semibold">Something interrupted playback</h1>
            <p className="text-sm text-[#9aa8c4] break-words">{this.state.message}</p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="px-4 py-2 rounded-lg bg-[#6d5efc] text-white text-sm font-medium hover:bg-[#5b4ce8] transition-colors"
            >
              Reload MY MOVIES
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
