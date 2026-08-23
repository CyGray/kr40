import { addMissionDays } from "../domain/mission";
import { MISSION_START_DATE } from "../domain/constants";
import {
  CurriculumActivityType,
  FourStrand,
  LearningItemType,
  ScenarioCategory,
  type CurriculumActivity,
  type CurriculumPlan,
  type LearningItem,
  type Scenario,
  type StrandKey,
} from "../domain/types";

/** Stable version for the first personal KR40 bootstrap. */
export const KR40_DAY1_SEED_VERSION = "day1-v1";

/** Stable source timestamp; repeat bootstrap calls do not create write churn. */
export const KR40_DAY1_SEED_TIMESTAMP = "2026-08-22T00:00:00.000Z";

export interface BossBattleSeed {
  id: string;
  assessmentId: string;
  type: "baseline" | "milestone";
  missionDay: number;
  title: string;
  description: string;
  objective: string;
  scenarioId: string;
  rubric: readonly string[];
  prompt: string;
  status: "available";
}

export interface ConferenceContextSeed {
  id: string;
  title: string;
  learner: {
    name: "Me";
    origin: string;
    university: string;
    field: string;
    koreanStudy: string;
  };
  referral: {
    referrer: string;
    purpose: string;
  };
  research: {
    project: "LS-Face";
    knownContext: readonly string[];
    naturalTechnicalTerms: readonly string[];
    editableDetails: readonly string[];
  };
  professorInteraction: readonly string[];
  repairPhrases: readonly string[];
  scenarioIds: readonly string[];
}

export interface CurriculumPhaseTemplate {
  id: string;
  startDay: number;
  endDay: number;
  focus: readonly string[];
  activities: Readonly<Record<StrandKey, { title: string; reason: string }>>;
}

const PHASE_ACTIVITIES = {
  foundation: {
    input: {
      title: "Listen to a short Korean introduction twice",
      reason: "Hear the gist first, then notice reusable polite chunks.",
    },
    study: {
      title: "Retrieve five introduction and repair chunks",
      reason: "Productive chunks transfer directly into the first exchange.",
    },
    output: {
      title: "Record an unprepared Korean self-introduction",
      reason: "Unprepared speech creates useful baseline evidence.",
    },
    fluency: {
      title: "Repeat the introduction three times",
      reason: "Familiar language should become faster and easier.",
    },
  },
  conversation: {
    input: {
      title: "Listen to a familiar daily-life dialogue",
      reason: "Comprehensible input strengthens recognition in context.",
    },
    study: {
      title: "Retrieve chunks for questions and follow-up answers",
      reason: "Question turns keep everyday conversations moving.",
    },
    output: {
      title: "Hold a short unscripted everyday exchange",
      reason: "Output exposes retrieval gaps that recognition hides.",
    },
    fluency: {
      title: "Retell one familiar topic with less preparation",
      reason: "Repeated retrieval builds automaticity without adding noise.",
    },
  },
  conference: {
    input: {
      title: "Listen to a slow university or research dialogue",
      reason: "Shift input toward the people and topics that matter at IW-FCV.",
    },
    study: {
      title: "Retrieve verified academic and conference language",
      reason: "Use Korean framing around technical terms when useful.",
    },
    output: {
      title: "Explain your university or research in simple Korean",
      reason: "Practice understandable meaning, not a memorized manuscript.",
    },
    fluency: {
      title: "Repeat one research explanation with faster retrieval",
      reason: "Known language must become available under conversation pressure.",
    },
  },
  professor: {
    input: {
      title: "Listen for polite professor-conversation patterns",
      reason: "Notice respectful questions, responses, and graceful exits.",
    },
    study: {
      title: "Retrieve polite research-interest and follow-up chunks",
      reason: "Useful politeness supports real academic interaction.",
    },
    output: {
      title: "Role-play a polite professor conversation",
      reason: "Practice initiative, questions, and repair in one exchange.",
    },
    fluency: {
      title: "Repeat a professor introduction without notes",
      reason: "Automatic familiar language leaves attention for listening.",
    },
  },
  simulator: {
    input: {
      title: "Listen to a mostly-Korean conference simulation",
      reason: "Train comprehension near the final mission conditions.",
    },
    study: {
      title: "Review only weak, high-value conference language",
      reason: "Final days favor reuse and repair over broad new lessons.",
    },
    output: {
      title: "Run a mostly-Korean conference scenario",
      reason: "Sustain interaction, ask questions, and recover when needed.",
    },
    fluency: {
      title: "Repeat the same simulation with less preparation",
      reason: "Fluency comes from useful reuse under time pressure.",
    },
  },
} as const satisfies Record<string, Readonly<Record<StrandKey, { title: string; reason: string }>>>;

