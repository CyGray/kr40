import Link from "next/link";
import type { CSSProperties } from "react";

import type { Kr40Snapshot } from "@/app/lib/kr40-baseline";
import type { Kr40Controller, Kr40DataStatus } from "@/app/lib/kr40-view-model";
import { Icon, type IconName } from "@/components/kr40-icons";
import { Kr40StatusBanner } from "@/components/kr40-status";
import { MISSION_START_DATE } from "@/src/domain/constants";

const MISSION_PHASES = [
  { start: 1, end: 10, short: "Foundation", title: "Conversation foundation" },
  { start: 11, end: 20, short: "Conversation", title: "Become conversational" },
  { start: 21, end: 30, short: "Conference", title: "Conference Korean" },
  { start: 31, end: 35, short: "Professor", title: "Professor mode" },
  { start: 36, end: 40, short: "Simulator", title: "IW-FCV simulator" },
] as const;

const KOREAN_ABILITY_PROFILES: Record<number, { summary: string }> = {
  1: {
    summary: "You can greet researchers respectfully (안녕하십니까), introduce your USLS affiliation and computer vision focus, use core formal endings (-습니다 / -어요), and comfortably ask speakers to slow down or repeat (다시 말씀해 주세요).",
  },
  2: {
    summary: "You can connect ideas spontaneously with -고 and -지만, describe ongoing lab experiments, follow tech conversations, and ask natural clarifying questions without relying on scripts.",
  },
  3: {
    summary: "You can clearly explain LS-Face architecture, discuss face recognition benchmarks, navigate poster sessions, and ask concise questions about other papers.",
  },
  4: {
    summary: "You can address faculty using natural formal honorifics (-시-, 드리다), discuss academic interests with professors, and execute graceful conversation exits.",
  },
  5: {
    summary: "You can sustain 10-minute spontaneous conference interactions under live pressure, handle unexpected questions smoothly, and communicate with resilience at IW-FCV.",
  },
};

const STRAND_ICONS: Record<string, IconName> = {
  input: "headphones",
  study: "book",
  output: "message-square",
  fluency: "zap",
};

const SKILL_ICONS: Record<string, IconName> = {
  Listening: "headphones",
  Speaking: "mic",
  Vocabulary: "book",
  Grammar: "clipboard",
  Repair: "refresh",
  Pronunciation: "zap",
  "Conference Korean": "users",
};

