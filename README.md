# KR40

**A mobile-first Korean learning PWA for a focused 40-day study mission.**

KR40 combines structured daily study, adaptive planning, evidence-based progress tracking, speaking practice and offline reference materials. It was designed around practical introductions, university and research conversations, repair language, and conference preparation for IW-FCV 2026.

## Preview

![KR40 offline conference reference](docs/images/conference-reference.png)

*The actual offline conference reference included in the public application. It contains reusable learning prompts rather than a private learner's history.*

## Features

- Adaptive study planning and calibrated readiness based on recorded learning evidence.
- Daily activities, conversational practice and resumable coaching sessions.
- Progress history, deterministic checkpoints and learner data export.
- Offline conference reference and a mobile-first progressive web application.
- Firebase-backed sign-in and persistence, with a scoped MCP integration for compatible AI clients.

## Architecture

```mermaid
flowchart LR
    A[Next.js PWA] --> B[Authenticated server routes]
    B --> C[Learning domain and planning]
    C --> D[Firestore records]
    C --> E[Progress and readiness projections]
    F[Compatible MCP client] --> G[OAuth and scoped tools]
    G --> B
    A --> H[Offline reference]
```

## Quick start

Use Node.js 22.13+ (or Node 24+) and npm. Firebase emulators additionally require the Firebase CLI and Java 21+.

```sh
git clone https://github.com/CyGray/kr40.git
cd kr40
cp .env.example .env.local
npm ci
npm run dev
```

Open http://localhost:3000. Without Firebase configuration, the shell can render a baseline; sign-in, authenticated persistence, export and MCP require the appropriate configuration. Never commit local environment files, service-account credentials or learner data.

## Documentation

| Document | Purpose |
| :--- | :--- |
| [Production runbook](RUNBOOK.md) | Setup, configuration, data contracts, tests and deployment |
| [Study plan](KR40_STUDY_PLAN.md) | Learning mission, phases, scenarios and milestones |
| [Application context](KR40_APP_CONTEXT.md) | Product model, evidence rules and security boundaries |
| [Coaching protocol](docs/KR40_COACHING_PROTOCOL.md) | Day semantics, coaching continuity and MCP workflow |

## Development

```sh
npm run lint
npm run typecheck
npm test
npm run build
```

The detailed runbook records the v1.0.7 implementation and its historical validation evidence. Re-run the current checks before deploying. The app is purpose-built for a specific learning mission and is not a general-purpose language proficiency certification system.

## License

[Apache License 2.0](LICENSE). Dependencies and third-party content retain their own terms.