/** Small phase map keeps future Days 2–40 reusable without giant lesson blobs. */
export const CURRICULUM_PHASE_TEMPLATES: readonly CurriculumPhaseTemplate[] = [
  {
    id: "foundation",
    startDay: 1,
    endDay: 10,
    focus: ["polite introductions", "basic questions", "repair language"],
    activities: PHASE_ACTIVITIES.foundation,
  },
  {
    id: "conversation",
    startDay: 11,
    endDay: 20,
    focus: ["follow-up questions", "daily narration", "spontaneous output"],
    activities: PHASE_ACTIVITIES.conversation,
  },
  {
    id: "conference",
    startDay: 21,
    endDay: 30,
    focus: ["university Korean", "verified research context", "conference interaction"],
    activities: PHASE_ACTIVITIES.conference,
  },
  {
    id: "professor",
    startDay: 31,
    endDay: 35,
    focus: ["polite professor interaction", "research interest", "graceful exits"],
    activities: PHASE_ACTIVITIES.professor,
  },
  {
    id: "simulator",
    startDay: 36,
    endDay: 40,
    focus: ["conference simulation", "repair", "fluency and reuse"],
    activities: PHASE_ACTIVITIES.simulator,
  },
] as const;

function phaseForDay(day: number): CurriculumPhaseTemplate {
  if (!Number.isInteger(day) || day < 1 || day > 40) {
    throw new RangeError("KR40 day must be an integer from 1 to 40");
  }
  return CURRICULUM_PHASE_TEMPLATES.find(
    (phase) => day >= phase.startDay && day <= phase.endDay,
  )!;
}

const STRANDS = [FourStrand.INPUT, FourStrand.STUDY, FourStrand.OUTPUT, FourStrand.FLUENCY] as const;

/** Generate a light Four-Strands shell for any mission day. */
export function curriculumTemplateForDay(day: number): CurriculumPlan {
  const phase = phaseForDay(day);
  const date = addMissionDays(MISSION_START_DATE, day - 1);
  const dayLabel = String(day).padStart(2, "0");
  const activities = STRANDS.map((strand): CurriculumActivity => {
    const activity = phase.activities[strand];
    return {
      id: `day-${dayLabel}-${strand}`,
      type: CurriculumActivityType[strand.toUpperCase() as "INPUT" | "STUDY" | "OUTPUT" | "FLUENCY"],
      strand,
      title: activity.title,
      targetMinutes: 40,
      minimumMinutes: 10,
      reason: activity.reason,
      priority: strand === FourStrand.OUTPUT ? 1 : 0,
    };
  });
  return {
    id: `day-${dayLabel}-${phase.id}`,
    date,
    missionDay: day,
    focus: [...phase.focus],
    activities,
  };
}

