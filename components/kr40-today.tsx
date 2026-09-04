"use client";

import { useState } from "react";
import Link from "next/link";

import { Icon } from "@/components/kr40-icons";
import { Kr40StatusBanner } from "@/components/kr40-status";
import { ActiveSessionRibbon, FragileItemsSummary, ScenarioBundleList } from "@/components/kr40-coaching-modes";
import {
  STRAND_LABELS,
  STRAND_NOTES,
  itemIsDue,
  type Kr40Controller,
  type Kr40DataStatus,
  type Kr40ViewData,
} from "@/app/lib/kr40-view-model";
import type { ExecutionMode, Kr40Snapshot, PlanActivityView } from "@/app/lib/kr40-baseline";
import type { StrandKey } from "@/src/domain/types";

const QUICK_LOGS = [10, 20, 40] as const;

function progressPercent(minutes: number, target: number) {
  return Math.min(100, Math.max(0, Math.round((minutes / target) * 100)));
}

function activityState(minutes: number, target: number) {
  if (minutes >= target) return "completed";
  if (minutes > 0) return "in progress";
  return "not started";
}

function activityForMode(
  mode: ExecutionMode,
  strand: StrandKey,
  snapshot: Kr40Snapshot,
  data: Kr40ViewData | undefined,
): PlanActivityView | undefined {
  return data?.executionPlans?.[mode]?.activities[strand]
    ?? snapshot.planActivities?.[strand];
}

