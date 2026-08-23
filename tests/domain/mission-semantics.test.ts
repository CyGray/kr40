import test from "node:test";
import assert from "node:assert/strict";
import {
  addMissionDays,
  daysRemainingAt,
  missionDayAt,
  missionDayModelAt,
} from "../../src/domain/mission";

test("planned mission day stays calendar-based at mission boundaries", () => {
  assert.equal(missionDayAt("2026-08-22"), 1);
  assert.equal(missionDayAt("2026-08-23"), 2);
  assert.equal(missionDayAt("2026-09-30"), 40);

  assert.equal(missionDayModelAt({ asOf: "2026-08-22" }).plannedCalendarDay, 1);
  assert.equal(missionDayModelAt({ asOf: "2026-08-23" }).plannedCalendarDay, 2);
  assert.equal(missionDayModelAt({ asOf: "2026-09-30" }).plannedCalendarDay, 40);
});

test("a first study activity on Aug 23 is actual Day 1, not planned Day 2", () => {
  const model = missionDayModelAt({
    asOf: "2026-08-23",
    activityDates: ["2026-08-23"],
  });

  assert.equal(model.plannedCalendarDay, 2);
  assert.equal(model.actualStudyDay, 1);
  assert.equal(model.currentStudyDate, "2026-08-23");
  assert.equal(model.lastStudyDate, "2026-08-23");
  assert.equal(model.isDayZero, false);
});

test("baseline is Day 0 and does not count as study", () => {
  const model = missionDayModelAt({
    asOf: "2026-08-22",
    activityDates: [{ date: "2026-08-22", kind: "baseline" }],
  });

  assert.equal(model.isDayZero, true);
  assert.equal(model.baselineStatus, "recorded");
  assert.equal(model.baselineDate, "2026-08-22");
  assert.equal(model.actualStudyDay, 0);
  assert.equal(model.currentStudyDate, null);
  assert.equal(model.lastStudyDate, null);
});

test("baseline and study on one date keep baseline separate while starting actual Day 1", () => {
  const model = missionDayModelAt({
    asOf: "2026-08-22",
    activityDates: [
      { date: "2026-08-22", kind: "baseline" },
      { date: "2026-08-22", kind: "study" },
    ],
  });

  assert.equal(model.baselineStatus, "recorded");
  assert.equal(model.actualStudyDay, 1);
  assert.equal(model.currentStudyDate, "2026-08-22");
  assert.deepEqual(model.studyDates, ["2026-08-22"]);
});

test("only unique active dates advance actual study day across skips and resumes", () => {
  const model = missionDayModelAt({
    asOf: "2026-08-26",
    activityDates: ["2026-08-25", "2026-08-23", "2026-08-25"],
  });

  assert.equal(model.plannedCalendarDay, 5);
  assert.equal(model.actualStudyDay, 2);
  assert.deepEqual(model.studyDates, ["2026-08-23", "2026-08-25"]);
  assert.equal(model.currentStudyDate, null);
  assert.equal(model.lastStudyDate, "2026-08-25");
  assert.equal(model.hasBacklog, false);
  assert.equal(model.backlogDays, 0);
  assert.equal(model.catchUpDays, 0);
  assert.equal(model.catchUpRequired, false);
});

test("calendar days remaining follows the planned calendar, not actual study days", () => {
  assert.equal(daysRemainingAt("2026-08-22"), 39);
  assert.equal(daysRemainingAt("2026-08-23"), 38);
  assert.equal(daysRemainingAt("2026-09-30"), 0);

  assert.equal(missionDayModelAt({ asOf: "2026-08-23" }).calendarDaysRemaining, 38);
  assert.equal(missionDayModelAt({ asOf: "2026-09-30" }).calendarDaysRemaining, 0);
});

test("actual study day is capped and invalid date inputs are rejected", () => {
  const dates = Array.from({ length: 41 }, (_, index) => addMissionDays("2026-08-22", index));
  assert.equal(
    missionDayModelAt({ asOf: "2026-09-30", studyDates: dates }).actualStudyDay,
    40,
  );

  assert.throws(() => missionDayModelAt({ asOf: "not-a-date" }), RangeError);
  assert.throws(
    () => missionDayModelAt({ asOf: "2026-08-22", activityDates: ["2026-02-30"] }),
    RangeError,
  );
  assert.throws(
    () => missionDayModelAt({
      asOf: "2026-08-22",
      activityDates: [{ date: "2026-08-22", kind: "invalid" as "study" }],
    }),
    RangeError,
  );
});

test("pre-mission practice stays durable history without consuming a KR40 milestone", () => {
  const model = missionDayModelAt({
    asOf: "2026-08-23",
    studyDates: ["2026-08-21", "2026-08-23"],
  });
  assert.equal(model.actualStudyDay, 1);
  assert.deepEqual(model.studyDates, ["2026-08-23"]);
});