/** Canonical Day 1 inventory: small, productive, and immediately conversational. */
export const DAY1_LANGUAGE_ITEMS: readonly LearningItem[] = [
  {
    id: "day1-student",
    type: LearningItemType.LEXEME,
    korean: "학생",
    english: "student",
    tags: ["general", "university"],
    difficulty: 0.15,
    importance: 0.85,
    conferenceRelevance: 0.55,
  },
  {
    id: "day1-university",
    type: LearningItemType.LEXEME,
    korean: "대학교",
    english: "university",
    tags: ["university", "conference"],
    difficulty: 0.2,
    importance: 0.9,
    conferenceRelevance: 0.8,
  },
  {
    id: "day1-research",
    type: LearningItemType.LEXEME,
    korean: "연구",
    english: "research",
    tags: ["research", "conference", "iw-fcv"],
    difficulty: 0.25,
    importance: 0.95,
    conferenceRelevance: 1,
  },
  {
    id: "day1-study",
    type: LearningItemType.LEXEME,
    korean: "공부하다",
    english: "to study",
    tags: ["general", "university"],
    difficulty: 0.2,
    importance: 0.9,
    conferenceRelevance: 0.7,
  },
  {
    id: "day1-speak",
    type: LearningItemType.LEXEME,
    korean: "말하다",
    english: "to speak; to say",
    tags: ["general", "repair"],
    difficulty: 0.25,
    importance: 0.9,
    conferenceRelevance: 0.75,
  },
  {
    id: "day1-know",
    type: LearningItemType.LEXEME,
    korean: "알다",
    english: "to know",
    tags: ["general", "repair"],
    difficulty: 0.2,
    importance: 0.85,
    conferenceRelevance: 0.65,
  },
  {
    id: "day1-professor",
    type: LearningItemType.LEXEME,
    korean: "교수님",
    english: "professor (honorific)",
    tags: ["professor", "university", "conference"],
    difficulty: 0.2,
    importance: 0.95,
    conferenceRelevance: 1,
  },
  {
    id: "day1-paper",
    type: LearningItemType.LEXEME,
    korean: "논문",
    english: "academic paper",
    tags: ["research", "conference", "university"],
    difficulty: 0.25,
    importance: 0.9,
    conferenceRelevance: 0.95,
  },
  {
    id: "day1-conference",
    type: LearningItemType.LEXEME,
    korean: "학회",
    english: "conference; academic society",
    tags: ["conference", "university", "iw-fcv"],
    difficulty: 0.3,
    importance: 0.9,
    conferenceRelevance: 1,
  },
  {
    id: "day1-lab",
    type: LearningItemType.LEXEME,
    korean: "연구실",
    english: "research lab",
    tags: ["research", "university", "professor"],
    difficulty: 0.3,
    importance: 0.85,
    conferenceRelevance: 0.95,
  },
  {
    id: "day1-computer-vision",
    type: LearningItemType.LEXEME,
    korean: "컴퓨터 비전",
    english: "computer vision",
    tags: ["research", "computer-vision", "ls-face"],
    difficulty: 0.35,
    importance: 0.95,
    conferenceRelevance: 1,
  },
  {
    id: "day1-face-recognition",
    type: LearningItemType.LEXEME,
    korean: "얼굴 인식",
    english: "face recognition",
    tags: ["research", "computer-vision", "ls-face"],
    difficulty: 0.35,
    importance: 0.95,
    conferenceRelevance: 1,
  },
  {
    id: "day1-model",
    type: LearningItemType.LEXEME,
    korean: "모델",
    english: "model",
    tags: ["research", "computer-vision"],
    difficulty: 0.2,
    importance: 0.8,
    conferenceRelevance: 0.9,
  },
  {
    id: "day1-dataset",
    type: LearningItemType.LEXEME,
    korean: "데이터셋",
    english: "dataset",
    tags: ["research", "computer-vision", "ls-face"],
    difficulty: 0.35,
    importance: 0.85,
    conferenceRelevance: 0.95,
  },
  {
    id: "day1-experiment",
    type: LearningItemType.LEXEME,
    korean: "실험",
    english: "experiment",
    tags: ["research", "computer-vision", "ls-face"],
    difficulty: 0.25,
    importance: 0.9,
    conferenceRelevance: 0.95,
  },
  {
    id: "day1-result",
    type: LearningItemType.LEXEME,
    korean: "결과",
    english: "result",
    tags: ["research", "computer-vision", "ls-face"],
    difficulty: 0.2,
    importance: 0.9,
    conferenceRelevance: 0.95,
  },
  {
    id: "day1-method",
    type: LearningItemType.LEXEME,
    korean: "방법",
    english: "method; way",
    tags: ["research", "computer-vision", "ls-face"],
    difficulty: 0.2,
    importance: 0.85,
    conferenceRelevance: 0.95,
  },
  {
    id: "day1-performance",
    type: LearningItemType.LEXEME,
    korean: "성능",
    english: "performance",
    tags: ["research", "computer-vision", "ls-face"],
    difficulty: 0.3,
    importance: 0.9,
    conferenceRelevance: 1,
  },
  {
    id: "day1-opportunity",
    type: LearningItemType.LEXEME,
    korean: "기회",
    english: "opportunity",
    tags: ["professor", "research", "conference"],
    difficulty: 0.25,
    importance: 0.8,
    conferenceRelevance: 0.9,
  },
  {
    id: "day1-data",
    type: LearningItemType.LEXEME,
    korean: "데이터",
    english: "data",
    tags: ["research", "computer-vision", "ls-face"],
    difficulty: 0.2,
    importance: 0.85,
    conferenceRelevance: 0.9,
  },
  {
    id: "day1-accuracy",
    type: LearningItemType.LEXEME,
    korean: "정확도",
    english: "accuracy",
    tags: ["research", "computer-vision", "ls-face"],
    difficulty: 0.3,
    importance: 0.85,
    conferenceRelevance: 0.95,
  },
  {
    id: "day1-presentation",
    type: LearningItemType.LEXEME,
    korean: "발표",
    english: "presentation; talk",
    tags: ["research", "conference", "university"],
    difficulty: 0.25,
    importance: 0.8,
    conferenceRelevance: 0.95,
  },
  {
    id: "day1-interest",
    type: LearningItemType.LEXEME,
    korean: "관심",
    english: "interest",
    tags: ["research", "conference", "professor"],
    difficulty: 0.2,
    importance: 0.85,
    conferenceRelevance: 0.9,
  },
  {
    id: "day1-introduction",
    type: LearningItemType.CHUNK,
    korean: "저는 ___예요.",
    english: "I am ___.",
    tags: ["general", "small-talk", "university"],
    difficulty: 0.15,
    importance: 1,
    conferenceRelevance: 0.85,
  },
  {
    id: "day1-hello",
    type: LearningItemType.CHUNK,
    korean: "안녕하세요",
    english: "hello",
    tags: ["general", "small-talk", "professor", "conference"],
    difficulty: 0.1,
    importance: 1,
    conferenceRelevance: 0.95,
  },
  {
    id: "day1-origin",
    type: LearningItemType.CHUNK,
    korean: "필리핀에서 왔어요.",
    english: "I am from the Philippines.",
    tags: ["general", "small-talk", "self-introduction"],
    difficulty: 0.25,
    importance: 0.95,
    conferenceRelevance: 0.85,
  },
  {
    id: "day1-major",
    type: LearningItemType.CHUNK,
    korean: "컴퓨터공학을 공부하고 있어요.",
    english: "I am studying computer science.",
    tags: ["university", "research", "self-introduction", "conference"],
    difficulty: 0.4,
    importance: 1,
    conferenceRelevance: 1,
  },
  {
    id: "day1-university-introduction",
    type: LearningItemType.CHUNK,
    korean: "저는 ___에서 공부해요.",
    english: "I study at ___.",
    tags: ["university", "conference"],
    difficulty: 0.25,
    importance: 0.95,
    conferenceRelevance: 0.95,
  },
  {
    id: "day1-research-interest",
    type: LearningItemType.CHUNK,
    korean: "연구에 관심이 있어요.",
    english: "I am interested in research.",
    tags: ["research", "conference", "iw-fcv"],
    difficulty: 0.3,
    importance: 1,
    conferenceRelevance: 1,
  },
  {
    id: "day1-progressive",
    type: LearningItemType.CHUNK,
    korean: "한국어를 공부하고 있어요.",
    english: "I am studying Korean.",
    tags: ["general", "small-talk"],
    difficulty: 0.3,
    importance: 0.95,
    conferenceRelevance: 0.75,
  },
  {
    id: "day1-meet",
    type: LearningItemType.CHUNK,
    korean: "만나서 반가워요.",
    english: "Nice to meet you.",
    tags: ["small-talk", "professor", "conference"],
    difficulty: 0.2,
    importance: 0.95,
    conferenceRelevance: 0.9,
  },
  {
    id: "day1-meet-formal",
    type: LearningItemType.CHUNK,
    korean: "만나서 반갑습니다.",
    english: "Nice to meet you. (formal/polite)",
    tags: ["small-talk", "professor", "conference"],
    difficulty: 0.25,
    importance: 0.9,
    conferenceRelevance: 0.95,
  },
  {
    id: "day1-meaning-question",
    type: LearningItemType.CHUNK,
    korean: "무슨 뜻이에요?",
    english: "What does it mean?",
    tags: ["repair", "general", "conference"],
    difficulty: 0.3,
    importance: 0.95,
    conferenceRelevance: 0.95,
  },
  {
    id: "day1-meaning-question-formal",
    type: LearningItemType.CHUNK,
    korean: "무슨 뜻인가요?",
    english: "What does it mean? (polite question)",
    tags: ["repair", "professor", "conference"],
    difficulty: 0.35,
    importance: 0.9,
    conferenceRelevance: 1,
  },
  {
    id: "day1-repeat",
    type: LearningItemType.CHUNK,
    korean: "다시 말씀해 주세요.",
    english: "Please say that again.",
    tags: ["repair", "professor", "conference"],
    difficulty: 0.35,
    importance: 1,
    conferenceRelevance: 1,
  },
  {
    id: "day1-slowly",
    type: LearningItemType.CHUNK,
    korean: "조금만 천천히 말씀해 주세요.",
    english: "Please speak a little more slowly.",
    tags: ["repair", "professor", "conference"],
    difficulty: 0.4,
    importance: 1,
    conferenceRelevance: 1,
  },
  {
    id: "day1-uncertain",
    type: LearningItemType.CHUNK,
    korean: "잘 모르겠어요.",
    english: "I am not sure.",
    tags: ["repair", "general"],
    difficulty: 0.25,
    importance: 0.95,
    conferenceRelevance: 0.9,
  },
  {
    id: "day1-uncertain-formal",
    type: LearningItemType.CHUNK,
    korean: "잘 모르겠습니다.",
    english: "I'm not sure. (formal/polite)",
    tags: ["repair", "professor", "conference"],
    difficulty: 0.3,
    importance: 0.9,
    conferenceRelevance: 0.95,
  },
  {
    id: "day1-referral-thanks",
    type: LearningItemType.CHUNK,
    korean: "소개해 주셔서 감사합니다.",
    english: "Thank you for introducing me.",
    tags: ["professor", "small-talk", "conference", "iw-fcv"],
    difficulty: 0.35,
    importance: 0.95,
    conferenceRelevance: 1,
  },
  {
    id: "day1-research-question",
    type: LearningItemType.CHUNK,
    korean: "어떤 연구를 하세요?",
    english: "What research do you do?",
    tags: ["research", "professor", "conference"],
    difficulty: 0.3,
    importance: 0.95,
    conferenceRelevance: 1,
  },
  {
    id: "day1-research-more",
    type: LearningItemType.CHUNK,
    korean: "연구에 대해 더 듣고 싶어요.",
    english: "I would like to hear more about your research.",
    tags: ["research", "professor", "conference"],
    difficulty: 0.4,
    importance: 0.9,
    conferenceRelevance: 1,
  },
  {
    id: "day1-project-topic",
    type: LearningItemType.CHUNK,
    korean: "이 프로젝트는 얼굴 인식과 컴퓨터 비전에 관한 거예요.",
    english: "This project is about face recognition and computer vision.",
    tags: ["research", "computer-vision", "ls-face", "conference"],
    difficulty: 0.45,
    importance: 1,
    conferenceRelevance: 1,
  },
  {
    id: "day1-pipeline",
    type: LearningItemType.CHUNK,
    korean: "LBPH와 SFace를 캐스케이드 방식으로 함께 사용해요.",
    english: "We use LBPH and SFace together in a cascade.",
    tags: ["research", "computer-vision", "ls-face"],
    difficulty: 0.5,
    importance: 0.95,
    conferenceRelevance: 1,
  },
  {
    id: "day1-details-open",
    type: LearningItemType.CHUNK,
    korean: "데이터셋과 실험 결과는 아직 확인이 필요해요.",
    english: "The dataset and experiment results still need to be checked.",
    tags: ["research", "computer-vision", "ls-face", "repair"],
    difficulty: 0.45,
    importance: 0.9,
    conferenceRelevance: 1,
  },
  {
    id: "day1-method-question",
    type: LearningItemType.CHUNK,
    korean: "방법과 결과를 간단히 설명해 주세요.",
    english: "Please briefly explain the method and results.",
    tags: ["research", "professor", "conference", "repair"],
    difficulty: 0.45,
    importance: 0.95,
    conferenceRelevance: 1,
  },
  {
    id: "day1-contact-exchange",
    type: LearningItemType.CHUNK,
    korean: "연락처를 교환해도 될까요?",
    english: "May we exchange contact information?",
    tags: ["professor", "small-talk", "conference", "iw-fcv"],
    difficulty: 0.4,
    importance: 0.9,
    conferenceRelevance: 1,
  },
  {
    id: "day1-talk-again",
    type: LearningItemType.CHUNK,
    korean: "다음에 또 이야기하고 싶어요.",
    english: "I would like to talk again next time.",
    tags: ["professor", "small-talk", "conference", "iw-fcv"],
    difficulty: 0.4,
    importance: 0.85,
    conferenceRelevance: 0.95,
  },
  {
    id: "day1-graceful-exit",
    type: LearningItemType.CHUNK,
    korean: "먼저 가 보겠습니다. 이야기해서 반가웠어요.",
    english: "I should get going. It was nice talking with you.",
    tags: ["professor", "small-talk", "conference", "iw-fcv"],
    difficulty: 0.5,
    importance: 0.9,
    conferenceRelevance: 1,
  },
  {
    id: "day1-fast-speech",
    type: LearningItemType.CHUNK,
    korean: "너무 빨라서 잘 못 들었어요.",
    english: "It was too fast, so I didn't catch it.",
    tags: ["repair", "conference", "professor"],
    difficulty: 0.4,
    importance: 0.95,
    conferenceRelevance: 1,
  },
  {
    id: "day1-confirm-understanding",
    type: LearningItemType.CHUNK,
    korean: "제가 이해한 내용이 맞나요?",
    english: "Did I understand correctly?",
    tags: ["repair", "conference", "professor"],
    difficulty: 0.4,
    importance: 0.95,
    conferenceRelevance: 1,
  },
  {
    id: "day1-professor-thanks",
    type: LearningItemType.CHUNK,
    korean: "오늘 말씀 정말 감사합니다.",
    english: "Thank you very much for speaking with me today.",
    tags: ["professor", "conference", "small-talk"],
    difficulty: 0.35,
    importance: 0.9,
    conferenceRelevance: 0.95,
  },
  {
    id: "day1-understood-back",
    type: LearningItemType.CHUNK,
    korean: "이해한 내용을 다시 말씀드려 볼게요.",
    english: "Let me restate what I understood.",
    tags: ["repair", "professor", "conference"],
    difficulty: 0.45,
    importance: 0.9,
    conferenceRelevance: 1,
  },
  {
    id: "day1-copula",
    type: LearningItemType.GRAMMAR,
    korean: "이에요/예요",
    english: "polite copula: am/is/are",
    tags: ["grammar-core", "general"],
    difficulty: 0.2,
    importance: 1,
    conferenceRelevance: 0.85,
  },
  {
    id: "day1-existence",
    type: LearningItemType.GRAMMAR,
    korean: "있어요 / 없어요",
    english: "there is/are; have / do not have",
    tags: ["grammar-core", "general"],
    difficulty: 0.25,
    importance: 0.95,
    conferenceRelevance: 0.75,
  },
  {
    id: "day1-progressive-grammar",
    type: LearningItemType.GRAMMAR,
    korean: "-고 있어요",
    english: "polite progressive: be doing",
    tags: ["grammar-core", "general"],
    difficulty: 0.3,
    importance: 0.9,
    conferenceRelevance: 0.75,
  },
  {
    id: "day1-negation",
    type: LearningItemType.GRAMMAR,
    korean: "안 + 동사",
    english: "basic verb negation",
    tags: ["grammar-core", "repair"],
    difficulty: 0.25,
    importance: 0.9,
    conferenceRelevance: 0.7,
  },
  {
    id: "day1-connector",
    type: LearningItemType.GRAMMAR,
    korean: "그리고",
    english: "and; and then",
    tags: ["grammar-core", "general", "conversation"],
    difficulty: 0.15,
    importance: 0.9,
    conferenceRelevance: 0.75,
  },
  {
    id: "day1-contrast-connector",
    type: LearningItemType.GRAMMAR,
    korean: "그런데",
    english: "but; by the way",
    tags: ["grammar-core", "conversation", "repair"],
    difficulty: 0.2,
    importance: 0.9,
    conferenceRelevance: 0.8,
  },
] as const;

