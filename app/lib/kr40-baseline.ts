import {
  MISSION_DAYS,
  STRAND_MINIMUM_MINUTES,
  STRAND_TARGET_MINUTES,
} from "@/src/domain/constants";
import { daysRemainingAt, missionDayAt } from "@/src/domain/mission";
import {
  AssessmentType,
  FourStrand,
  Skill,
  type LearningSnapshot,
  type SkillScores,
  type StrandKey as DomainStrandKey,
  type StrandMinutes,
} from "@/src/domain/types";

export type StrandKey = DomainStrandKey;

export type ViewKey = "home" | "today" | "learn" | "speak" | "progress" | "conference";

export type ExecutionMode = "full" | "minimum";

export interface StrandProgress {
  key: StrandKey;
  label: string;
  minutes: number;
  targetMinutes: number;
  minimumMinutes: number;
  note: string;
}

export interface NextBestAction {
  title: string;
  detail: string;
  reason: string;
  minutes: number;
  strand: string;
}

export interface WeakArea {
  label: string;
  score: number;
  evidence: string;
}

export interface SkillProgress {
  label: string;
  value: number;
  /** A score can be zero while still being unknown; keep that distinction visible. */
  known?: boolean;
  confidence?: number;
  note: string;
}

export interface BossBattle {
  day: number;
  type?: (typeof AssessmentType)[keyof typeof AssessmentType];
  title: string;
  description: string;
  daysAway: number;
}

export interface PlanActivityView {
  id?: string;
  strand?: StrandKey;
  title: string;
  reason?: string;
  explanation?: string;
  targetMinutes?: number;
  minimumMinutes?: number;
  priority?: number;
  status?: string;
  signals?: string[];
  itemIds?: string[];
  scenarioIds?: string[];
}

export interface Kr40Snapshot {
  domain: LearningSnapshot;
  hasEvidence: boolean;
  day: number;
  totalDays: number;
  daysRemaining: number;
  missionDate?: string;
  readiness: number;
  readinessKnown: boolean;
  readinessConfidence?: number;
  readinessNote: string;
  sourceLabel: string;
  strands: StrandProgress[];
  planActivities?: Partial<Record<StrandKey, PlanActivityView>>;
  nextAction: NextBestAction;
  weakestAreas: WeakArea[];
  momentum: {
    label: string;
    consistencyDays: number;
    learningMinutes: number;
    targetMinutes: number;
    note: string;
  };
  nextBossBattle: BossBattle;
  skills: SkillProgress[];
  productiveCounts: {
    recognized: number;
    recallable: number;
    productive: number;
    automatic: number;
  };
}

/** Canonical KR40 boss-battle checkpoints from the study plan. */
export const CANONICAL_MILESTONES = [
  { day: 1, type: AssessmentType.BASELINE, title: "Baseline" },
  { day: 7, type: AssessmentType.SELF_INTRODUCTION, title: "One-minute self-introduction" },
  { day: 14, type: AssessmentType.GUIDED_CONVERSATION, title: "Five-minute guided conversation" },
  { day: 20, type: AssessmentType.EVERYDAY_CONVERSATION, title: "Everyday unscripted conversation" },
  { day: 25, type: AssessmentType.ACADEMIC_INTERESTS, title: "Self + academic interests" },
  { day: 30, type: AssessmentType.LS_FACE_EXPLANATION, title: "LS-Face explanation + Q&A" },
  { day: 35, type: AssessmentType.PROFESSOR_CONVERSATION, title: "Professor conversation" },
  { day: 38, type: AssessmentType.CONFERENCE_SIMULATION, title: "Conference simulation" },
  { day: 40, type: AssessmentType.FINAL_SIMULATION, title: "Final IW-FCV simulation" },
] as const;

export function canonicalBossBattleForDay(day: number): BossBattle {
  const normalizedDay = Math.max(1, Math.min(MISSION_DAYS, Math.round(day)));
  const milestone = CANONICAL_MILESTONES.find((item) => item.day >= normalizedDay)
    ?? CANONICAL_MILESTONES[CANONICAL_MILESTONES.length - 1];
  return {
    day: milestone.day,
    type: milestone.type,
    title: milestone.title,
    description: "Measure usable communication, not perfection: comprehension, response, repair, and initiative.",
    daysAway: Math.max(0, milestone.day - normalizedDay),
  };
}

export interface NavigationItem {
  key: ViewKey;
  label: string;
  href: string;
  icon: "home" | "calendar" | "book" | "mic" | "trend" | "flag";
  responsibility: string;
}

export const NAVIGATION_ITEMS: NavigationItem[] = [
  {
    key: "home",
    label: "Home",
    href: "/",
    icon: "home",
    responsibility: "Mission cockpit",
  },
  {
    key: "today",
    label: "Today",
    href: "/today",
    icon: "calendar",
    responsibility: "Executable learning queue",
  },
  {
    key: "learn",
    label: "Learn",
    href: "/learn",
    icon: "book",
    responsibility: "Knowledge inventory and review",
  },
  {
    key: "speak",
    label: "Speak",
    href: "/speak",
    icon: "mic",
    responsibility: "Conversation scenarios",
  },
  {
    key: "progress",
    label: "Progress",
    href: "/progress",
    icon: "trend",
    responsibility: "Evidence-based skill profile",
  },
  {
    key: "conference",
    label: "Conference",
    href: "/conference",
    icon: "flag",
    responsibility: "IW-FCV reference pack",
  },
];

