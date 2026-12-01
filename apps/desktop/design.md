---
description: "Implementation design for the Desktop shell: process boundaries, enterprise identity, local execution, cloud transport, updates, and current delivery status."
---

# Desktop Design

This document owns the implementation design for the Desktop application. Product intent, milestones, and the long-term enterprise client contract remain in the [enterprise Desktop specification](../../docs/superpowers/specs/2026-11-04-enterprise-desktop-design.md); this page describes how the code in `apps/desktop` realizes the design today and where future work attaches.

## Summary

Desktop is an Electron shell around a local DSH Host. Electron owns windows, native capabilities, enterprise authentication, credential storage, update orchestration, and process lifetime. The Host owns the DSH profile, tools, agent loop, local Browser, and the local Web application. The enterprise cloud remains authoritative for identity, team membership, model access, quota, billing, and policy.

The default application runs as a community build. An enterprise build selects a pinned cloud origin at build time and replaces consumer onboarding with enterprise email/password sign-in. Both flavors use the same local Host and Web application; enterprise mode adds a short-lived access grant, metered model gateway, quota display, and identity-scoped profile isolation.

## Table of Contents

- [System boundaries](#system-boundaries)
- [Process model](#process-model)
- [Startup and lifecycle](#startup-and-lifecycle)
- [Enterprise identity and credential flow](#enterprise-identity-and-credential-flow)
- [Local execution and isolation](#local-execution-and-isolation)
- [Enterprise cloud integration](#enterprise-cloud-integration)
- [Failure handling](#failure-handling)
- [Updates and distribution](#updates-and-distribution)
- [Design rules for future work](#design-rules-for-future-work)
- [Further exploration](#further-exploration)

## System boundaries

```text
┌──────────────────────── Electron main ────────────────────────┐
│ enterprise auth · encrypted refresh credential · updates      │
│ window lifecycle · native APIs · Host IPC · access refresh    │
└───────────────┬───────────────────────────────┬───────────────┘
                │ child-process IPC             │ narrow preload IPC
                ▼                               ▼
┌──────────────────────── DSH Host ─────────────────┐   ┌──────────────────┐
│ local agent loop · tools · terminal · sessions    │   │ application UI   │
│ local Browser · Web server · enterprise routes    │◄──┤ dsh-app://app/   │
└───────────────┬───────────────────────────────────┘   └──────────────────┘
                │ HTTPS / SSE through cloud transport
                ▼
┌────────────────────── Enterprise control plane ──────────────────────┐
│ identity · team · model catalog · metered gateway · billing · policy │
└──────────────────────────────────────────────────────────────────────┘
```

The renderer never receives a refresh credential. The Host never receives the long-lived credential either; it receives only the current short-lived access token, its expiry, the pinned cloud origin, and the signed-in identity summary.

## Process model

**Electron main** is the trust anchor for the desktop process. It selects the build flavor, starts and stops the Host, owns enterprise authentication, encrypts the refresh credential with Electron `safeStorage`, schedules access-token renewal, controls application windows, and brokers native capabilities. Its orchestration starts in [src/main.ts](src/main.ts).

**The Host child** is launched through [src/host-process.ts](src/host-process.ts) and runs the `desktop` DSH profile from [../desktop-host/src/index.ts](../desktop-host/src/index.ts). It binds an OS-assigned loopback port, serves the Web application, and reports an authenticated URL back to Electron over child-process IPC. The Host is replaced on a profile, identity, or release change; it is not reused across enterprise accounts.

**The application renderer** loads the packaged Web entry at `dsh-app://app/`. It receives only the narrow preload bridge declared in [src/ipc.ts](src/ipc.ts); Node integration is disabled, context isolation and the Chromium sandbox remain enabled, and product code reaches native operations only through typed IPC handlers.

**The welcome renderer** is a separate sandboxed window with a fixed preload surface. Community builds show provider-key onboarding. Enterprise builds show the email/password form from [src/client/EnterpriseWelcome.tsx](src/client/EnterpriseWelcome.tsx). The welcome bridge exposes sign-in outcome codes, not tokens or server diagnostics.

## Startup and lifecycle

Community and enterprise selection is sealed into the installed application manifest. A packaged enterprise build declares `dshDesktopBuildFlavor: "enterprise"` and a fixed `dshEnterpriseCloudOrigin`; [src/enterprise-release.ts](src/enterprise-release.ts) rejects a malformed origin, an unsupported flavor, or an environment override in a packaged build. Development may select enterprise mode with `DSH_ENTERPRISE_CLOUD_ORIGIN`.

At startup Electron resolves the build flavor and, in enterprise mode, restores a stored credential by rotating its refresh token. A valid restore starts a Host profile isolated by cloud origin and user id, then opens the workbench. A missing or terminally invalid credential shows the enterprise welcome window instead of starting an anonymous or direct-provider fallback.

Successful sign-in performs these steps:

1. The welcome renderer sends email and password to Electron main through the enterprise bridge.
2. Electron main calls `POST /enterprise/api/desktop/auth/login` on the pinned cloud origin with a device name.
3. The cloud returns a device-bound refresh token, a short-lived access token, and a bootstrap payload.
4. Electron stores the refresh token in the OS-backed encrypted credential store and passes only the access bootstrap to the Host.
5. The Host loads the enterprise runtime, fetches the model catalog, and starts the Web workbench at its authenticated loopback URL.

Sign-out is ordered. The lifecycle stops access renewal, asks the cloud to revoke the current device when reachable, stops the Host, releases registered local resources, and deletes the credential. A terminal authentication failure performs the same local teardown without retrying remote revocation. The serialized lifecycle lives in [src/enterprise-lifecycle.ts](src/enterprise-lifecycle.ts).

## Enterprise identity and credential flow

The cloud issues a device-scoped refresh credential with a 30-day lifetime and a signed access token with a 15-minute lifetime. Refresh rotates the credential and rechecks the user, device, team status, and user-session version. The desktop side stores one encrypted credential file per normalized cloud origin under `userData/enterprise-credentials`; filenames are SHA-256 digests, files are written with owner-only permissions, and plaintext never reaches the renderer or Host environment.

Electron main refreshes shortly before access expiry and retries recoverable transport failures with bounded backoff. The Host can also request a refresh when a cloud call returns `401`. One refresh request is shared by concurrent callers, and the replacement must keep the same profile key, user, and team. The relevant code is in [src/enterprise-auth.ts](src/enterprise-auth.ts), [src/enterprise-credentials.ts](src/enterprise-credentials.ts), [src/enterprise-refresh.ts](src/enterprise-refresh.ts), and [src/host-process.ts](src/host-process.ts).

The Host-side bootstrap service validates every replacement before installing it. It rejects an origin change, a different identity or team, a refresh token, or a password field. The cloud origin passed to the Host is pinned by the application and cannot be changed by a plugin. Validation and lifetime are owned by [../desktop-host/src/enterprise-bootstrap.ts](../desktop-host/src/enterprise-bootstrap.ts).

## Local execution and isolation

Enterprise profiles live under `dshHome/profiles/enterprise/<sha256(origin + user id)>`, as resolved by [src/paths.ts](src/paths.ts). The profile contains the local DSH settings, session store, workspace state, and credentials that belong to that server and user pair. A different server or user therefore gets a different profile and lock path; the community profile remains separate under `profiles/desktop`.

Agent turns, tools, terminal processes, local file access, and the local Browser execute as the signed-in operating-system user. Desktop does not add a second OS sandbox around the Host; the Harness tool and approval policy remains the permission boundary for model-initiated local actions. Enterprise plugins and tools can reach local files only through the normal Host tool permissions.

The Sidebar Browser in Desktop uses an Electron guest managed by [src/browser-guests.ts](src/browser-guests.ts). Each workspace gets an isolated partition; permission requests, device permissions, display capture, and downloads are denied. The guest cannot navigate the application window, and product IPC remains bound to the owned application document.

## Enterprise cloud integration

The local enterprise runtime is mounted by [../../packages/experimental/enterprise-desktop/src/host/runtime.ts](../../packages/experimental/enterprise-desktop/src/host/runtime.ts). It performs three jobs:

- Fetch the authenticated model catalog from `/enterprise/api/desktop/models`.
- Register the local `enterprise-gateway` model provider and route model traffic through the pinned cloud origin.
- Register `/enterprise/api/desktop/billing` for the sidebar quota projection.

The transport in [../../packages/experimental/enterprise-desktop/src/host/cloud-transport.ts](../../packages/experimental/enterprise-desktop/src/host/cloud-transport.ts) accepts only relative `/enterprise/api/desktop/` paths, omits cookies and redirects, allows a fixed request-header set, attaches the current bearer token, and bounds non-streaming responses. A `401` triggers at most one refresh and retry. It does not fall back to a consumer account, a provider API key, or a different origin.

The cloud gateway re-authorizes every request and checks team, plan balance, model access, and channel status before contacting the upstream provider. It meters exact provider usage by request identity and refuses the next request after the team allowance is exhausted. Desktop only displays the latest billing projection; it does not cache a stale balance as authorization to call a model.

The bootstrap currently advertises contracts for team resources, shared Sessions, and enterprise plugin policy at `/enterprise/api/desktop/resources`, `/sessions`, and `/plugins`. Those routes are reserved integration points, not active desktop flows in this checkout. They must be implemented together with server authorization, local cleanup, and read-only sharing semantics before the workbench treats them as available.

## Failure handling

- An unreachable cloud blocks new sign-in, bootstrap, model requests, and cloud mutations; the UI reports an actionable state and never selects a direct provider.
- An expired access token pauses cloud work until Electron main rotates it. A revoked device or changed user-session version tears down the Host and returns to enterprise login.
- A malformed bootstrap, changed cloud origin, or changed identity rejects startup before plugin activation.
- A Host crash reports a fatal diagnostic, stops the current session, and returns to the last durable local checkpoint instead of replaying a side-effecting tool call.
- A failed model request preserves the local Session and surfaces the typed gateway failure; it does not silently retry through another route.
- A failed local cleanup is aggregated after the Host stops so sign-out still removes the credential and reports the resources that could not be released.

## Updates and distribution

Desktop uses the existing signed Electron packaging and auto-update channel described in the [packaging guide](packaging/README.md) and [publication guide](publishing/README.md). An enterprise build pins its cloud origin and minimum supported client version; the cloud may require an update during bootstrap but cannot change the installed origin.

Update installation is coordinated with local work. Electron asks the Host to inspect active tasks, waits for API admission to drain, and stops the Host only after the user confirms. A failed installation restores the previous Host and leaves the credential and enterprise data intact.

## Design rules for future work

- Keep the refresh credential in Electron main. Do not add it to preload APIs, renderer state, URLs, logs, plugin environments, or Host IPC messages.
- Extend enterprise behavior through Host plugins and documented extension points; do not fork the agent loop for enterprise-only branches.
- Validate every new cloud response at the process or wire boundary and fail closed when identity, origin, team, quota, or policy is unavailable.
- Treat local task state as private to one enterprise profile. Cleanup for materialized team resources must register with the enterprise lifecycle and run before the credential is removed.
- A new cloud endpoint needs a typed client contract, server re-authorization, failure behavior, and tests for the revoked, expired, and changed-identity paths in the same change.
- Keep community Desktop behavior independent of enterprise packages; enterprise code may depend on shared Desktop infrastructure, but shared infrastructure must not require an enterprise release.

## Further exploration

- [Desktop README](README.md): application behavior, development, packaging, and release operations.
- [Enterprise Desktop package](../../packages/experimental/enterprise-desktop/README.md): Host routes, cloud transport, and quota UI.
- [Enterprise Desktop specification](../../docs/superpowers/specs/2026-11-04-enterprise-desktop-design.md): product intent, security objectives, and delivery milestones.
- [Desktop Host entry](../desktop-host/src/index.ts): profile launch, enterprise bootstrap, and desktop-native Host controls.

## Dev Note

None.
