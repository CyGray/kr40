import type { Kr40Snapshot } from "@/app/lib/kr40-baseline";
import {
  SKILL_LABELS,
  type Kr40AssessmentView,
  type Kr40Controller,
  type Kr40DataStatus,
  type Kr40ViewData,
} from "@/app/lib/kr40-view-model";
import { CANONICAL_MILESTONES } from "@/app/lib/kr40-baseline";
import { Icon } from "@/components/kr40-icons";
import { Kr40StatusBanner } from "@/components/kr40-status";
import {
  Skill,
  type SkillKey,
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

  return (
    <div className="kr40-view kr40-progress" aria-busy={status === "loading"}>
      <Kr40StatusBanner status={status} controller={controller} />
      <header className="view-header">
        <div>
          <p className="eyebrow">Evidence ledger · confidence visible</p>
          <h1 className="view-title">Progress without a single level.</h1>
          <p className="view-lede">Seven mission skills stay separate. A score without observable evidence stays blank.</p>
        </div>
        <div className="view-header-reading tabular">
          <strong>{snapshot.readinessKnown ? `${snapshot.readiness}%` : "—"}</strong>
          <span>IW-FCV readiness</span>
          <small>{snapshot.readinessKnown ? "derived score" : snapshot.hasEvidence ? "awaiting enough signal" : "awaiting baseline"}</small>
        </div>
      </header>

      <section className="skill-profile" aria-labelledby="skill-profile-heading">
        <div className="section-heading-row">
          <div>
            <p className="section-label">Skill profile</p>
            <h2 id="skill-profile-heading">Read score, signal, and confidence together.</h2>
          </div>
          <span className="ledger-caption">Not CEFR · mission signal</span>
        </div>
        <div className="skill-profile-table">
          {SKILL_ORDER.map((skill) => {
            const record = snapshot.domain.skillRecords?.[skill];
            const viewSkill = snapshot.skills.find((entry) => entry.label === SKILL_LABELS[skill]);
            const known = record?.known ?? viewSkill?.known ?? false;
            const score = known ? (record?.score ?? snapshot.domain.skills[skill]) : null;
            const confidence = record?.confidence;
            return (
              <div className="skill-profile-row" key={skill}>
                <div className="skill-profile-name"><strong>{SKILL_LABELS[skill]}</strong><small>{record?.evidenceCount ? `${record.evidenceCount} evidence events` : known ? "Projection score" : "No direct signal"}</small></div>
                <div className="skill-profile-track" role={known ? "meter" : undefined} aria-label={`${SKILL_LABELS[skill]} score`} aria-valuemin={known ? 0 : undefined} aria-valuemax={known ? 100 : undefined} aria-valuenow={known ? score ?? 0 : undefined}>
                  <span style={{ width: `${score ?? 0}%` }} />
                </div>
                <strong className="skill-profile-score tabular">{score === null ? "—" : score}</strong>
                <span className={`confidence-chip${confidence === undefined ? " confidence-pending" : ""}`}>{confidence === undefined ? "confidence pending" : `${Math.round(confidence * 100)}% confidence`}</span>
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
          <p className="section-label">Mission rhythm</p>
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
          <p>Readiness trend: awaiting historical checkpoints from the projection.</p>
        </div>
      </section>

      <section className="history-section" aria-labelledby="history-heading">
        <div className="section-heading-row">
          <div><p className="section-label">Session + boss history</p><h2 id="history-heading">A route of attempts, not trophies.</h2></div>
          <span className="ledger-caption">{sessions.length} sessions · {assessments.length} assessments</span>
        </div>
        <div className="history-grid">
          <div className="session-history">
            {sessions.length ? sessions.slice(0, 8).map((session) => (
              <article className="history-row" key={session.id}>
                <span className="history-dot" aria-hidden="true" />
                <div><strong>{session.type}</strong><small>{session.startedAt.slice(0, 10)} · {session.metrics?.durationSec ?? 0}s · {session.metrics?.koreanRatio !== undefined ? `${Math.round(session.metrics.koreanRatio * 100)}% Korean` : "ratio not recorded"}</small></div>
                <span className="history-status">observed</span>
              </article>
            )) : (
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
