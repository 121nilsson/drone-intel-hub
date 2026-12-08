# Documentation index

| Document                                                                                                       | Description                                                                                                   |
| -------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| [current-state.md](./current-state.md)                                                                         | **Canonical reference** — what the app ships today (routes, storage, ingest, AI, normalization)               |
| [roadmap.md](./roadmap.md)                                                                                     | **Canonical forward work** — verified open items only                                                         |
| [ideas.md](./ideas.md)                                                                                         | Broader backlog (code, UI, UX, AI, **ingestion**, **heuristics**) — promote into roadmap when ready           |
| [EVALUATION_MODE.md](./EVALUATION_MODE.md)                                                                     | The evaluation modes: manual, scheduled, and what the heuristic is measured against                           |
| [EVALUATION_AUTOMATION.md](./EVALUATION_AUTOMATION.md)                                                         | The self-running evaluation loop (adjudication, analyst ground truth)                                         |
| [EVALUATION_FULL_AUTOMATION.md](./EVALUATION_FULL_AUTOMATION.md)                                               | Dynamic rules, the sandbox, shadow scoring and auto-correction                                                |
| [normalization.md](./normalization.md)                                                                         | Design spec for the normalization engine (implementation in `src/entities/normalization/`)                    |
| [sources_list.md](./sources_list.md)                                                                           | Curated OSINT source ideas and platform notes                                                                 |
| [modelbenchmark.md](./modelbenchmark.md)                                                                       | NVIDIA NIM benchmark notes and reproduction scripts                                                           |
| [semantic-resolver-v1.2.0-false-withholding-rca.md](./semantic-resolver-v1.2.0-false-withholding-rca.md)       | Root-cause analysis of the nine false withholdings in the v1.2.0 semantic evaluation                          |
| [semantic-resolver-v1.3.0-plan.md](./semantic-resolver-v1.3.0-plan.md)                                         | Semantic resolver v1.3.0 plan: deliveries D0–D5, approval criteria and decisions                              |
| [semantic-resolver-v1.3.0-e2-sampling-design.md](./semantic-resolver-v1.3.0-e2-sampling-design.md)             | Proposed E2 sampling design: strata, allocation, size, reproducibility, result levels                         |
| [semantic-resolver-v1.3.0-e2-adjudication-protocol.md](./semantic-resolver-v1.3.0-e2-adjudication-protocol.md) | E2 blind language adjudication protocol `e2-lang-1`: values, second reviewer, disagreements, file formats     |
| [self-healing-identity-plan.md](./self-healing-identity-plan.md)                                               | Plan for merge, split, origin and family changes the system makes and undoes itself, step by step             |
| [spectrum-page-plan.md](./spectrum-page-plan.md)                                                               | Plan for the Spectrum page: precise per-link gaps, a log band chart, URL focus and an unplottable-data footer |
| [../README.md](../README.md)                                                                                   | Operator quick start, pipeline narrative, env vars, Postgres                                                  |
| [architecture.md](./architecture.md)                                                                           | The reasons, file names and history behind the rules in AGENTS.md, by area                                    |
| [../AGENTS.md](../AGENTS.md)                                                                                   | The short rules for contributors and agents; skills in `.claude/skills/` cover the working procedures         |
| [archive/README.md](./archive/README.md)                                                                       | Superseded implementation plans and older roadmap rounds                                                      |

When README and an older doc disagree, trust **current-state.md** and the code.
