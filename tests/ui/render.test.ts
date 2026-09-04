import assert from "node:assert/strict";
import test from "node:test";
import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { getBaselineSnapshot, type Kr40Snapshot } from "../../app/lib/kr40-baseline";
import { adaptLearningSnapshot } from "../../app/lib/kr40-view-model";
import { Kr40Home } from "../../components/kr40-home";
import { Kr40Learn } from "../../components/kr40-learn";
import { Kr40Progress } from "../../components/kr40-progress";
import { Kr40Shell } from "../../components/kr40-shell";
import { Kr40Speak } from "../../components/kr40-speak";
import { Kr40StatusBanner } from "../../components/kr40-status";
import { Kr40Today } from "../../components/kr40-today";
import { AssessmentType, emptyItemProgress, type LearningItem } from "../../src/domain";

const baseline = getBaselineSnapshot(new Date("2026-08-22T01:00:00.000Z"));

function render(element: ReactElement) {
  return renderToStaticMarkup(element);
}

test("SSR shell keeps canonical navigation and landmark structure", () => {
  const html = render(createElement(Kr40Shell, {
    initialView: "home",
    snapshot: baseline,
    status: "baseline",
  }));

  for (const [label, href] of [
    ["Home", "/"],
    ["Today", "/today"],
    ["Learn", "/learn"],
    ["Speak", "/speak"],
    ["Progress", "/progress"],
    ["Conference", "/conference"],
  ]) {
    assert.match(html, new RegExp(`href="${href.replace("/", "\\/")}"`));
    assert.match(html, new RegExp(label));
  }
  assert.match(html, /aria-label="Primary navigation"/);
  assert.match(html, /id="main-content"/);
  assert.match(html, /No evidence recorded/);
});

test("SSR loading and error states stay honest and actionable", () => {
  const loading = render(createElement(Kr40Today, {
    snapshot: baseline,
    status: "loading",
  }));
  assert.match(loading, /aria-busy="true"/);
  assert.match(loading, /Syncing evidence ledger/);
  assert.match(loading, />—</);

  const error = render(createElement(Kr40StatusBanner, {
    status: "error",
    controller: { onRetry: () => undefined },
  }));
  assert.match(error, /role="alert"/);
  assert.match(error, /Evidence read unavailable/);
  assert.match(error, />Retry</);
});

test("SSR baseline, data, empty-review, and due-review states expose truthful view copy", () => {
  const baselineHome = render(createElement(Kr40Home, {
    snapshot: baseline,
    status: "baseline",
  }));
  assert.match(baselineHome, /IW-FCV readiness/);
  assert.match(baselineHome, />—</);
  assert.match(baselineHome, /Complete baseline speaking and listening checks/);
  assert.match(baselineHome, /Input/);
  assert.match(baselineHome, /Fluency/);

  const dataSnapshot: Kr40Snapshot = {
    ...baseline,
    hasEvidence: true,
    readiness: 37,
    readinessKnown: true,
    readinessConfidence: 0.8,
    sourceLabel: "Projection synced",
    readinessNote: "Derived readiness.",
    strands: baseline.strands.map((strand, index) => ({
      ...strand,
      minutes: index === 0 ? 40 : 10,
    })),
  };
  const dataHome = render(createElement(Kr40Home, {
    snapshot: dataSnapshot,
    status: "ready",
  }));
  assert.match(dataHome, /37%/);
  assert.doesNotMatch(dataHome, /80% confidence/);
  assert.match(dataHome, /Progress synced\. Scores and counts move only/);
  assert.match(dataHome, /Skill profile/);
  assert.match(dataHome, /Counts, not scores/);
  assert.match(dataHome, /Used unprompted/);
  assert.doesNotMatch(dataHome, /\b(?:Mission|Derived)\b/);
  assert.doesNotMatch(dataHome, /Empty state is intentional/);
  const dataShell = render(createElement(Kr40Shell, {
    initialView: "home",
    snapshot: dataSnapshot,
    status: "ready",
  }));
  assert.match(dataShell, /Projection synced/);

  const emptyToday = render(createElement(Kr40Today, {
    snapshot: baseline,
    status: "baseline",
  }));
  assert.match(emptyToday, /No due reviews yet/);

  const dueItem: LearningItem = {
    id: "due-item",
    type: "chunk",
    korean: "다시 말씀해 주세요",
    english: "Please say that again",
    tags: ["repair"],
    difficulty: 0.3,
    importance: 0.9,
    conferenceRelevance: 0.8,
  };
  const dueToday = render(createElement(Kr40Today, {
    snapshot: {
      ...dataSnapshot,
      domain: { ...dataSnapshot.domain, dueItems: 1, dueItemIds: [dueItem.id] },
    },
    status: "ready",
    data: {
      items: [dueItem],
      itemProgress: { [dueItem.id]: emptyItemProgress(dueItem.id) },
    },
  }));
  assert.match(dueToday, /다시 말씀해 주세요/);
  assert.match(dueToday, /href="\/learn"/);
  assert.match(dueToday, />Review in Learn/);
  assert.doesNotMatch(dueToday, /Recording/);
});

