# DealMate web app

React 19 + TypeScript + Vite + MUI 9 + TanStack Query + React Router 7, bilingual (Arabic RTL / English LTR).

```bash
npm install
npm run dev        # http://localhost:5173 — proxies /api, /uploads, /socket.io to http://localhost:4000
npm test           # vitest: translation parity, error-code coverage, RTL rendering, session refresh
npm run build      # type-check + production build into dist/
npm run lint
```

## Internationalisation
* Strings live in `src/i18n/en.ts` (source of truth, typed) and `src/i18n/ar.ts`. TypeScript rejects
  unknown keys; `src/i18n/i18n.test.ts` fails if Arabic misses a key, a plural form or an
  interpolation variable, or if an API error code has no translation.
* Plurals are applied to noun phrases (`common.items`, `common.spots`…) that sentences embed, because
  Arabic has six plural forms.
* Direction: `LocaleProvider` sets `<html dir/lang>`, a direction-aware MUI theme and an Emotion cache
  with `stylis-plugin-rtl`, so spacing/alignment mirror automatically. Use `DirIcon` for arrows and
  "open externally" icons, and `Bdi` (dir="auto") for merchant or user text so it keeps its own language.
* Money/dates use Intl with `ar-EG` (Latin digits) or `en-EG`.
* API errors are shown by `code` (`errorText`), validation by `fieldCodes` (`fieldErrors`), and
  notifications from `type` + `params` (`notificationText`), so stored data renders in the reader's language.
* The chosen language is stored in the browser and on the account (`PATCH /api/me { locale }`).

## Sessions
The access token is kept in memory; the refresh token is an httpOnly cookie that rotates on every
refresh. Refreshes are single-flight within a tab and serialised across tabs with the Web Locks API, so
the server's strict token-reuse detection never fires on legitimate use.
