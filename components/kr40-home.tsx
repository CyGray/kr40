import Link from "next/link";
import type { CSSProperties } from "react";

import type { Kr40Snapshot } from "@/app/lib/kr40-baseline";
import type { Kr40Controller, Kr40DataStatus, Kr40ViewData } from "@/app/lib/kr40-view-model";
import { Icon, type IconName } from "@/components/kr40-icons";
import { Kr40StatusBanner } from "@/components/kr40-status";
import { ActiveSessionRibbon, FragileItemsSummary, KoreanExposureSetting } from "@/components/kr40-coaching-modes";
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
    summary: "Build respectful researcher greetings (안녕하십니까), a clear USLS and computer vision introduction, core formal endings (-습니다 / -어요), and automatic slow-down or repeat requests (다시 말씀해 주세요).",
  },
  2: {
    summary: "Connect ideas spontaneously with -고 and -지만, describe ongoing lab experiments, follow tech conversations, and ask natural clarifying questions without relying on scripts.",
  },
  3: {
    summary: "Explain LS-Face architecture clearly, discuss face recognition benchmarks, navigate poster sessions, and ask concise questions about other papers.",
  },
  4: {
    summary: "Address faculty using natural formal honorifics (-시-, 드리다), discuss academic interests with professors, and execute graceful conversation exits.",
  },
  5: {
    summary: "Sustain 10-minute spontaneous conference interactions under live pressure, handle unexpected questions smoothly, and communicate with resilience at IW-FCV.",
  },
};

const STRAND_ICONS: Record<string, IconName> = {
  input: "headphones",
  study: "book",
  output: "message-square",
  fluency: "zap",
};

