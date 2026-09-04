"use client";

import { useState } from "react";

import type { Kr40Snapshot } from "@/app/lib/kr40-baseline";
import {
  SKILL_LABELS,
  STRAND_LABELS,
  type Kr40AssessmentView,
  type Kr40Controller,
  type Kr40DataStatus,
  type Kr40HistoryPoint,
  type Kr40HistorySkillValue,
  type Kr40ViewData,
} from "@/app/lib/kr40-view-model";
import { CANONICAL_MILESTONES } from "@/app/lib/kr40-baseline";
import { Icon } from "@/components/kr40-icons";
import { Kr40StatusBanner } from "@/components/kr40-status";
import { ActiveSessionRibbon } from "@/components/kr40-coaching-modes";
import {
  FourStrand,
  Skill,
  type SkillKey,
  type StrandKey,
} from "@/src/domain/types";

const SKILL_ORDER: SkillKey[] = [
  Skill.LISTENING,
  Skill.SPEAKING,
  Skill.PRODUCTIVE_VOCABULARY,
  Skill.GRAMMAR_CHUNKS,
  Skill.AUTOMATICITY,
  Skill.PRONUNCIATION,
  Skill.CONFERENCE,
];

const MILESTONES = CANONICAL_MILESTONES;

function isRecordedAssessment(assessment: Kr40AssessmentView): boolean {
  return Boolean(
    assessment.status === "completed"
    || assessment.status === "recorded"
    || assessment.completedAt
    || assessment.overallScore !== undefined
    || (assessment.evidenceIds?.length ?? 0) > 0,
  );
}

function assessmentFor(assessments: Kr40AssessmentView[] | undefined, type: string) {
  return assessments?.find((assessment) => assessment.type === type && isRecordedAssessment(assessment));
}

type HistoryLens = "readiness" | SkillKey;

type HistorySeriesPoint = {
  date: string;
  day?: number;
  value: number;
  confidence?: number;
  sourceIndex?: number;
  sourceTotal?: number;
};

type HistorySeries = {
  points: HistorySeriesPoint[];
  total: number;
  unknown: number;
  confidenceKnown: number;
};

function skillConfidenceLabel(known: boolean, confidence: number | undefined): string {
  if (!known) return confidence === undefined ? "unknown · confidence pending" : `unknown · ${Math.round(confidence * 100)}% confidence`;
  return confidence === undefined ? "confidence pending" : `${Math.round(confidence * 100)}% confidence`;
}

function sortedHistory(history: Kr40HistoryPoint[]): Kr40HistoryPoint[] {
  return [...history].sort((left, right) => left.date.localeCompare(right.date) || (left.day ?? 0) - (right.day ?? 0));
}

function skillScore(value: Kr40HistorySkillValue | undefined): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return Math.min(100, Math.max(0, value));
  if (value === null || value === undefined || typeof value !== "object" || value.known === false || value.score === null) return null;
  return typeof value.score === "number" && Number.isFinite(value.score)
    ? Math.min(100, Math.max(0, value.score))
    : null;
}

function historySeries(history: Kr40HistoryPoint[], lens: HistoryLens): HistorySeries {
  const ordered = sortedHistory(history);
  const points = ordered.flatMap((point, sourceIndex) => {
    const skill = lens === "readiness" ? undefined : point.skills?.[lens];
    const value = lens === "readiness"
      ? point.readinessKnown === false || typeof point.readiness !== "number" ? null : point.readiness
      : skillScore(skill);
    if (value === null || !Number.isFinite(value)) return [];
    const confidence = lens === "readiness"
      ? point.readinessConfidence
      : typeof skill === "object" && skill !== null ? skill.confidence : undefined;
    return [{
      date: point.date,
      ...(point.day === undefined ? {} : { day: point.day }),
      value: Math.min(100, Math.max(0, value)),
      ...(typeof confidence === "number" && Number.isFinite(confidence) ? { confidence: Math.min(1, Math.max(0, confidence)) } : {}),
      sourceIndex,
      sourceTotal: ordered.length,
    }];
  });
  return {
    points,
    total: ordered.length,
    unknown: Math.max(0, ordered.length - points.length),
    confidenceKnown: points.filter((point) => point.confidence !== undefined).length,
  };
}

