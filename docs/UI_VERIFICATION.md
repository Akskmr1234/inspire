# Responsive UI verification

## Repeatable checks

Use Node 22+ and npm 10+. From the repository root:

```sh
npm ci
npm run typecheck
npm test --workspace @erp/web
npm run build
npx playwright install chromium
npm run test:e2e --workspace @erp/web
```

The browser suite serves the **production build** on port 4173. Build first. To use an
installed Chromium instead of downloading a browser, set
`PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` to its executable. To test an already-running
server, set `E2E_BASE_URL`; Playwright will then leave server management to you.
The default browser suite intercepts API calls with test fixtures; it does not prove
server persistence or permission enforcement. Traces and screenshots are retained on
failure, and the HTML report is in `apps/web/playwright-report`.

Backend regression tests require .NET 10 and Docker for isolated PostgreSQL instances:

```sh
dotnet test backend/ERP.slnx --configuration Release
```

The default checks cover:

- Login at 320, 390, 768, 1024 and 1440 pixels, plus phone landscape, in English and Arabic.
- Light/dark login accessibility with axe and reduced-motion behaviour.
- Required credentials, visibility toggle, remembered company, language switching,
  server failures, password-reset notice, and retry.
- Multi-firm/branch navigation, mobile drawer, list search/clear, fullscreen dialog,
  close confirmation, CSV export, and report filter expansion.
- Long payment-provider actions wrap and remain usable on a 320-pixel phone.
- Unit tests additionally check duplicate submission, password preservation, second-factor
  transition, session restoration of a required password change, and keyboard tab navigation
  in both writing directions.

## Whole-app checks against a disposable API

Never point the live suite at a production database: its workflow test creates and
edits a uniquely named unit and tests withdrawal/restoration. Use the application's
normal seeded development setup, with an isolated PostgreSQL database and a local
signing key. Run the API on port 5199, then:

```sh
E2E_LIVE=1 \
E2E_COMPANY=inspire \
E2E_USERNAME=admin \
E2E_PASSWORD='<disposable administrator password>' \
npm run test:e2e --workspace @erp/web -- live.spec.ts
```

The live suite signs in through the UI, visits all 88 static authenticated routes registered in
`App.tsx` at 320, 390, 768 and 1440 pixels, detects document overflow and render
failures, checks API responses for server errors, and attaches a route report. The legacy
voucher URL is checked against its journal redirect. The 390-pixel sweep also opens
available creation dialogs and checks their bounds, contents, and close controls.
Record-specific routes need representative
records and are covered separately by the existing component and API tests. A route
sweep does not exercise every state or permission combination of every control.
It also checks that simultaneous sign-ins from independent phone and desktop browser
contexts both reach the application.

## Layout decisions

The login uses a two-column branded layout on desktop and a single card on smaller
screens. Entrance and chart animations finish once; the operating system's reduced
motion setting removes them. Native autocomplete remains available, and the keyboard
is not opened automatically on mobile.

Inter, JetBrains Mono, and Noto Sans Arabic are served by the app instead of a remote
stylesheet. Their licenses ship at `/licenses/fonts.txt`. Pinch zoom is enabled.

Shared forms allow narrow grid tracks and wrapping actions. Tables retain their own
horizontal scrollers. Header controls can wrap when company/branch selectors need
space. Dialogs, command search, and list popovers use the available viewport height,
including smaller mobile browser viewports. Save bars account for bottom safe areas.

## Release evidence

Verified on 2026-12-06 in Cloud Environment with Chromium and an isolated PostgreSQL database:

- Frontend: 353 unit/component tests passed (350 in the full run and 3 added
  session-restoration regression tests in a focused run).
- Backend full regression: 644 domain, 262 application, 22 identity, 103 infrastructure,
  and 365 API tests passed. The optional S3 test skipped in that run passed separately
  with the emulator configured.
- After the concurrent-login fix, all 60 focused authentication, MFA, authorization,
  and document-numbering API checks passed, including the new simultaneous-session
  regression. The updated API and test projects built with zero warnings or errors.
- Live browser route checks: all 88 routes passed at each of 320, 390, 768 and 1440
  pixels, including creation-dialog checks at 390 pixels. The real unit
  create/search/edit/withdraw/restore workflow passed.
- All 24 fixture-backed browser interaction checks passed. Simultaneous phone and
  desktop sign-ins also passed against the updated real API.
- The production TypeScript/Vite build and Prettier checks passed.
- Production npm dependencies: no reported vulnerabilities. NuGet, including transitive
  dependencies: no reported vulnerabilities.
- The required-password-change workflow completed through the mobile UI against the real API.
- Four S3 adapter checks passed against a local S3-compatible emulator, including upload,
  read-back, linking, and deletion.

The regression run also found that new branches created identical default document
numbers. New series now use a shared firm/year counter; the API regression creates and
posts purchases in two branches. The base branch's FirmWideNumbering migration consolidates existing same-format branch
series into a firm-wide counter, continuing beyond the highest counter. Distinct custom
branch formats remain separate. Issued document numbers are not rewritten.

Simultaneous sign-ins could previously conflict while updating the account's last-login
timestamp. Authentication now retries that transaction with freshly loaded account data,
rechecking credentials and lockout state. Retries are bounded, and exhausted failures keep
the same generic credential response. The regression checks independent access and refresh
tokens for both sessions. The development seeder also now honours an explicitly disabled
required-password-change setting; the secure default remains enabled.

These checks are release inputs. Live email, MFA providers, production storage, printing
devices, HTTPS/reverse-proxy configuration, and production secrets still need verification
in the intended deployment. These functional checks are not a production load test.
The browser sweep does not claim every possible permission,
data combination, or record-specific state has been exercised.
