"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";

import { Icon } from "@/components/kr40-icons";
import { savePwaKoreanExposurePreference } from "@/src/lib/firebase/client-data";
import {
  buildListeningDrill,
  coachingSessionClock,
  createFluencySprint,
  formatCoachingClock,
  KOREAN_EXPOSURE_PRESETS,
  normalizeKoreanExposurePreference,
  recommendCoachingEnvelope,
  type ActiveCoachingSessionView,
  type CoachingEnvelope,
  type FluencySprint,
  type FragileItemView,
  type KoreanExposurePreference,
  type ListeningDrill,
  type ScenarioBundle,
} from "@/src/domain/coaching-modes";

const EXPOSURE_STORAGE_KEY = "kr40.korean-exposure";

function envelopeOrDefault(envelope?: CoachingEnvelope): CoachingEnvelope {
  return envelope ?? recommendCoachingEnvelope();
}

function exposureLabel(value: KoreanExposurePreference): string {
  return value === "korean-first" ? "Korean-first" : `${value}%`;
}

export function ActiveSessionRibbon({ session }: { session?: ActiveCoachingSessionView | null }) {
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    const tick = () => setNow(Date.now());
    tick();
    const interval = window.setInterval(tick, 1_000);
    return () => window.clearInterval(interval);
  }, []);

  if (!session) return null;
  const initialNow = Date.parse(session.startedAt);
  const clock = coachingSessionClock(session, now ?? (Number.isFinite(initialNow) ? initialNow : 0));
  const duration = Math.max(0, Math.round(session.targetDurationSec));
  const stateLabel = session.state === "active" ? "Live" : session.state;
  return (
    <section className="coaching-session-ribbon" aria-label="Active coaching session" data-testid="active-session-ribbon">
      <div className="coaching-session-ribbon-mark" aria-hidden="true"><Icon name="pulse" size={18} /></div>
      <div className="coaching-session-ribbon-copy">
        <div className="coaching-session-ribbon-heading">
          <span className="section-label">{stateLabel} coaching session</span>
          {session.phase ? <span className="coaching-session-phase">{session.phase}</span> : null}
        </div>
        <strong>{session.focus ?? "Stay with the next observable turn."}</strong>
        <small>{session.scenarioId ? `Scenario · ${session.scenarioId}` : "Server-timed · evidence stays append-first"}</small>
      </div>
      <div className="coaching-session-clock" aria-label={`${formatCoachingClock(clock.remainingSec)} remaining`}>
        <strong className="tabular">{formatCoachingClock(clock.remainingSec)}</strong>
        <span>remaining</span>
      </div>
      <div className="coaching-session-progress" aria-hidden="true">
        <span style={{ width: `${Math.round(clock.progress * 100)}%` }} />
      </div>
      <div className="coaching-session-meta tabular">
        <span>{formatCoachingClock(clock.elapsedSec)} elapsed</span>
        <span>{formatCoachingClock(duration)} target</span>
      </div>
    </section>
  );
}

