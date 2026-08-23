import { STATUS_COPY, type Kr40Controller, type Kr40DataStatus } from "@/app/lib/kr40-view-model";
import { Icon } from "@/components/kr40-icons";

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

  const isSyncing = status === "loading";
  const isError = status === "error";
  const isOffline = status === "offline";

  return (
    <aside
      className={`kr40-status-banner kr40-status-${status}${compact ? " kr40-status-compact" : ""}${isSyncing ? " kr40-status-quiet-sync" : ""}`}
      role={isError ? "alert" : "status"}
    >
      <div className="status-indicator-wrap" aria-hidden="true">
        {isSyncing ? (
          <span className="status-live-dot">
            <span className="status-live-dot-ping" />
            <span className="status-live-dot-core" />
          </span>
        ) : isError ? (
          <span className="status-icon-badge error">
            <Icon name="alert-triangle" size={14} />
          </span>
        ) : isOffline ? (
          <span className="status-icon-badge offline">
            <Icon name="refresh" size={14} />
          </span>
        ) : (
          <span className="status-icon-badge neutral">
            <Icon name="clipboard" size={14} />
          </span>
        )}
      </div>

      <div className="status-copy-block">
        <strong>{copy.label}</strong>
        <p>{copy.detail}</p>
      </div>

      {(isError || isOffline) && controller?.onRetry ? (
        <button className="quiet-button status-retry-btn" type="button" onClick={() => void controller.onRetry?.()}>
          <Icon name="refresh" size={12} />
          <span>{isOffline ? "Retry sync" : "Retry"}</span>
        </button>
      ) : null}
    </aside>
  );
}

export default Kr40StatusBanner;