function readinessPoints(history: Kr40HistoryPoint[]): HistorySeriesPoint[] {
  return historySeries(history, "readiness").points;
}

function HistoryTrend({
  points,
  label,
  idPrefix,
  maxValue = 100,
  formatValue = (value: number) => `${Math.round(value)}%`,
  showConfidence = false,
}: {
  points: HistorySeriesPoint[];
  label: string;
  idPrefix: string;
  maxValue?: number;
  formatValue?: (value: number) => string;
  showConfidence?: boolean;
}) {
  if (points.length < 2) {
    return (
      <div className="history-trend-empty" role="status">
        <Icon name="trend" size={17} />
        <span>{points.length === 1 ? `One ${label.toLowerCase()} checkpoint recorded; trend needs another real point.` : `Historical ${label.toLowerCase()} checkpoints will appear here after projection writes them.`}</span>
      </div>
    );
  }

  const width = 320;
  const left = 16;
  const right = 304;
  const top = 10;
  const bottom = 74;
  const scale = maxValue > 0 ? maxValue : 1;
  const coordinates = points.map((point, index) => {
    const sourceIndex = point.sourceIndex ?? index;
    const sourceTotal = point.sourceTotal ?? points.length;
    const x = left + ((right - left) * sourceIndex) / Math.max(1, sourceTotal - 1);
    const y = bottom - ((bottom - top) * point.value) / scale;
    return { ...point, x, y };
  });
  const segments: string[] = [];
  let segment: Array<{ x: number; y: number }> = [];
  coordinates.forEach((point, index) => {
    const previous = coordinates[index - 1];
    const sourceIndex = point.sourceIndex ?? index;
    const previousIndex = previous?.sourceIndex ?? index - 1;
    if (previous && sourceIndex !== previousIndex + 1) {
      if (segment.length > 1) segments.push(segment.map((entry) => `${entry.x},${entry.y}`).join(" "));
      segment = [];
    }
    segment.push(point);
  });
  if (segment.length > 1) segments.push(segment.map((entry) => `${entry.x},${entry.y}`).join(" "));
  const description = coordinates.map((point) => {
    const confidence = showConfidence
      ? point.confidence === undefined ? "confidence unknown" : `${Math.round(point.confidence * 100)}% confidence`
      : undefined;
    return `${point.day ? `Day ${point.day}` : point.date}: ${formatValue(point.value)}${confidence ? ` (${confidence})` : ""}`;
  }).join(", ");
  const latest = points[points.length - 1];
  const latestConfidence = showConfidence
    ? latest?.confidence === undefined ? " · confidence unknown" : ` · ${Math.round(latest.confidence * 100)}% confidence`
    : "";
  return (
    <figure className="history-trend">
      <svg viewBox={`0 0 ${width} 90`} role="img" aria-labelledby={`${idPrefix}-trend-title ${idPrefix}-trend-description`}>
        <title id={`${idPrefix}-trend-title`}>{`${label} checkpoints`}</title>
        <desc id={`${idPrefix}-trend-description`}>{`Observed ${label.toLowerCase()} values, with no values added between checkpoints: ${description}`}</desc>
        <line className="trend-guide" x1={left} y1={top} x2={right} y2={top} />
        <line className="trend-guide" x1={left} y1={bottom} x2={right} y2={bottom} />
        {segments.map((pointsAttribute, index) => <polyline className="trend-line" points={pointsAttribute} key={`${idPrefix}-segment-${index}`} />)}
        {coordinates.map((point) => <circle className="trend-point" cx={point.x} cy={point.y} r="4" key={`${point.date}-${point.value}`} />)}
      </svg>
      <figcaption><span>earliest</span><span>latest · {formatValue(latest?.value ?? 0)}{latestConfidence}</span></figcaption>
    </figure>
  );
}

function ReadinessTrend({ points }: { points: HistorySeriesPoint[] }) {
  return <HistoryTrend points={points} label="Readiness" idPrefix="readiness" showConfidence />;
}