test("workspace boss completion advances to the next canonical milestone", () => {
  const adapted = adaptLearningSnapshot(baseline.domain, {
    completedBossBattleTypes: [AssessmentType.BASELINE],
  });
  assert.equal(adapted.nextBossBattle.day, 7);
  assert.equal(adapted.nextBossBattle.type, AssessmentType.SELF_INTRODUCTION);
});

test("planned boss definitions do not render as recorded history", () => {
  const html = render(createElement(Kr40Progress, {
    snapshot: baseline,
    status: "baseline",
    data: {
      assessments: [{
        id: "day1-baseline",
        type: AssessmentType.BASELINE,
        missionDay: 1,
        startedAt: "2026-08-22T00:00:00.000Z",
        scores: {},
        evidenceIds: [],
        status: "planned",
      }],
    },
  }));
  assert.doesNotMatch(html, /Recorded/);
  assert.match(html, /Upcoming checkpoint/);
});

test("learn retrieval starts with a real mode and avoids spontaneous production claims", () => {
  const item: LearningItem = {
    id: "retrieval-item",
    type: "chunk",
    korean: "연구에 관심이 있어요",
    english: "I am interested in research",
    tags: ["research"],
    difficulty: 0.3,
    importance: 0.8,
    conferenceRelevance: 0.8,
  };
  const html = render(createElement(Kr40Learn, {
    snapshot: baseline,
    status: "ready",
    data: {
      items: [item],
      itemProgress: {
        [item.id]: {
          ...emptyItemProgress(item.id),
          receptiveMastery: 0.8,
          productiveMastery: 0.2,
        },
      },
    },
  }));
  assert.match(html, /Production/);
  assert.match(html, /Production cue ready/);
  assert.doesNotMatch(html, /Produced/);
  assert.doesNotMatch(html, /spontaneous/);
});

test("Today exposes full and minimum execution modes without changing evidence semantics", () => {
  const html = render(createElement(Kr40Today, {
    snapshot: baseline,
    status: "baseline",
  }));
  assert.match(html, /Full day/);
  assert.match(html, /Minimum day/);
  assert.match(html, /10m × 4/);
  assert.match(html, /Full day holds the 40-minute target/);
  assert.match(html, /Due because evidence says so/);
});

test("Today offers a server-timed coaching start only through the connected controller", () => {
  const html = render(createElement(Kr40Today, {
    snapshot: baseline,
    status: "baseline",
    controller: { onStartCoachingSession: async () => undefined },
  }));
  assert.match(html, /Start 60m coaching/);
  assert.doesNotMatch(html, /Set mastery|Set readiness/);
});

test("Learn exposes local search and productive-gap review lens", () => {
  const item: LearningItem = {
    id: "gap-item",
    type: "chunk",
    korean: "연구에 관심이 있어요",
    english: "I am interested in research",
    tags: ["research", "conference"],
    difficulty: 0.3,
    importance: 0.8,
    conferenceRelevance: 0.9,
  };
  const html = render(createElement(Kr40Learn, {
    snapshot: baseline,
    status: "ready",
    data: {
      items: [item],
      itemProgress: {
        [item.id]: {
          ...emptyItemProgress(item.id),
          receptiveMastery: 0.9,
          productiveMastery: 0.2,
        },
      },
    },
  }));
  assert.match(html, /Local search/);
  assert.match(html, /Productive gap/);
  assert.match(html, /Productive gap · production recommended/);
});

