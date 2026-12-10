# ZefoHR platform web

The approved portal design, integrated as a separate npm workspace while leaving
the marketing site in place.

## Run

From the repository root:

```sh
npm install
npm run dev:platform-api
npm run dev:platform-web
# Also run the existing website workflow.
```

Open `/platform/` on the existing website origin. Use `/platform/login` for
platform accounts and `/platform/set-password` for password setup.
The website admin login is unchanged and does not sign in to this platform.

The frontend listens on port 5173 in development. The existing website proxies
`/platform/` to this service and `/platform/api/v1` to the separate platform API.
Production serves this workspace's built files directly from the website
process; the API remains a separate service configured by `PLATFORM_API_URL`.

All browser API calls are relative. Never put database credentials, signing
secrets or privileged website API keys into Vite variables or browser storage.
Access/refresh tokens are HttpOnly cookies. CSRF tokens stay in memory.

## Included views

- Responsive approved navy/cyan shell with the real ZefoHR logo.
- Setup, unavailable, signed-out and session-expired states.
- Sign in, password setup and setup-link resend forms.
- Overview and subscription status/module/seat details.
- Payment filters, cursor pagination, transaction-detail drawer.
- CSV export and invoice PDF downloads from the authenticated API.
- Employee navigation without billing screens.

Module cards show actual subscription entitlements, not claims that the later
attendance/payroll applications are operational. Plan-change requests currently
open a support email and never pretend to change a plan or collect money.

There is no demo login or production authentication bypass.

## Build and tests

```sh
npm run build --workspace=@workspace/platform-web
npm test --workspace=@workspace/platform-web
npm run test:proxy --workspace=@workspace/platform-web
```

Browser tests require a running development service. They use intercepted
fixtures in the **test process only**; the application has no mock-data fallback.
Playwright uses the prewrapped Chromium on Replit and its standard installed
browser elsewhere. Test output goes to the ignored `generated-artifacts/` folder.
