# EV theme: what changed

The project now presents the **EV interface**. No feature was removed.

## Changed
- **Look:** new `frontend/ev-theme.css` + `frontend/ev-theme.js` (loaded last, so they sit on top of the old styles). Red/blue HUD, Orbitron + Rajdhani fonts, web background, scanlines, spider reactor on the home screen that reacts to listening / processing / speaking, boot sequence (once per session, tap to skip), header clock.
- **Colours:** every purple / mint / cyan in the app, settings, connectors, admin, website and effects CSS was recoloured to EV red and blue (hue shift only).
- **Name:** visible text KALKI / Kalki / Jarvis -> **EV**. Logo -> EV spider (app, website, Android icon).
- **Android:** app name "EV", original vector icon, notification icon, and "Hey EV"/"Stop EV" voice commands.
- **AI chat:** replies use the EV backend; the obsolete client-side Gemini API-key panel is removed. Existing browser storage is left untouched.
- **Android app:** its verified startup URL is `https://ev-pa-frontend.vercel.app/`; Android build settings now use EV names.

## Compatibility names retained
Legacy file names, CSS classes, and storage keys remain where they are needed for existing data and styles. Android now exposes `EVNative` and `EVAdvanced` bridges with EV event names. The Android package remains `com.evassistant.mobile`; backend routes are unchanged. Android URL build settings use `EV_START_URL` and `EV_BACKEND_URL`.

## Point these at YOUR hosting
The assistant, Android wrapper, admin dashboard, and connector status page use the canonical EV backend at `https://ev-pa-backend.onrender.com`. Personal memory and agent records require the configured PostgreSQL `DATABASE_URL`; the API reports when durable storage is unavailable.

## Known leftovers
- The "Visual effects" lab (`frontend/effects`) keeps its own colours inside its compiled bundle.
- Legacy CSS and class names remain only where necessary for existing frontend compatibility; they do not determine the visible EV identity.
- Fonts load from Google Fonts, so they need internet (system fonts are the fallback).
