# XVolvo AI

Deterministic safety platform for autonomous-agent logic. The repository contains a Rust verification core and a Next.js developer interface.

## Components

- `backend/`: Rust AST and Z3-based verifier with bounded input handling and tests.
- `pages/api/audit.ts`: Type-safe audit route with deterministic validation and guarded request parsing.
- `components/Dashboard.tsx`: High-density black/cyan developer console for running audits.

## Run

```bash
cd backend && cargo test
npm install && npm run typecheck
```
