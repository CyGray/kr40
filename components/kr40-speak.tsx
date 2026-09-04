"use client";

import { useMemo, useState, type FormEvent } from "react";

import type { Kr40Snapshot } from "@/app/lib/kr40-baseline";
import {
  type Kr40Controller,
  type Kr40DataStatus,
  type Kr40ViewData,
} from "@/app/lib/kr40-view-model";
import { Icon } from "@/components/kr40-icons";
import { Kr40StatusBanner } from "@/components/kr40-status";
import {
  ActiveSessionRibbon,
  FluencySprintPanel,
  KoreanExposureSetting,
  ListeningPathPanel,
  ScenarioBundleList,
} from "@/components/kr40-coaching-modes";
import {
  AssessmentType,
  ScenarioCategory,
  type Scenario,
  type ScenarioCategory as ScenarioCategoryValue,
} from "@/src/domain/types";

const CATEGORY_ORDER: ScenarioCategoryValue[] = [
  ScenarioCategory.EVERYDAY,
  ScenarioCategory.SMALL_TALK,
  ScenarioCategory.UNIVERSITY,
  ScenarioCategory.RESEARCH,
  ScenarioCategory.PROFESSOR,
  ScenarioCategory.IW_FCV,
  ScenarioCategory.REPAIR,
];

const CATEGORY_LABELS: Record<ScenarioCategoryValue, string> = {
  [ScenarioCategory.EVERYDAY]: "Everyday",
  [ScenarioCategory.SMALL_TALK]: "Small talk",
  [ScenarioCategory.UNIVERSITY]: "University",
  [ScenarioCategory.RESEARCH]: "Research",
  [ScenarioCategory.PROFESSOR]: "Professor",
  [ScenarioCategory.IW_FCV]: "IW-FCV",
  [ScenarioCategory.REPAIR]: "Repair",
};

const CATEGORY_NOTES: Record<ScenarioCategoryValue, string> = {
  [ScenarioCategory.EVERYDAY]: "Keep ordinary conversation moving.",
  [ScenarioCategory.SMALL_TALK]: "Coffee, hallway, dinner, re-entry.",
  [ScenarioCategory.UNIVERSITY]: "Introduce school, field, and plans.",
  [ScenarioCategory.RESEARCH]: "Explain work simply, then ask back.",
  [ScenarioCategory.PROFESSOR]: "Polite turns with senior researchers.",
  [ScenarioCategory.IW_FCV]: "Practice the room you are preparing for.",
  [ScenarioCategory.REPAIR]: "Recover when comprehension breaks.",
};

const PREVIEW_SCENARIOS: Scenario[] = [
  {
    id: "preview-professor-introduction",
    category: ScenarioCategory.PROFESSOR,
    title: "Referral introduction",
    objective: "Introduce yourself politely after a professor connects you to a Korean researcher.",
    prompts: ["Say who you are and where you study.", "Mention your field.", "Ask what the researcher works on."],
    tags: ["professor", "introduction", "referral"],
    difficulty: 0.45,
    conferenceRelevance: 1,
    estimatedMinutes: 10,
  },
  {
    id: "preview-research-briefing",
    category: ScenarioCategory.RESEARCH,
    title: "Explain your work simply",
    objective: "Give a short explanation of your research, using Korean framing around technical terms when useful.",
    prompts: ["Name the problem.", "Say why it matters.", "Invite one follow-up question."],
    tags: ["research", "computer-vision", "follow-up"],
    difficulty: 0.62,
    conferenceRelevance: 1,
    estimatedMinutes: 12,
  },
  {
    id: "preview-repair-slow",
    category: ScenarioCategory.REPAIR,
    title: "The professor speaks quickly",
    objective: "Ask for slower speech or a rephrasing, then re-enter the conversation.",
    prompts: ["Signal the exact part you missed.", "Ask for slower speech.", "Confirm your understanding."],
    tags: ["repair", "listening", "confidence"],
    difficulty: 0.55,
    conferenceRelevance: 0.95,
    estimatedMinutes: 8,
  },
  {
    id: "preview-iwfcv-hallway",
    category: ScenarioCategory.IW_FCV,
    title: "Hallway re-entry",
    objective: "Rejoin a conversation after a conference session without waiting for a perfect opening.",
    prompts: ["Greet the group.", "Ask what they thought of the session.", "Offer one short reaction."],
    tags: ["iw-fcv", "small-talk", "initiative"],
    difficulty: 0.7,
    conferenceRelevance: 1,
    estimatedMinutes: 10,
  },
];

function categoryForScenario(scenario: Scenario) {
  return CATEGORY_LABELS[scenario.category];
}

function scenarioDifficulty(value: number): string {
  if (value >= 0.67) return "stretch";
  if (value >= 0.34) return "steady";
  return "warm-up";
}