export function KoreanExposureSetting({
  envelope,
  preference,
  onPreferenceChange,
}: {
  envelope?: CoachingEnvelope;
  preference?: KoreanExposurePreference | string | number;
  onPreferenceChange?: (preference: KoreanExposurePreference) => void;
}) {
  const source = envelopeOrDefault(envelope);
  const [value, setValue] = useState<KoreanExposurePreference>(() => normalizeKoreanExposurePreference(preference ?? source.exposurePreference));

  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key !== EXPOSURE_STORAGE_KEY || event.newValue === null) return;
      setValue(normalizeKoreanExposurePreference(event.newValue));
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  const effectiveEnvelope = useMemo(() => recommendCoachingEnvelope(source, value), [source, value]);

  function choose(next: string) {
    const normalized = normalizeKoreanExposurePreference(next, value);
    setValue(normalized);
    try {
      window.localStorage.setItem(EXPOSURE_STORAGE_KEY, String(normalized));
    } catch {
      // A private browsing context may reject local configuration; keep it in memory.
    }
    // Preference is learner-owned configuration, not evidence or derived
    // state. The authenticated route persists it server-side so the next
    // coaching packet honors it across devices; local storage is only a
    // responsive UI fallback while that write travels.
    void savePwaKoreanExposurePreference({ koreanExposure: normalized }).catch(() => undefined);
    onPreferenceChange?.(normalized);
  }

  return (
    <section className="coaching-envelope-panel" aria-labelledby="coaching-envelope-heading" data-testid="coaching-envelope">
      <div className="coaching-envelope-heading">
        <div>
          <p className="section-label">Coaching envelope</p>
          <h2 id="coaching-envelope-heading">Let Korean rise at a safe edge.</h2>
        </div>
        <span className="coaching-envelope-register" lang="ko">{effectiveEnvelope.preferredRegister}체</span>
      </div>
      <div className="coaching-envelope-controls">
        <label htmlFor="korean-exposure-setting">
          <span>Target Korean exposure</span>
          <select id="korean-exposure-setting" value={String(value)} onChange={(event) => choose(event.target.value)}>
            {KOREAN_EXPOSURE_PRESETS.map((preset) => <option value={String(preset)} key={String(preset)}>{exposureLabel(preset)}</option>)}
          </select>
        </label>
        <div className="coaching-envelope-ratio" aria-live="polite">
          <strong className="tabular">{Math.round(effectiveEnvelope.targetKoreanRatio * 100)}%</strong>
          <span>target in this coach turn</span>
        </div>
      </div>
      <div className="coaching-envelope-rules">
        <span><Icon name="target" size={14} /> Retrieval first</span>
        <span><Icon name="shield" size={14} /> New items · {effectiveEnvelope.newItemsPerTurn}/turn</span>
        <span><Icon name="book" size={14} /> No romanization</span>
      </div>
      <p className="coaching-envelope-copy">
        {effectiveEnvelope.safeWithoutGloss.length
          ? `${effectiveEnvelope.safeWithoutGloss.slice(0, 4).join(" · ")} stay available without a gloss.`
          : "Evidence-supported Korean will appear here when the private workspace supplies it."}
        {" Your saved preference wins over adaptive recommendations; projection still owns learning state."}
      </p>
    </section>
  );
}

export function FragileItemsSummary({ items }: { items?: readonly FragileItemView[] }) {
  if (!items?.length) {
    return (
      <section className="fragile-items-panel" aria-label="Fragile items">
        <div className="section-heading-row"><div><p className="section-label">Under load</p><h2>Fragile items</h2></div><span className="ledger-caption">No signal yet</span></div>
        <p className="fragile-empty">Nothing is marked fragile yet. Repeated success in easy contexts should earn a harder context before this list grows.</p>
      </section>
    );
  }
  return (
    <section className="fragile-items-panel" aria-label="Fragile items">
      <div className="section-heading-row"><div><p className="section-label">Under load</p><h2>Fragile items</h2></div><span className="ledger-caption">Evidence-derived · {items.length}</span></div>
      <ul className="fragile-item-list">
        {items.slice(0, 6).map((item) => (
          <li key={item.itemId}>
            <span className="fragile-item-mark" aria-hidden="true">!</span>
            <div><strong>{item.itemId}</strong><small>{item.reason}</small>{item.recommendedContext ? <span>Next: {item.recommendedContext}</span> : null}</div>
          </li>
        ))}
      </ul>
      {items.length > 6 ? <p className="fragile-more">+{items.length - 6} more in the read model</p> : null}
    </section>
  );
}

export function ScenarioBundleList({ bundles }: { bundles?: readonly ScenarioBundle[] }) {
  if (!bundles?.length) {
    return (
      <section className="scenario-bundles-panel" aria-label="Scenario bundles">
        <div className="section-heading-row"><div><p className="section-label">Coherent review</p><h2>Scenario bundles</h2></div><span className="ledger-caption">Waiting for due signals</span></div>
        <p className="scenario-bundle-empty">When due or fragile items share a mission room, KR40 will group them into one short scene instead of a disconnected queue.</p>
      </section>
    );
  }
  return (
    <section className="scenario-bundles-panel" aria-label="Scenario bundles">
      <div className="section-heading-row"><div><p className="section-label">Coherent review</p><h2>Scenario bundles</h2></div><span className="ledger-caption">Due + fragile, grouped</span></div>
      <ol className="scenario-bundle-list">
        {bundles.slice(0, 6).map((bundle) => (
          <li key={bundle.id}>
            <div className="scenario-bundle-index tabular">{String(bundle.itemIds.length).padStart(2, "0")}</div>
            <div className="scenario-bundle-copy"><strong>{bundle.title}</strong><small>{bundle.reason}</small><span>{bundle.itemIds.join(" · ")}</span></div>
            <div className="scenario-bundle-meta"><span>{bundle.estimatedDurationMinutes}m</span><span>{bundle.strand}</span></div>
            <Link className="text-action" href={`/speak?scenario=${encodeURIComponent(bundle.id)}`}>Open <Icon name="chevron-right" size={14} /></Link>
          </li>
        ))}
      </ol>
    </section>
  );
}

