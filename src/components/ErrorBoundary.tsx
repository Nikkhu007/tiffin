"use client";

import React from "react";

interface State {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<{ children: React.ReactNode }, State> {
  state: State = { hasError: false, message: "" };

  static getDerivedStateFromError(error: Error): State {
    return { hasError: true, message: error?.message || "Something went wrong." };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo): void {
    console.error("TiffinErrorBoundary:", error, info.componentStack);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div role="alert" className="card mx-auto my-8 max-w-lg p-6 text-center sm:p-8">
          <h2 className="text-xl font-extrabold text-ink">Something went wrong</h2>
          <p className="mt-2 text-sm text-muted">{this.state.message}</p>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="btn-primary mt-5"
          >
            Reload page
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}