function actionKeyForSpeak(snapshot: Kr40Snapshot, scenarioId: string | undefined, boss: boolean): string {
  const id = scenarioId ?? "";
  return boss
    ? `boss-${snapshot.nextBossBattle.type ?? "checkpoint"}-${id}`
    : `assess-${id}`;
}

export function Kr40Speak({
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
  const scenarios = data?.scenarios ?? PREVIEW_SCENARIOS;
  const [category, setCategory] = useState<ScenarioCategoryValue>(ScenarioCategory.PROFESSOR);
  const [selectedId, setSelectedId] = useState(scenarios.find((scenario) => scenario.category === category)?.id ?? scenarios[0]?.id ?? "");
  const [response, setResponse] = useState("");
  const [selfRating, setSelfRating] = useState(3);
  const [duration, setDuration] = useState(10);
  const [koreanRatio, setKoreanRatio] = useState<number | "">("");
  const [englishEscapes, setEnglishEscapes] = useState<number | "">("");
  const [repairAttempts, setRepairAttempts] = useState<number | "">("");
  const [successfulRepairs, setSuccessfulRepairs] = useState<number | "">("");
  const [strengths, setStrengths] = useState("");
  const [weakGrammar, setWeakGrammar] = useState("");
  const [submitted, setSubmitted] = useState(false);
  const [bossBattleArmed, setBossBattleArmed] = useState(false);

  const categoryScenarios = useMemo(() => scenarios.filter((scenario) => scenario.category === category), [category, scenarios]);
  const selectedScenario = scenarios.find((scenario) => scenario.id === selectedId) ?? categoryScenarios[0] ?? scenarios[0];
  const attemptHistory = useMemo(() => {
    const all = (data?.sessions ?? []).filter((session) => session.type === "conversation" || session.type === "assessment" || Boolean(session.scenarioId));
    const selected = selectedScenario ? all.filter((session) => session.scenarioId === selectedScenario.id) : [];
    return (selected.length ? selected : all).slice(0, 8);
  }, [data?.sessions, selectedScenario]);

  function chooseCategory(nextCategory: ScenarioCategoryValue) {
    setCategory(nextCategory);
    const first = scenarios.find((scenario) => scenario.category === nextCategory);
    if (first) setSelectedId(first.id);
    setSubmitted(false);
    setBossBattleArmed(false);
  }

  async function submitAttempt(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selectedScenario) return;
    const actionKey = bossBattleArmed
      ? `boss-${snapshot.nextBossBattle.type ?? "checkpoint"}-${selectedScenario.id}`
      : `assess-${selectedScenario.id}`;
    if (controller?.isPending?.(actionKey)) return;
    setSubmitted(false);
    const parsedRepairAttempts = repairAttempts === "" ? undefined : Math.max(0, repairAttempts);
    const parsedSuccessfulRepairs = parsedRepairAttempts === undefined || successfulRepairs === ""
      ? undefined
      : Math.min(parsedRepairAttempts, Math.max(0, successfulRepairs));
    const assessment = {
      scenarioId: selectedScenario.id,
      selfRating,
      response,
      durationSec: duration * 60,
      assessmentType: bossBattleArmed ? snapshot.nextBossBattle.type : AssessmentType.GUIDED_CONVERSATION,
      koreanRatio: koreanRatio === "" ? undefined : koreanRatio / 100,
      englishEscapes: englishEscapes === "" ? undefined : Math.max(0, englishEscapes),
      repairAttempts: parsedRepairAttempts,
      successfulRepairs: parsedSuccessfulRepairs,
      strengths: strengths.split(",").map((value) => value.trim()).filter(Boolean),
      weakGrammar: weakGrammar.split(",").map((value) => value.trim()).filter(Boolean),
      notes: "Scenario attempt submitted from Speak.",
    };
    try {
      if (bossBattleArmed && controller?.onRecordBossBattle) await controller.onRecordBossBattle(assessment);
      else if (controller?.onAssessScenario) await controller.onAssessScenario(assessment);
      else await controller?.onRecordSession?.({ ...assessment, type: "conversation", strand: "output" });
      setSubmitted(true);
    } catch {
      // Controller exposes the safe action error; do not claim an attempt was saved.
    }
  }

  return (
    <div className="kr40-view kr40-speak" aria-busy={status === "loading"}>
      <Kr40StatusBanner status={status} controller={controller} />
      {data?.activeSession ? <ActiveSessionRibbon session={data.activeSession} /> : null}
      <header className="view-header">
        <div>
          <p className="eyebrow">Briefing board · productive output · Day {snapshot.day}</p>
          <h1 className="view-title">Speak before you feel ready.</h1>
          <p className="view-lede">Choose a room, take a turn, and record what actually happened. Scenario difficulty is not a mastery score.</p>
          <p className="attempt-confirmation">Next boss battle · Day {snapshot.nextBossBattle.day} · {snapshot.nextBossBattle.title} · {snapshot.nextBossBattle.daysAway === 0 ? "due now" : `D−${snapshot.nextBossBattle.daysAway}`}</p>
        </div>
        <div className="view-header-seal" aria-label="Scenario count">
          <strong className="tabular">{scenarios.length}</strong>
          <span>briefings</span>
        </div>
      </header>

      <section className="briefing-board" aria-labelledby="briefing-board-heading">
        <aside className="category-rail" aria-label="Scenario categories">
          <div className="category-rail-head">
            <span className="section-label">Rooms</span>
            <span className="ledger-caption">Pick one</span>
          </div>
          <div className="category-list">
            {CATEGORY_ORDER.map((item) => {
              const count = scenarios.filter((scenario) => scenario.category === item).length;
              return (
                <button className={`category-button${category === item ? " category-button-active" : ""}`} type="button" key={item} aria-pressed={category === item} onClick={() => chooseCategory(item)}>
                  <span><b>{CATEGORY_LABELS[item]}</b><small>{CATEGORY_NOTES[item]}</small></span>
                  <em className="tabular">{count || "—"}</em>
                </button>
              );
            })}
          </div>
        </aside>

        <div className="briefing-content">
          <div className="section-heading-row">
            <div>
              <p className="section-label">{CATEGORY_LABELS[category]} · briefing board</p>
              <h2 id="briefing-board-heading">{selectedScenario ? selectedScenario.title : "No scenario loaded"}</h2>
            </div>
            <span className="briefing-tag">{selectedScenario ? categoryForScenario(selectedScenario) : "Awaiting data"}</span>
          </div>
          {selectedScenario ? (
            <>
              <p className="briefing-objective">{selectedScenario.objective}</p>
              <div className="scenario-meta" aria-label="Scenario preparation details">
                <span>~{selectedScenario.estimatedMinutes ?? "—"} min</span>
                <span>{scenarioDifficulty(selectedScenario.difficulty)}</span>
                <span>{Math.round(selectedScenario.conferenceRelevance * 100)}% conference relevance</span>
                {selectedScenario.tags.slice(0, 5).map((tag) => <span className="scenario-meta-tag" key={tag}>{tag}</span>)}
              </div>
              <div className="prompt-timeline">
                {selectedScenario.prompts.map((prompt, index) => (
                  <div className="prompt-step" key={prompt}>
                    <span className="prompt-number tabular">0{index + 1}</span>
                    <p>{prompt}</p>
                  </div>
                ))}
              </div>
              <div className="scenario-switcher" aria-label="Scenarios in this category">
                {categoryScenarios.map((scenario) => (
                  <button className={`scenario-chip${selectedScenario.id === scenario.id ? " scenario-chip-active" : ""}`} type="button" key={scenario.id} onClick={() => { setSelectedId(scenario.id); setSubmitted(false); }}>
                    {scenario.title}
                  </button>
                ))}
              </div>
            </>
          ) : (
            <div className="empty-ledger empty-ledger-tall"><span className="empty-ledger-mark"><Icon name="mic" size={18} /></span><div><strong>No scenarios in this room yet</strong><p>Projection can supply scenario DTOs without changing this board.</p></div></div>
          )}
        </div>
      </section>

      <section className="speak-mode-cues" aria-label="Focused coaching modes">
        {data?.coachingEnvelope || data?.koreanExposurePreference !== undefined ? (
          <KoreanExposureSetting envelope={data.coachingEnvelope} preference={data.koreanExposurePreference} />
        ) : null}
        {data?.scenarioBundles ? <ScenarioBundleList bundles={data.scenarioBundles} /> : null}
        <div className="coaching-mode-paths">
          <FluencySprintPanel sprint={data?.fluencySprint} />
          <ListeningPathPanel drill={data?.listeningDrills?.[0]} />
        </div>
      </section>

      <section className="attempt-section" aria-labelledby="attempt-heading">
        <div className="attempt-intro">
          <p className="section-label">Attempt + assessment</p>
          <h2 id="attempt-heading">Leave a trace of the turn.</h2>
          <p>Self-rating and optional metrics are assessment inputs, not mastery assignments. The connected session adapter records observations; projection derives state later.</p>
          {submitted ? <p className="attempt-confirmation" role="status"><Icon name="clipboard" size={15} /> Attempt recorded; projection will derive state.</p> : null}
          {controller?.actionError ? <p className="attempt-error" role="alert">{controller.actionError}</p> : null}
        </div>
        <form className="attempt-form" onSubmit={submitAttempt}>
          <label>
            <span>Your turn notes</span>
            <textarea value={response} onChange={(event) => setResponse(event.target.value)} placeholder="What did you say? Where did you hesitate?" aria-describedby="speak-response-hint" rows={5} />
            <small id="speak-response-hint">Include Korean where useful: <span lang="ko">한국어로 말한 부분을 적어도 좋아요.</span></small>
          </label>
          <div className="attempt-controls">
            <label>
              <span>Minutes</span>
              <input type="number" min={1} max={60} value={duration} onChange={(event) => setDuration(Number(event.target.value) || 1)} />
            </label>
            <label className="range-field">
              <span>How usable did it feel? <b className="tabular">{selfRating}/5</b></span>
              <input type="range" min={1} max={5} step={1} value={selfRating} onChange={(event) => setSelfRating(Number(event.target.value))} />
            </label>
          </div>
          <div className="attempt-controls attempt-metric-controls">
            <label><span>Korean ratio (%)</span><input type="number" min={0} max={100} value={koreanRatio} onChange={(event) => setKoreanRatio(event.target.value === "" ? "" : Number(event.target.value))} placeholder="optional" /></label>
            <label><span>English escapes</span><input type="number" min={0} max={10000} value={englishEscapes} onChange={(event) => setEnglishEscapes(event.target.value === "" ? "" : Number(event.target.value))} placeholder="optional" /></label>
            <label><span>Repair attempts</span><input type="number" min={0} max={10000} value={repairAttempts} onChange={(event) => setRepairAttempts(event.target.value === "" ? "" : Number(event.target.value))} placeholder="optional" /></label>
            <label><span>Successful repairs</span><input type="number" min={0} max={10000} value={successfulRepairs} onChange={(event) => setSuccessfulRepairs(event.target.value === "" ? "" : Number(event.target.value))} placeholder="optional" /></label>
          </div>
          <div className="attempt-controls attempt-note-controls">
            <label><span>Strengths (comma separated)</span><input value={strengths} onChange={(event) => setStrengths(event.target.value)} placeholder="e.g. repair, initiative" /></label>
            <label><span>Weak grammar (comma separated)</span><input value={weakGrammar} onChange={(event) => setWeakGrammar(event.target.value)} placeholder="e.g. particles, tense" /></label>
          </div>
          <button className={`quiet-button${bossBattleArmed ? " filter-button-active" : ""}`} type="button" aria-pressed={bossBattleArmed} onClick={() => setBossBattleArmed((value) => !value)}>
            {bossBattleArmed ? `Boss battle armed · Day ${snapshot.nextBossBattle.day}` : `Record next boss battle · Day ${snapshot.nextBossBattle.day}`}
          </button>
          <button className="primary-action" type="submit" disabled={!selectedScenario || controller?.isPending?.(actionKeyForSpeak(snapshot, selectedScenario?.id, bossBattleArmed))}>
            {controller?.isPending?.(actionKeyForSpeak(snapshot, selectedScenario?.id, bossBattleArmed)) ? "Recording…" : bossBattleArmed ? "Record boss battle" : "Record attempt"} <Icon name="arrow-up-right" size={16} />
          </button>
        </form>
      </section>

      <section className="history-section speak-history" aria-labelledby="speak-history-heading">
        <div className="section-heading-row">
          <div><p className="section-label">Attempt history</p><h2 id="speak-history-heading">Remember what the room asked of you.</h2></div>
          <span className="ledger-caption">Observed sessions only</span>
        </div>
        {attemptHistory.length ? (
          <div className="speak-history-list">
            {attemptHistory.map((session) => (
              <article className="history-row" key={session.id}>
                <span className="history-dot" aria-hidden="true" />
                <div>
                  <strong>{session.scenarioId === selectedScenario?.id ? "This scenario" : session.type}</strong>
                  <small>{session.startedAt.slice(0, 10)} · {session.metrics?.durationSec === undefined ? "duration not recorded" : `${Math.max(0, Math.round(session.metrics.durationSec / 60))} min`} · {session.metrics?.koreanRatio === undefined ? "ratio not recorded" : `${Math.round(session.metrics.koreanRatio * 100)}% Korean`}</small>
                </div>
                <span className="history-status">observed</span>
              </article>
            ))}
          </div>
        ) : (
          <div className="empty-ledger empty-ledger-tall"><span className="empty-ledger-mark"><Icon name="pulse" size={18} /></span><div><strong>{data?.sessions ? "No attempts for this room yet" : "Attempt history waits for sign-in"}</strong><p>{data?.sessions ? "Record a scenario turn to leave a durable trace of duration, Korean ratio, repairs, and escapes." : "Reference scenarios stay usable now; connected sessions appear here once the private workspace loads."}</p></div></div>
        )}
      </section>
    </div>
  );
}
