# Dependency security maintenance

Run `npm audit --package-lock-only --audit-level=moderate` after `npm ci` to check the complete dependency graph. CI runs the same audit for pull requests and pushes to `main`.

The current lockfile resolves the affected paths as follows:

- `cross-spawn` resolves to 7.1.2, covering the Windows command and argument injection advisories [GHSA-ghv9-86vm-4v8m](https://github.com/advisories/GHSA-ghv9-86vm-4v8m), [GHSA-m6qr-m48x-3xhh](https://github.com/advisories/GHSA-m6qr-m48x-3xhh), and [GHSA-w3gc-668g-rf8f](https://github.com/advisories/GHSA-w3gc-668g-rf8f).
- Vite is a direct development dependency at `^8.3.7`; the lockfile selects 8.3.7, which fixes [GHSA-p4f5-76q4-ffq7](https://github.com/advisories/GHSA-p4f5-76q4-ffq7) and remains within Vitest's Vite peer range.
- `typescript-eslint` resolves to 8.76.0, which brings the affected `minimatch` path to 11.0.20 and fixes [GHSA-g3hv-75wg-m249](https://github.com/advisories/GHSA-g3hv-75wg-m249) and [GHSA-c859-jr93-m5j4](https://github.com/advisories/GHSA-c859-jr93-m5j4).
- The upstream `@cloudflare/realtimekit` 2.0.4 release still declares `uuid:^8.3.2`. A package-scoped override pins only that SDK's `uuid` dependency to 11.1.1, fixing [GHSA-w5hq-g745-h8pq](https://github.com/advisories/GHSA-w5hq-g745-h8pq). The SDK's root ESM and CommonJS entry points use only `v4()` with no arguments and `validate(string)`; they do not use UUID deep imports. The SDK also exposes a separate `./inlined` entry that embeds UUID implementation code; this dependency override does not rewrite that embedded code. The application uses the SDK root entry point, and should not switch to `./inlined` without separate browser-bundle validation.

Remove the UUID override when an upstream RealtimeKit release declares a supported fixed UUID range or an updated SDK can be adopted after its API and browser-bundle compatibility are verified. The scoped override does not replace the SDK with a fork and does not affect other packages' UUID versions.
