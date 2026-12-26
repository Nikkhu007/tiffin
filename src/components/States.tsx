import React from "react";

export function SkeletonList({ rows = 3 }: { rows?: number }) {
  return (
    <div aria-busy="true" aria-label="Loading" className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className="card overflow-hidden motion-safe:animate-pulse">
          <div className="h-32 bg-surface-2" />
          <div className="space-y-3 p-5">
            <div className="h-5 w-1/2 rounded-lg bg-surface-2" />
            <div className="h-4 w-3/4 rounded-lg bg-surface-2" />
            <div className="h-11 w-full rounded-2xl bg-surface-2" />
          </div>
        </div>
      ))}
      <span className="sr-only">Loading…</span>
    </div>
  );
}

export function EmptyState({
  title,
  description,
  action,
}: {
  title: string;
  description: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col items-center rounded-3xl border-2 border-dashed border-border bg-surface px-6 py-12 text-center sm:py-16">
      <div
        aria-hidden="true"
        className="mb-4 grid h-16 w-16 place-items-center rounded-2xl bg-brand-soft text-3xl"
      >
        🍱
      </div>
      <h3 className="text-lg font-bold text-ink">{title}</h3>
      <p className="mt-2 max-w-md text-sm text-muted sm:text-base">{description}</p>
      {action ? <div className="mt-6">{action}</div> : null}
    </div>
  );
}

export function ErrorState({
  message,
  onRetry,
}: {
  message: string;
  onRetry: () => void;
}) {
  return (
    <div
      role="alert"
      className="flex flex-col items-center rounded-3xl border border-danger/30 bg-danger/5 px-6 py-10 text-center"
    >
      <div
        aria-hidden="true"
        className="mb-3 grid h-12 w-12 place-items-center rounded-full bg-danger/10 text-xl font-bold text-danger"
      >
        !
      </div>
      <p className="text-base font-semibold text-danger">{message}</p>
      <button type="button" onClick={onRetry} className="btn-secondary mt-5">
        Retry
      </button>
    </div>
  );
}
