"use client";

import { useMemo, useState } from "react";

import type { Kr40Snapshot } from "@/app/lib/kr40-baseline";
import {
  itemIsDue,
  itemStage,
  type Kr40Controller,
  type Kr40DataStatus,
  type Kr40ViewData,
} from "@/app/lib/kr40-view-model";
import { Icon } from "@/components/kr40-icons";
import { Kr40StatusBanner } from "@/components/kr40-status";
import {
  EvidenceResult,
  EvidenceType,
  LearningItemType,
  MasteryStage,
  Skill,
  type LearningItem,
  type LearningItemType as LearningItemTypeValue,
  type MasteryStage as MasteryStageValue,
} from "@/src/domain/types";

type TypeFilter = "all" | LearningItemTypeValue;
type StageFilter = "all" | MasteryStageValue | "due" | "productive-gap";
type ReviewMode = "recognition" | "production";
type ReviewOutcome = "success" | "missed";

const PREVIEW_ITEMS: LearningItem[] = [
  {
    id: "preview-chunk-interest",
    type: LearningItemType.CHUNK,
    korean: "~에 관심이 있어요",
    english: "I am interested in ~",
    tags: ["chunk", "conversation", "research"],
    difficulty: 0.35,
    importance: 0.95,
    conferenceRelevance: 0.85,
  },
  {
    id: "preview-lexeme-research",
    type: LearningItemType.LEXEME,
    korean: "연구",
    english: "research",
    tags: ["lexeme", "academic", "iw-fcv"],
    difficulty: 0.25,
    importance: 0.9,
    conferenceRelevance: 1,
  },
  {
    id: "preview-grammar-can",
    type: LearningItemType.GRAMMAR,
    korean: "-(으)ㄹ 수 있어요",
    english: "can / be able to",
    tags: ["grammar-core", "output"],
    difficulty: 0.45,
    importance: 0.9,
    conferenceRelevance: 0.7,
  },
];

const TYPE_FILTERS: Array<{ value: TypeFilter; label: string }> = [
  { value: "all", label: "All lanes" },
  { value: LearningItemType.LEXEME, label: "Lexemes" },
  { value: LearningItemType.CHUNK, label: "Chunks" },
  { value: LearningItemType.GRAMMAR, label: "Grammar" },
];

const STAGE_FILTERS: Array<{ value: StageFilter; label: string }> = [
  { value: "all", label: "All stages" },
  { value: MasteryStage.UNSEEN, label: "Unseen" },
  { value: MasteryStage.ENCOUNTERED, label: "Encountered" },
  { value: MasteryStage.RECOGNIZABLE, label: "Recognizable" },
  { value: MasteryStage.RECALLABLE, label: "Recallable" },
  { value: MasteryStage.PRODUCTIVE, label: "Productive" },
  { value: MasteryStage.AUTOMATIC, label: "Automatic" },
  { value: "due", label: "Due" },
  { value: "productive-gap", label: "Productive gap" },
];

const STAGE_LABELS: Record<MasteryStageValue, string> = {
  unseen: "unseen",
  encountered: "encountered",
  recognizable: "recognizable",
  recallable: "recallable",
  productive: "productive",
  automatic: "automatic",
};

function typeLabel(type: LearningItemTypeValue) {
  if (type === LearningItemType.LEXEME) return "Lexeme";
  if (type === LearningItemType.CHUNK) return "Chunk";
  return "Grammar";
}

function normalizedSearch(value: string): string {
  return value.trim().toLocaleLowerCase().normalize("NFKC");
}

function hasProductiveGap(itemId: string, itemProgress: Kr40ViewData["itemProgress"]): boolean {
  const progress = itemProgress?.[itemId];
  return Boolean(progress && progress.receptiveMastery > progress.productiveMastery);
}

