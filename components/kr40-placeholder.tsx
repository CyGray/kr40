import Link from "next/link";
import type { ReactNode } from "react";

import type { ViewKey } from "@/app/lib/kr40-baseline";
import { Icon, type IconName } from "@/components/kr40-icons";

interface PlaceholderCopy {
  label: string;
  title: string;
  description: string;
  icon: IconName;
  modules: Array<{ title: string; detail: ReactNode; icon: IconName }>;
}

const COPY: Record<Exclude<ViewKey, "home">, PlaceholderCopy> = {
  today: {
    label: "Executable learning queue",
    title: "Today turns intention into four small starts.",
    description: "Canonical responsibility: queue Input, Study, Output, Fluency, and due reviews with target, minimum, reason, priority, and status.",
    icon: "calendar",
    modules: [
      { title: "Input", detail: "A comprehensible listening loop, 40-minute target / 10-minute floor.", icon: "book" },
      { title: "Output", detail: "A speaking task that keeps productive ability ahead of passive collecting.", icon: "mic" },
      { title: "Due reviews", detail: "Items scheduled by evidence and productive retrieval need.", icon: "clipboard" },
    ],
  },
  learn: {
    label: "Knowledge inventory and review",
    title: "Learn keeps recognition honest.",
    description: "Canonical responsibility: inspect Words, Chunks, and Grammar across unseen, recognizable, recallable, productive, automatic, and due states.",
    icon: "book",
    modules: [
      { title: "Chunks first", detail: <>Reusable Korean such as <span lang="ko">~에 관심이 있어요</span> stays tied to a situation.</>, icon: "book" },
      { title: "Productive gap", detail: "Receptive knowledge and what Kyle can actually say remain separate.", icon: "target" },
      { title: "Review queue", detail: "Failures return soon; success earns more space without leaving the mission.", icon: "pulse" },
    ],
  },
  speak: {
    label: "Conversation scenarios",
    title: "Speak is the rehearsal room.",
    description: "Canonical responsibility: launch focused scenarios for everyday talk, university, research, professors, IW-FCV, and repair.",
    icon: "mic",
    modules: [
      { title: "Professor mode", detail: "Introduce yourself after a referral, ask about research, and end gracefully.", icon: "users" },
      { title: "Research mode", detail: "Explain LS-Face simply, with Korean framing around English technical terms.", icon: "compass" },
      { title: "Repair / emergency", detail: "Practice asking for repetition, slower speech, clarification, and rephrasing.", icon: "pulse" },
    ],
  },
  progress: {
    label: "Evidence-based skill profile",
    title: "Progress shows capability, not a single level.",
    description: "Canonical responsibility: expose listening, speaking, productive vocabulary, grammar and chunks, automaticity, pronunciation, and conference Korean.",
    icon: "trend",
    modules: [
      { title: "Skill profile", detail: "Seven mission signals stay separate so one strong area cannot hide another.", icon: "trend" },
      { title: "Conversation evidence", detail: "Speaking duration, Korean ratio, English escapes, latency, repair, and initiative.", icon: "mic" },
      { title: "Boss battles", detail: "Milestones from baseline to full IW-FCV simulation, measured against usable communication.", icon: "flag" },
    ],
  },
  conference: {
    label: "IW-FCV reference pack",
    title: "Conference keeps September 30 concrete.",
    description: "Canonical responsibility: hold self-introduction, university and research explanations, likely professor questions, questions to ask, and repair phrases.",
    icon: "flag",
    modules: [
      { title: "Self-introduction", detail: "A polite, reusable introduction that opens a real conversation.", icon: "users" },
      { title: "LS-Face briefing", detail: "Simple project explanation, methods, results, and future work.", icon: "compass" },
      { title: "People + topics", detail: "Dr. Oh, Korean professors, academic vocabulary, and future opportunities.", icon: "calendar" },
    ],
  },
};

export function Kr40Placeholder({ view }: { view: Exclude<ViewKey, "home"> }) {
  const copy = COPY[view];

  return (
    <div className="placeholder-page" aria-labelledby={`${view}-heading`}>
      <section className="placeholder-hero">
        <span className="placeholder-icon" aria-hidden="true"><Icon name={copy.icon} size={22} /></span>
        <p className="eyebrow">{copy.label} · v0.1 shell</p>
        <h1 id={`${view}-heading`} className="display-heading">{copy.title}</h1>
        <p className="placeholder-lede">{copy.description}</p>
        <Link className="primary-action" href="/">
          Return Home <Icon name="chevron-right" size={16} />
        </Link>
      </section>

      <section className="placeholder-grid" aria-label={`${copy.label} responsibilities`}>
        {copy.modules.map((module) => (
          <article className="panel placeholder-card" key={module.title}>
            <span className="placeholder-card-icon" aria-hidden="true"><Icon name={module.icon} size={18} /></span>
            <h2>{module.title}</h2>
            <p>{module.detail}</p>
            <span className="placeholder-status">Canonical responsibility</span>
          </article>
        ))}
      </section>

      <section className="panel placeholder-note" aria-label="Placeholder status">
        <div>
          <p className="section-label">Not a dead end</p>
          <h2 className="panel-title">This screen has a job before it has data.</h2>
        </div>
        <p>Static v0.1 shell defines responsibility and navigation. Firestore-backed state, queues, and scenarios plug into this boundary next.</p>
      </section>
    </div>
  );
}
