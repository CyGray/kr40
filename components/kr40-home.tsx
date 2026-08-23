import Link from "next/link";
import type { CSSProperties } from "react";

import type { Kr40Snapshot } from "@/app/lib/kr40-baseline";
import type { Kr40Controller, Kr40DataStatus } from "@/app/lib/kr40-view-model";
import { Icon } from "@/components/kr40-icons";
import { Kr40StatusBanner } from "@/components/kr40-status";

const MISSION_PHASES = [
  {
    start: 1,
    end: 10,
    short: "Foundation",
    title: "Conversation foundation",
    focus: "Build the polite sentence engine, questions, and repair language.",
  },
  {
    start: 11,
    end: 20,
    short: "Conversation",
    title: "Become conversational",
    focus: "Turn chunks into follow-ups, narration, and longer unscripted turns.",
  },
  {
    start: 21,
    end: 30,
    short: "Conference",
    title: "Conference Korean",
    focus: "Explain university, research, computer vision, and LS-Face simply.",
  },
  {
    start: 31,
    end: 35,
    short: "Professor",
    title: "Professor mode",
    focus: "Practice respectful introductions, research interest, and graceful exits.",
  },
  {
    start: 36,
    end: 40,
    short: "Simulator",
    title: "IW-FCV simulator",
    focus: "Reuse, repair, and sustain mostly-Korean conference conversations.",
  },
] as const;

const SKILL_SIGNAL_STYLE: CSSProperties = {
  display: "block",
  color: "var(--ink-tertiary)",
  fontSize: "9px",
  fontWeight: 650,
  letterSpacing: "0.03em",
  lineHeight: 1.2,
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "normal",
};

function progressStyle(value: number): CSSProperties {
  return { "--progress": `${Math.min(100, Math.max(0, value))}%` } as CSSProperties;
}

function phaseSpanStyle(start: number, end: number): CSSProperties {
  return { "--phase-span": `${end - start + 1}` } as CSSProperties;
}

