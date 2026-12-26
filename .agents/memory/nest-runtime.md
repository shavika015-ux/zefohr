---
name: NestJS development runtime
description: Dependency injection when running the new platform service through tsx.
---

Use explicit Nest injection tokens for constructor dependencies in code executed
through tsx.

**Why:** tsx's esbuild transform does not emit TypeScript decorator type metadata.
The app can appear to start while constructor dependencies are undefined, with
failures only when a route or scheduled job runs.

**How to apply:** When adding a provider, guard or controller, supply explicit
injection tokens and verify a request through the actual development runtime;
passing tsc alone does not exercise this behavior.
