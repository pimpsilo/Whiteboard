# Multi-Agent Build Plan — Amazon Quick execution model

You run this **entirely inside Amazon Quick** — no external agent harness (no Kiro/Claude Code/CI).
The roles map onto Quick's own primitives:

- **Orchestrator = Amazon Quick in the chat session** (this one, or a dedicated one). It spawns the
  builder/adversary sub-agents, collects their output, runs integration checks, and compiles each
  review packet for you.
- **Builder & adversary agents = background tasks** (sub-agents the orchestrator starts). They run in
  a tracked **task group**, **share the session workspace**, and each own one module seam.
- **Human-in-the-loop = this conversation.** Each checkpoint is a chat turn with a decision card; you
  approve/reject before the orchestrator merges or changes shared contracts.

> ⚠️ Platform reality (read this): a Quick chat session is **not a standing daemon**, so there is no
> literal "every 60 minutes forever" loop inside one chat. Sub-agents run to **completion** (minutes),
> then surface results. The faithful translation of "~hourly review cycles" is **one checkpoint per
> wave/batch**: the orchestrator runs a batch of agents → you review → it runs the next. If you want a
> genuinely *recurring, time-based* cadence (advance the build on a clock), use a **Schedule** that
> runs an orchestrator agent at your chosen interval (see "Recurring cadence" below) — that is how
> Quick does time-based automation, not a chat loop.

---

## Roles → Quick primitives

| Plan role | In Amazon Quick | How it's created |
|-----------|-----------------|------------------|
| Orchestrator / Integrator | The chat agent you're talking to | You; it drives everything below |
| Builder B1–B8 | Background task (sub-agent) | Orchestrator calls `start_task` (one per builder) |
| Adversary A1–A4 | Background task (sub-agent) | Orchestrator calls `start_task` |
| Task group | The tracked group in the task panel | Orchestrator calls `create_task_group` |
| Shared workspace | This session's workspace | `share_workspace=true` on every task |
| Checkpoint / HITL | A chat turn + decision card | Orchestrator pauses for your reply |
| Recurring cadence | A Schedule running an orchestrator agent | Schedule Management (see below) |

Each sub-agent is briefed with its charter from `docs/agents/<id>.md` plus: "read the current scaffold
in the shared workspace, implement your mission, write files in place, and report done/blocked."

---

## Execution: checkpoint-per-wave (the in-session model)

The orchestrator runs the dependency waves as **batches of parallel tasks**, pausing for your sign-off
between each. Count ≠ concurrency: `packages/shared` is the one bottleneck, so Wave 0 is solo.

**Wave 0 — contract freeze (1 task).** Spawn **B1 (Shared/Core)** to publish + freeze
`packages/shared` interfaces. → **Checkpoint 0:** you approve the frozen contracts. (Hard gate: nothing
else starts until you approve.)

**Wave 1 — core (4 builders + up to 3 adversaries, parallel).** Spawn B2, B3, B4, B5; then A1, A2, A3
against their output. Orchestrator collects results via the task group. → **Checkpoint 1:** review packet
+ your decisions.

**Wave 2 — features (3 builders + 1 adversary, parallel).** Spawn B6, B7, B8; A4 (spec-conformance).
→ **Checkpoint 2.**

**Integration (orchestrator).** After each wave: reconcile files, run the unit tests + two-client e2e
+ egress assertion, and compile the next review packet.

Between checkpoints the sub-agents **do** run concurrently and autonomously — you just review at the
**boundaries** (wave completion) instead of on a wall-clock timer.

---

## Review packet (what the orchestrator posts each checkpoint)
1. **Feature burndown** — MVP checklist from the build prompt: ✅ / in-progress / blocked.
2. **Test status** — unit + two-client e2e + egress assertion green/red.
3. **Adversary findings** — each a failing test + the spec clause it violates.
4. **Decisions needed** — the human-only unblocks, rendered as a **decision card** in chat.
5. **Diffs since last checkpoint**, grouped by agent.

### Hard-stop gates (always require your reply before the orchestrator proceeds)
- Changing `packages/shared` public interfaces
- "Merging" a wave's work into the canonical tree (orchestrator reconciliation)
- Any change to the IP/egress boundary (B8/A2) or auth/ACL
- Deleting or ABI-breaking a published contract

The orchestrator never advances past a hard-stop gate without your explicit approval in chat.

---

## Recurring cadence (true time-based "hourly/daily" advancement)

A single chat can't tick on its own for hours, but a **Schedule** can run an orchestrator agent on a
cadence. To get automatic advancement:

1. Create an agent (persona) whose instructions = the Orchestrator charter (`docs/agents/orchestrator.md`)
   + "run the next wave from `docs/BUILD_PLAN.md`, then post a review packet to my feed."
2. Attach it to a **Schedule** (e.g. every hour during work hours, or daily at 9:00).
3. Each run: the agent reads the current scaffold state, advances one wave/batch, writes a review packet
   to your activity feed, and **stops at the next hard-stop gate** awaiting your approval.
4. You review from the feed on your own time; approvals unblock the next scheduled run.

This is the closest faithful mapping of "~hourly review cycles with me" to how Quick actually runs
time-based work: **scheduled orchestrator runs + feed-delivered review packets + your async approvals**,
rather than a non-stop chat loop.

---

## Definition of Done (per feature) — unchanged
Satisfies the prompt clause; adversary tests pass; unit-tested; `.wbx`-lossless (if stateful); survives
server restart (if persisted); adds no new egress. Orchestrator verifies at each wave reconciliation.