export const DAY1_SCENARIOS: readonly Scenario[] = [
  {
    id: "day1-self-introduction",
    category: ScenarioCategory.SMALL_TALK,
    title: "처음 만난 사람에게 자기소개하기",
    objective: "Give a short, polite introduction and ask one simple question back.",
    prompts: [
      "처음 뵙겠습니다. 자기소개를 해 주세요.",
      "어디에서 왔어요?",
      "무슨 공부를 해요?",
      "한국어를 왜 공부해요?",
    ],
    tags: ["day1", "self-introduction", "small-talk"],
    difficulty: 0.25,
    conferenceRelevance: 0.85,
    estimatedMinutes: 10,
    active: true,
  },
  {
    id: "day1-university",
    category: ScenarioCategory.UNIVERSITY,
    title: "대학교와 전공 이야기하기",
    objective: "Say where you study, what you study, and what interests you.",
    prompts: [
      "어느 대학교에서 공부해요?",
      "무슨 전공이에요?",
      "학교에서 무엇을 공부해요?",
      "어떤 연구에 관심이 있어요?",
    ],
    tags: ["day1", "university", "research"],
    difficulty: 0.3,
    conferenceRelevance: 0.95,
    estimatedMinutes: 10,
    active: true,
  },
  {
    id: "day1-research-introduction",
    category: ScenarioCategory.RESEARCH,
    title: "연구에 대해 간단히 말하기",
    objective: "Describe only verified parts of your own research in simple Korean; leave unknown details open.",
    prompts: [
      "어떤 연구를 해요?",
      "왜 이 연구에 관심이 있어요?",
      "연구를 간단히 설명해 주세요.",
      "잘 모르는 부분은 어떻게 말하면 좋을까요?",
    ],
    tags: ["day1", "research", "conference", "verified-context"],
    difficulty: 0.45,
    conferenceRelevance: 1,
    estimatedMinutes: 12,
    active: true,
    notes: "Do not add project facts that have not been verified by the learner.",
  },
  {
    id: "day1-repair",
    category: ScenarioCategory.REPAIR,
    title: "못 들은 말을 다시 묻기",
    objective: "Keep a conversation alive by asking for repetition, slower speech, or a different explanation.",
    prompts: [
      "다시 말씀해 주세요.",
      "조금만 천천히 말씀해 주세요.",
      "너무 빨라서 잘 못 들었어요.",
      "그 부분을 잘 이해하지 못했어요.",
      "다른 말로 설명해 주실 수 있어요?",
      "제가 이해한 내용이 맞나요?",
      "이해한 내용을 다시 말씀드려 볼게요.",
      "잘 모르겠습니다.",
    ],
    tags: ["day1", "repair", "conference"],
    difficulty: 0.4,
    conferenceRelevance: 1,
    estimatedMinutes: 10,
    active: true,
  },
  {
    id: "day1-campus-cafe",
    category: ScenarioCategory.EVERYDAY,
    title: "학교 카페에서 간단히 부탁하기",
    objective: "Order simply, make one polite request, and close the everyday exchange.",
    prompts: [
      "뭐 드실래요?",
      "이거 하나 주세요.",
      "포장해 주세요.",
      "감사합니다.",
    ],
    tags: ["day1", "everyday", "campus", "coffee"],
    difficulty: 0.25,
    conferenceRelevance: 0.65,
    estimatedMinutes: 10,
    active: true,
  },
  {
    id: "day1-hallway-coffee",
    category: ScenarioCategory.SMALL_TALK,
    title: "복도와 커피 시간에 네트워킹하기",
    objective: "Start hallway or coffee small talk, show interest, exchange contact details, and exit gracefully.",
    prompts: [
      "어디에서 오셨어요?",
      "어떤 연구를 하세요?",
      "연구에 대해 더 듣고 싶어요.",
      "연락처를 교환해도 될까요?",
      "먼저 가 보겠습니다. 이야기해서 반가웠어요.",
    ],
    tags: ["day1", "small-talk", "hallway", "coffee", "networking"],
    difficulty: 0.45,
    conferenceRelevance: 0.95,
    estimatedMinutes: 12,
    active: true,
  },
  {
    id: "day1-professor-referral",
    category: ScenarioCategory.PROFESSOR,
    title: "소개받은 교수님과 처음 이야기하기",
    objective: "Respond politely to a referral, introduce yourself, ask about the professor's work, and close well.",
    prompts: [
      "소개해 주셔서 감사합니다.",
      "저는 필리핀에서 왔어요.",
      "컴퓨터공학을 공부하고 있어요.",
      "어떤 연구를 하세요?",
      "그 연구에서 가장 중요한 점은 무엇인가요?",
      "오늘 말씀 정말 감사합니다.",
      "다음에 또 이야기하고 싶어요.",
    ],
    tags: ["day1", "professor", "referral", "introduction", "conference"],
    difficulty: 0.5,
    conferenceRelevance: 1,
    estimatedMinutes: 12,
    active: true,
  },
  {
    id: "day1-iw-fcv-simulation",
    category: ScenarioCategory.IW_FCV,
    title: "IW-FCV에서 짧은 학회 대화 시뮬레이션",
    objective: "Run a compact conference exchange: introduction, research interest, a question, repair, and a graceful exit.",
    prompts: [
      "무슨 연구를 하고 있어요?",
      "이 프로젝트는 얼굴 인식과 컴퓨터 비전에 관한 거예요.",
      "연구에 대해 더 듣고 싶어요.",
      "너무 빨라서 잘 못 들었어요. 조금만 천천히 말씀해 주세요.",
      "연락처를 교환해도 될까요?",
      "먼저 가 보겠습니다. 이야기해서 반가웠어요.",
    ],
    tags: ["day1", "iw-fcv", "conference", "simulation", "research"],
    difficulty: 0.6,
    conferenceRelevance: 1,
    estimatedMinutes: 15,
    active: true,
  },
] as const;

