# Garmin Auth Extractor & Workout Wizard

Garmin Auth Extractor is a Chrome extension that securely captures your authenticated Garmin Connect session values, lets you reuse existing workouts as AI prompts, and posts freshly generated workouts back to Garmin. A background sync pipeline is also available for exporting six months of wellness data (workouts, daily summaries, heart rate, sleep, stress, body battery, VO₂ max, HRV).

The extension stores everything exclusively in your local browser – nothing leaves the machine until you explicitly download it.

## Highlights

- **Auth capture** – Session cookies, CSRF token, bearer token, and user agent are detected automatically while you browse connect.garmin.com.
- **4-step wizard** – Auth → Load → Prompt → Post guides power users from token capture to publishing workouts with minimal context switching.
- **Workout tooling** – Fetch recent workouts, view details, copy JSON, and push a selection straight into a prompt workspace.
- **JSON guardrails** – Client-side validation ensures every submission includes `workoutName`, `sportType`, and `steps` before reaching Garmin.
- **Versioning toggle** – Optionally append today’s date to `workoutName` during submission for quick version tracking.
- **Persistent workspace** – `chrome.storage.local` retains the last fetched workout, last submitted workout, and the most recent prompt, plus an explicit “Clear session” control.
- **Recipe composer** – Ship with bundled Garmin playbook + exercise catalog so you can render recipe DSL into valid Garmin JSON, validate it, and POST/PUT straight from the wizard.
- **AI job workflow** – Capture goals, export a single AI job file (plus docs), import the model’s assistant output, auto-normalise/validate, and publish workouts in a couple of clicks.
- **Resilient workout fetches** – Automatically falls back across Garmin’s `workout/all`, `workouts`, and user-profile endpoints to surface results even when one API path changes.
- **Quick exports** – One-click env exports for CURL usage and background 6‑month data sync with rate limiting and resumable progress.

## Installation

1. Download or clone this repository locally.
2. Open Chrome and browse to `chrome://extensions/`.
3. Enable **Developer mode** in the top-right corner.
4. Click **Load unpacked** and select the `garmin_access_ext` directory.
5. Sign in to [https://connect.garmin.com/modern/](https://connect.garmin.com/modern/) and open the extension from the toolbar.

## Workflow Overview

1. **Auth** – Confirm the badge is green, optionally reveal shell exports, or clear session data.
2. **Load** – Pull the latest workouts, inspect details, and send a favorite JSON payload to the prompt workspace. A background wellness sync is also available from this step.
3. **Goals & Export** – Capture the user context, export an AI job bundle (JSON + docs), and copy the exact prompt the model must use.
4. **Recipe Studio** – Render a recipe DSL to Garmin JSON, auto-normalise sport types/step order, validate, and edit before posting.
5. **Post** – Validate again (with guardrails + schema), publish (POST) or update (PUT) workouts, and inspect the verification GET.
6. **Import AI Output** – Drop the model’s `assistant_output.json`, auto-normalise, review, and push workouts without leaving the wizard.

## Data & Security Notes

- Authentication values and workout payloads live only in `chrome.storage.local`.
- Tokens are never sent to third parties; fetches and submissions target Garmin endpoints exclusively.
- Host permissions are limited to `https://connect.garmin.com/*`.
- If Garmin returns a 401/403, the UI surfaces an error toast and pauses the flow until you refresh the session.

### Stored Keys

- `authState` – latest token bundle and profile metadata.
- `lastFetchedWorkout` – the most recent workout JSON retrieved from Garmin.
- `lastSubmittedWorkout` – the payload returned after posting a workout.
- `lastWorkoutPrompt` – saved prompt text for quick reuse.
- `userProfileId` – captured from the Garmin profile to support user-scoped workout endpoints.
- `lastSyncResult` / `lastSyncMeta` – optional 6‑month data sync cache.

Use **Clear session** in the Auth step to wipe all of the above in one action.

## Development Notes

- All logic runs client-side (`background.js`, `content.js`, `popup.js`, `utils.js`).
- The service worker is an ES module; hot reload means reloading the extension in `chrome://extensions`.
- Requests are throttled to one per second (`RATE_LIMIT_MS` in `utils.js`) to stay within Garmin limits.

Contributions and suggestions are welcome—extend the wizard with additional datasets, ZIP downloads, or IndexedDB caching as needed.
