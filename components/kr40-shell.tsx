"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useSyncExternalStore } from "react";

import {
  getBaselineSnapshot,
  NAVIGATION_ITEMS,
  type ViewKey,
} from "@/app/lib/kr40-baseline";
import {
  adaptLearningSnapshot,
  statusFromSnapshot,
  type Kr40Controller,
  type Kr40DataStatus,
  type Kr40ViewData,
} from "@/app/lib/kr40-view-model";
import { Icon } from "@/components/kr40-icons";
import { Kr40Conference } from "@/components/kr40-conference";
import { Kr40Home } from "@/components/kr40-home";
import { Kr40Learn } from "@/components/kr40-learn";
import { Kr40Progress } from "@/components/kr40-progress";
import { Kr40Speak } from "@/components/kr40-speak";
import { Kr40Today } from "@/components/kr40-today";
import { MISSION_START_DATE } from "@/src/domain/constants";
import type { LearningSnapshot } from "@/src/domain/types";

const MISSION_START_MINUTE = Math.floor(new Date(`${MISSION_START_DATE}T00:00:00+08:00`).getTime() / 60_000);

function subscribeToMinute(callback: () => void) {
  const interval = window.setInterval(callback, 60_000);
  return () => window.clearInterval(interval);
}

function currentMinute() {
  return Math.floor(Date.now() / 60_000);
}

function viewFromPath(pathname: string | null): ViewKey | null {
  if (!pathname || pathname === "/") return "home";
  const path = pathname.split("/")[1] as ViewKey;
  return NAVIGATION_ITEMS.some((item) => item.key === path) ? path : null;
}

function Navigation({ activeView, mobile = false }: { activeView: ViewKey; mobile?: boolean }) {
  return (
    <nav className={mobile ? "mobile-nav" : "sidebar-nav"} aria-label="Primary navigation">
      <ul>
        {NAVIGATION_ITEMS.map((item) => {
          const active = item.key === activeView;
          return (
            <li key={item.key}>
              <Link
                href={item.href}
                className={`nav-link${active ? " nav-link-active" : ""}`}
                aria-current={active ? "page" : undefined}
                title={mobile ? item.responsibility : undefined}
              >
                <Icon name={item.icon} size={mobile ? 19 : 18} />
                <span>{item.label}</span>
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

export function Kr40Shell({
  initialView = "home",
  snapshot: providedSnapshot,
  domainSnapshot,
  status: providedStatus,
  controller,
  data,
}: {
  initialView?: ViewKey;
  snapshot?: import("@/app/lib/kr40-baseline").Kr40Snapshot;
  domainSnapshot?: LearningSnapshot;
  status?: Kr40DataStatus;
  controller?: Kr40Controller;
  data?: Kr40ViewData;
}) {
  const pathname = usePathname();
  const activeView = viewFromPath(pathname) ?? initialView;
  const minute = useSyncExternalStore(subscribeToMinute, currentMinute, () => MISSION_START_MINUTE);
  const snapshot = providedSnapshot ?? (domainSnapshot ? adaptLearningSnapshot(domainSnapshot) : getBaselineSnapshot(new Date(minute * 60_000)));
  const status = providedStatus ?? statusFromSnapshot(snapshot);

  return (
    <div className="kr40-app">
      <a className="skip-link" href="#main-content">Skip to content</a>

      <aside className="kr40-sidebar" aria-label="KR40 primary navigation">
        <Link className="brand-lockup brand-lockup-sidebar" href="/" aria-label="KR40 Home">
          <span className="brand-mark" aria-hidden="true">40</span>
          <span className="brand-wordmark">KR40</span>
        </Link>

        <div className="sidebar-mission">
          <span className="section-label">Study plan</span>
          <strong>IW-FCV 2026</strong>
          <span>Sep 30 · {snapshot.daysRemaining} days remaining</span>
        </div>

        <Navigation activeView={activeView} />

        <div className="sidebar-footer">
          <span className="sidebar-footer-mark" aria-hidden="true">●</span>
          <p>Build for conversation.<br />Keep minimum day alive.</p>
        </div>
      </aside>

      <div className="kr40-main-column">
        <header className="kr40-topbar">
          <Link className="brand-lockup brand-lockup-mobile" href="/" aria-label="KR40 Home">
            <span className="brand-mark" aria-hidden="true">40</span>
            <span className="brand-wordmark">KR40</span>
          </Link>
          <div className="topbar-context">
            <span className="topbar-status-dot" aria-hidden="true" />
            <span>Day {snapshot.day} / {snapshot.totalDays}</span>
            <span className="topbar-separator" aria-hidden="true">·</span>
            <span>{snapshot.daysRemaining} days remaining</span>
          </div>
          <span className="topbar-sync">{snapshot.sourceLabel}</span>
        </header>

        <main id="main-content" className="kr40-main">
          {activeView === "home" ? <Kr40Home snapshot={snapshot} status={status} controller={controller} data={data} /> : null}
          {activeView === "today" ? <Kr40Today snapshot={snapshot} status={status} controller={controller} data={data} /> : null}
          {activeView === "learn" ? <Kr40Learn snapshot={snapshot} status={status} controller={controller} data={data} /> : null}
          {activeView === "speak" ? <Kr40Speak snapshot={snapshot} status={status} controller={controller} data={data} /> : null}
          {activeView === "progress" ? <Kr40Progress snapshot={snapshot} status={status} controller={controller} data={data} /> : null}
          {activeView === "conference" ? <Kr40Conference snapshot={snapshot} status={status} controller={controller} data={data} /> : null}
        </main>

        <footer className="kr40-footer">
          <span>KR40 · August 22 — September 30, 2026</span>
          <span>Evidence over appearance</span>
        </footer>
      </div>

      <Navigation activeView={activeView} mobile />
    </div>
  );
}