export const DAY1_BASELINE_BOSS_BATTLE: BossBattleSeed = {
  id: "day1-baseline",
  assessmentId: "day1-baseline",
  type: "baseline",
  missionDay: 1,
  title: "Day 1 baseline",
  description: "Record one unprepared self-introduction before targeted practice.",
  objective: "Measure current speaking comfort, Korean use, listening, hesitation, and repair ability.",
  scenarioId: "day1-self-introduction",
  rubric: [
    "comprehension",
    "responseQuality",
    "responseLatency",
    "grammar",
    "vocabulary",
    "koreanRatio",
    "repairAbility",
  ],
  prompt: "한국어로 짧게 자기소개를 해 주세요.",
  status: "available",
};

/** Canonical milestone assessments; scores stay empty until observed evidence exists. */
export const BOSS_BATTLES: readonly BossBattleSeed[] = [
  DAY1_BASELINE_BOSS_BATTLE,
  {
    id: "day7-self-introduction",
    assessmentId: "day7-self-introduction",
    type: "milestone",
    missionDay: 7,
    title: "Day 7: one-minute self-introduction",
    description: "Show a short self-introduction with origin, university, major, and current Korean study.",
    objective: "Speak clearly, ask one reciprocal question, and use repair when needed.",
    scenarioId: "day1-self-introduction",
    rubric: ["comprehension", "responseQuality", "responseLatency", "grammar", "vocabulary", "repairAbility"],
    prompt: "한국어로 1분 동안 자기소개를 해 주세요.",
    status: "available",
  },
  {
    id: "day14-guided-conversation",
    assessmentId: "day14-guided-conversation",
    type: "milestone",
    missionDay: 14,
    title: "Day 14: five-minute guided conversation",
    description: "Sustain a guided conversation about daily life, study, interests, and follow-up questions.",
    objective: "Maintain the exchange with understandable answers and useful follow-up questions.",
    scenarioId: "day1-university",
    rubric: ["comprehension", "responseQuality", "responseLatency", "grammar", "vocabulary", "initiative", "repairAbility"],
    prompt: "한국어로 5분 동안 안내에 따라 대화를 해 보세요.",
    status: "available",
  },
  {
    id: "day20-everyday-conversation",
    assessmentId: "day20-everyday-conversation",
    type: "milestone",
    missionDay: 20,
    title: "Day 20: everyday unscripted conversation",
    description: "Handle an unscripted everyday exchange with ordinary questions and a graceful close.",
    objective: "Keep meaning moving without relying on a memorized script.",
    scenarioId: "day1-hallway-coffee",
    rubric: ["comprehension", "responseQuality", "responseLatency", "naturalness", "initiative", "repairAbility"],
    prompt: "준비하지 않고 일상 대화를 해 보세요.",
    status: "available",
  },
  {
    id: "day25-academic-interests",
    assessmentId: "day25-academic-interests",
    type: "milestone",
    missionDay: 25,
    title: "Day 25: self and academic interests",
    description: "Introduce yourself and explain your academic interests with simple Korean framing.",
    objective: "Ask about another person's work without inventing details about your own project.",
    scenarioId: "day1-research-introduction",
    rubric: ["comprehension", "responseQuality", "grammar", "vocabulary", "naturalness", "initiative"],
    prompt: "자기소개와 학업 관심사를 간단히 말해 주세요.",
    status: "available",
  },
  {
    id: "day30-ls-face-explanation",
    assessmentId: "day30-ls-face-explanation",
    type: "milestone",
    missionDay: 30,
    title: "Day 30: LS-Face explanation and questions",
    description: "Give a short, verified LS-Face explanation and answer simple questions.",
    objective: "Use Korean conversational glue around natural English technical terms; leave learner-supplied details open.",
    scenarioId: "day1-iw-fcv-simulation",
    rubric: ["comprehension", "responseQuality", "grammar", "vocabulary", "naturalness", "repairAbility"],
    prompt: "LS-Face 프로젝트를 2분 동안 간단히 설명하고 질문에 답해 보세요.",
    status: "available",
  },
  {
    id: "day35-professor-conversation",
    assessmentId: "day35-professor-conversation",
    type: "milestone",
    missionDay: 35,
    title: "Day 35: professor conversation",
    description: "Hold a polite professor-style conversation about study, research, and future interests.",
    objective: "Show respect, initiative, listening, repair, and a graceful exit.",
    scenarioId: "day1-professor-referral",
    rubric: ["comprehension", "responseQuality", "responseLatency", "naturalness", "initiative", "repairAbility"],
    prompt: "교수님과 10분 동안 정중하게 대화해 보세요.",
    status: "available",
  },
  {
    id: "day38-conference-simulation",
    assessmentId: "day38-conference-simulation",
    type: "milestone",
    missionDay: 38,
    title: "Day 38: mostly-Korean conference simulation",
    description: "Run a mostly-Korean IW-FCV interaction with introduction, research questions, and repair.",
    objective: "Recover from fast speech or an unclear question and continue the interaction.",
    scenarioId: "day1-iw-fcv-simulation",
    rubric: ["comprehension", "responseQuality", "responseLatency", "naturalness", "koreanRatio", "repairAbility", "initiative"],
    prompt: "대부분 한국어로 학회 대화를 시뮬레이션해 보세요.",
    status: "available",
  },
  {
    id: "day40-final-iw-fcv",
    assessmentId: "day40-final-iw-fcv",
    type: "milestone",
    missionDay: 40,
    title: "Day 40: final IW-FCV simulation",
    description: "Complete the full mission simulation: referral, professor interaction, research talk, questions, repair, and networking close.",
    objective: "Communicate successfully with imperfect Korean and keep the conversation useful.",
    scenarioId: "day1-iw-fcv-simulation",
    rubric: ["comprehension", "responseQuality", "responseLatency", "grammar", "vocabulary", "naturalness", "koreanRatio", "repairAbility", "initiative"],
    prompt: "IW-FCV에서 만날 사람과 처음부터 끝까지 대화해 보세요.",
    status: "available",
  },
] as const;

