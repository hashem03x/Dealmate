# DealMate web app

React 19 + TypeScript + Vite + MUI 9 + TanStack Query + React Router 7, bilingual (Arabic RTL / English LTR).

```bash
npm install
npm run dev        # http://localhost:5173 — proxies /api, /uploads, /socket.io to http://localhost:4000
npm test           # vitest: translation parity, error-code coverage, RTL rendering, session refresh
npm run build      # type-check + production build into dist/
npm run lint
```

## Public website and the app
* `/`, `/merchants`, `/how-it-works`, plus sign-in/registration pages, are the public website
  (`src/features/site`, `PublicLayout`). It uses Quantico for Latin text, Reem Kufi for large Arabic
  headings and Readex Pro for Arabic text; the app keeps its own theme.
* `/` is the landing page only for visitors who aren't signed in: signed-in customers go to `/discover`
  (the deals feed, formerly at `/`), merchants to `/merchant`, and the installed app (`/?source=pwa`) opens
  `/discover`. `/merchants` and `/how-it-works` stay reachable when signed in.
* Application screens are code-split (`lazy` routes in `src/app/router.tsx`), so website visitors don't
  download them.
* Website copy lives in `src/i18n/site.en.ts` / `site.ar.ts` (under `site.*`); page metadata in
  `src/features/site/meta.ts`, shared with the build (see `vite.config.ts`). `?lang=en|ar` in the address
  selects the language.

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
