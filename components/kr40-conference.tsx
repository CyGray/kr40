"use client";

import { useState } from "react";

import type { Kr40Snapshot } from "@/app/lib/kr40-baseline";
import {
  type ConferenceDraft,
  type Kr40Controller,
  type Kr40DataStatus,
  type Kr40ViewData,
} from "@/app/lib/kr40-view-model";
import { Icon } from "@/components/kr40-icons";
import { Kr40StatusBanner } from "@/components/kr40-status";
import { EvidenceType } from "@/src/domain/types";

type GuideSection = "me" | "research" | "professor" | "repair";

const SECTIONS: Array<{ key: GuideSection; label: string; detail: string; count: number; icon: "users" | "compass" | "flag" | "pulse" }> = [
  { key: "me", label: "Me", detail: "Editable introduction anchors", count: 4, icon: "users" },
  { key: "research", label: "Research", detail: "Verified briefing skeleton", count: 4, icon: "compass" },
  { key: "professor", label: "Professor", detail: "Polite interaction moves", count: 4, icon: "flag" },
  { key: "repair", label: "Repair", detail: "Keep the conversation alive", count: 8, icon: "pulse" },
];

const REPAIR_PHRASES = [
  { korean: "다시 말씀해 주세요.", english: "Please say that again." },
  { korean: "조금만 천천히 말씀해 주세요.", english: "Please speak a little more slowly." },
  { korean: "그 부분을 잘 못 들었어요.", english: "I did not catch that part." },
  { korean: "다르게 설명해 주실 수 있어요?", english: "Could you explain it another way?" },
  { korean: "무슨 뜻인가요?", english: "What does it mean? (polite question)" },
  { korean: "잘 모르겠습니다.", english: "I'm not sure. (formal/polite)" },
  { korean: "제가 이해한 내용이 맞나요?", english: "Did I understand correctly?" },
  { korean: "이해한 내용을 다시 말씀드려 볼게요.", english: "Let me restate what I understood." },
];

const PROFESSOR_MOVES = [
  { label: "Show interest", korean: "연구에 관심이 많습니다.", detail: "Use a truthful, simple reason to show interest." },
  { label: "Ask about importance", korean: "그 연구에서 가장 중요한 점은 무엇인가요?", detail: "Invite one concrete point about their research." },
  { label: "Acknowledge introduction", korean: "소개해 주셔서 감사합니다.", detail: "Thank someone who made the introduction." },
  { label: "Exit well", korean: "오늘 말씀 정말 감사합니다.", detail: "Thank them and leave a path to continue." },
];

function safeDraft(draft: ConferenceDraft | undefined): ConferenceDraft {
  return draft ? { ...draft } : {};
}