export const CANONICAL_BOSS_BATTLES = BOSS_BATTLES;

/** Server-owned, editable reference context. It contains no learner-supplied results or scores. */
export const CONFERENCE_CONTEXT_SEED: ConferenceContextSeed = {
  id: "iw-fcv-2026",
  title: "IW-FCV 2026 conference context",
  learner: {
    name: "Me",
    origin: "the Philippines",
    university: "my university",
    field: "computer science",
    koreanStudy: "I am studying Korean.",
  },
  referral: {
    referrer: "Dr. Weon-Geun Oh",
    purpose: "Use this as a referral and introduction placeholder; edit only with learner-supplied details.",
  },
  research: {
    project: "LS-Face",
    knownContext: [
      "The project concerns face recognition and computer vision.",
      "The project uses LBPH and SFace in a cascade.",
    ],
    naturalTechnicalTerms: [
      "LBPH",
      "SFace",
      "computer vision",
      "face recognition",
      "dataset",
      "experiment",
      "results",
      "method",
      "performance",
    ],
    editableDetails: ["dataset", "experiment", "results", "method", "performance", "contribution"],
  },
  professorInteraction: [
    "Introduce yourself after a referral.",
    "Ask what the professor works on.",
    "Express interest without inventing project details.",
    "Exchange contact information and end politely.",
  ],
  repairPhrases: [
    "다시 말씀해 주세요.",
    "조금만 천천히 말씀해 주세요.",
    "무슨 뜻이에요?",
    "무슨 뜻인가요?",
    "제가 이해한 내용이 맞나요?",
    "이해한 내용을 다시 말씀드려 볼게요.",
    "잘 모르겠습니다.",
  ],
  scenarioIds: [
    "day1-professor-referral",
    "day1-hallway-coffee",
    "day1-iw-fcv-simulation",
    "day1-research-introduction",
    "day1-repair",
  ],
};

