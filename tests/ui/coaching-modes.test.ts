import assert from "node:assert/strict";
import test from "node:test";
import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { getBaselineSnapshot } from "../../app/lib/kr40-baseline";
import { Kr40Home } from "../../components/kr40-home";
import { Kr40Speak } from "../../components/kr40-speak";
import { ActiveSessionRibbon, KoreanExposureSetting, ListeningPathPanel } from "../../components/kr40-coaching-modes";
import {
  buildListeningDrill,
  createFluencySprint,
  recommendCoachingEnvelope,
} from "../../src/domain/coaching-modes";

const baseline = getBaselineSnapshot(new Date("2026-08-22T01:00:00.000Z"));

function render(element: ReactElement) {
  return renderToStaticMarkup(element);
}

test("coaching envelope setting exposes all learner exposure choices without score controls", () => {
  const html = render(createElement(KoreanExposureSetting, {
    envelope: recommendCoachingEnvelope({ supportedKorean: ["연구"] }, 35),
  }));
  assert.match(html, /Target Korean exposure/);
  for (const label of ["10%", "20%", "35%", "50%", "75%", "Korean-first"]) assert.match(html, new RegExp(label.replace("%", "%")));
  assert.match(html, /Retrieval first/);
  assert.match(html, /No romanization/);
  assert.doesNotMatch(html, /set mastery|set readiness|score setter/i);
});

test("active session ribbon renders server-timed remaining duration and phase", () => {
  const html = render(createElement(ActiveSessionRibbon, {
    session: {
      sessionId: "session-1",
      startedAt: "2026-08-22T01:00:00.000Z",
      targetDurationSec: 3_600,
      state: "active",
      phase: "Cold retrieval",
      focus: "Professor introduction",
      authoritativeElapsedSec: 420,
    },
  }));
  assert.match(html, /Active coaching session/);
  assert.match(html, /Cold retrieval/);
  assert.match(html, /53:00/);
  assert.match(html, /07:00 elapsed/);
});

test("speak surface exposes fluency and transcript-gated listen paths", () => {
  const drill = buildListeningDrill({
    id: "listen-1",
    title: "Research hallway listening",
    knownItemIds: ["연구", "논문", "학회"],
    fragileItemIds: ["설명하다"],
    newItemIds: ["기회"],
    transcript: "연구에 관심이 있어요.",
  });
  const html = render(createElement(Kr40Speak, {
    snapshot: baseline,
    status: "baseline",
    data: {
      coachingEnvelope: recommendCoachingEnvelope({ supportedKorean: ["연구"] }, 20),
      fluencySprint: createFluencySprint(["연구"]),
      listeningDrills: [drill],
      scenarioBundles: [{
        id: "research-bundle",
        title: "Research room",
        itemIds: ["연구"],
        reason: "Fragile in free narration",
        why: "Fragile in free narration",
        estimatedDurationMinutes: 8,
        strand: "output",
        missionRelevance: 1,
      }],
    },
  }));
  assert.match(html, /Fluency Sprint/);
  assert.match(html, /4 \/ 3 \/ 2/);
  assert.match(html, /Listen mode/);
  assert.match(html, /Transcript stays hidden until gist and detail attempts/);
  assert.doesNotMatch(html, /연구에 관심이 있어요\./);
  assert.match(html, /Scenario bundles/);
});

test("home shows fragile summary and checkpoint only when the adapter supplies them", () => {
  const html = render(createElement(Kr40Home, {
    snapshot: baseline,
    status: "baseline",
    data: {
      fragileItems: [{ itemId: "past-tense", reason: "Fails in fast narration", recommendedContext: "two-clause story" }],
      activeCheckpoint: { activity: "Professor introduction", nextAction: "Repeat once with no notes", pendingItemIds: ["past-tense"] },
      activeSession: null,
    },
  }));
  assert.match(html, /Fragile items/);
  assert.match(html, /Fails in fast narration/);
  assert.match(html, /Current checkpoint/);
  assert.match(html, /Repeat once with no notes/);
});

test("listen panel never prints a gated transcript", () => {
  const html = render(createElement(ListeningPathPanel, {
    drill: buildListeningDrill({ id: "d", title: "Known drill", knownItemIds: ["연구", "논문", "학회"], transcript: "secret" }),
  }));
  assert.match(html, /Transcript stays hidden/);
  assert.doesNotMatch(html, />secret</);
});