function progressPercent(minutes: number, target: number): number {
  return target === 0 ? 0 : Math.round((minutes / target) * 100);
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
  const minimumMinutes = snapshot.strands.reduce((total, strand) => total + strand.minimumMinutes, 0);
  const phase = phaseAt(snapshot.day);
  const readinessText = snapshot.readinessKnown ? `${snapshot.readiness}%` : "—";
  const readinessSignal = snapshot.readinessKnown
    ? snapshot.readinessConfidence !== undefined
      ? `${Math.round(snapshot.readinessConfidence * 100)}% confidence`
      : "confidence pending"
    : snapshot.hasEvidence
      ? "unknown · awaiting enough signal"
      : "unknown · awaiting baseline";

  return (
    <div className="home-page" aria-busy={status === "loading"}>
      <Kr40StatusBanner status={status} controller={controller} />
      <header className="mission-header" aria-labelledby="home-heading">
        <div>
          <p className="eyebrow">IW-FCV Korean mission · September 30, 2026</p>
          <h1 id="home-heading" className="mission-heading">
            <span>Day</span> {snapshot.day}
            <small>/ {snapshot.totalDays}</small>
          </h1>
          <p className="mission-lede">
            {snapshot.daysRemaining} days to meet, explain LS-Face, repair misunderstandings, and keep the conversation alive.
          </p>
        </div>

        <div className="mission-phase-note">
          <span className="mission-delta tabular">D−{snapshot.daysRemaining}</span>
          <p className="section-label">Current phase</p>
          <strong>{phase.title}</strong>
          <span>{phase.focus}</span>
        </div>
      </header>

      <section className="mission-route" aria-label={`Mission route: day ${snapshot.day} of ${snapshot.totalDays}`}>
        <div className="mission-route-heading">
          <span className="section-label">40-day route</span>
          <span>Every day visible. No streak resets.</span>
        </div>
        <div className="mission-days" aria-hidden="true">
          {Array.from({ length: snapshot.totalDays }, (_, index) => {
            const day = index + 1;
            const state = day < snapshot.day ? "elapsed" : day === snapshot.day ? "current" : "upcoming";
            return <span className={`mission-day mission-day-${state}`} key={day} />;
          })}
        </div>
        <div className="mission-phases" aria-hidden="true">
          {MISSION_PHASES.map((item) => (
            <span key={item.short} style={phaseSpanStyle(item.start, item.end)}>
              {item.short}
            </span>
          ))}
        </div>
      </section>

      <section className="mission-brief" aria-label="Current mission brief">
        <div className="next-command">
          <div className="command-kicker">
            <span className="section-label">Next best action</span>
            <span className="command-time tabular">{snapshot.nextAction.minutes} min · {snapshot.nextAction.strand}</span>
          </div>
          <h2>{snapshot.nextAction.title}</h2>
          <p>{snapshot.nextAction.detail}</p>
          <div className="command-footer">
            <span><b>Why now</b>{snapshot.nextAction.reason}</span>
            <Link className="primary-action" href="/today">
              Open today&apos;s plan <Icon name="arrow-up-right" size={17} />
            </Link>
          </div>
        </div>

        <div className="readiness-signal">
          <p className="section-label">IW-FCV readiness</p>
          <div className="readiness-value">
            <strong className="tabular">{readinessText}</strong>
            <span>{readinessSignal}</span>
          </div>
          <p>{snapshot.readinessNote}</p>
          <div
            className="readiness-track"
            role={snapshot.readinessKnown ? "meter" : undefined}
            aria-label={snapshot.readinessKnown ? "IW-FCV readiness" : undefined}
            aria-valuemin={snapshot.readinessKnown ? 0 : undefined}
            aria-valuemax={snapshot.readinessKnown ? 100 : undefined}
            aria-valuenow={snapshot.readinessKnown ? snapshot.readiness : undefined}
            aria-valuetext={snapshot.readinessKnown ? `${snapshot.readiness} percent; ${readinessSignal}` : undefined}
          >
            <span style={progressStyle(snapshot.readinessKnown ? snapshot.readiness : 0)} />
          </div>
          <div className="readiness-verbs" aria-hidden="true">
            <span>Meet</span><span>Explain</span><span>Repair</span><span>Continue</span>
          </div>
        </div>
      </section>

      <section className="daily-sequence" aria-labelledby="strands-heading">
        <div className="section-heading-row">
          <div>
            <p className="section-label">Today · Four Strands</p>
            <h2 id="strands-heading">Four small starts. One balanced day.</h2>
          </div>
          <div className="today-total tabular">
            <strong>{completedMinutes}</strong>
            <span>/ 160 min</span>
          </div>
        </div>

        <ol className="strand-sequence">
          {snapshot.strands.map((strand, index) => {
            const percent = progressPercent(strand.minutes, strand.targetMinutes);
            const minimumMet = strand.minutes >= strand.minimumMinutes;
            return (
              <li key={strand.key}>
                <span className="sequence-number tabular">0{index + 1}</span>
                <div className="sequence-copy">
                  <div>
                    <strong>{strand.label}</strong>
                    <span>{strand.note}</span>
                  </div>
                  <div
                    className="strand-track"
                    role="meter"
                    aria-label={`${strand.label}: ${strand.minutes} of ${strand.targetMinutes} minutes; minimum ${strand.minimumMinutes} minutes`}
                    aria-valuemin={0}
                    aria-valuemax={strand.targetMinutes}
                    aria-valuenow={Math.min(strand.targetMinutes, Math.max(0, strand.minutes))}
                  >
                    <span className="strand-fill" style={progressStyle(percent)} />
                    <span className="strand-minimum" aria-hidden="true" />
                  </div>
                </div>
                <div className="sequence-reading tabular">
                  <strong>{strand.minutes}</strong>
                  <span>/ {strand.targetMinutes}m</span>
                  <small className={minimumMet ? "minimum-met" : "minimum-open"}>
                    {minimumMet ? "minimum met" : `${strand.minimumMinutes}m floor`}
                  </small>
                </div>
              </li>
            );
          })}
        </ol>

        <div className="minimum-day-note">
          <span className="minimum-mark" aria-hidden="true">10</span>
          <p><strong>{minimumMinutes} minutes keeps the mission alive.</strong> Ten minutes in each strand. A missed full day never erases prior evidence.</p>
          <Link className="text-action" href="/today">Open Four-Strands plan <Icon name="chevron-right" size={16} /></Link>
        </div>
      </section>

      <section className="mission-status" aria-label="Weakness, momentum, and milestone status">
        <div className="status-column weakness-column">
          <div className="status-heading">
            <div>
              <p className="section-label">Weakest areas</p>
              <h2>{snapshot.hasEvidence ? "Where practice should bend" : "Not ranked yet"}</h2>
            </div>
            <span>{snapshot.hasEvidence ? "Evidence-led" : "Baseline needed"}</span>
          </div>
          <ol className="weakness-list">
            {snapshot.weakestAreas.map((area, index) => {
              const skill = snapshot.skills.find((entry) => entry.label === area.label);
              const known = skill?.known === true;
              const signal = skillSignalLabel(skill?.known, skill?.confidence);
              return (
                <li key={area.label}>
                  <span className="tabular">0{index + 1}</span>
                  <div><strong>{area.label}</strong><small>{area.evidence} · {signal}</small></div>
                  <b className="tabular">{known ? area.score : "—"}</b>
                </li>
              );
            })}
          </ol>
        </div>

        <div className="status-column momentum-column">
          <div className="status-heading">
            <div><p className="section-label">Momentum</p><h2>{snapshot.momentum.label}</h2></div>
            <Icon name="pulse" size={18} />
          </div>
          <div className="momentum-reading">
            <div><strong className="tabular">{snapshot.momentum.consistencyDays}/7</strong><span>consistent days</span></div>
            <div><strong className="tabular">{snapshot.momentum.learningMinutes}</strong><span>minutes this week</span></div>
          </div>
          <p>{snapshot.momentum.note}</p>
        </div>

        <div className="status-column milestone-column">
          <div className="status-heading">
            <div><p className="section-label">Next boss battle</p><h2>Day {snapshot.nextBossBattle.day}</h2></div>
            <span className="seal-tag">{snapshot.nextBossBattle.daysAway === 0 ? "Due now" : `${snapshot.nextBossBattle.daysAway}d`}</span>
          </div>
          <div className="milestone-copy">
            <span aria-hidden="true"><Icon name="flag" size={18} /></span>
            <div><strong>{snapshot.nextBossBattle.title}</strong><p>{snapshot.nextBossBattle.description}</p></div>
          </div>
          <Link className="text-action" href="/speak">Open Speak <Icon name="chevron-right" size={16} /></Link>
        </div>
      </section>

      <section className="evidence-ledger" aria-labelledby="ledger-heading">
        <div className="ledger-intro">
          <p className="section-label">Evidence ledger</p>
          <h2 id="ledger-heading">What the evidence can defend.</h2>
          <p>Seven mission skills stay separate. Receptive knowledge never masquerades as productive speech.</p>
          <Link className="text-action" href="/progress">View Progress <Icon name="chevron-right" size={16} /></Link>
        </div>

        <div className="skill-ledger" aria-label="Mission skill overview">
          {snapshot.skills.map((skill) => (
            <div className="skill-ledger-row" key={skill.label}>
              <span>
                {skill.label}
                <small style={SKILL_SIGNAL_STYLE}>{skillSignalLabel(skill.known, skill.confidence)}</small>
              </span>
              <div className="skill-line" aria-hidden="true"><i style={progressStyle(skill.known ? skill.value : 0)} /></div>
              <strong className="tabular">{skill.known ? skill.value : "—"}</strong>
            </div>
          ))}
        </div>

        <div className="productive-ladder" aria-label="Productive learning counts">
          <p className="section-label">Productive path</p>
          {[
            ["Recognized", snapshot.productiveCounts.recognized],
            ["Recallable", snapshot.productiveCounts.recallable],
            ["Productive", snapshot.productiveCounts.productive],
            ["Automatic", snapshot.productiveCounts.automatic],
          ].map(([label, value], index) => (
            <div className={`ladder-step${index === 2 ? " ladder-step-focus" : ""}`} key={label}>
              <span className="ladder-node" aria-hidden="true" />
              <span>{label}</span>
              <strong className="tabular">{value}</strong>
            </div>
          ))}
          <p>Counts move only when observable evidence supports them.</p>
        </div>
      </section>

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