export function getMissionDay(date = new Date()): number {
  const missionDay = missionDayAt(date);
  return Math.max(1, missionDay);
}

export function getBaselineSnapshot(date = new Date()): Kr40Snapshot {
  const totalDays = MISSION_DAYS;
  const day = getMissionDay(date);
  const today: StrandMinutes = {
    input: 0,
    study: 0,
    output: 0,
    fluency: 0,
  };
  const skills: SkillScores = {
    listening: 0,
    speaking: 0,
    productiveVocabulary: 0,
    grammarChunks: 0,
    automaticity: 0,
    pronunciation: 0,
    conference: 0,
  };
  const domain: LearningSnapshot = {
    missionDay: day,
    daysRemaining: daysRemainingAt(date),
    readiness: 0,
    skills,
    weakest: [Skill.SPEAKING, Skill.LISTENING, Skill.CONFERENCE],
    dueItems: 0,
    recentProblems: [],
    recentWins: [],
    today,
    nextBestAction: {
      id: "baseline-self-introduction",
      type: "output",
      strand: FourStrand.OUTPUT,
      title: "Record a baseline self-introduction",
      targetMinutes: 10,
      minimumMinutes: 10,
      reason: "Real speech gives KR40 its first useful evidence.",
      priority: 1,
      status: "not_started",
    },
  };

  return {
    domain,
    hasEvidence: false,
    day,
    totalDays,
    daysRemaining: domain.daysRemaining,
    missionDate: date.toLocaleDateString("en-CA", { timeZone: "Asia/Manila" }),
    readiness: domain.readiness,
    readinessKnown: false,
    readinessNote: "Run the baseline to establish an evidence-backed starting point.",
    sourceLabel: "No evidence recorded",
    strands: [
      {
        key: "input",
        label: "Input",
        minutes: domain.today.input,
        targetMinutes: STRAND_TARGET_MINUTES[FourStrand.INPUT],
        minimumMinutes: STRAND_MINIMUM_MINUTES[FourStrand.INPUT],
        note: "Listen for gist, check meaning, listen again.",
      },
      {
        key: "study",
        label: "Study",
        minutes: domain.today.study,
        targetMinutes: STRAND_TARGET_MINUTES[FourStrand.STUDY],
        minimumMinutes: STRAND_MINIMUM_MINUTES[FourStrand.STUDY],
        note: "Learn useful chunks and one generative structure.",
      },
      {
        key: "output",
        label: "Output",
        minutes: domain.today.output,
        targetMinutes: STRAND_TARGET_MINUTES[FourStrand.OUTPUT],
        minimumMinutes: STRAND_MINIMUM_MINUTES[FourStrand.OUTPUT],
        note: "Attempt the baseline before studying for it.",
      },
      {
        key: "fluency",
        label: "Fluency",
        minutes: domain.today.fluency,
        targetMinutes: STRAND_TARGET_MINUTES[FourStrand.FLUENCY],
        minimumMinutes: STRAND_MINIMUM_MINUTES[FourStrand.FLUENCY],
        note: "Repeat familiar language with less preparation.",
      },
    ],
    nextAction: {
      title: domain.nextBestAction?.title ?? "Record a baseline self-introduction",
      detail: "Speak for 60 seconds without studying first. Note pauses, English escapes, and repair attempts.",
      reason: domain.nextBestAction?.reason ?? "Evidence must exist before KR40 can adapt.",
      minutes: 10,
      strand: "Output",
    },
    weakestAreas: [
      {
        label: "Speaking",
        score: 0,
        evidence: "Baseline needed · self-introduction",
      },
      {
        label: "Listening",
        score: 0,
        evidence: "Baseline needed · familiar dialogue",
      },
      {
        label: "Conference Korean",
        score: 0,
        evidence: "Baseline needed · professor scenario",
      },
    ],
    momentum: {
      label: "Ready to launch",
      consistencyDays: 0,
      learningMinutes: 0,
      targetMinutes: 1120,
      note: "A minimum day is 40 minutes: 10 per strand. Missed days do not erase evidence.",
    },
    nextBossBattle: canonicalBossBattleForDay(day),
    skills: [
      { label: "Listening", value: skills.listening, known: false, note: "awaiting evidence" },
      { label: "Speaking", value: skills.speaking, known: false, note: "awaiting evidence" },
      { label: "Productive vocabulary", value: skills.productiveVocabulary, known: false, note: "awaiting evidence" },
      { label: "Grammar & chunks", value: skills.grammarChunks, known: false, note: "awaiting evidence" },
      { label: "Automaticity", value: skills.automaticity, known: false, note: "awaiting evidence" },
      { label: "Pronunciation", value: skills.pronunciation, known: false, note: "awaiting evidence" },
      { label: "Conference Korean", value: skills.conference, known: false, note: "awaiting evidence" },
    ],
    productiveCounts: {
      recognized: 0,
      recallable: 0,
      productive: 0,
      automatic: 0,
    },
  };
}