export function Kr40Today({
  snapshot,
  status,
  controller,
  data,
}: {
  snapshot: Kr40Snapshot;
  status: Kr40DataStatus;
  controller?: Kr40Controller;
  data?: Kr40ViewData;
}) {
  const snapshotKey = `${snapshot.day}:${snapshot.missionDate ?? ""}:${snapshot.strands.map((strand) => `${strand.key}-${strand.minutes}`).join("|")}`;
  const [localLog, setLocalLog] = useState<{ key: string; deltas: Partial<Record<StrandKey, number>> }>({ key: snapshotKey, deltas: {} });
  const [mode, setMode] = useState<ExecutionMode>("full");
  const canLog = status === "ready" || status === "baseline";
  const localMinutes = snapshot.strands.reduce<Record<StrandKey, number>>(
    (result, strand) => ({
      ...result,
      [strand.key]: strand.minutes + (localLog.key === snapshotKey ? localLog.deltas[strand.key] ?? 0 : 0),
    }),
    { input: 0, study: 0, output: 0, fluency: 0 },
  );
  const loggedStrands = new Set<StrandKey>(
    localLog.key === snapshotKey ? Object.keys(localLog.deltas) as StrandKey[] : [],
  );

  const dueItems = (data?.items ?? []).filter((item) =>
    itemIsDue(item.id, data?.itemProgress, snapshot.domain.dueItemIds),
  );
  const totalMinutes = snapshot.strands.reduce((total, strand) => total + localMinutes[strand.key], 0);
  const plan = data?.executionPlans?.[mode];
  const totalTargetMinutes = plan?.totalTargetMinutes ?? (mode === "minimum" ? 40 : 160);
  const modeIsMinimum = mode === "minimum";

  async function logMinutes(strand: StrandKey, amount: number) {
    if (!canLog) return;
    const actionKey = `log-${strand}-${amount}`;
    if (controller?.isPending?.(actionKey)) return;
    try {
      if (controller?.onLogMinutes) await controller.onLogMinutes({ strand, minutes: amount });
      setLocalLog((current) => {
        const deltas = current.key === snapshotKey ? current.deltas : {};
        return {
          key: snapshotKey,
          deltas: { ...deltas, [strand]: (deltas[strand] ?? 0) + amount },
        };
      });
    } catch {
      // Controller exposes concise error state; failed writes do not alter local minutes.
    }
  }

  async function startCoachingSession() {
    if (!canLog || controller?.isPending?.("coaching-session-start")) return;
    try {
      await controller?.onStartCoachingSession?.({
        targetDurationSec: 3_600,
        mode: "mixed",
        goals: ["cold retrieval", "free production", "listening", "fluency"],
      });
    } catch {
      // The controller keeps retry-safe state and exposes its safe error.
    }
  }

  return (
    <div className="kr40-view kr40-today" aria-busy={status === "loading"}>
      <Kr40StatusBanner status={status} controller={controller} />
      {data?.activeSession ? <ActiveSessionRibbon session={data.activeSession} /> : null}

      <header className="view-header">
        <div>
          <p className="eyebrow">Execution spine · Day {snapshot.day}</p>
          <h1 className="view-title">Today, in four starts.</h1>
          <p className="view-lede">Keep each strand small enough to begin. Target is 40 minutes; floor is 10.</p>
        </div>
        <div className="view-header-reading tabular">
          <strong>{status === "loading" ? "—" : totalMinutes}</strong>
          <span>/ {totalTargetMinutes} min</span>
          <small>{snapshot.missionDate ? `${snapshot.missionDate} · Manila` : status === "baseline" ? "No evidence yet" : "logged today"}</small>
          {controller?.onStartCoachingSession ? (
            <button
              className="quiet-button"
              type="button"
              disabled={!canLog || controller.isPending?.("coaching-session-start")}
              onClick={() => void startCoachingSession()}
            >
              {controller.isPending?.("coaching-session-start")
                ? "Starting…"
                : data?.activeSession
                  ? "Resume coaching"
                  : "Start 60m coaching"}
            </button>
          ) : null}
        </div>
      </header>

      <section className="today-spine" aria-labelledby="today-spine-heading">
        <div className="section-heading-row">
          <div>
            <p className="section-label">Execution spine</p>
            <h2 id="today-spine-heading">Move down the route, one honest log at a time.</h2>
          </div>
          <span className="ledger-caption">Target · floor · reason</span>
        </div>

        <fieldset className="execution-mode-picker">
          <legend>Day shape</legend>
          <label className={mode === "full" ? "execution-mode-active" : undefined}>
            <input type="radio" name="execution-mode" value="full" checked={mode === "full"} onChange={() => setMode("full")} />
            <span><strong>Full day</strong><small>40m × 4 · 160m target</small></span>
          </label>
          <label className={mode === "minimum" ? "execution-mode-active" : undefined}>
            <input type="radio" name="execution-mode" value="minimum" checked={mode === "minimum"} onChange={() => setMode("minimum")} />
            <span><strong>Minimum day</strong><small>10m × 4 · 40m floor</small></span>
          </label>
        </fieldset>

        <p className="execution-mode-note" role="status">
          {modeIsMinimum
            ? "Minimum day keeps all four strands alive. Four honest 10-minute sessions; no catch-up debt added."
            : "Full day holds the 40-minute target for each strand. Switch to Minimum day when time is tight."}
        </p>

        <ol className="execution-spine">
          {snapshot.strands.map((strand, index) => {
            const minutes = localMinutes[strand.key];
            const planActivity = activityForMode(mode, strand.key, snapshot, data);
            const targetMinutes = modeIsMinimum
              ? planActivity?.minimumMinutes ?? strand.minimumMinutes
              : planActivity?.targetMinutes ?? strand.targetMinutes;
            const minimumMinutes = modeIsMinimum
              ? Math.min(targetMinutes, planActivity?.minimumMinutes ?? strand.minimumMinutes)
              : strand.minimumMinutes;
            const state = activityState(minutes, targetMinutes);
            const percent = progressPercent(minutes, targetMinutes);
            const floorMet = minutes >= minimumMinutes;
            return (
              <li className={`execution-step execution-step-${state.replace(" ", "-")}`} key={strand.key}>
                <span className="execution-marker" aria-hidden="true"><b>{String(index + 1).padStart(2, "0")}</b></span>
                <div className="execution-main">
                  <div className="execution-heading">
                    <div>
                      <span className="section-label">{STRAND_LABELS[strand.key]}</span>
                      <h3>{planActivity?.title ?? (strand.key === "input" ? "Listen for the shape" : strand.key === "study" ? "Choose one useful structure" : strand.key === "output" ? "Put language under load" : "Make familiar language faster")}</h3>
                    </div>
                    <span className={`execution-state execution-state-${state.replace(" ", "-")}`}>{state}</span>
                  </div>
                  <p>{planActivity?.reason ?? planActivity?.explanation ?? (strand.note || STRAND_NOTES[strand.key])}</p>
                  {planActivity?.explanation && planActivity.reason ? <p className="execution-explanation">{planActivity.explanation}</p> : null}
                  <div className="execution-measure">
                    <div className="execution-track" role="meter" aria-label={`${STRAND_LABELS[strand.key]} progress`} aria-valuemin={0} aria-valuemax={targetMinutes} aria-valuenow={Math.min(targetMinutes, minutes)}>
                      <span style={{ width: `${percent}%` }} />
                      <i aria-hidden="true" style={{ left: `${(minimumMinutes / targetMinutes) * 100}%` }} />
                    </div>
                    <span className="tabular execution-minutes"><strong>{status === "loading" ? "—" : minutes}</strong> / {targetMinutes}m</span>
                  </div>
                  <div className="execution-meta">
                    <span>{floorMet ? "Floor met" : `${minimumMinutes}m floor`}</span>
                    <span>{targetMinutes}m target</span>
                    {modeIsMinimum ? <span className="execution-local">Minimum mode</span> : null}
                    {loggedStrands.has(strand.key) ? <span className="execution-local">Session recorded</span> : null}
                  </div>
                </div>
                <div className="quick-log" aria-label={`Log ${STRAND_LABELS[strand.key]} minutes`}>
                  {QUICK_LOGS.map((amount) => (
                    <button className="quiet-button" type="button" key={amount} disabled={!canLog || controller?.isPending?.(`log-${strand.key}-${amount}`)} onClick={() => void logMinutes(strand.key, amount)}>
                      {!canLog ? "—" : controller?.isPending?.(`log-${strand.key}-${amount}`) ? "…" : `+${amount}m`}
                    </button>
                  ))}
                </div>
              </li>
            );
          })}
        </ol>
      </section>

      <section className="today-lower-grid">
        <div className="review-ledger" aria-labelledby="review-ledger-heading">
          <div className="section-heading-row">
            <div>
              <p className="section-label">Review ledger</p>
              <h2 id="review-ledger-heading">Due because evidence says so.</h2>
            </div>
            <span className="ledger-count tabular">{status === "loading" ? "—" : snapshot.domain.dueItems}</span>
          </div>
          {dueItems.length ? (
            <ul className="due-review-list">
              {dueItems.slice(0, 5).map((item) => (
                <li key={item.id}>
                  <div>
                    <strong lang="ko">{item.korean}</strong>
                    <span>{item.english}</span>
                  </div>
                  <Link className="text-action" href="/learn">
                    Review in Learn <Icon name="chevron-right" size={15} />
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <div className="empty-ledger empty-ledger-tall">
              <span className="empty-ledger-mark" aria-hidden="true"><Icon name="clipboard" size={18} /></span>
              <div>
                <strong>{snapshot.domain.dueItems ? `${snapshot.domain.dueItems} due item${snapshot.domain.dueItems === 1 ? "" : "s"} awaiting item data` : "No due reviews yet"}</strong>
                <p>{snapshot.domain.dueItems ? "Projection has a count but no item records in this view." : "Open Learn to attempt retrieval. The scheduler will place failures back here."}</p>
              </div>
            </div>
          )}
        </div>

        <aside className="today-rule-note">
          <span className="section-label">Why this order</span>
          <h2>Balance beats collecting.</h2>
          <p>{snapshot.nextAction.reason}</p>
          <div className="rule-list">
            <span><b>01</b> Do not pile study onto a neglected output strand.</span>
            <span><b>02</b> Use floor minutes to preserve continuity.</span>
            <span><b>03</b> Let evidence, not completion, change the plan.</span>
          </div>
        </aside>
      </section>

      {data?.fragileItems || data?.scenarioBundles ? (
        <section className="today-coaching-signals" aria-label="Adaptive coaching signals">
          {data.fragileItems ? <FragileItemsSummary items={data.fragileItems} /> : null}
          {data.scenarioBundles ? <ScenarioBundleList bundles={data.scenarioBundles} /> : null}
        </section>
      ) : null}

      {controller?.actionError ? <p className="view-action-error" role="alert">{controller.actionError}</p> : null}
      <p className="view-footnote"><Icon name="pulse" size={15} /> Quick logs are controller intents. Connected adapters persist sessions; local preview does not set mastery.</p>
    </div>
  );
}
