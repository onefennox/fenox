# AGENTS.md

Guidance for every AI coding agent working in this repository. Profynix standards apply.

## Read first
1. `.agents/skills/profynix-conventions/SKILL.md` — company-wide engineering bar.
2. `.agents/skills/profynix-security-baseline/SKILL.md` — company minimum security bar.
3. Project docs in `docs/` — this project's specifics.

## Ground rules
- Profynix conventions and the security baseline apply to every change (see the two skills above).
- Inspect before changing. Verify end-to-end with real output. No fabricated results.
- Secrets live in Infisical, never in code, config, logs, or docs.
- Production/client infrastructure: diagnose and recommend before consequential actions.

## Engineering skills
This repo ships the Profynix standards pack in `.agents/`:
- `.agents/skills/`: 27 skills (25 core addyosmani agent-skills + profynix-conventions +
  profynix-security-baseline)
- `.agents/agents/`: reviewer personas (code reviewer, test engineer, security auditor,
  web performance auditor)
- `.agents/references/`: checklists (definition of done, security, performance,
  accessibility, observability, testing)
