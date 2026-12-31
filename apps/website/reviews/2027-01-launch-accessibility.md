# Accessibility review for the launch

Scope: the launch website in German and English.

## Automated checks

They run in CI on every pull request and on `main`, in the job `web-suites`:

- axe with the WCAG 2.2 A and AA rules on every page at 320 and 1,280 pixels, without a violation (`e2e/accessibility.spec.ts`).
- No horizontal scrolling at 320 pixels, and with text enlarged to 200 % (`e2e/regression.spec.ts`).
- Search dialog: focus stays inside and returns, also with forced colours and reduced motion (`e2e/access-settings.spec.ts`).
- The not-found page in both languages.

Automated checks find only a part of the possible barriers. They are not an audit.

## Human check

Open. Before the review is recorded: keyboard only, VoiceOver in Safari, 200 % zoom and a narrow window. The date, the reader, the device and the browser version belong here.

## Known limits

The accessibility statement on the site names them: no complete review with assistive technology yet (#217), and an open browser matrix (#276). Windows screen readers were not used.
