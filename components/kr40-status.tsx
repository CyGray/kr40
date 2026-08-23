import { STATUS_COPY, type Kr40Controller, type Kr40DataStatus } from "@/app/lib/kr40-view-model";

export function Kr40StatusBanner({
  status,
  controller,
  compact = false,
}: {
  status: Kr40DataStatus;
  controller?: Kr40Controller;
  compact?: boolean;
}) {
  if (status === "ready") return null;
  const copy = STATUS_COPY[status];

  return (
    <aside className={`kr40-status-banner kr40-status-${status}${compact ? " kr40-status-compact" : ""}`} role={status === "error" ? "alert" : "status"}>
      <span className="kr40-status-mark" aria-hidden="true">{status === "error" ? "!" : status === "offline" ? "○" : "·"}</span>
      <div>
        <strong>{copy.label}</strong>
        <p>{copy.detail}</p>
      </div>
      {(status === "error" || status === "offline") && controller?.onRetry ? (
        <button className="quiet-button" type="button" onClick={() => void controller.onRetry?.()}>
          {status === "offline" ? "Retry sync" : "Retry"}
        </button>
      ) : null}
    </aside>
  );
}