export function FluencySprintPanel({ sprint }: { sprint?: FluencySprint }) {
  const value = sprint ?? createFluencySprint();
  return (
    <section className="mode-path-panel fluency-sprint-panel" aria-label="Fluency Sprint">
      <div className="mode-path-heading"><div><p className="section-label">Fluency development</p><h2>{value.title}</h2></div><Icon name="zap" size={18} /></div>
      <p>{value.instruction}</p>
      <ol className="fluency-round-list">
        {value.rounds.map((round) => <li key={round.label}><strong className="tabular">{round.label}</strong><span>{round.durationMinutes}m</span><small>{round.instruction}</small></li>)}
      </ol>
      <div className="mode-path-footer"><span>Measure timing, Korean ratio, escapes, repairs, and reuse.</span><Link className="text-action" href="/speak?mode=fluency">Open sprint <Icon name="arrow-up-right" size={14} /></Link></div>
    </section>
  );
}

export function ListeningPathPanel({ drill: providedDrill }: { drill?: ListeningDrill }) {
  const drill = providedDrill ?? buildListeningDrill({ id: "listening-drill", title: "Known-language listening drill", knownItemIds: [] });
  const transcriptVisible = drill.transcriptState === "revealed" && Boolean(drill.transcript);
  return (
    <section className="mode-path-panel listening-path-panel" aria-label="Listen mode">
      <div className="mode-path-heading"><div><p className="section-label">Meaning-focused input</p><h2>{drill.title}</h2></div><Icon name="headphones" size={18} /></div>
      <p>{drill.mostlyKnown ? `${Math.round(drill.knownLanguageRatio * 100)}% of the language is evidence-supported; fragile items get one careful pass.` : "The drill is waiting for enough known language to stay comprehensible."}</p>
      <ol className="listening-step-list">
        {drill.steps.map((step) => <li className={`${step.locked ? "listening-step-locked" : ""}`} key={step.id}><span className="listening-step-dot" aria-hidden="true" /> <span>{step.label}</span>{step.locked ? <small>locked until attempt</small> : null}</li>)}
      </ol>
      <div className="listening-transcript-gate" aria-live="polite">
        <Icon name={transcriptVisible ? "book" : "shield"} size={15} />
        {transcriptVisible ? <span lang="ko">{drill.transcript}</span> : <span>Transcript stays hidden until gist and detail attempts are recorded.</span>}
      </div>
      <div className="mode-path-footer"><span>{drill.newItemIds.length ? `${drill.newItemIds.length} new item${drill.newItemIds.length === 1 ? "" : "s"} capped for this drill.` : "No new items required."}</span><Link className="text-action" href={`/speak?mode=listening&drill=${encodeURIComponent(drill.id)}`}>Open listen mode <Icon name="arrow-up-right" size={14} /></Link></div>
    </section>
  );
}

export function CoachingModesRail({
  envelope,
  preference,
  fragileItems,
  scenarioBundles,
  fluencySprint,
  listeningDrill,
}: {
  envelope?: CoachingEnvelope;
  preference?: KoreanExposurePreference | string | number;
  fragileItems?: readonly FragileItemView[];
  scenarioBundles?: readonly ScenarioBundle[];
  fluencySprint?: FluencySprint;
  listeningDrill?: ListeningDrill;
}) {
  return (
    <section className="coaching-modes-rail" aria-label="Coaching modes">
      <KoreanExposureSetting envelope={envelope} preference={preference} />
      <FragileItemsSummary items={fragileItems} />
      <ScenarioBundleList bundles={scenarioBundles} />
      <div className="coaching-mode-paths">
        <FluencySprintPanel sprint={fluencySprint} />
        <ListeningPathPanel drill={listeningDrill} />
      </div>
    </section>
  );
}