function historyLensLabel(lens: HistoryLens): string {
  return lens === "readiness" ? "Readiness" : SKILL_LABELS[lens];
}

function metricPoints(
  history: Kr40HistoryPoint[],
  key: "koreanRatio" | "englishEscapes",
): HistorySeriesPoint[] {
  return sortedHistory(history).flatMap((point) => {
    const value = point.metrics?.[key];
    return typeof value === "number" && Number.isFinite(value)
      ? [{ date: point.date, ...(point.day === undefined ? {} : { day: point.day }), value: Math.max(0, value) }]
      : [];
  });
}

function ratioPercent(value: number): number {
  return Math.round(value <= 1 ? value * 100 : value);
}

function metricFormat(key: "koreanRatio" | "englishEscapes", value: number): string {
  return key === "koreanRatio" ? `${ratioPercent(value)}%` : `${Math.round(value)}`;
}

function HistoryMetricReadout({
  label,
  points,
  metric,
}: {
  label: string;
  points: HistorySeriesPoint[];
  metric: "koreanRatio" | "englishEscapes";
}) {
  if (!points.length) {
    return <div className="history-metric-readout"><div><strong>{label}</strong><small>No recorded checkpoint values</small></div><b className="tabular">—</b></div>;
  }
  const first = points[0]?.value ?? 0;
  const latest = points[points.length - 1]?.value ?? 0;
  return (
    <div className="history-metric-readout">
      <div><strong>{label}</strong><small>{points.length} observed checkpoint{points.length === 1 ? "" : "s"} · {metricFormat(metric, first)} → {metricFormat(metric, latest)}</small></div>
      <b className="tabular">{metricFormat(metric, latest)}</b>
    </div>
  );
}

function ProductiveCountGrowth({ history }: { history: Kr40HistoryPoint[] }) {
  const points = sortedHistory(history).flatMap((point) => {
    const value = point.productiveCounts?.productive;
    return typeof value === "number" && Number.isFinite(value)
      ? [{ date: point.date, ...(point.day === undefined ? {} : { day: point.day }), value: Math.max(0, value) }]
      : [];
  });
  if (!points.length) {
    return (
      <div className="history-count-growth" aria-labelledby="productive-growth-heading">
        <div className="history-composition-subhead"><div><span id="productive-growth-heading">Productive count growth</span><small>No productive-count checkpoints recorded</small></div><strong className="tabular">—</strong></div>
        <p className="history-observation-note">The ledger will show actual productive items when checkpoint data includes them.</p>
      </div>
    );
  }
  const max = Math.max(1, ...points.map((point) => point.value));
  const first = points[0]?.value ?? 0;
  const latest = points[points.length - 1]?.value ?? 0;
  const delta = latest - first;
  return (
    <div className="history-count-growth" aria-labelledby="productive-growth-heading">
      <div className="history-composition-subhead"><div><span id="productive-growth-heading">Productive count growth</span><small>{points.length} observed checkpoint{points.length === 1 ? "" : "s"}</small></div><strong className="tabular">{Math.round(latest)}</strong></div>
      <ol className="history-bar-list" aria-label="Observed productive item counts by checkpoint">
        {points.slice(-8).map((point) => <li key={`${point.date}-${point.value}`}><span className="history-bar-label">{point.day ? `D${point.day}` : point.date.slice(5)}</span><span className="history-bar-track"><span style={{ width: `${Math.min(100, Math.max(0, (point.value / max) * 100))}%` }} /></span><strong className="tabular">{Math.round(point.value)}</strong></li>)}
      </ol>
      <p className="history-observation-note">{points.length === 1 ? "One real point so far; growth needs another checkpoint." : `Observed change: ${delta >= 0 ? "+" : ""}${Math.round(delta)} items. Missing dates are not estimated.`}</p>
    </div>
  );
}

