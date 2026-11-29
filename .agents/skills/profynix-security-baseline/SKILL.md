---
name: profynix-security-baseline
description: Use when writing, reviewing, or deploying code in any Profynix project. The company minimum security bar — secrets handling, input validation, auth/tenancy, dependency and data safety — that every project must meet regardless of stack.
version: 1.0.0
author: Amayah (Profynix Technology)
license: Proprietary — Profynix Technology internal standard
metadata:
  hermes:
    tags: [profynix, security, baseline, company-wide, hardening]
---

# Profynix security baseline (company-wide)

The minimum security bar for every Profynix project. Stack-specific skills add to this; they
never lower it. When in doubt, the stricter reading wins.

## Secrets and credentials
- No hardcoded secrets anywhere: source, config committed to git, logs, memory, docs, chat.
- Secrets live in the vault (Infisical), fetched at runtime. Rotate deliberately and verify.
- Never paste or echo a secret value. Redact in all output and error messages.

## Input and data handling
- Validate and type every input at the boundary (schema validation, not trust). Reject unknown
  fields. Enforce size and shape limits.
- Parameterize all queries. Never string-concatenate user input into SQL, shell, or paths.
- Treat all client-supplied data as hostile: IDs, filenames, headers, webhook payloads.

## Auth, authz, and tenancy
- Every data access is scoped and authorized server-side. Client-side checks are UX, not security.
- Multi-tenant systems: enforce tenant isolation at the data layer (row-level security / policy),
  not only in application code. Test cross-tenant access explicitly.
- Never leak data across users, tenants, or permission boundaries.

## Injection and exposure
- No command injection, path traversal, SSRF, or template injection. Allow-list, don't block-list.
- No secrets, stack traces, or internal details in error responses shown to users.
- Set security headers; escape output; never render unsanitized HTML.

## Dependencies and supply chain
- Pin dependencies. Audit new packages before adopting: what they access, what they execute,
  whether they phone home. Prefer official/maintained sources.
- Keep dependencies current; review changelogs for security fixes.

## Infrastructure and client data
- Production and client infrastructure is not a sandbox. Least privilege, narrowest scope,
  read-only first. Grant write/admin only when required.
- Never expose client data. Prevent cross-client exposure and accidental disruption above all.

## Verification
- Security is checked, not assumed: scan, review, and test the actual behavior before claiming
  a change is safe. A passing build is not a security pass.
