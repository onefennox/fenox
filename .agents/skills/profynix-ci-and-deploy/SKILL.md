---
name: profynix-ci-and-deploy
description: Use whenever creating, editing, or troubleshooting CI/CD workflows, Docker builds, or deployments in ANY Profynix Technology project. Enforces the company-wide OpenShip pipeline architecture, runner toolchain reuse, and zero-drift deployment rules.
version: 1.0.0
author: Profynix Technology
license: Proprietary — Profynix Technology internal standard
metadata:
  hermes:
    tags: [profynix, ci, cd, openship, deployment, devops, anti-drift]
---

# Profynix CI/CD & Deployment Standard (OpenShip)

Every Profynix repository builds and deploys through **OpenShip** (`management.profynix.com`) on the dedicated cloud runner (`runs-on: [self-hosted, openship, ci]`).

Full reference and copy-ready templates live in `profynix-standards/ci/OPENSHIP-CI-STANDARD.md`.

## 1. Two Workflows, Strict Separation (Never Merge, Never Compete)

Every repository has at most two core workflows in `.openship/workflows/`:

1. **`.openship/workflows/release.yml` (`<Project> Build`)**
   - **Trigger:** `push` to `main` (+ `workflow_dispatch`).
   - **Behavior:** Automatically builds only changed services and deploys straight to **Production** (exception: **Paylesa** auto-deploys to **Staging** on push and gates **Production** behind a manual `workflow_dispatch` promotion).
   - Owns 100% of the runner slots during a push. Nothing else triggers on `push`.

2. **`.openship/workflows/ci.yml` (`<Project> CI Quality Gates`)**
   - **Trigger:** `workflow_dispatch` **ONLY** (manual trigger from OpenShip dashboard).
   - **Behavior:** Runs linters, unit/integration test suites (sharded in parallel), and contract/boundary guards.
   - **Never** triggers on `push`, so a test/lint failure can never delay a deployment or turn a successful build card red.

## 2. Hard Prohibitions (Enforced by Pre-Commit Hook & Invariants)

- **NEVER create `.github/workflows/*.yml`.** GitHub-hosted Actions are retired across all Profynix repositories. `.openship/workflows/` is the sole executor.
- **NEVER add `actions/setup-node`, `subosito/flutter-action`, `actions/setup-python`, `actions/setup-java`, or `android-actions/setup-android`.**
  - The cloud runner image (`registry.profynix.com/tools/ci-runner:flutter-3.47.7-android-36`) already has Node, npm, pnpm, Flutter, Dart, Python 3, Android SDK 36, Docker, and a pre-warmed 513 MB npm/pnpm/pub cache baked in.
  - Always install with offline-first flags:
    - `npm install --no-package-lock --legacy-peer-deps --prefer-offline --no-audit --no-fund`
    - `npm ci --prefer-offline --no-audit --no-fund`
    - `pnpm install --frozen-lockfile --prefer-offline`
    - `flutter pub get --offline || flutter pub get`
- **NEVER add `actions/upload-artifact` or `actions/download-artifact`** unless an S3 `storage_destination_id` is attached to the workflow.
- **NEVER clone a repository inside a deploy-hook job just to read `git rev-parse HEAD`.** Use `REV="${{ inputs.sha || github.sha }}"` in 0 seconds.
- **NEVER leave retired or unused `.openship/workflows/*.yml` files in a repository.** Delete unused workflow files immediately so the OpenShip dashboard stays clean.

## 3. Fast Incremental Deploys

- Always skip work that has not changed:
  - Compare the pushed commit range (`changes` job) or compare a deterministic source hash (`.ship_hash`) against the live server before rebuilding or uploading large frontend bundles.
  - Check the runner's local Docker daemon (`docker image inspect "$IMG:$REV" >/dev/null 2>&1 || docker pull "$IMG:$REV"`) before pulling an image that was just built on the same runner.
  - Pass `--cache-from "$IMG:production"` (or `:staging`) to `docker build`.