export function Kr40Conference({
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
  const [section, setSection] = useState<GuideSection>("me");
  const ownerUid = data?.ownerUid ?? null;
  const incomingDraft = safeDraft(data?.conferenceDraft);
  const [draftPatchState, setDraftPatchState] = useState<{ ownerUid: string | null; patch: ConferenceDraft }>({ ownerUid: null, patch: {} });
  const draftPatch = draftPatchState.ownerUid === ownerUid ? draftPatchState.patch : {};
  const draft: ConferenceDraft = { ...incomingDraft, ...draftPatch };
  const [saved, setSaved] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  function updateDraft(key: keyof ConferenceDraft, value: string) {
    setDraftPatchState((current) => ({
      ownerUid,
      patch: {
        ...(current.ownerUid === ownerUid ? current.patch : {}),
        [key]: value,
      },
    }));
    setSaved(false);
  }

  async function saveDraft() {
    setSaving(true);
    setSaved(false);
    setSaveError(null);
    try {
      if (!controller?.onSaveConferenceDraft) throw new Error("Sign in before saving editable details.");
      await controller.onSaveConferenceDraft(draft);
      setDraftPatchState((current) => current.ownerUid === ownerUid ? { ownerUid, patch: {} } : current);
      setSaved(true);
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : "Editable details could not be saved.");
    } finally {
      setSaving(false);
    }
  }

  function markRepairEncountered(korean: string) {
    const actionKey = "evidence-listening-encounter";
    if (controller?.isPending?.(actionKey)) return;
    void Promise.resolve(controller?.onRecordEvidence?.({
      skill: "listening",
      type: EvidenceType.ENCOUNTER,
      notes: `Encountered repair phrase: ${korean}`,
    })).catch(() => undefined);
  }

  return (
    <div className="kr40-view kr40-conference" aria-busy={status === "loading"}>
      <Kr40StatusBanner status={status} controller={controller} />
      <header className="view-header">
        <div>
          <p className="eyebrow">Field guide · offline-friendly reference</p>
          <h1 className="view-title">Keep September 30 close.</h1>
          <p className="view-lede">A compact briefing board for introductions, research conversations, professor turns, and repair. Personal details stay editable.</p>
        </div>
        <div className="view-header-seal view-header-seal-wide">
          <span className="section-label">Conference focus</span>
          <strong>IW-FCV</strong>
          <small>Reference pack · Day {snapshot.day}</small>
        </div>
      </header>

      <section className="field-guide" aria-labelledby="field-guide-heading">
        <aside className="field-guide-index" aria-label="Conference field guide sections">
          <div className="category-rail-head"><span className="section-label">Field guide</span><span className="ledger-caption">Offline-safe</span></div>
          <div className="field-guide-tabs" role="tablist" aria-label="Conference quick scan sections">
            {SECTIONS.map((item) => (
              <button className={`field-guide-tab${section === item.key ? " field-guide-tab-active" : ""}`} type="button" role="tab" id={`conference-tab-${item.key}`} aria-selected={section === item.key} aria-controls="conference-guide-panel" key={item.key} onClick={() => setSection(item.key)}>
                <Icon name={item.icon} size={17} />
                <span><b>{item.label}</b><small>{item.detail} · {item.count} cards</small></span>
              </button>
            ))}
          </div>
          <div className="field-guide-index-note"><Icon name="clipboard" size={16} /><p>Only verified facts belong in Research. Use blanks until your actual brief supplies methods or results.</p></div>
        </aside>

        <div className="field-guide-content" id="conference-guide-panel" role="tabpanel" aria-labelledby={`conference-tab-${section}`}>
          <div className="section-heading-row">
            <div><p className="section-label">{SECTIONS.find((item) => item.key === section)?.label} briefing</p><h2 id="field-guide-heading">{section === "me" ? "Your opening coordinates." : section === "research" ? "Explain only what you can defend." : section === "professor" ? "Respectful turns, simple language." : "Repair is part of fluency."}</h2></div>
            <span className="briefing-tag">Editable</span>
          </div>

          {section === "me" ? (
            <div className="guide-panel guide-panel-me">
              <p className="guide-panel-lede">Fill these anchors once. They are personal context, not inferred facts.</p>
              <div className="field-grid">
                <label><span>Name</span><input value={draft.name ?? ""} onChange={(event) => updateDraft("name", event.target.value)} placeholder="Your name" /></label>
                <label><span>University</span><input value={draft.university ?? ""} onChange={(event) => updateDraft("university", event.target.value)} placeholder="Your university" /></label>
                <label><span>Field / major</span><input value={draft.field ?? ""} onChange={(event) => updateDraft("field", event.target.value)} placeholder="Your field" /></label>
                <label><span>Referral / connection</span><input value={draft.connection ?? ""} onChange={(event) => updateDraft("connection", event.target.value)} placeholder="Add only a verified connection" /></label>
              </div>
              <p className="guide-callout"><Icon name="users" size={17} /><span>Opening pattern: greeting → name → university → field → question back. Keep technical detail for the Research tab.</span></p>
            </div>
          ) : null}

          {section === "research" ? (
            <div className="guide-panel guide-panel-research">
              <p className="guide-panel-lede">This is a fact-safe scaffold. Do not let KR40 invent LS-Face methods, results, or contributions.</p>
              <div className="research-brief-grid">
                <label><span>Project / topic name</span><input value={draft.projectName ?? ""} onChange={(event) => updateDraft("projectName", event.target.value)} placeholder="Verified project name" /></label>
                <label><span>Why it matters</span><textarea value={draft.projectWhy ?? ""} onChange={(event) => updateDraft("projectWhy", event.target.value)} placeholder="One truthful sentence" rows={3} /></label>
                <label><span>Method words</span><textarea value={draft.projectMethod ?? ""} onChange={(event) => updateDraft("projectMethod", event.target.value)} placeholder="Only terms from your actual research brief" rows={3} /></label>
                <label><span>Verified result</span><textarea value={draft.projectResult ?? ""} onChange={(event) => updateDraft("projectResult", event.target.value)} placeholder="Leave blank until checked" rows={3} /></label>
              </div>
              <div className="research-frame"><strong lang="ko">연구에 대해서 간단히 말씀드리면…</strong><span>Use Korean as framing; keep technical nouns in English when that is clearer.</span></div>
            </div>
          ) : null}

          {section === "professor" ? (
            <div className="guide-panel">
              <p className="guide-panel-lede">Aim for comfortable <span lang="ko">해요체</span> plus a few respectful patterns. Conversation beats perfect honorific coverage.</p>
              <div className="move-ledger">
                {PROFESSOR_MOVES.map((move, index) => <article className="move-row" key={move.label}><span className="prompt-number tabular">0{index + 1}</span><div><strong>{move.label}</strong><p lang="ko">{move.korean}</p><small>{move.detail}</small></div></article>)}
              </div>
              <p className="guide-callout"><Icon name="flag" size={17} /><span>Ask about their work, listen for one usable detail, then offer a short follow-up. Initiative is part of the conversation.</span></p>
            </div>
          ) : null}

          {section === "repair" ? (
            <div className="guide-panel guide-panel-repair">
              <p className="guide-panel-lede">Repair phrases are core conversation equipment, not emergency language.</p>
              <div className="repair-ledger">
                {REPAIR_PHRASES.map((phrase, index) => <article className="repair-row" key={phrase.korean}><span className="prompt-number tabular">0{index + 1}</span><div><strong lang="ko">{phrase.korean}</strong><p>{phrase.english}</p></div><button className="quiet-button" type="button" disabled={controller?.isPending?.("evidence-listening-encounter")} onClick={() => markRepairEncountered(phrase.korean)}>{controller?.isPending?.("evidence-listening-encounter") ? "Recording…" : "Mark encountered"}</button></article>)}
              </div>
            </div>
          ) : null}

          <div className="guide-save-row">
            <button className="primary-action" type="button" disabled={saving} onClick={() => void saveDraft()}>{saving ? "Saving…" : "Save editable details"} <Icon name="arrow-up-right" size={16} /></button>
            {saved ? <span role="status"><Icon name="clipboard" size={14} /> Private field guide persisted.</span> : saveError ? <span role="alert">{saveError}</span> : <small>No LS-Face facts are saved by this screen unless you enter them.</small>}
          </div>
        </div>
      </section>
    </div>
  );
}