export const CONFERENCE_REFERENCE_CONTEXT = CONFERENCE_CONTEXT_SEED;

const day1Template = curriculumTemplateForDay(1);

/** Canonical Day 1 plan; later days reuse phase templates rather than copied lessons. */
export const DAY1_CURRICULUM: CurriculumPlan = {
  ...day1Template,
  focus: ["polite self-introduction", "university and research", "repair language"],
  activities: [
    {
      ...day1Template.activities[0],
      id: "day1-input",
      title: "Listen to a short Korean self-introduction twice",
      reason: "First pass for gist; second pass for useful chunks.",
      itemIds: [
        "day1-hello",
        "day1-introduction",
        "day1-origin",
        "day1-major",
        "day1-meet",
        "day1-meet-formal",
      ],
    },
    {
      ...day1Template.activities[1],
      id: "day1-study",
      title: "Retrieve core self-introduction and repair items",
      reason: "Chunks transfer directly into professor conversation.",
      itemIds: [
        "day1-copula",
        "day1-progressive-grammar",
        "day1-meaning-question",
        "day1-meaning-question-formal",
        "day1-repeat",
        "day1-slowly",
        "day1-uncertain",
        "day1-uncertain-formal",
        "day1-connector",
        "day1-accuracy",
        "day1-presentation",
        "day1-professor-thanks",
        "day1-understood-back",
      ],
    },
    {
      ...day1Template.activities[2],
      id: "day1-output",
      title: "Record a baseline Korean self-introduction",
      reason: "Unprepared speech creates the first useful evidence.",
      scenarioIds: ["day1-self-introduction", "day1-university"],
    },
    {
      ...day1Template.activities[3],
      id: "day1-fluency",
      title: "Repeat the introduction three times without adding content",
      reason: "Familiar language should become faster and easier.",
      scenarioIds: ["day1-self-introduction", "day1-repair"],
    },
  ],
};

/** Build compact, deterministic plan docs for every mission day. */
export function buildCurriculumPlans(): readonly CurriculumPlan[] {
  return [
    DAY1_CURRICULUM,
    ...Array.from({ length: 39 }, (_, index) => curriculumTemplateForDay(index + 2)),
  ];
}

export const CURRICULUM_PLANS = buildCurriculumPlans();
export const DAY1_TO_DAY40_CURRICULUM = CURRICULUM_PLANS;
export const KR40_CURRICULUM_PLANS = CURRICULUM_PLANS;

export const DAY1_SEED = {
  version: KR40_DAY1_SEED_VERSION,
  timestamp: KR40_DAY1_SEED_TIMESTAMP,
  languageItems: DAY1_LANGUAGE_ITEMS,
  curriculum: DAY1_CURRICULUM,
  curriculumPlans: CURRICULUM_PLANS,
  scenarios: DAY1_SCENARIOS,
  baselineBossBattle: DAY1_BASELINE_BOSS_BATTLE,
} as const;