function practiceMinutes(point: Kr40HistoryPoint): number | undefined {
  const learningMinutes = point.metrics?.learningMinutes;
  if (typeof learningMinutes === "number" && Number.isFinite(learningMinutes)) return Math.max(0, learningMinutes);
  const strandMinutes = point.minutes ? Object.values(point.minutes).filter((value): value is number => typeof value === "number" && Number.isFinite(value)) : [];
  return strandMinutes.length ? strandMinutes.reduce((sum, value) => sum + Math.max(0, value), 0) : undefined;
}

function trailingHistory(history: Kr40HistoryPoint[]): { points: Kr40HistoryPoint[]; label: string } {
  const ordered = sortedHistory(history);
  const latest = ordered[ordered.length - 1];
  if (!latest) return { points: [], label: "trailing window" };
  const latestTime = Date.parse(`${latest.date}T00:00:00Z`);
  if (!Number.isFinite(latestTime)) return { points: ordered.slice(-7), label: "last 7 recorded checkpoints" };
  return {
    points: ordered.filter((point) => {
      const time = Date.parse(`${point.date}T00:00:00Z`);
      return Number.isFinite(time) && time >= latestTime - 6 * 86_400_000 && time <= latestTime;
    }),
    label: "trailing 7-day window",
  };
}

function StrandBalance({ point }: { point: Kr40HistoryPoint | undefined }) {
  const strands = Object.values(FourStrand) as StrandKey[];
  const minutes = strands.map((strand) => ({ strand, value: point?.minutes?.[strand] }));
  const known = minutes.filter((entry): entry is { strand: StrandKey; value: number } => typeof entry.value === "number" && Number.isFinite(entry.value));
  if (!known.length) return <p className="history-observation-note">No Four-Strands minutes on the latest recorded checkpoint.</p>;
  const total = known.reduce((sum, entry) => sum + Math.max(0, entry.value), 0);
  return (
    <div className="strand-balance" aria-label="Four-Strands minutes from the latest checkpoint">
      <div className="strand-balance-bar" aria-hidden="true">{known.map((entry) => <span className={`strand-segment strand-segment-${entry.strand}`} key={entry.strand} style={{ width: `${total ? (Math.max(0, entry.value) / total) * 100 : 0}%` }} />)}</div>
      <ul>{minutes.map((entry) => <li key={entry.strand}><span><i className={`strand-key strand-key-${entry.strand}`} aria-hidden="true" />{STRAND_LABELS[entry.strand]}</span><strong className="tabular">{entry.value === undefined ? "—" : `${Math.round(entry.value)}m`}</strong></li>)}</ul>
    </div>
  );
}

function PracticeVolume({ history }: { history: Kr40HistoryPoint[] }) {
  const window = trailingHistory(history);
  const observed = window.points.flatMap((point) => {
    const minutes = practiceMinutes(point);
    return minutes === undefined ? [] : [{ point, minutes }];
  });
  const latestWithMinutes = [...sortedHistory(history)].reverse().find((point) => point.minutes && Object.keys(point.minutes).length);
  const total = observed.reduce((sum, entry) => sum + entry.minutes, 0);
  return (
    <div className="history-practice-composition">
      <div className="history-composition-subhead"><div><span id="practice-volume-heading">Practice volume</span><small>{observed.length ? `${window.label} · ${observed.length} observed checkpoint${observed.length === 1 ? "" : "s"}` : "No learning-minute checkpoints recorded"}</small></div><strong className="tabular">{observed.length ? `${Math.round(total)}m` : "—"}</strong></div>
      <div className="history-balance-heading"><span>Four-Strands balance</span><small>latest checkpoint with minutes</small></div>
      <StrandBalance point={latestWithMinutes} />
    </div>
  );
}