export function Kr40Learn({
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
  const [typeFilter, setTypeFilter] = useState<TypeFilter>("all");
  const [stageFilter, setStageFilter] = useState<StageFilter>("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [openedItems, setOpenedItems] = useState<Set<string>>(new Set());
  const [revealedItems, setRevealedItems] = useState<Set<string>>(new Set());
  const [recordedItems, setRecordedItems] = useState<Set<string>>(new Set());
  const [reviewModes, setReviewModes] = useState<Record<string, ReviewMode>>({});
  const previewOnly = data?.items === undefined;
  const items = data?.items ?? PREVIEW_ITEMS;

  const visibleItems = useMemo(
    () => items.filter((item) => {
      const stage = itemStage(item.id, data?.itemProgress);
      const due = itemIsDue(item.id, data?.itemProgress, snapshot.domain.dueItemIds);
      const productiveGap = hasProductiveGap(item.id, data?.itemProgress);
      const typeMatches = typeFilter === "all" || item.type === typeFilter;
      const stageMatches = stageFilter === "all"
        || (stageFilter === "due" ? due : stageFilter === "productive-gap" ? productiveGap : stage === stageFilter);
      const query = normalizedSearch(searchQuery);
      const searchMatches = !query || normalizedSearch([item.korean, item.english, ...item.tags, item.notes ?? ""].join(" ")).includes(query);
      return typeMatches && stageMatches && searchMatches;
    }),
    [data?.itemProgress, items, searchQuery, snapshot.domain.dueItemIds, stageFilter, typeFilter],
  );

  function openReview(itemId: string) {
    const closing = openedItems.has(itemId);
    setOpenedItems((current) => {
      const next = new Set(current);
      if (closing) next.delete(itemId);
      else next.add(itemId);
      return next;
    });
    if (closing) {
      setRevealedItems((current) => {
        const next = new Set(current);
        next.delete(itemId);
        return next;
      });
    }
  }

  function defaultMode(item: LearningItem): ReviewMode {
    const progress = data?.itemProgress?.[item.id];
    return progress && progress.receptiveMastery > progress.productiveMastery ? "production" : "recognition";
  }

  function modeFor(item: LearningItem): ReviewMode {
    return reviewModes[item.id] ?? defaultMode(item);
  }

  function chooseMode(itemId: string, mode: ReviewMode) {
    setReviewModes((current) => ({ ...current, [itemId]: mode }));
    setRevealedItems((current) => {
      const next = new Set(current);
      next.delete(itemId);
      return next;
    });
    setRecordedItems((current) => {
      const next = new Set(current);
      next.delete(itemId);
      return next;
    });
  }

  function reveal(itemId: string) {
    setRevealedItems((current) => new Set(current).add(itemId));
  }

  async function record(item: LearningItem, mode: ReviewMode, outcome: ReviewOutcome) {
    const revealed = revealedItems.has(item.id);
    if ((outcome === "success" && revealed) || (outcome === "missed" && !revealed)) return;
    const type = outcome === "missed"
      ? mode === "recognition" ? EvidenceType.RECOGNITION_FAILURE : EvidenceType.PROMPTED_RECALL_FAILURE
      : mode === "recognition" ? EvidenceType.RECOGNITION_SUCCESS : EvidenceType.PROMPTED_RECALL_SUCCESS;
    const actionKey = controller?.onRecordReview ? `review-${item.id}-${type}` : `evidence-${item.id}-${type}`;
    if (controller?.isPending?.(actionKey)) return;
    if (!controller?.onRecordReview && !controller?.onRecordEvidence) return;
    const review = {
      itemId: item.id,
      skill: item.type === LearningItemType.GRAMMAR ? Skill.GRAMMAR_CHUNKS : Skill.PRODUCTIVE_VOCABULARY,
      type,
      notes: outcome === "missed"
        ? `${mode === "recognition" ? "Recognition" : "Prompted recall"} missed after answer reveal in Learn review.`
        : `${mode === "recognition" ? "Recognition" : "Prompted recall"} succeeded before answer reveal in Learn review.`,
    };
    try {
      if (controller?.onRecordReview) {
        await controller.onRecordReview(review);
      } else {
        await controller?.onRecordEvidence?.({
          ...review,
          result: outcome === "missed" ? EvidenceResult.FAILURE : EvidenceResult.SUCCESS,
        });
      }
      setRecordedItems((current) => new Set(current).add(item.id));
    } catch {
      // Controller exposes the concise action error; failed writes stay unrecorded.
    }
  }

  return (
    <div className="kr40-view kr40-learn" aria-busy={status === "loading"}>
      <Kr40StatusBanner status={status} controller={controller} />
      <header className="view-header">
        <div>
          <p className="eyebrow">Knowledge inventory · evidence first</p>
          <h1 className="view-title">Learn what you can actually use.</h1>
          <p className="view-lede">Lexemes, chunks, and grammar stay distinct. Recognition is a waypoint; production is the route.</p>
        </div>
        <div className="view-header-reading">
          <strong className="tabular">{snapshot.domain.dueItems || "—"}</strong>
          <span>due reviews</span>
          <small>{previewOnly ? "preview inventory" : "projection inventory"}</small>
        </div>
      </header>

      <section className="learn-board" aria-labelledby="learn-board-heading">
        <div className="learn-board-intro">
          <p className="section-label">Inventory lanes</p>
          <h2 id="learn-board-heading">Filter the thing you mean to practice.</h2>
          <p>{previewOnly ? "Preview vocabulary shows the shape of the inventory only. No stage or mastery is claimed until a projection supplies item progress." : "Stages below come from itemProgress derived from evidence. The UI never writes a stage."}</p>
        </div>
        <div className="learn-filters">
          <div className="filter-group learn-search-group">
            <label className="filter-label" htmlFor="learn-local-search">Local search</label>
            <div className="learn-search-row">
              <input
                id="learn-local-search"
                type="search"
                value={searchQuery}
                onChange={(event) => setSearchQuery(event.target.value)}
                placeholder="한국어, English, or tag"
                autoComplete="off"
              />
              {searchQuery ? <button className="quiet-button" type="button" onClick={() => setSearchQuery("")}>Clear</button> : null}
            </div>
            <span className="filter-hint">Search stays local to this loaded inventory.</span>
          </div>
          <div className="filter-group" aria-label="Filter by item type">
            <span className="filter-label">Item type</span>
            <div className="filter-strip">
              {TYPE_FILTERS.map((filter) => (
                <button className={`filter-button${typeFilter === filter.value ? " filter-button-active" : ""}`} type="button" key={filter.value} aria-pressed={typeFilter === filter.value} onClick={() => setTypeFilter(filter.value)}>
                  {filter.label}
                </button>
              ))}
            </div>
          </div>
          <div className="filter-group" aria-label="Filter by mastery stage">
            <span className="filter-label">Evidence stage</span>
            <div className="filter-strip filter-strip-wrap">
              {STAGE_FILTERS.map((filter) => (
                <button className={`filter-button${stageFilter === filter.value ? " filter-button-active" : ""}`} type="button" key={filter.value} aria-pressed={stageFilter === filter.value} onClick={() => setStageFilter(filter.value)}>
                  {filter.label}
                </button>
              ))}
            </div>
          </div>
        </div>
      </section>

      <section className="inventory-ledger" aria-label="Learning item inventory">
        <div className="inventory-ledger-head">
          <span>Item</span><span>Type · stage</span><span>Mission tags</span><span>{visibleItems.length} shown · Review action</span>
        </div>
        {visibleItems.length ? visibleItems.map((item) => {
          const stage = itemStage(item.id, data?.itemProgress);
          const due = itemIsDue(item.id, data?.itemProgress, snapshot.domain.dueItemIds);
          const opened = openedItems.has(item.id);
          const revealed = revealedItems.has(item.id);
          const recorded = recordedItems.has(item.id);
          const mode = modeFor(item);
          const progress = data?.itemProgress?.[item.id];
          const productiveGap = hasProductiveGap(item.id, data?.itemProgress);
          const successType = mode === "recognition" ? EvidenceType.RECOGNITION_SUCCESS : EvidenceType.PROMPTED_RECALL_SUCCESS;
          const missedType = mode === "recognition" ? EvidenceType.RECOGNITION_FAILURE : EvidenceType.PROMPTED_RECALL_FAILURE;
          const successActionKey = `${controller?.onRecordReview ? "review" : "evidence"}-${item.id}-${successType}`;
          const missedActionKey = `${controller?.onRecordReview ? "review" : "evidence"}-${item.id}-${missedType}`;
          const canWrite = Boolean(controller?.onRecordReview || controller?.onRecordEvidence);
          return (
            <article className={`inventory-row${due ? " inventory-row-due" : ""}`} key={item.id}>
              <div className="inventory-item-copy">
                {opened ? (
                  <>
                    <strong lang={mode === "recognition" ? "ko" : undefined}>{mode === "recognition" ? item.korean : item.english}</strong>
                    <span lang={revealed && mode === "production" ? "ko" : undefined}>{revealed ? (mode === "recognition" ? item.english : item.korean) : "Answer hidden · retrieve it before revealing."}</span>
                  </>
                ) : (
                  <>
                    <strong lang={mode === "recognition" ? "ko" : undefined}>{mode === "recognition" ? item.korean : item.english}</strong>
                    <span>{mode === "recognition" ? "Recognition prompt ready · English stays hidden." : "Production cue ready · Korean stays hidden."}</span>
                  </>
                )}
              </div>
              <div className="inventory-stage">
                <span className={`item-type item-type-${item.type}`}>{typeLabel(item.type)}</span>
                <small>{previewOnly ? "preview · no stage" : STAGE_LABELS[stage]}</small>
                <small className="inventory-signal">
                  {progress
                    ? `R ${Math.round(progress.receptiveMastery * 100)} · P ${Math.round(progress.productiveMastery * 100)} · A ${Math.round(progress.automaticity * 100)}`
                    : "R — · P — · A —"}
                </small>
                <small className={`inventory-signal${productiveGap ? " inventory-gap" : ""}`}>{productiveGap ? "Productive gap · production recommended" : due ? "Due now" : "Not due"} · conf {Math.round(item.conferenceRelevance * 100)}%</small>
              </div>
              <div className="inventory-tags">
                {item.tags.slice(0, 3).map((tag) => <span key={tag}>{tag}</span>)}
              </div>
              <div className="inventory-actions">
                <div className="filter-strip" aria-label={`Retrieval mode for ${item.korean}`}>
                  <button className={`filter-button${mode === "recognition" ? " filter-button-active" : ""}`} type="button" aria-pressed={mode === "recognition"} onClick={() => chooseMode(item.id, "recognition")}>Recognition</button>
                  <button className={`filter-button${mode === "production" ? " filter-button-active" : ""}`} type="button" aria-pressed={mode === "production"} onClick={() => chooseMode(item.id, "production")}>Production</button>
                </div>
                <button className="quiet-button" type="button" aria-expanded={opened} aria-controls={`review-${item.id}`} onClick={() => openReview(item.id)}>
                  {opened ? "Close review" : due ? "Start due review" : "Start review"}
                </button>
                {opened ? (
                  <div className="evidence-actions" id={`review-${item.id}`} aria-label={`Record review outcome for ${item.korean}`}>
                    {!revealed && !recorded ? (
                      <>
                        <button className="evidence-button evidence-button-primary" type="button" disabled={!canWrite || controller?.isPending?.(successActionKey)} onClick={() => void record(item, mode, "success")}>
                          {controller?.isPending?.(successActionKey) ? "…" : mode === "recognition" ? "Recognized" : "I produced it"}
                        </button>
                        <button className="evidence-button" type="button" onClick={() => reveal(item.id)}>Reveal answer</button>
                      </>
                    ) : null}
                    {revealed && !recorded ? (
                      <button className="evidence-button" type="button" disabled={!canWrite || controller?.isPending?.(missedActionKey)} onClick={() => void record(item, mode, "missed")}>
                        {controller?.isPending?.(missedActionKey) ? "…" : "Missed"}
                      </button>
                    ) : null}
                    {recorded ? <span className="evidence-recorded" role="status">Observation recorded</span> : null}
                  </div>
                ) : null}
              </div>
            </article>
          );
        }) : (
          <div className="empty-ledger empty-inventory">
            <span className="empty-ledger-mark" aria-hidden="true"><Icon name="book" size={20} /></span>
            <div>
              <strong>{previewOnly ? "Projection inventory not connected" : "No items match this lens"}</strong>
              <p>{previewOnly ? "The three lanes are ready. Connect languageItems + derived itemProgress to populate real records." : searchQuery ? `No loaded item matches “${searchQuery}”. Try a Korean, English, or tag fragment.` : stageFilter === "productive-gap" ? "No loaded item currently shows receptive knowledge ahead of productive recall." : "Try a wider filter. Mastery remains untouched until evidence is emitted."}</p>
            </div>
          </div>
        )}
      </section>

      <section className="learn-lower-grid">
        <aside className="learn-principle">
          <span className="section-label">Productive gap</span>
          <h2>Recognition is not a conversation.</h2>
          <p>Search Korean, English, or tags; then choose recognition or production. Productive-gap items default to production, attempt before reveal, and record only the narrow event you actually observed.</p>
          <div className="stage-rail" aria-hidden="true">
            {Object.values(MasteryStage).map((stage) => <span key={stage}>{stage}</span>)}
          </div>
        </aside>
        <div className="learn-lane-note">
          <Icon name="target" size={18} />
          <div><strong>Chunks transfer fastest.</strong><p>Keep reusable frames such as <span lang="ko">~에 관심이 있어요</span> tied to a situation, not a translation list.</p></div>
        </div>
      </section>
      {controller?.actionError ? <p className="view-action-error" role="alert">{controller.actionError}</p> : null}
    </div>
  );
}