function formatMissionDate(day: number, missionDate?: string): string {
  if (missionDate) {
    const d = new Date(`${missionDate}T12:00:00+08:00`);
    if (!Number.isNaN(d.getTime())) {
      return d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
    }
  }
  const start = new Date(`${MISSION_START_DATE}T12:00:00+08:00`);
  start.setDate(start.getDate() + Math.max(0, day - 1));
  return start.toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

function formatPhaseDateRange(startDay: number, endDay: number): string {
  const startDate = new Date(`${MISSION_START_DATE}T12:00:00+08:00`);
  startDate.setDate(startDate.getDate() + (startDay - 1));

  const endDate = new Date(`${MISSION_START_DATE}T12:00:00+08:00`);
  endDate.setDate(endDate.getDate() + (endDay - 1));

  const startMonth = startDate.toLocaleDateString("en-US", { month: "short" });
  const endMonth = endDate.toLocaleDateString("en-US", { month: "short" });
  const startD = startDate.getDate();
  const endD = endDate.getDate();

  if (startMonth === endMonth) {
    return `${startMonth} ${startD}–${endD}`;
  }
  return `${startMonth} ${startD} – ${endMonth} ${endD}`;
}

function progressStyle(value: number): CSSProperties {
  return { "--progress": `${Math.min(100, Math.max(0, value))}%` } as CSSProperties;
}

function phaseAt(day: number) {
  return MISSION_PHASES.find((phase) => day >= phase.start && day <= phase.end) ?? MISSION_PHASES[4];
}

function skillSignalLabel(known: boolean | undefined, confidence: number | undefined): string {
  if (!known) return "unknown";
  return confidence === undefined ? "confidence pending" : `${Math.round(confidence)}% confidence`;
}

export function Kr40Home({
  snapshot,
  status = snapshot.hasEvidence ? "ready" : "baseline",
  controller,
}: {
  snapshot: Kr40Snapshot;
  status?: Kr40DataStatus;
  controller?: Kr40Controller;
}) {
  const completedMinutes = snapshot.strands.reduce((total, strand) => total + strand.minutes, 0);
  const phase = phaseAt(snapshot.day);
  const phaseIndex = MISSION_PHASES.findIndex((p) => p.short === phase.short) + 1;
  const abilitySummary = KOREAN_ABILITY_PROFILES[phaseIndex]?.summary ?? KOREAN_ABILITY_PROFILES[1].summary;
  const dateFormatted = formatMissionDate(snapshot.day, snapshot.missionDate);

  const readinessText = snapshot.readinessKnown ? `${snapshot.readiness}%` : "—";
  const readinessSignal = snapshot.readinessKnown
    ? snapshot.readinessConfidence !== undefined
      ? `${Math.round(snapshot.readinessConfidence * 100)}% confidence`
      : "confidence pending"
    : snapshot.hasEvidence
      ? "unknown · awaiting enough signal"
      : "unknown · awaiting baseline";

  return (
    <div className="home-page home-page-refined" aria-busy={status === "loading"}>
      {/* Quiet Status Banner */}
      <Kr40StatusBanner status={status} controller={controller} />

      {/* Clean Date Header */}
      <header className="home-date-header" aria-labelledby="home-heading">
        <div className="home-date-meta">
          <span className="home-sub-label">IW-FCV 2026</span>
          <h1 id="home-heading" className="home-date-text">
            {dateFormatted}
          </h1>
        </div>
        <div className="home-countdown-tag tabular">
          <span>D−{snapshot.daysRemaining}</span>
        </div>
      </header>

      {/* Primary Segmented Progress Timeline & Your Progress */}
      <section className="timeline-ability-section" aria-label={`Timeline: Day ${snapshot.day} of ${snapshot.totalDays}`}>
        {/* Multi-Segment Timeline Track */}
        <div className="segmented-timeline-track">
          <div
            className="segmented-timeline-fill"
            style={{ width: `${Math.min(100, Math.max(2.5, (snapshot.day / snapshot.totalDays) * 100))}%` }}
          />
        </div>

        {/* 5-Phase Segment Labels with Calendar Dates & Filled Map Pin */}
        <div className="segmented-phase-labels" aria-hidden="true">
          {MISSION_PHASES.map((item) => {
            const isCurrent = snapshot.day >= item.start && snapshot.day <= item.end;
            const isPassed = snapshot.day > item.end;
            const dateRangeStr = formatPhaseDateRange(item.start, item.end);
            return (
              <div
                key={item.short}
                className={`segmented-phase-item${isCurrent ? " phase-active" : isPassed ? " phase-passed" : ""}`}
              >
                {isCurrent ? (
                  <span className="phase-active-pin">
                    <Icon name="map-pin" size={13} />
                  </span>
                ) : (
                  <span className="phase-marker-dot" />
                )}
                <span className="phase-item-name">{item.short}</span>
                <span className="phase-item-days">{dateRangeStr}</span>
              </div>
            );
          })}
        </div>

        {/* Motivating "Your Progress" Focus Surface */}
        <div className="spoken-ability-focus" aria-label="Your progress and capabilities">
          <div className="ability-focus-header">
            <span className="ability-focus-tag">
              <Icon name="sparkles" size={12} />
              <span>Your Progress</span>
            </span>
            <span className="ability-phase-badge">{phase.title}</span>
          </div>
          <p className="ability-focus-text">
            {abilitySummary}
          </p>
        </div>
      </section>

      {/* Hero: Next Best Action Card */}
      <section className="focus-action-card hero-action-surface" aria-label="Next best action">
        <div className="focus-action-header">
          <div className="focus-tag-group">
            <span className="focus-tag">
              <Icon name="sparkles" size={12} />
              <span>Next Best Action</span>
            </span>
            <span className="focus-strand-info tabular">
              <Icon name={STRAND_ICONS[snapshot.nextAction.strand.toLowerCase()] ?? "play"} size={13} />
              <span>{snapshot.nextAction.minutes} min · {snapshot.nextAction.strand}</span>
            </span>
          </div>
        </div>

        <h2 className="focus-action-title">{snapshot.nextAction.title}</h2>
        <p className="focus-action-desc">{snapshot.nextAction.detail}</p>

        <div className="focus-action-footer">
          <div className="focus-reason-box">
            <Icon name="target" size={14} />
            <span className="focus-action-reason"><b>Why now: </b>{snapshot.nextAction.reason}</span>
          </div>
          <Link className="primary-focus-btn" href="/today">
            <span>Start Today&apos;s Plan</span>
            <Icon name="arrow-up-right" size={16} />
          </Link>
        </div>
      </section>

      {/* Main Grid: Left = Four Strands (Unboxed 2x2 Grid with Base/Gold Liquid Animation), Right = Readiness & Momentum */}
      <div className="cockpit-grid">
        {/* Left Column: Four Strands Balance (2x2 Grid of 1x1 Centered Liquid Cards) */}
        <section className="strands-section-unboxed" aria-labelledby="strands-heading">
          <div className="strands-header-row">
            <div>
              <p className="section-label">Today · Four Strands</p>
              <h2 id="strands-heading" className="card-heading">Four Strands Balance</h2>
            </div>
            <div className="strands-total-pill tabular">
              <strong>{completedMinutes}</strong>
              <span>/ 160m</span>
            </div>
          </div>

          <div className="strands-2x2-grid" role="list" aria-label="Four Strands 2x2 grid">
            {snapshot.strands.map((strand) => {
              // 0-10m fully fills the card with base color
              const basePercent = Math.min(100, Math.round((strand.minutes / 10) * 100));
              // 10-40m fills the card on top with gold
              const goldPercent = strand.minutes <= 10 ? 0 : Math.min(100, Math.round(((strand.minutes - 10) / 30) * 100));
              const iconName = STRAND_ICONS[strand.key.toLowerCase()] ?? "play";

              return (
                <div
                  key={strand.key}
                  className={`strand-square-card strand-liquid-${strand.key.toLowerCase()}${goldPercent === 100 ? " strand-gold-complete" : ""}`}
                  tabIndex={0}
                  role="listitem"
                  aria-label={`${strand.label}: ${strand.minutes} of ${strand.targetMinutes} minutes. ${strand.note}`}
                >
                  {/* Base Liquid Fill (0 to 10m) */}
                  <div
                    className="strand-liquid-base"
                    style={{ height: `${basePercent}%` }}
                    role="meter"
                    aria-label={`${strand.label}: ${strand.minutes} of ${strand.targetMinutes} minutes`}
                    aria-valuenow={Math.min(strand.targetMinutes, Math.max(0, strand.minutes))}
                    aria-valuemin={0}
                    aria-valuemax={strand.targetMinutes}
                  >
                    <div className="strand-liquid-wave" />
                  </div>

                  {/* Gold Liquid Fill (10m to 40m) */}
                  {goldPercent > 0 && (
                    <div
                      className="strand-liquid-gold"
                      style={{ height: `${goldPercent}%` }}
                      aria-hidden="true"
                    >
                      <div className="strand-liquid-wave gold-wave" />
                    </div>
                  )}

                  {/* Centered Content: Huge Centered Icon + Centered Title + Minutes */}
                  <div className="strand-card-foreground-centered">
                    <div className={`strand-center-icon strand-icon-${strand.key.toLowerCase()}`} aria-hidden="true">
                      <Icon name={iconName} size={34} strokeWidth={1.8} />
                    </div>
                    <div className="strand-center-meta">
                      <strong className="strand-center-title">{strand.label}</strong>
                      <span className="strand-center-minutes tabular">
                        <b>{strand.minutes}</b><small>/{strand.targetMinutes}m</small>
                      </span>
                    </div>
                  </div>

                  {/* Hold / Hover Description Overlay */}
                  <div className="strand-desc-overlay" aria-hidden="true">
                    <p className="strand-overlay-text">{strand.note}</p>
                    <span className="strand-overlay-sub">10m floor · 40m target</span>
                  </div>
                </div>
              );
            })}
          </div>

          <div className="strands-footer-row">
            <Link className="card-action-link" href="/today">
              Open Four-Strands plan <Icon name="chevron-right" size={14} />
            </Link>
          </div>
        </section>

        {/* Right Column: Readiness + Momentum + Next Milestone */}
        <div className="cockpit-pulse-stack">
          {/* IW-FCV Readiness Card */}
          <section className="cockpit-card readiness-card" aria-label="IW-FCV readiness">
            <div className="card-top-row">
              <div className="card-title-group">
                <div className="card-icon-lead readiness-lead" aria-hidden="true">
                  <Icon name="target" size={16} />
                </div>
                <div>
                  <p className="section-label">IW-FCV readiness</p>
                  <h2 className="card-heading card-heading-sm">Readiness</h2>
                </div>
              </div>
              <span className="readiness-signal-badge">{readinessSignal}</span>
            </div>

            <div className="readiness-score-block">
              <strong className="readiness-score-val tabular">{readinessText}</strong>
              <p className="readiness-score-note">{snapshot.readinessNote}</p>
            </div>

            <div
              className="readiness-meter-track"
              role={snapshot.readinessKnown ? "meter" : undefined}
              aria-label={snapshot.readinessKnown ? "IW-FCV readiness" : undefined}
              aria-valuenow={snapshot.readinessKnown ? snapshot.readiness : undefined}
              aria-valuemin={snapshot.readinessKnown ? 0 : undefined}
              aria-valuemax={snapshot.readinessKnown ? 100 : undefined}
            >
              <span className="readiness-meter-fill" style={progressStyle(snapshot.readinessKnown ? snapshot.readiness : 0)} />
            </div>

            <div className="readiness-milestone-chips" aria-hidden="true">
              <span>Meet</span>
              <span>Explain</span>
              <span>Repair</span>
              <span>Sustain</span>
            </div>
          </section>

          {/* Mini Pulse Twin Grid */}
          <div className="pulse-twin-grid">
            <section className="cockpit-card pulse-mini-card" aria-label="Momentum">
              <div className="card-top-row">
                <div className="mini-icon-title">
                  <span className="mini-badge-icon momentum-icon" aria-hidden="true">
                    <Icon name="pulse" size={14} />
                  </span>
                  <p className="section-label">Momentum</p>
                </div>
              </div>
              <strong className="pulse-mini-title">{snapshot.momentum.label}</strong>
              <div className="pulse-stats-row tabular">
                <span><b>{snapshot.momentum.consistencyDays}/7</b> days active</span>
                <span><b>{snapshot.momentum.learningMinutes}</b>m this week</span>
              </div>
            </section>

            <section className="cockpit-card boss-mini-card" aria-label="Next boss battle">
              <div className="card-top-row">
                <div className="mini-icon-title">
                  <span className="mini-badge-icon boss-icon" aria-hidden="true">
                    <Icon name="award" size={14} />
                  </span>
                  <p className="section-label">Next Boss Battle</p>
                </div>
                <span className="seal-tag">{snapshot.nextBossBattle.daysAway === 0 ? "Due now" : `${snapshot.nextBossBattle.daysAway}d`}</span>
              </div>
              <strong className="pulse-mini-title">{snapshot.nextBossBattle.title}</strong>
              <Link className="card-action-link mini-action" href="/speak">
                Open Speak <Icon name="chevron-right" size={13} />
              </Link>
            </section>
          </div>
        </div>
      </div>

      {/* Evidence Ledger Section (7 Skills + Productive Ladder) */}
      <section className="cockpit-card evidence-card" aria-labelledby="ledger-heading">
        <div className="card-top-row">
          <div className="card-title-group">
            <div className="card-icon-lead evidence-lead" aria-hidden="true">
              <Icon name="shield" size={16} />
            </div>
            <div>
              <p className="section-label">Evidence ledger</p>
              <h2 id="ledger-heading" className="card-heading">Skills & Productive Progress</h2>
            </div>
          </div>
          <Link className="card-action-link" href="/progress">
            View Progress <Icon name="chevron-right" size={14} />
          </Link>
        </div>

        <div className="evidence-split-layout">
          {/* 7 Mission Skills */}
          <div className="skills-meter-list" aria-label="Mission skill overview">
            {snapshot.skills.map((skill) => {
              const skillIcon = SKILL_ICONS[skill.label] ?? "bar-chart";
              return (
                <div className="skill-meter-row" key={skill.label}>
                  <div className="skill-meter-label">
                    <span className="skill-icon-name">
                      <Icon name={skillIcon} size={13} />
                      <span>{skill.label}</span>
                    </span>
                    <small>{skillSignalLabel(skill.known, skill.confidence)}</small>
                  </div>
                  <div className="skill-meter-line" aria-hidden="true">
                    <span style={progressStyle(skill.known ? skill.value : 0)} />
                  </div>
                  <strong className="skill-meter-val tabular">{skill.known ? skill.value : "—"}</strong>
                </div>
              );
            })}
          </div>

          {/* Productive Continuum Ladder */}
          <div className="productive-mini-ladder" aria-label="Productive learning counts">
            <div className="ladder-header-row">
              <p className="section-label">Productive Stages</p>
              <span className="ladder-defense-badge">Auditable</span>
            </div>
            <div className="ladder-steps-list">
              {[
                ["Recognized", snapshot.productiveCounts.recognized, "book"],
                ["Recallable", snapshot.productiveCounts.recallable, "target"],
                ["Productive", snapshot.productiveCounts.productive, "mic"],
                ["Automatic", snapshot.productiveCounts.automatic, "zap"],
              ].map(([label, value, icon], index) => (
                <div className={`ladder-step-box${index === 2 ? " ladder-step-focus" : ""}`} key={label}>
                  <div className="ladder-step-icon" aria-hidden="true">
                    <Icon name={icon as IconName} size={13} />
                  </div>
                  <span className="ladder-step-title">{label}</span>
                  <strong className="ladder-step-count tabular">{value}</strong>
                </div>
              ))}
            </div>
            <p className="ladder-footer-note">Counts move only when observable evidence supports them.</p>
          </div>
        </div>
      </section>

      {/* Baseline / Evidence Footnote */}
      <p className="baseline-note">
        <Icon name="clipboard" size={15} />
        {status === "ready"
          ? "Projection synced. Counts move only when observable evidence supports them."
          : status === "loading"
            ? "Reading the private evidence ledger; derived values stay quiet until sync completes."
            : status === "offline"
              ? "Offline reference mode. Reconnect to read or write the private evidence ledger."
              : "No evidence-backed state is visible yet. Sign in and record observable practice; KR40 derives everything else."}
      </p>
    </div>
  );
}

export default Kr40Home;
