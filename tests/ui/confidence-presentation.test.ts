import assert from "node:assert/strict";
import test from "node:test";
import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { getBaselineSnapshot, type Kr40Snapshot } from "../../app/lib/kr40-baseline";
import { Kr40Home } from "../../components/kr40-home";
import { Kr40Progress } from "../../components/kr40-progress";

const baseline = getBaselineSnapshot(new Date("2026-08-22T01:00:00.000Z"));

function render(element: ReactElement) {
  return renderToStaticMarkup(element);
}

function snapshotWithListening(
  listening: { value: number; known: boolean; confidence?: number },
  readiness: { value: number; known: boolean; confidence?: number },
): Kr40Snapshot {
  return {
    ...baseline,
    hasEvidence: true,
    readiness: readiness.value,
    readinessKnown: readiness.known,
    ...(readiness.confidence === undefined ? {} : { readinessConfidence: readiness.confidence }),
    readinessNote: readiness.known ? "Derived readiness." : "Partial evidence recorded.",
    sourceLabel: "Projection synced",
    domain: {
      ...baseline.domain,
      readiness: readiness.value,
      readinessKnown: readiness.known,
      ...(readiness.confidence === undefined ? {} : { readinessConfidence: readiness.confidence }),
      skills: { ...baseline.domain.skills, listening: listening.value },
    },
    skills: baseline.skills.map((skill) => skill.label === "Listening"
      ? { ...skill, value: listening.value, known: listening.known, ...(listening.confidence === undefined ? {} : { confidence: listening.confidence }) }
      : skill),
    weakestAreas: baseline.weakestAreas.map((area) => area.label === "Listening"
      ? { ...area, score: listening.value }
      : area),
  };
}

test("Home shows skill values without confidence while Progress keeps detail", () => {
  const snapshot = snapshotWithListening(
    { value: 42, known: true, confidence: 20 },
    { value: 37, known: true, confidence: 0.72 },
  );

  const home = render(createElement(Kr40Home, { snapshot, status: "ready" }));
  const progress = render(createElement(Kr40Progress, { snapshot, status: "ready" }));

  assert.match(home, /42/);
  assert.doesNotMatch(home, /20% confidence/);
  assert.match(progress, /42/);
  assert.match(progress, /20% confidence/);
});

test("unknown skill and readiness values do not render as mastered", () => {
  const snapshot = snapshotWithListening(
    { value: 77, known: false },
    { value: 64, known: false },
  );

  const home = render(createElement(Kr40Home, { snapshot, status: "ready" }));
  const progress = render(createElement(Kr40Progress, { snapshot, status: "ready" }));

  assert.match(home, /More speaking and listening checks needed/);
  assert.match(home, /Listening/);
  assert.match(home, />—</);
  assert.match(progress, /unknown · awaiting enough signal/);
  assert.match(progress, /unknown · confidence pending/);
  assert.match(progress, />—</);
  assert.doesNotMatch(home, /--progress: 77%/);
});

test("Home shows one readiness number while Progress retains confidence detail", () => {
  const snapshot = snapshotWithListening(
    { value: 42, known: true, confidence: 60 },
    { value: 61, known: true, confidence: 0.35 },
  );

  const home = render(createElement(Kr40Home, { snapshot, status: "ready" }));
  const progress = render(createElement(Kr40Progress, { snapshot, status: "ready" }));

  assert.match(home, /61%/);
  assert.doesNotMatch(home, /35% confidence/);
  assert.match(progress, /61%/);
  assert.match(progress, /35% confidence/);
});
