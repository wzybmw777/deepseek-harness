---
description: "Enterprise login, administration console, and Harness workspace launcher."
kind: "package-reference"
---

# @deepseek-ai/dsh-enterprise-web

English | [中文](README.zh.md)

## Summary

The browser shell for a DSH enterprise deployment. It renders the login page, the administration console, and the entry that hands a signed-in member into their team's Harness workspace.

This app holds presentation only. Every account, team, role, plan, channel, usage, and audit decision belongs to the Host plugin [`@deepseek-ai/dsh-enterprise-console`](../../packages/experimental/enterprise-console), which also serves the tenant gateway. The shell calls that plugin's `/enterprise/api/*` routes with the session cookie the plugin issued; it stores no credential and makes no authorization decision of its own.

## Table of Contents

- [Use this app](#use-this-app)
- [What lives here](#what-lives-here)
- [What does not live here](#what-does-not-live-here)
- [Development](#development)
- [Known limitations and deferred work](#known-limitations-and-deferred-work)

## Use this app

Build it as part of a deployment that already runs the console plugin:

```bash
pnpm --filter @deepseek-ai/dsh-enterprise-web build
```

The build writes static assets that the console plugin serves from its configured `distRoot`. A standalone dev server is useful for layout work only; it has no API behind it, so every authenticated view stays empty until it runs against a real console.

## What lives here

- `src/pages/` — login, console sections, and the workspace launcher.
- `src/layouts/` — the console frame and navigation.
- `src/components/` — shared controls used across pages.
- `src/lib/` — the API client and session helpers that call the console routes.

## What does not live here

- Authentication and session issuance, which belong to the console plugin.
- Tenant container lifecycle and the `/t/<team-slug>/harness/` gateway.
- Any administrative authorization rule. The shell hides a control it knows the member cannot use, but hiding is a courtesy, not a permission check; the server re-decides every request.

## Development

```bash
pnpm --filter @deepseek-ai/dsh-enterprise-web dev
pnpm --filter @deepseek-ai/dsh-enterprise-web typecheck
```

Type declarations for React come from the workspace root. This manifest deliberately does not declare `@types/react` or `@types/react-dom`: a package-local copy slows TypeScript JSX checking, and `verify-package-dependencies` reports it as a violation.

## Known limitations and deferred work

- The shell has no test suite of its own. Its behaviour is covered end to end through the console plugin's API tests and the live deployment checks, which exercise the same routes this app calls.
- Layout is fixed to the console's desktop breakpoints; no compact navigation exists for narrow viewports.