const SKILL_MARKS: Record<string, string> = {
  Listening: "듣",
  Speaking: "말",
  "Productive vocabulary": "어휘",
  "Grammar & chunks": "문법",
  Automaticity: "속도",
  Pronunciation: "발음",
  "Conference Korean": "학회",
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

function svgCoordinate(value: number): number {
  return Math.round(value * 1_000) / 1_000;
}

function phaseAt(day: number) {
  return MISSION_PHASES.find((phase) => day >= phase.start && day <= phase.end) ?? MISSION_PHASES[4];
}

export function Kr40Home({
  snapshot,
  status = snapshot.hasEvidence ? "ready" : "baseline",
  controller,
  data,
}: {
  snapshot: Kr40Snapshot;
  status?: Kr40DataStatus;
  controller?: Kr40Controller;
  data?: Kr40ViewData;
}) {
  const completedMinutes = snapshot.strands.reduce((total, strand) => total + strand.minutes, 0);
  const phase = phaseAt(snapshot.day);
  const phaseIndex = MISSION_PHASES.findIndex((p) => p.short === phase.short) + 1;
  const abilitySummary = KOREAN_ABILITY_PROFILES[phaseIndex]?.summary ?? KOREAN_ABILITY_PROFILES[1].summary;
  const dateFormatted = formatMissionDate(snapshot.day, snapshot.missionDate);

  const readinessText = snapshot.readinessKnown ? `${snapshot.readiness}%` : "—";
  const readinessValue = snapshot.readinessKnown ? Math.min(100, Math.max(0, snapshot.readiness)) : 0;
  const readinessExplanation = snapshot.readinessKnown
    ? "Performance × evidence coverage × task breadth across listening, speaking, productive vocabulary, grammar and chunks, automaticity, pronunciation, and conference Korean."
    : snapshot.hasEvidence
      ? "More speaking and listening checks needed before readiness can be scored."
      : "Complete baseline speaking and listening checks to establish a starting point.";

  return (
    <div className="home-page home-page-refined" aria-busy={status === "loading"}>
      {/* Quiet Status Banner */}
      <Kr40StatusBanner status={status} controller={controller} />

      {data?.activeSession ? <ActiveSessionRibbon session={data.activeSession} /> : null}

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

      {/* Readiness instrument and evidence profile */}
      <section
        className="home-readiness-stage"
        aria-labelledby="readiness-heading"
      >
        <div className="readiness-instrument">
          <div className="home-section-heading">
            <p className="section-label">IW-FCV readiness</p>
            <h2 id="readiness-heading">Overall readiness</h2>
          </div>

          <div
            className="readiness-dial"
            role={snapshot.readinessKnown ? "meter" : undefined}
            aria-label={snapshot.readinessKnown ? "IW-FCV readiness" : undefined}
            aria-valuenow={snapshot.readinessKnown ? snapshot.readiness : undefined}
            aria-valuemin={snapshot.readinessKnown ? 0 : undefined}
            aria-valuemax={snapshot.readinessKnown ? 100 : undefined}
          >
            <svg className="readiness-dial-svg" viewBox="0 0 320 190" aria-hidden="true">
              <text className="readiness-dial-hangul" x="160" y="132" textAnchor="middle">말</text>
              {Array.from({ length: 21 }, (_, index) => {
                const angle = Math.PI - (index / 20) * Math.PI;
                const inner = index % 5 === 0 ? 127 : 132;
                const outer = 139;
                return (
                  <line
                    className={snapshot.readinessKnown && index <= readinessValue / 5 ? "readiness-tick readiness-tick-active" : "readiness-tick"}
                    key={index}
                    x1={svgCoordinate(160 + inner * Math.cos(angle))}
                    x2={svgCoordinate(160 + outer * Math.cos(angle))}
                    y1={svgCoordinate(154 - inner * Math.sin(angle))}
                    y2={svgCoordinate(154 - outer * Math.sin(angle))}
                  />
                );
              })}
              <path
                className="readiness-brush-shadow"
                d="M 32 154 A 128 128 0 0 1 288 154"
                fill="none"
                pathLength="100"
              />
              <path
                className="readiness-brush-track"
                d="M 44 154 A 116 116 0 0 1 276 154"
                fill="none"
                pathLength="100"
              />
              <path
                className="readiness-brush-fill"
                d="M 44 154 A 116 116 0 0 1 276 154"
                fill="none"
                pathLength="100"
                strokeDasharray={`${readinessValue} 100`}
              />
              {snapshot.readinessKnown ? (
                <circle
                  className="readiness-needle-seal"
                  cx={svgCoordinate(160 + 116 * Math.cos(Math.PI - (readinessValue / 100) * Math.PI))}
                  cy={svgCoordinate(154 - 116 * Math.sin(Math.PI - (readinessValue / 100) * Math.PI))}
                  r="7"
                />
              ) : null}
              <text className="readiness-scale-number" x="36" y="177">0</text>
              <text className="readiness-scale-number" x="272" y="177">100</text>
            </svg>

            <div className="readiness-readout">
              <strong className="tabular">{readinessText}</strong>
              <span>ready</span>
            </div>
          </div>

          <p className="readiness-explanation">{readinessExplanation}</p>
        </div>

        <div className="progress-ledger">
          <div className="progress-ledger-heading">
            <div>
              <p className="section-label">Overall progress</p>
              <h3>Skill profile</h3>
            </div>
            <Link className="card-action-link" href="/progress">
              Details <Icon name="chevron-right" size={13} />
            </Link>
          </div>

          <div className="skills-meter-list" aria-label="Skill overview">
            {snapshot.skills.map((skill) => {
              return (
                <div className="skill-meter-row" key={skill.label}>
                  <span className="skill-korean-mark" aria-hidden="true">{SKILL_MARKS[skill.label] ?? "능"}</span>
                  <span className="skill-meter-label">{skill.label}</span>
                  <div className="skill-meter-line" aria-hidden="true">
                    <span style={progressStyle(skill.known ? skill.value : 0)} />
                  </div>
                  <strong className="skill-meter-val tabular">{skill.known ? `${skill.value}%` : "—"}</strong>
                </div>
              );
            })}
          </div>

          <div className="productive-rail" aria-label="Productive learning counts">
            <p className="section-label">Productive progress</p>
            <dl>
              {[
                ["Recognized", snapshot.productiveCounts.recognized, "book"],
                ["Recalled", snapshot.productiveCounts.recallable, "target"],
                ["Used unprompted", snapshot.productiveCounts.productive, "mic"],
                ["Automatic", snapshot.productiveCounts.automatic, "zap"],
              ].map(([label, value]) => (
                <div key={label}>
                  <dt>{label}</dt>
                  <dd className="tabular">{value}</dd>
                </div>
              ))}
            </dl>
            <p>Counts, not scores. “Used unprompted” means one observed spontaneous use.</p>
          </div>
        </div>
      </section>

      {/* Current phase */}
      <section
        className="timeline-ability-section"
        aria-label={`Current phase: ${phase.title}. Day ${snapshot.day} of ${snapshot.totalDays}`}
      >
        <div className="phase-heading-row">
          <div>
            <p className="section-label">Current phase · {phaseIndex} of {MISSION_PHASES.length}</p>
            <h2>{phase.title}</h2>
          </div>
          <span className="phase-day-stamp tabular">
            <b>{snapshot.day}</b>
            <small>of {snapshot.totalDays}</small>
          </span>
        </div>

        {/* Multi-Segment Timeline Track */}
        <div className="segmented-timeline-track">
          <div
            className="segmented-timeline-fill"
            style={{ width: `${Math.min(100, Math.max(2.5, (snapshot.day / snapshot.totalDays) * 100))}%` }}
          />
        </div>

        {/* Five-phase route */}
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

        <div className="spoken-ability-focus" aria-label="Current capability target">
          <span className="ability-hangul-mark" aria-hidden="true">단계</span>
          <div>
            <p className="section-label">Capability target</p>
            <p className="ability-focus-text">{abilitySummary}</p>
          </div>
        </div>
      </section>

      {/* One purposeful action band */}
      <section className="focus-action-card hero-action-surface" aria-label="Next best action">
        <div className="focus-action-header">
          <div className="focus-tag-group">
            <span className="focus-tag">
              <Icon name="sparkles" size={12} />
              <span>Practice next</span>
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

      {data && (data.coachingEnvelope || data.koreanExposurePreference !== undefined || data.fragileItems || data.activeCheckpoint) ? (
        <section className="home-coaching-signals" aria-label="Current coaching signals">
          {data.coachingEnvelope || data.koreanExposurePreference !== undefined ? (
            <KoreanExposureSetting envelope={data.coachingEnvelope} preference={data.koreanExposurePreference} />
          ) : null}
          {data.fragileItems ? <FragileItemsSummary items={data.fragileItems} /> : null}
          {data.activeCheckpoint ? (
            <aside className="checkpoint-strip" aria-label="Current checkpoint">
              <div><p className="section-label">Current checkpoint</p><strong>{data.activeCheckpoint.activity ?? "Coaching checkpoint"}</strong></div>
              <p>{data.activeCheckpoint.nextAction ?? "Continue from the next observable turn."}</p>
              <span className="checkpoint-strip-meta">{data.activeCheckpoint.pendingItemIds?.length ?? 0} pending item{(data.activeCheckpoint.pendingItemIds?.length ?? 0) === 1 ? "" : "s"}</span>
            </aside>
          ) : null}
        </section>
      ) : null}

      {/* Practice rails and near-term signals */}
      <div className="cockpit-grid">
        <section className="strands-section-unboxed" aria-labelledby="strands-heading">
          <div className="strands-header-row">
            <div>
              <p className="section-label">Today · Four Strands</p>
              <h2 id="strands-heading" className="card-heading">Four Strands balance</h2>
            </div>
            <div className="strands-total-pill tabular">
              <strong>{completedMinutes}</strong>
              <span>/ 160m</span>
            </div>
          </div>

          <ol className="strand-rails" aria-label="Four Strands progress">
            {snapshot.strands.map((strand, index) => {
              const percent = Math.min(100, Math.round((strand.minutes / strand.targetMinutes) * 100));
              const iconName = STRAND_ICONS[strand.key.toLowerCase()] ?? "play";

              return (
                <li
                  key={strand.key}
                  className={`strand-rail strand-rail-${strand.key.toLowerCase()}`}
                  aria-label={`${strand.label}: ${strand.minutes} of ${strand.targetMinutes} minutes. ${strand.note}`}
                >
                  <span className="strand-rail-index tabular">{String(index + 1).padStart(2, "0")}</span>
                  <span className="strand-rail-icon" aria-hidden="true">
                    <Icon name={iconName} size={18} strokeWidth={1.8} />
                  </span>
                  <span className="strand-rail-copy">
                    <strong>{strand.label}</strong>
                    <small>{strand.note}</small>
                  </span>
                  <span
                    className="strand-rail-meter"
                    role="meter"
                    aria-label={`${strand.label}: ${strand.minutes} of ${strand.targetMinutes} minutes`}
                    aria-valuenow={Math.min(strand.targetMinutes, Math.max(0, strand.minutes))}
                    aria-valuemin={0}
                    aria-valuemax={strand.targetMinutes}
                  >
                    <i aria-hidden="true" />
                    <b style={progressStyle(percent)} aria-hidden="true" />
                  </span>
                  <span className="strand-rail-reading tabular">
                    <b>{strand.minutes}</b>
                    <small>/{strand.targetMinutes}m</small>
                  </span>
                </li>
              );
            })}
          </ol>

          <div className="strands-footer-row">
            <Link className="card-action-link" href="/today">
              Open Four-Strands plan <Icon name="chevron-right" size={14} />
            </Link>
          </div>
        </section>

        <div className="cockpit-pulse-stack">
          <div className="pulse-twin-grid">
            <section className="pulse-mini-card" aria-label="Momentum">
              <div className="card-top-row">
                <div className="mini-icon-title">
                  <p className="section-label">Momentum</p>
                </div>
              </div>
              <strong className="pulse-mini-title">{snapshot.momentum.label}</strong>
              <div className="pulse-stats-row tabular">
                <span><b>{snapshot.momentum.consistencyDays}/7</b> days active</span>
                <span><b>{snapshot.momentum.learningMinutes}</b>m this week</span>
              </div>
            </section>

            <section className="boss-mini-card" aria-label="Next speaking check">
              <div className="card-top-row">
                <div className="mini-icon-title">
                  <p className="section-label">Next speaking check</p>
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

      {/* Sync note */}
      <p className="baseline-note">
        <Icon name="clipboard" size={15} />
        {status === "ready"
          ? "Progress synced. Scores and counts move only after demonstrated use."
          : status === "loading"
            ? "Reading the private learning record; scores stay hidden until sync completes."
            : status === "offline"
              ? "Offline reference mode. Reconnect to read or write the private learning record."
              : "No progress is visible yet. Sign in and complete the baseline checks."}
      </p>
    </div>
  );
}

export default Kr40Home;