export function Kr40Progress({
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
  const sessions = data?.sessions ?? [];
  const assessments = data?.assessments?.filter(isRecordedAssessment) ?? [];
  const hasCounts = snapshot.hasEvidence || Object.values(snapshot.productiveCounts).some((count) => count > 0);
  const observedOutputSessions = sessions.filter((session) => session.strand === "output" || session.type === "conversation");
  const outputDurationMinutes = Math.round(observedOutputSessions.reduce((total, session) => total + (session.metrics?.durationSec ?? 0), 0) / 60);
  const outputRatioSamples = observedOutputSessions.filter((session) => session.metrics?.koreanRatio !== undefined);
  const outputKoreanRatio = outputRatioSamples.length
    ? Math.round(outputRatioSamples.reduce((total, session) => total + (session.metrics?.koreanRatio ?? 0), 0) / outputRatioSamples.length * 100)
    : null;
  const outputEnglishEscapes = observedOutputSessions.reduce((total, session) => total + (session.metrics?.englishEscapes ?? 0), 0);
  const outputRepairAttempts = observedOutputSessions.reduce((total, session) => total + (session.metrics?.repairAttempts ?? 0), 0);
  const outputSuccessfulRepairs = observedOutputSessions.reduce((total, session) => total + (session.metrics?.successfulRepairs ?? 0), 0);
  const floorCount = snapshot.strands.filter((strand) => strand.minutes >= strand.minimumMinutes).length;
  const history = data?.history ?? [];
  const [historyLens, setHistoryLens] = useState<HistoryLens>("readiness");
  const historyPoints = readinessPoints(history);
  const selectedHistory = historySeries(history, historyLens);
  const koreanHistory = metricPoints(history, "koreanRatio");
  const escapeHistory = metricPoints(history, "englishEscapes");
  const readinessSignal = snapshot.readinessKnown
    ? snapshot.readinessConfidence !== undefined
      ? `${Math.round(snapshot.readinessConfidence * 100)}% confidence`
      : "confidence pending"
    : snapshot.hasEvidence
      ? "unknown · awaiting enough signal"
      : "unknown · awaiting baseline";
  const historyConfidenceNote = selectedHistory.confidenceKnown
    ? `${selectedHistory.confidenceKnown} observed checkpoint${selectedHistory.confidenceKnown === 1 ? " has" : "s have"} confidence metadata.`
    : "Confidence metadata is not recorded for this lens yet.";

  return (
    <div className="kr40-view kr40-progress" aria-busy={status === "loading"}>
      <Kr40StatusBanner status={status} controller={controller} />
      {data?.activeSession ? <ActiveSessionRibbon session={data.activeSession} /> : null}
      <header className="view-header">
        <div>
          <p className="eyebrow">Evidence ledger · confidence visible</p>
          <h1 className="view-title">Progress without a single level.</h1>
          <p className="view-lede">Seven skill areas stay separate. A score without observable evidence stays blank.</p>
        </div>
        <div className="view-header-reading tabular">
          <strong>{snapshot.readinessKnown ? `${snapshot.readiness}%` : "—"}</strong>
          <span>IW-FCV readiness</span>
          <small>{readinessSignal}</small>
        </div>
      </header>

      <section className="skill-profile" aria-labelledby="skill-profile-heading">
        <div className="section-heading-row">
          <div>
            <p className="section-label">Skill profile</p>
            <h2 id="skill-profile-heading">Read score, signal, and confidence together.</h2>
          </div>
          <span className="ledger-caption">Not CEFR · local skill signal</span>
        </div>
        <div className="skill-profile-table">
          {SKILL_ORDER.map((skill) => {
            const record = snapshot.domain.skillRecords?.[skill];
            const viewSkill = snapshot.skills.find((entry) => entry.label === SKILL_LABELS[skill]);
            const known = record?.known ?? viewSkill?.known ?? false;
            const score = known ? (record?.score ?? snapshot.domain.skills[skill]) : null;
            const confidence = record?.confidence ?? (viewSkill?.confidence === undefined ? undefined : viewSkill.confidence / 100);
            const confidenceLabel = skillConfidenceLabel(known, confidence);
            return (
              <div className="skill-profile-row" key={skill}>
                <div className="skill-profile-name"><strong>{SKILL_LABELS[skill]}</strong><small>{record?.evidenceCount ? `${record.evidenceCount} evidence events` : known ? "Projection score" : "No direct signal"}</small></div>
                <div className="skill-profile-track" role={known ? "meter" : undefined} aria-label={`${SKILL_LABELS[skill]} score`} aria-valuemin={known ? 0 : undefined} aria-valuemax={known ? 100 : undefined} aria-valuenow={known ? score ?? 0 : undefined} aria-valuetext={known ? `${score ?? 0} percent; ${confidenceLabel}` : undefined}>
                  <span style={{ width: `${score ?? 0}%` }} />
                </div>
                <strong className="skill-profile-score tabular">{score === null ? "—" : score}</strong>
                <span className={`confidence-chip${confidence === undefined || !known ? " confidence-pending" : ""}`}>{confidenceLabel}</span>
              </div>
            );
          })}
        </div>
        <p className="profile-caption"><Icon name="clipboard" size={15} /> Confidence comes from projection metadata when available; the interface never turns an unobserved zero into a claim.</p>
      </section>

      <section className="progress-middle-grid">
        <div className="productive-ladder-panel" aria-labelledby="productive-ladder-heading">
          <div className="section-heading-row"><div><p className="section-label">Productive ladder</p><h2 id="productive-ladder-heading">What can move from seen to said?</h2></div><Icon name="trend" size={19} /></div>
          <div className="progress-ladder">
            {(["recognized", "recallable", "productive", "automatic"] as const).map((stage, index) => (
              <div className={`progress-ladder-step${stage === "productive" ? " progress-ladder-focus" : ""}`} key={stage}>
                <span className="progress-ladder-node" aria-hidden="true" />
                <div><span>{stage}</span><small>{stage === "recognized" ? "understood when encountered" : stage === "recallable" ? "retrieved with prompting" : stage === "productive" ? "used spontaneously" : "fast, repeated, low hesitation"}</small></div>
                <strong className="tabular">{hasCounts ? snapshot.productiveCounts[stage] : "—"}</strong>
                {index < 3 ? <i aria-hidden="true" /> : null}
              </div>
            ))}
          </div>
        </div>

        <div className="progress-metrics-panel" aria-labelledby="progress-metrics-heading">
          <p className="section-label">Practice rhythm</p>
          <h2 id="progress-metrics-heading">Momentum is more than streak.</h2>
          <div className="progress-metric-lines">
            <div><span>Consistency</span><strong className="tabular">{snapshot.momentum.consistencyDays}/7</strong></div>
            <div><span>Learning minutes</span><strong className="tabular">{snapshot.momentum.learningMinutes}</strong></div>
            <div><span>Four-Strands target</span><strong className="tabular">{snapshot.momentum.targetMinutes}</strong></div>
            <div><span>Due review load</span><strong className="tabular">{snapshot.domain.dueItems || "—"}</strong></div>
            <div><span>Strand floors</span><strong className="tabular">{floorCount}/4</strong></div>
          </div>
          <p>{snapshot.momentum.note}</p>
          <p>{observedOutputSessions.length ? `Observed speaking: ${outputDurationMinutes} min · ${outputKoreanRatio === null ? "Korean ratio pending" : `${outputKoreanRatio}% Korean`} · ${outputEnglishEscapes} English escapes · ${outputSuccessfulRepairs}/${outputRepairAttempts || "—"} repairs.` : "Observed speaking metrics await a workspace session snapshot."}</p>
          <div className="history-trend-panel" aria-labelledby="readiness-trend-heading">
            <div className="history-trend-heading"><span id="readiness-trend-heading">Readiness trend</span><small>{history.length ? `${historyPoints.length} observed · ${history.length - historyPoints.length} unknown` : "No history loaded"}</small></div>
            <ReadinessTrend points={historyPoints} />
          </div>
        </div>
      </section>

      <section className="history-composition" aria-labelledby="history-composition-heading">
        <div className="section-heading-row history-composition-heading-row">
          <div><p className="section-label">Checkpoint composition</p><h2 id="history-composition-heading">Follow the signal, checkpoint by checkpoint.</h2><p className="history-composition-lede">Only persisted values appear here. Unknown skill days stay unknown; no dates or scores are filled between them.</p></div>
          <label className="history-lens-control" htmlFor="history-lens"><span>History lens</span><select id="history-lens" value={historyLens} onChange={(event) => setHistoryLens(event.target.value as HistoryLens)}><option value="readiness">Readiness</option>{SKILL_ORDER.map((skill) => <option value={skill} key={skill}>{SKILL_LABELS[skill]}</option>)}</select></label>
        </div>
        <div className="history-composition-grid">
          <div className="history-lens-panel" aria-labelledby="history-lens-heading">
            <div className="history-trend-heading"><span id="history-lens-heading">{historyLensLabel(historyLens)} history</span><small>{selectedHistory.total ? `${selectedHistory.points.length} observed · ${selectedHistory.unknown} unknown` : "No checkpoints loaded"}</small></div>
            <HistoryTrend points={selectedHistory.points} label={historyLensLabel(historyLens)} idPrefix="selected-history" showConfidence />
            <p className="history-observation-note">{selectedHistory.total ? `${selectedHistory.unknown ? `${selectedHistory.unknown} checkpoint${selectedHistory.unknown === 1 ? " remains" : "s remain"} unknown or missing for this lens. ` : ""}${historyConfidenceNote} No interpolation is used.` : "History will appear after real checkpoint writes reach this workspace."}</p>
          </div>
          <div className="history-composition-side">
            <ProductiveCountGrowth history={history} />
            <div className="history-metric-readouts" aria-label="Language practice checkpoint metrics">
              <HistoryMetricReadout label="Korean ratio" points={koreanHistory} metric="koreanRatio" />
              <HistoryMetricReadout label="English escapes" points={escapeHistory} metric="englishEscapes" />
            </div>
            <PracticeVolume history={history} />
          </div>
        </div>
      </section>

      <section className="history-section" aria-labelledby="history-heading">
        <div className="section-heading-row">
          <div><p className="section-label">Session + boss history</p><h2 id="history-heading">A route of attempts, not trophies.</h2></div>
          <span className="ledger-caption">{sessions.length} sessions · {assessments.length} assessments</span>
        </div>
        <div className="history-grid">
          <div className="session-history">
            {sessions.length ? sessions.slice(0, 8).map((session) => {
              const breakdown = data?.sessionStrandBreakdowns?.find((entry) => entry.sessionId === session.id);
              const breakdownText = breakdown
                ? Object.entries(breakdown.strandSeconds)
                  .filter(([, seconds]) => typeof seconds === "number" && seconds > 0)
                  .map(([strand, seconds]) => `${STRAND_LABELS[strand as StrandKey] ?? strand} ${Math.round((seconds as number) / 60)}m`)
                  .join(" · ")
                : session.strand ? STRAND_LABELS[session.strand] : "strand not recorded";
              return (
                <article className="history-row" key={session.id}>
                  <span className="history-dot" aria-hidden="true" />
                  <div><strong>{session.type}</strong><small>{session.startedAt.slice(0, 10)} · {session.metrics?.durationSec ?? 0}s · {breakdownText} · {session.metrics?.koreanRatio !== undefined ? `${Math.round(session.metrics.koreanRatio * 100)}% Korean` : "ratio not recorded"}</small></div>
                  <span className="history-status">observed</span>
                </article>
              );
            }) : (
              <div className="empty-ledger empty-ledger-tall"><span className="empty-ledger-mark"><Icon name="pulse" size={18} /></span><div><strong>No session history yet</strong><p>Complete one Four-Strands or conversation session. Duration, Korean ratio, repairs, and escapes can arrive through the projection.</p></div></div>
            )}
          </div>
          <div className="boss-history">
            {MILESTONES.map((milestone) => {
              const assessment = assessmentFor(assessments, milestone.type);
              const past = snapshot.day > milestone.day;
              return (
                <article className={`boss-row${assessment ? " boss-row-recorded" : ""}`} key={milestone.day}>
                  <span className={`boss-day tabular${past && !assessment ? " boss-day-past" : ""}`}>D{milestone.day}</span>
                  <div><strong>{milestone.title}</strong><small>{assessment ? `Recorded · ${assessment.overallScore ?? "score pending"}` : past ? "Not recorded" : "Upcoming checkpoint"}</small></div>
                  <Icon name={assessment ? "clipboard" : "flag"} size={16} />
                </article>
              );
            })}
          </div>
        </div>
      </section>
    </div>
  );
}
