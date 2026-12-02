# PR 229 — local demo evidence

Playwright Chromium, 390 × 844 CSS pixels, mobile/touch emulation against the local PR development server and a disposable seeded SQLite database. No sale submitted. Demo till opened and illustrative low/out/cost balances prepared only in the local fixture. The small Next.js development indicator is not part of the production UI.

- 01–04: empty till, focused search, fullscreen Cart (Continue to payment), Payment (Complete Cash Sale).
- 05: payment after injecting a synthetic visualViewport height of 450px and dispatching resize. This tests the viewport hook, not an OS keyboard. Completion button bounds were x=74.375, y=394, width=299.625, height=44; bottom=438 within the simulated 450px viewport.
- 06–10: inventory summary, low/out/cost filter routes, unfiltered product search.
- measurements.json: measured viewport/document widths and visible input font sizes.

The cart step intentionally uses Continue to payment rather than a direct sale action; the payment step owns completion. No physical iPhone/Android test, master comparison, restaurant browser run, or sale recording is claimed.
