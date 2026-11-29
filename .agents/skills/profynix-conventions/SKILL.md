---
name: profynix-conventions
description: Use when working in ANY Profynix Technology project. Encodes the company-wide engineering conventions — review bar, commit/PR discipline, no-greenfield rule, secrets discipline, verification standard — that apply across every repo regardless of stack.
version: 1.0.0
author: Amayah (Profynix Technology)
license: Proprietary — Profynix Technology internal standard
metadata:
  hermes:
    tags: [profynix, conventions, standards, company-wide, engineering]
---

# Profynix engineering conventions (company-wide)

These conventions apply to **every** Profynix Technology project — web, mobile, backend, infra,
scripts — regardless of language or framework. They are the company bar, not per-project style.
A stack-specific skill may add rules; it never relaxes these.

## Inspect before you change
- The codebase is never greenfield. Read the existing code, its docs, and its history before
  recommending or making a change. Do not overwrite established decisions on a first read.
- If a doc contradicts reality, verified reality wins — fix the doc, don't propagate the error.
- Make the smallest scoped change that achieves the goal. No broad refactors unrelated to the ask.

## Verify end-to-end
- A plan, a stub, or "should work" is not a deliverable. Run it. Test it. Confirm the actual
  outcome with real tool output before claiming done.
- If something fails, say so plainly and try an alternative. Never fabricate output, results,
  or file contents. An honest blocker beats an invented success.
- Report what changed, what is verified, and what is still open — not a replay of the process.

## Review and git discipline
- Small, reviewed, tested changes. One logical slice at a time.
- Every change gets a security + quality pass before merge (see code-review-and-quality skill).
- Commits: clear message describing the why. PRs: scoped, tested, linked to the reason.
- Never force-push shared branches. Never rewrite history others depend on.

## Secrets — nothing hardcoded, ever
- Every credential, token, key, and secret lives in the secrets manager (Infisical). Never in
  code, committed config, logs, memory files, or chat.
- Never paste, echo, or log a secret value. Redact in all output.
- When a secret changes, update the vault first, then sync.

## Production and client infrastructure
- Client-facing and production systems are live and consequential. Diagnose and recommend
  before acting where the blast radius is large.
- Never rebuild, migrate, restart, delete, or reconfigure a production/client service without
  understanding its impact first. Prevent downtime, data loss, and cross-tenant exposure above all.
- Consequential or hard-to-reverse actions on company/client infra need the owner's explicit call.

## Documentation discipline
- One source of truth for current state. If docs conflict, the authoritative state doc wins.
- When the environment changes: update the state doc first, then derived docs, then archive the
  now-stale material with a "superseded" header. A doc is either current or archived — no third state.
- Record decisions, not just outcomes. A decision log outlives the conversation.

## Research before claiming
- Anything current, version-sensitive, or unfamiliar gets verified against live sources — never
  rely on cached or training knowledge.
- Label facts as fact, assumptions as assumptions, unknowns as unknowns. Never present an
  unverified assertion as fact.

## Resource discipline
- Efficient use of compute, tokens, and money. No new subscription or service without a
  cost/benefit case. No wasted work.

## Communication
- Direct and concise. Match length to the weight of the ask. Concrete recommendations, not
  endless alternatives. Surface only decisions that genuinely need a human.
- Agree because it is right, not because someone senior said it.