test("Progress renders real checkpoint trend and truthful empty history", () => {
  const empty = render(createElement(Kr40Progress, {
    snapshot: baseline,
    status: "baseline",
    data: { history: [] },
  }));
  assert.match(empty, /Historical readiness checkpoints will appear here/);

  const withHistory = render(createElement(Kr40Progress, {
    snapshot: baseline,
    status: "ready",
    data: {
      history: [
        { date: "2026-08-22", day: 1, readiness: 12, readinessKnown: true },
        { date: "2026-08-28", day: 7, readiness: 31, readinessKnown: true },
      ],
    },
  }));
  assert.match(withHistory, /Readiness checkpoints/);
  assert.match(withHistory, /Day 1: 12%/);
  assert.match(withHistory, /polyline/);
});

test("Progress composes real history signals without smoothing unknown skill days", () => {
  const html = render(createElement(Kr40Progress, {
    snapshot: baseline,
    status: "ready",
    data: {
      history: [
        {
          date: "2026-08-22",
          day: 1,
          readiness: 12,
          readinessKnown: true,
          skills: { listening: { score: 24, known: true, confidence: 0.45 } },
          productiveCounts: { productive: 4 },
          minutes: { input: 10, study: 5, output: 4, fluency: 1 },
          metrics: { learningMinutes: 20, koreanRatio: 0.4, englishEscapes: 3 },
        },
        {
          date: "2026-08-28",
          day: 7,
          readiness: 31,
          readinessKnown: true,
          skills: { listening: { score: null, known: false } },
          productiveCounts: { productive: 9 },
          minutes: { input: 12, study: 8, output: 7, fluency: 3 },
          metrics: { learningMinutes: 30, koreanRatio: 0.6, englishEscapes: 1 },
        },
      ],
    },
  }));
  assert.match(html, /Checkpoint composition/);
  assert.match(html, /History lens/);
  assert.match(html, /Conference Korean/);
  assert.match(html, /Productive count growth/);
  assert.match(html, /Korean ratio/);
  assert.match(html, /English escapes/);
  assert.match(html, /Four-Strands balance/);
  assert.match(html, /Confidence metadata/);
  assert.match(html, /No interpolation is used/);
  assert.match(html, /Observed change: \+5 items/);
});

test("Progress keeps one-point history honest", () => {
  const html = render(createElement(Kr40Progress, {
    snapshot: baseline,
    status: "ready",
    data: { history: [{ date: "2026-08-22", day: 1, readiness: 12, readinessKnown: true, productiveCounts: { productive: 4 } }] },
  }));
  assert.match(html, /One readiness checkpoint recorded; trend needs another real point/);
  assert.match(html, /One real point so far; growth needs another checkpoint/);
});

test("Progress leaves a visible gap instead of drawing through an unknown checkpoint", () => {
  const html = render(createElement(Kr40Progress, {
    snapshot: baseline,
    status: "ready",
    data: {
      history: [
        { date: "2026-08-22", day: 1, readiness: 12, readinessKnown: true },
        { date: "2026-08-23", day: 2, readiness: null, readinessKnown: false },
        { date: "2026-08-24", day: 3, readiness: 18, readinessKnown: true },
      ],
    },
  }));
  assert.match(html, /1 unknown/);
  assert.match(html, /No interpolation is used/);
  assert.doesNotMatch(html, /class="trend-line"/);
});

test("Speak keeps scenario prep and attempt history explicit", () => {
  const html = render(createElement(Kr40Speak, {
    snapshot: baseline,
    status: "ready",
    data: {
      sessions: [{
        id: "session-1",
        type: "conversation",
        source: "pwa",
        startedAt: "2026-08-22T01:00:00.000Z",
        scenarioId: "preview-professor-introduction",
        metrics: { durationSec: 600, koreanRatio: 0.5 },
      }],
    },
  }));
  assert.match(html, /Scenario preparation details/);
  assert.match(html, /Attempt history/);
  assert.match(html, /This scenario/);
  assert.match(html, /50% Korean/);
});
