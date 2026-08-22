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
  assert.match(baselineHome, /awaiting baseline/);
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
  assert.match(dataHome, /80% confidence/);
  assert.match(dataHome, /Projection synced\. Counts move only/);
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
