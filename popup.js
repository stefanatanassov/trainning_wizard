import {
  getDefaultDateRange,
  parseRangeFromInputs,
  formatDateForDisplay,
  humanizeRange,
  generateFilename
} from "./utils.js";
import {
  initPlaybook,
  listRecipes,
  getRecipeById,
  toGarminFromRecipe,
  validateWorkoutJson,
  validateAssistantOutput,
  searchExercises,
  getExercises,
  getPlaybook,
  getPlaybookRaw,
  getExerciseCatalogRaw
} from "./playbook.js";
import { fastGateCheck, findFlattenedFieldViolations } from "./fastGates.js";
import JSZip from "./vendor/jszip.min.js";
import { buildGolden } from "./golden.js";

const JOB_VERSION = "0.4.1";
const STEP_ORDER = ["auth", "load", "goals", "prompt", "post", "import"];
const SPORT_TYPES = {
  hiit: { sportTypeId: 9, sportTypeKey: "hiit" },
  strength_training: { sportTypeId: 17, sportTypeKey: "strength_training" }
};
const DEFAULT_PROMPT_TEMPLATE = `You are a workout composer. Read the provided userContext JSON and the attached Garmin documents.
Return JSON ONLY in the exact "assistant_output.json" format shown below. No prose, markdown, or comments.

ATTACHMENTS
- Garmin Playbook: assets/garmin_workout_playbook.json
- Exercise Catalog: assets/exercise_catalog_full.json

USER CONTEXT
{{STRINGIFIED_USER_CONTEXT_JSON}}

GOAL
Design up to 3 workouts that satisfy the user's goal, constraints, and preferences. Use the DSL defined in PLAYBOOK.dsl, then map each workout to Garmin JSON via PLAYBOOK.rendererRules. If you emit DSL only, still include both DSL and rendered Garmin JSON in the response.

RULES
0) Include BOTH sportTypeId and sportTypeKey at the top level AND inside every segment's sportType. Default: hiit (id 9). Use strength_training (id 17) only when clearly strength-focused.
1) Use catalog exercises only (key + category). Do not invent keys.
2) Warm-up and Cool-down MUST exist and include a valid exercise (fallback: PLAYBOOK.dsl.defaults.benignExercise).
3) stepType ids: warmup=1, cooldown=2, interval=3, rest=5, repeat=6.
4) endCondition ids: lap.button=1, time=2 (seconds), iterations=7, reps=10.
5) Targets: no.target=1 or heart.rate.zone=4. If heart.rate.zone, include zoneNumber 1..5.
6) Use positive numbers only (time in seconds, reps integer > 0, iterations > 0).
7) Respect the user's constraints (sessionMinutesMax, etc.).
8) DSL steps must use {"mode":"time","value":<seconds>} or {"mode":"reps","value":<int>} (NEVER "valueSec").
9) Garmin JSON MUST use nested objects (stepType/endCondition/targetType). Do NOT emit flattened fields like stepTypeId, durationTypeId, durationValue, targetTypeId.
10) Model repeat patterns as RepeatGroupDTO with child steps & iterations per PLAYBOOK.rendererRules.
11) REQUIRED: "subSportType":"GENERIC" at the top level; each segment's sportType MUST mirror the top-level.
12) Ordering: "stepOrder" contiguous within each segment; child steps inside a repeat start at 1..M.
13) If "weightValue" is present, include "weightUnit":{"unitKey":"kilogram"}.
14) Warmup/interval/cooldown steps MUST include both "exerciseName" and "category" from the catalog.

assistant_output.json FORMAT (RETURN THIS ONLY)
{
  "workouts": [
    {
      "name": "Descriptive title",
      "dsl": {
        "sport": "hiit",
        "warmup": { "timeSec": 300, "exercise": { "key": "_3_WAY_CALF_RAISE", "category": "CALF_RAISE" } },
        "block": {
          "type": "repeat",
          "iterations": 10,
          "work": { "mode": "reps", "value": 8, "exercise": { "key": "<CATALOG_KEY>", "category": "<CAT>" }, "weightKg": 30, "hrZone": 2 },
          "rest": { "timeSec": 60 }
        },
        "cooldown": { "timeSec": 300, "exercise": { "key": "_3_WAY_CALF_RAISE", "category": "CALF_RAISE" } }
      },
      "garminJson": {
        "workoutName": "Descriptive title",
        "sportType": { "sportTypeId": 9, "sportTypeKey": "hiit" },
        "subSportType": "GENERIC",
        "workoutSegments": [
          {
            "segmentOrder": 1,
            "sportType": { "sportTypeId": 9, "sportTypeKey": "hiit" },
            "workoutSteps": [
              {
                "type": "ExecutableStepDTO",
                "stepOrder": 1,
                "stepType": { "stepTypeId": 1, "stepTypeKey": "warmup" },
                "endCondition": { "conditionTypeId": 2, "conditionTypeKey": "time" },
                "endConditionValue": 300,
                "targetType": { "workoutTargetTypeId": 1, "workoutTargetTypeKey": "no.target" },
                "exerciseName": "_3_WAY_CALF_RAISE",
                "category": "CALF_RAISE",
                "description": "Warm-up 5:00"
              },
              {
                "type": "RepeatGroupDTO",
                "stepOrder": 2,
                "stepType": { "stepTypeId": 6, "stepTypeKey": "repeat" },
                "numberOfIterations": 10,
                "workoutSteps": [
                  {
                    "type": "ExecutableStepDTO",
                    "stepOrder": 1,
                    "stepType": { "stepTypeId": 3, "stepTypeKey": "interval" },
                    "endCondition": { "conditionTypeId": 10, "conditionTypeKey": "reps" },
                    "endConditionValue": 8,
                    "targetType": { "workoutTargetTypeId": 4, "workoutTargetTypeKey": "heart.rate.zone" },
                    "zoneNumber": 2,
                    "exerciseName": "<CATALOG_KEY>",
                    "category": "<CAT>",
                    "weightValue": 30,
                    "weightUnit": { "unitKey": "kilogram" },
                    "description": "Work 8 reps (Z2)"
                  },
                  {
                    "type": "ExecutableStepDTO",
                    "stepOrder": 2,
                    "stepType": { "stepTypeId": 5, "stepTypeKey": "rest" },
                    "endCondition": { "conditionTypeId": 2, "conditionTypeKey": "time" },
                    "endConditionValue": 60,
                    "targetType": { "workoutTargetTypeId": 1, "workoutTargetTypeKey": "no.target" },
                    "description": "Rest 1:00"
                  }
                ],
                "endCondition": { "conditionTypeId": 7, "conditionTypeKey": "iterations" }
              },
              {
                "type": "ExecutableStepDTO",
                "stepOrder": 3,
                "stepType": { "stepTypeId": 2, "stepTypeKey": "cooldown" },
                "endCondition": { "conditionTypeId": 2, "conditionTypeKey": "time" },
                "endConditionValue": 300,
                "targetType": { "workoutTargetTypeId": 1, "workoutTargetTypeKey": "no.target" },
                "exerciseName": "_3_WAY_CALF_RAISE",
                "category": "CALF_RAISE",
                "description": "Cool-down 5:00"
              }
            ]
          }
        ]
      }
    }
  ],
  "meta": { "playbookVersion": "<exactly PLAYBOOK.playbookVersion>" }
}

Return the JSON document only. If any self-check fails, fix and re-emit JSON (still JSON-only, no explanations).`;
const OUTPUT_CONTRACT_NOTES = [
  "Return the JSON document only.",
  "Do not include prose, markdown, or comments."
];
const README_TEXT = `Drop ALL files into your AI chat alongside this prompt.txt.
Ask the AI to return JSON ONLY in assistant_output.json format.
Then paste the AI’s JSON back into the extension Import → POST to Garmin.`;
const INLINE_DEFAULT_EXERCISE_LIMIT = 20;
const INLINE_EXERCISE_PER_CATEGORY_LIMIT = 10;
const INLINE_CATEGORY_OPTION_LIMIT = 30;

const BADGE_CLASSES = ["badge-pending", "badge-success", "badge-error"];
const TOAST_TIMEOUT_MS = 3500;

const select = (id) => document.getElementById(id);

const elements = {
  statusBadge: select("statusBadge"),
  clearSessionBtn: select("clearSessionBtn"),
  stepButtons: Array.from(document.querySelectorAll(".stepper .step-btn")),
  stepSections: Array.from(document.querySelectorAll("section.step")),
  authStatus: select("authStatus"),
  profileName: select("profileName"),
  lastValidated: select("lastValidated"),
  authHint: select("authHint"),
  showExportsBtn: select("showExportsBtn"),
  hideExportsBtn: select("hideExportsBtn"),
  copyExportsBtn: select("copyExportsBtn"),
  exportsOutput: select("exportsOutput"),
  exportActions: select("exportActions"),
  refreshWorkoutsBtn: select("refreshWorkoutsBtn"),
  refreshWorkoutListBtn: select("refreshWorkoutListBtn"),
  sendToPromptBtn: select("sendToPromptBtn"),
  copyWorkoutBtn: select("copyWorkoutBtn"),
  postWorkoutBtn: select("postWorkoutBtn"),
  updateWorkoutBtn: select("updateWorkoutBtn"),
  fetchWorkoutBtn: select("fetchWorkoutBtn"),
  syncBtn: select("syncBtn"),
  cancelBtn: select("cancelBtn"),
  progressSection: select("progressSection"),
  progressMessage: select("progressMessage"),
  progressFill: select("progressFill"),
  summarySection: select("summarySection"),
  summaryContent: select("summaryContent"),
  downloadBtn: select("downloadBtn"),
  startDate: select("startDate"),
  endDate: select("endDate"),
  workoutList: select("workoutList"),
  workoutOutput: select("workoutOutput"),
  workoutTextarea: select("workoutTextarea"),
  versionWithDate: select("versionWithDate"),
  workoutIdInput: select("workoutIdInput"),
  preferredSportRadios: Array.from(document.querySelectorAll('input[name="preferredSport"]')),
  recipeSelect: select("recipeSelect"),
  recipeTextarea: select("recipeTextarea"),
  copyRecipeBtn: select("copyRecipeBtn"),
  loadRecipeBtn: select("loadRecipeBtn"),
  savePromptBtn: select("savePromptBtn"),
  renderRecipeBtn: select("renderRecipeBtn"),
  renderedOutput: select("renderedOutput"),
  validateRenderedBtn: select("validateRenderedBtn"),
  copyRenderedBtn: select("copyRenderedBtn"),
  sendRenderedToPostBtn: select("sendRenderedToPostBtn"),
  validateBtn: select("validateBtn"),
  sendImportedToPostBtn: select("sendImportedToPostBtn"),
  importFileInput: select("importFileInput"),
  resetImportBtn: select("resetImportBtn"),
  importStatus: select("importStatus"),
  importedWorkoutsContainer: select("importedWorkoutsContainer"),
  importedPreview: select("importedPreview"),
  copyPromptBtn: select("copyPromptBtn"),
  exportJobBtn: select("exportJobBtn"),
  inlineDocsCheckbox: select("inlineDocsCheckbox"),
  jobPreview: select("jobPreview"),
  exportBundleBtn: select("exportBundleBtn"),
  copyInlinePromptBtn: select("copyInlinePromptBtn"),
  inlineCategorySelect: select("inlineCategorySelect"),
  goalInput: select("goalInput"),
  availabilityInput: select("availabilityInput"),
  equipmentInput: select("equipmentInput"),
  constraintMinutes: select("constraintMinutes"),
  constraintNoImpact: select("constraintNoImpact"),
  prefFasted: select("prefFasted"),
  prefLowCarb: select("prefLowCarb"),
  prefWarmCool: select("prefWarmCool"),
  profileSex: select("profileSex"),
  profileAge: select("profileAge"),
  profileWeight: select("profileWeight"),
  exerciseSearch: select("exerciseSearch"),
  exerciseOptions: select("exerciseOptions"),
  toast: select("toast")
};

const state = {
  activeStep: STEP_ORDER[0],
  auth: null,
  syncInProgress: false,
  recentWorkouts: [],
  workoutSource: null,
  selectedWorkoutId: null,
  selectedWorkout: null,
  workoutState: {
    lastFetchedWorkout: null,
    lastSubmittedWorkout: null,
    lastWorkoutPrompt: null
  },
  playbook: null,
  recipes: [],
  renderedWorkout: null,
  preferredSport: "hiit",
  recipeDirty: false,
  editorDirty: false,
  importedWorkouts: [],
  selectedImportedIndex: null,
  jobPayload: null,
  jobTemplate: null,
  promptTemplate: null,
  compiledPrompt: "",
  lastSyncMeta: null,
  lastFilename: null,
  toastTimeout: null,
  inlineCategoryOptions: [],
  selectedInlineCategories: []
};

const sendMessage = (payload) =>
  new Promise((resolve, reject) => {
    if (!chrome?.runtime?.sendMessage) {
      reject(new Error("Runtime messaging unavailable"));
      return;
    }
    try {
      chrome.runtime.sendMessage(payload, (response) => {
        const error = chrome.runtime.lastError;
        if (error) {
          reject(new Error(error.message));
          return;
        }
        resolve(response);
      });
    } catch (error) {
      reject(error);
    }
  });

const formatTimestamp = (timestamp) => {
  if (!timestamp) {
    return "–";
  }
  const date = new Date(timestamp);
  if (Number.isNaN(date.getTime())) {
    return "–";
  }
  return date.toLocaleString();
};

const setBadge = (status, text) => {
  const badge = elements.statusBadge;
  if (!badge) {
    return;
  }
  badge.textContent = text;
  BADGE_CLASSES.forEach((cls) => {
    badge.classList.toggle(cls, cls === `badge-${status}`);
  });
  badge.classList.add("badge");
};

const showToast = (message, isError = false) => {
  if (!message) {
    return;
  }
  const toast = elements.toast;
  if (!toast) {
    return;
  }
  if (state.toastTimeout) {
    clearTimeout(state.toastTimeout);
    state.toastTimeout = null;
  }
  toast.textContent = message;
  toast.classList.toggle("error", Boolean(isError));
  toast.classList.remove("hidden");
  toast.classList.add("visible");
  const timeout = isError ? TOAST_TIMEOUT_MS + 1500 : TOAST_TIMEOUT_MS;
  state.toastTimeout = setTimeout(() => {
    toast.classList.remove("visible");
    toast.classList.remove("error");
    state.toastTimeout = null;
  }, timeout);
};

const updateStepper = () => {
  const activeStep = STEP_ORDER.includes(state.activeStep) ? state.activeStep : STEP_ORDER[0];

  if (state.activeStep !== activeStep) {
    state.activeStep = activeStep;
  }

  const sectionsSource = elements?.stepSections;
  const sections =
    sectionsSource && typeof sectionsSource.forEach === "function"
      ? sectionsSource
      : Array.from(document.querySelectorAll("section.step"));

  sections.forEach((section) => {
    if (!section) {
      return;
    }
    const step =
      section.dataset.step || (typeof section.id === "string" ? section.id.replace(/^step-/, "") : "");
    if (!step) {
      return;
    }
    section.classList.toggle("active", step === activeStep);
    section.classList.toggle("hidden", step !== activeStep);
  });

  const buttonsSource = elements?.stepButtons;
  const buttons =
    buttonsSource && typeof buttonsSource.forEach === "function"
      ? buttonsSource
      : Array.from(document.querySelectorAll(".stepper .step-btn"));

  buttons.forEach((button) => {
    if (!button) {
      return;
    }
    const step = button.dataset.step || "";
    button.classList.toggle("active", step === activeStep);
    button.disabled = step === activeStep;
  });
};

const setActiveStep = (step) => {
  if (!STEP_ORDER.includes(step)) {
    return;
  }
  state.activeStep = step;
  updateStepper();
};

const updateAuthPanel = (auth) => {
  state.auth = auth;
  const authenticated = auth?.authenticated;

  if (!auth) {
    setBadge("pending", "Checking…");
    elements.authStatus.textContent = "Unknown";
    elements.profileName.textContent = "–";
    elements.lastValidated.textContent = "–";
    elements.authHint.textContent = "Open connect.garmin.com and interact with the page to capture a session.";
    elements.showExportsBtn.disabled = true;
    elements.clearSessionBtn.disabled = false;
    return;
  }

  if (authenticated) {
    setBadge("success", "Authenticated");
    elements.authStatus.textContent = "✅ Authenticated";
    elements.authHint.textContent = "You’re signed in. Move to Load → Prompt → Post.";
  } else {
    setBadge("error", "Not authenticated");
    elements.authStatus.textContent = "❌ Not authenticated";
    elements.authHint.textContent = auth.error
      ? auth.error
      : "Visit connect.garmin.com, sign in, and open the extension again.";
  }

  elements.profileName.textContent = auth.displayName || "Pending capture";
  elements.lastValidated.textContent = formatTimestamp(auth.lastValidated);
  elements.showExportsBtn.disabled = !authenticated;
  elements.clearSessionBtn.disabled = false;

  const disableWorkflow = !authenticated;
  elements.refreshWorkoutsBtn.disabled = disableWorkflow;
  elements.refreshWorkoutListBtn.disabled = disableWorkflow;
  elements.sendToPromptBtn.disabled = disableWorkflow;
  elements.copyWorkoutBtn.disabled = disableWorkflow;
  elements.postWorkoutBtn.disabled = disableWorkflow;
  elements.updateWorkoutBtn.disabled = disableWorkflow;
  elements.fetchWorkoutBtn.disabled = disableWorkflow;
  elements.syncBtn.disabled = disableWorkflow || state.syncInProgress;
};

const hideExports = () => {
  elements.exportsOutput.textContent = "";
  elements.exportsOutput.classList.add("hidden");
  elements.exportActions.classList.add("hidden");
};

const copyExports = async () => {
  const text = elements.exportsOutput.textContent?.trim();
  if (!text) {
    showToast("Nothing to copy.", true);
    return;
  }

  try {
    await navigator.clipboard.writeText(text);
    showToast("Auth exports copied.");
  } catch (error) {
    showToast("Copy failed. Select and copy manually.", true);
  }
};

const showExports = async () => {
  if (!state.auth?.authenticated) {
    showToast("Sign in to Garmin first.", true);
    return;
  }

  try {
    elements.showExportsBtn.disabled = true;
    const response = await sendMessage({ type: "getAuthData" });
    if (!response?.ok) {
      throw new Error(response?.error || "Unable to retrieve auth data.");
    }

    const lines = [
      `export COOKIE='${(response.cookies || "").replace(/'/g, `'\\''`)}'`,
      `export CSRF='${(response.csrfToken || "").replace(/'/g, `'\\''`)}'`,
      `export UA='${(response.userAgent || "").replace(/'/g, `'\\''`)}'`
    ];
    if (response.bearerToken) {
      lines.splice(2, 0, `export BEARER='${response.bearerToken.replace(/'/g, `'\\''`)}'`);
    }

    const exportText = lines.join("\n");
    elements.exportsOutput.textContent = exportText;
    elements.exportsOutput.classList.remove("hidden");
    elements.exportActions.classList.remove("hidden");
  } catch (error) {
    showToast(error.message || "Failed to load auth exports.", true);
  } finally {
    elements.showExportsBtn.disabled = !state.auth?.authenticated;
  }
};

const renderWorkoutList = () => {
  const list = elements.workoutList;
  list.innerHTML = "";

  if (!state.recentWorkouts.length) {
    const empty = document.createElement("li");
    empty.textContent = "No workouts loaded yet.";
    empty.style.fontStyle = "italic";
    list.appendChild(empty);
    return;
  }

  state.recentWorkouts.forEach((workout) => {
    const item = document.createElement("li");
    item.dataset.id = workout.workoutId || workout.id;
    const name = workout.workoutName || workout.name || "Unnamed workout";
    const sport = workout.sportType?.sportTypeKey || workout.sportType || "Unknown sport";
    const updated =
      workout.lastUpdateDate || workout.updateDate || workout.createdDate || workout.createDate;
    const displayDate = updated ? new Date(updated).toLocaleString() : "Unknown time";

    const titleEl = document.createElement("span");
    titleEl.textContent = name;

    const metaEl = document.createElement("span");
    metaEl.className = "workout-meta";
    metaEl.innerHTML = `<span>${sport}</span><span>${displayDate}</span>`;

    item.appendChild(titleEl);
    item.appendChild(metaEl);

    if (String(state.selectedWorkoutId) === String(item.dataset.id)) {
      item.classList.add("active");
    }

    item.addEventListener("click", () => selectWorkout(item.dataset.id));
    list.appendChild(item);
  });
};

const renderWorkoutDetails = (workout) => {
  if (!workout) {
    elements.workoutOutput.textContent = "Select a workout to load details.";
    return;
  }
  elements.workoutOutput.textContent = JSON.stringify(workout, null, 2);
};

const selectWorkout = async (workoutId) => {
  if (!workoutId) {
    showToast("Workout id missing.", true);
    return;
  }

  try {
    const response = await sendMessage({ type: "getWorkoutDetail", workoutId });
    if (!response?.ok) {
      throw new Error(response?.error || "Failed to fetch workout.");
    }
    state.selectedWorkoutId = workoutId;
    state.selectedWorkout = response.workout;
    renderWorkoutList();
    renderWorkoutDetails(state.selectedWorkout);
    showToast("Workout loaded.");
  } catch (error) {
    showToast(error.message || "Unable to load workout.", true);
  }
};

const loadRecentWorkouts = async () => {
  if (!state.auth?.authenticated) {
    showToast("Sign in before loading workouts.", true);
    return;
  }

  try {
    elements.refreshWorkoutsBtn.disabled = true;
    elements.refreshWorkoutListBtn.disabled = true;
    const response = await sendMessage({ type: "listWorkouts", limit: 20 });
    if (!response?.ok) {
      throw new Error(response?.error || "Unable to load workouts.");
    }
    state.recentWorkouts = response.workouts || [];
    state.workoutSource = response.source || null;

    const selectedStillExists = state.selectedWorkoutId
      ? state.recentWorkouts.some(
          (item) => String(item.workoutId || item.id) === String(state.selectedWorkoutId)
        )
      : false;

    if (!selectedStillExists) {
      state.selectedWorkoutId = null;
      state.selectedWorkout = state.workoutState.lastFetchedWorkout || null;
      renderWorkoutDetails(state.selectedWorkout);
    }

    renderWorkoutList();
    if (state.recentWorkouts.length) {
      const sourceLabel = state.workoutSource ? ` via ${state.workoutSource}` : "";
      showToast(`Loaded ${state.recentWorkouts.length} workouts${sourceLabel}.`);
    } else {
      showToast("No workouts returned for your account.");
    }
  } catch (error) {
    showToast(error.message || "Failed to load workouts.", true);
  } finally {
    elements.refreshWorkoutsBtn.disabled = !state.auth?.authenticated;
    elements.refreshWorkoutListBtn.disabled = !state.auth?.authenticated;
  }
};

const copyWorkout = async () => {
  if (!state.selectedWorkout) {
    showToast("Load a workout first.", true);
    return;
  }

  try {
    await navigator.clipboard.writeText(JSON.stringify(state.selectedWorkout, null, 2));
    showToast("Workout JSON copied.");
  } catch (error) {
    showToast("Copy failed.", true);
  }
};

const sendWorkoutToPost = () => {
  const source =
    state.selectedWorkout ||
    state.workoutState.lastFetchedWorkout ||
    (state.recentWorkouts.length ? state.recentWorkouts[0] : null);

  if (!source) {
    showToast("No workout data available yet.", true);
    return;
  }

  const json = JSON.stringify(source, null, 2);
  elements.workoutTextarea.value = json;
  state.editorDirty = true;
  showToast("Workout JSON copied into editor.");
};

const updateProgress = (payload) => {
  if (!payload) {
    elements.progressMessage.textContent = "Waiting…";
    elements.progressFill.style.width = "0%";
    return;
  }

  const { stage, message, completed, total } = payload;
  const percent = total ? Math.min(100, Math.round((completed / total) * 100)) : 0;

  elements.progressMessage.textContent = message || stage || "Working…";
  elements.progressFill.style.width = `${percent}%`;
};

const toggleProgress = (show) => {
  elements.progressSection.classList.toggle("hidden", !show);
};

const updateSummary = (meta) => {
  if (!meta) {
    elements.summarySection.classList.add("hidden");
    elements.downloadBtn.disabled = true;
    state.lastFilename = null;
    return;
  }

  const datasetTotals = meta.totals?.datasets || {};
  const rows = [
    { label: "Range", value: humanizeRange({ startDate: meta.startDate, endDate: meta.endDate }) },
    { label: "Fetched", value: new Date(meta.fetchedAt).toLocaleString() },
    { label: "Workouts", value: String(meta.totals?.workouts ?? 0) }
  ];

  Object.keys(datasetTotals).forEach((key) => {
    rows.push({
      label: key,
      value: String(datasetTotals[key])
    });
  });

  if (meta.totals?.errors) {
    rows.push({
      label: "Errors",
      value: String(meta.totals.errors)
    });
  }

  elements.summaryContent.innerHTML = rows
    .map(
      (row) =>
        `<div class="summary-row"><span class="label">${row.label}</span><span class="value">${row.value}</span></div>`
    )
    .join("");

  elements.summarySection.classList.remove("hidden");
  elements.downloadBtn.disabled = false;
};

const handleDownload = async () => {
  try {
    const response = await sendMessage({ type: "requestLatestData" });
    if (!response?.ok || !response.data) {
      showToast("No sync data available to download.", true);
      return;
    }

    const data = response.data;
    const meta = response.meta || state.lastSyncMeta;
    const filename =
      state.lastFilename ||
      (meta ? generateFilename("garmin-sync", meta.startDate, meta.endDate) : "garmin-sync.json");

    const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);

    showToast(`Downloaded ${filename}`);
  } catch (error) {
    showToast(error.message || "Failed to download data.", true);
  }
};

const handleSyncStart = () => {
  state.syncInProgress = true;
  elements.syncBtn.disabled = true;
  elements.cancelBtn.classList.remove("hidden");
  elements.cancelBtn.disabled = false;
  toggleProgress(true);
  updateProgress({ completed: 0, total: 1, message: "Preparing sync…" });
};

const handleSyncComplete = (payload) => {
  state.syncInProgress = false;
  state.lastFilename = payload?.filename || null;
  elements.syncBtn.disabled = !state.auth?.authenticated;
  elements.cancelBtn.classList.add("hidden");
  elements.cancelBtn.disabled = true;
  toggleProgress(false);

  if (payload?.meta) {
    state.lastSyncMeta = payload.meta;
    updateSummary(payload.meta);
    showToast("Sync completed successfully.");
  }
};

const handleSyncError = (payload) => {
  state.syncInProgress = false;
  elements.syncBtn.disabled = !state.auth?.authenticated;
  elements.cancelBtn.classList.add("hidden");
  elements.cancelBtn.disabled = true;
  toggleProgress(false);
  updateProgress(null);
  showToast(payload?.message || "Sync failed.", true);
};

const handleSyncRequest = async () => {
  try {
    const range = parseRangeFromInputs(elements.startDate.value, elements.endDate.value);
    const response = await sendMessage({ type: "startSync", range });
    if (!response?.ok) {
      throw new Error(response?.error || "Unable to start sync.");
    }
    handleSyncStart();
  } catch (error) {
    showToast(error.message || "Start sync failed.", true);
  }
};

const handleCancelSync = async () => {
  try {
    await sendMessage({ type: "cancelSync" });
  } catch (error) {
    showToast(error.message || "Unable to cancel sync.", true);
  }
};

const initDateInputs = () => {
  const today = new Date().toISOString().slice(0, 10);
  elements.startDate.max = today;
  elements.endDate.max = today;

  const defaults = getDefaultDateRange();
  elements.startDate.value = defaults.startDate;
  elements.endDate.value = defaults.endDate;
};

const applyWorkoutState = (workoutState) => {
  if (!workoutState) {
    return;
  }

  state.workoutState = {
    ...state.workoutState,
    ...workoutState
  };

  if (!state.selectedWorkout && workoutState.lastFetchedWorkout) {
    state.selectedWorkout = workoutState.lastFetchedWorkout;
    state.selectedWorkoutId = workoutState.lastFetchedWorkout.workoutId || workoutState.lastFetchedWorkout.id || null;
    renderWorkoutDetails(state.selectedWorkout);
  }

  if (!state.recipeDirty && workoutState.lastWorkoutPrompt) {
    elements.recipeTextarea.value = workoutState.lastWorkoutPrompt;
  }

  if (workoutState.lastSubmittedWorkout) {
    elements.submissionOutput.textContent = JSON.stringify(workoutState.lastSubmittedWorkout, null, 2);
  }
};

const clearSession = async () => {
  try {
    elements.clearSessionBtn.disabled = true;
    await sendMessage({ type: "clearSessionData" });
    showToast("Session data cleared.");
    state.recentWorkouts = [];
    state.selectedWorkout = null;
    state.selectedWorkoutId = null;
    state.workoutState = {
      lastFetchedWorkout: null,
      lastSubmittedWorkout: null,
      lastWorkoutPrompt: null
    };
    elements.workoutList.innerHTML = "";
    renderWorkoutDetails(null);
    elements.recipeTextarea.value = "";
    elements.renderedOutput.textContent = "Render a recipe to preview Garmin JSON.";
    state.renderedWorkout = null;
    elements.workoutTextarea.value = "";
    elements.submissionOutput.textContent = "No workouts submitted yet.";
    elements.jobPreview.textContent = "";
    elements.jobPreview.classList.add("hidden");
    state.jobPayload = null;
    state.compiledPrompt = "";
    hideExports();
    resetImport();
  } catch (error) {
    showToast(error.message || "Failed to clear session.", true);
  } finally {
    elements.clearSessionBtn.disabled = false;
  }
};

const requestPopupState = async () => {
  try {
    const stateResponse = await sendMessage({ type: "getPopupState" });
    if (!stateResponse) {
      throw new Error("No response from background");
    }

    updateAuthPanel(stateResponse.auth);
    state.syncInProgress = Boolean(stateResponse.syncInProgress);
    state.lastSyncMeta = stateResponse.lastSyncMeta || null;
    applyWorkoutState(stateResponse.workoutState);
    updateSummary(state.lastSyncMeta);

    elements.syncBtn.disabled = !state.auth?.authenticated || state.syncInProgress;
    elements.cancelBtn.classList.toggle("hidden", !state.syncInProgress);
    elements.cancelBtn.disabled = !state.syncInProgress;
  } catch (error) {
    setBadge("error", "Unavailable");
    showToast(error.message || "Unable to reach background script", true);
  }
};

const populateRecipeSelect = () => {
  elements.recipeSelect.innerHTML = "";
  const baseOption = document.createElement("option");
  baseOption.value = "custom";
  baseOption.textContent = "Custom recipe";
  elements.recipeSelect.appendChild(baseOption);

  state.recipes.forEach((recipe) => {
    const opt = document.createElement("option");
    opt.value = recipe.id;
    opt.textContent = recipe.title || recipe.id;
    elements.recipeSelect.appendChild(opt);
  });

  elements.recipeSelect.value = "custom";
};

const populateExerciseOptions = () => {
  const container = elements.exerciseOptions;
  container.innerHTML = "";
  getExercises()
    .slice(0, 100)
    .forEach((exercise) => {
      const opt = document.createElement("option");
      opt.value = exercise.key;
      opt.label = `${exercise.label || exercise.key} (${exercise.category})`;
      container.appendChild(opt);
    });
};

const loadRecipeById = () => {
  const selection = elements.recipeSelect.value;
  if (selection === "custom") {
    return;
  }

  const recipe = getRecipeById(selection);
  if (!recipe) {
    showToast("Recipe not found.", true);
    return;
  }

  elements.recipeTextarea.value = JSON.stringify(recipe.dsl, null, 2);
  state.recipeDirty = true;
  showToast("Recipe loaded into editor.");
};

const saveRecipe = async () => {
  try {
    const content = elements.recipeTextarea.value.trim();
    await sendMessage({ type: "saveWorkoutPrompt", promptText: content });
    state.workoutState.lastWorkoutPrompt = content;
    showToast("Recipe saved.");
  } catch (error) {
    showToast(error.message || "Failed to save recipe.", true);
  }
};

const copyRecipe = async () => {
  const text = elements.recipeTextarea.value.trim();
  if (!text) {
    showToast("Recipe is empty.", true);
    return;
  }

  try {
    await navigator.clipboard.writeText(text);
    showToast("Recipe copied.");
  } catch (error) {
    showToast("Copy failed.", true);
  }
};

const renderRecipe = () => {
  if (!state.playbook) {
    showToast("Playbook not loaded yet.", true);
    return;
  }

  try {
    const raw = elements.recipeTextarea.value.trim();
    if (!raw) {
      throw new Error("Recipe textarea is empty.");
    }
    const recipeDsl = JSON.parse(raw);
    const garminJson = toGarminFromRecipe(recipeDsl, state.playbook);
    const prepared = prepareWorkoutForSubmission(garminJson, state.preferredSport);
    elements.renderedOutput.textContent = JSON.stringify(prepared, null, 2);
    state.renderedWorkout = prepared;
    elements.workoutTextarea.value = JSON.stringify(prepared, null, 2);
    showToast("Recipe rendered.");
  } catch (error) {
    showToast(error.message || "Unable to render recipe.", true);
  }
};

const validateRendered = (source) => {
  if (!state.playbook) {
    showToast("Playbook not loaded yet.", true);
    return false;
  }

  const target = source || state.renderedWorkout;
  if (!target) {
    showToast("Nothing to validate.", true);
    return false;
  }

  try {
    const prepared = prepareWorkoutForSubmission(target, state.preferredSport);
    state.renderedWorkout = prepared;
    elements.renderedOutput.textContent = JSON.stringify(prepared, null, 2);
    elements.workoutTextarea.value = JSON.stringify(prepared, null, 2);
    showToast("Workout JSON is valid.");
    return true;
  } catch (error) {
    showToast(error.message || "Validation failed.", true);
    return false;
  }
};

const copyRendered = async () => {
  const text = elements.renderedOutput.textContent?.trim();
  if (!text) {
    showToast("Nothing to copy.", true);
    return;
  }

  try {
    await navigator.clipboard.writeText(text);
    showToast("Garmin JSON copied.");
  } catch (error) {
    showToast("Copy failed.", true);
  }
};

const sendRenderedToPost = () => {
  const text = elements.renderedOutput.textContent?.trim();
  if (!text) {
    showToast("Render a recipe first.", true);
    return;
  }
  elements.workoutTextarea.value = text;
  state.editorDirty = true;
  showToast("Rendered JSON copied into editor.");
};

const validateWorkoutTextarea = (updateField = true) => {
  try {
    const raw = elements.workoutTextarea.value.trim();
    if (!raw) {
      throw new Error("Workout JSON is empty.");
    }
    const parsed = JSON.parse(raw);
    const prepared = prepareWorkoutForSubmission(parsed, state.preferredSport);
    if (updateField) {
      elements.workoutTextarea.value = JSON.stringify(prepared, null, 2);
      elements.renderedOutput.textContent = JSON.stringify(prepared, null, 2);
    }
    state.renderedWorkout = prepared;
    showToast("Workout JSON is valid.");
    return prepared;
  } catch (error) {
    showToast(error.message || "Workout JSON invalid.", true);
    return null;
  }
};

const shouldRetrySubmission = (error) => {
  const message = String(error?.message || error || "").toLowerCase();
  return message.includes("400") || message.includes("sport");
};

const postWorkout = async () => {
  const prepared = validateWorkoutTextarea();
  if (!prepared) {
    return;
  }

  const baseWorkout = elements.versionWithDate.checked
    ? { ...prepared, workoutName: `${prepared.workoutName} [${new Date().toISOString().slice(0, 10)}]` }
    : prepared;

  const trySubmit = async (preferred) => {
    const ready = prepareWorkoutForSubmission(baseWorkout, preferred);
    const response = await sendMessage({ type: "submitWorkout", workout: ready });
    if (!response?.ok) {
      const err = new Error(response?.error || "Workout submission failed.");
      err.preparedWorkout = ready;
      throw err;
    }
    return { workout: response.workout, prepared: ready, preferred };
  };

  try {
    elements.postWorkoutBtn.disabled = true;
    let result;
    try {
      result = await trySubmit(state.preferredSport);
    } catch (error) {
      if (shouldRetrySubmission(error)) {
        const fallback = state.preferredSport === "hiit" ? "strength_training" : "hiit";
        result = await trySubmit(fallback);
      } else {
        throw error;
      }
    }

    if (result.prepared) {
      elements.workoutTextarea.value = JSON.stringify(result.prepared, null, 2);
      state.renderedWorkout = result.prepared;
    }

    if (result.preferred && result.preferred !== state.preferredSport) {
      state.preferredSport = result.preferred;
      chrome.storage.local.set({ preferredSportType: state.preferredSport }).catch(() => {});
      applyPreferredSportToUI();
    }

    elements.submissionOutput.textContent = JSON.stringify(result.workout, null, 2);
    showToast("Workout posted.");
  } catch (error) {
    showToast(error.message || "Failed to post workout.", true);
  } finally {
    elements.postWorkoutBtn.disabled = !state.auth?.authenticated;
  }
};

const updateWorkout = async () => {
  const prepared = validateWorkoutTextarea();
  if (!prepared) {
    return;
  }

  const id = elements.workoutIdInput.value.trim();
  if (!id) {
    showToast("Workout ID required for update.", true);
    return;
  }

  try {
    const numericId = Number(id);
    if (!Number.isFinite(numericId)) {
      throw new Error("Workout ID must be numeric.");
    }
    elements.updateWorkoutBtn.disabled = true;
    const payload = prepareWorkoutForSubmission(prepared, state.preferredSport);
    state.renderedWorkout = payload;
    const response = await sendMessage({
      type: "updateWorkout",
      workoutId: numericId,
      workout: payload
    });
    if (!response?.ok) {
      throw new Error(response?.error || "Workout update failed.");
    }
    elements.workoutTextarea.value = JSON.stringify(payload, null, 2);
    elements.submissionOutput.textContent = JSON.stringify(response.workout, null, 2);
    showToast("Workout updated.");
  } catch (error) {
    showToast(error.message || "Failed to update workout.", true);
  } finally {
    elements.updateWorkoutBtn.disabled = !state.auth?.authenticated;
  }
};

const fetchWorkoutById = async () => {
  const id = elements.workoutIdInput.value.trim();
  if (!id) {
    showToast("Workout ID required.", true);
    return;
  }

  try {
    const numericId = Number(id);
    if (!Number.isFinite(numericId)) {
      throw new Error("Workout ID must be numeric.");
    }
    elements.fetchWorkoutBtn.disabled = true;
    const response = await sendMessage({ type: "getWorkoutDetail", workoutId: numericId });
    if (!response?.ok) {
      throw new Error(response?.error || "Failed to fetch workout.");
    }
    const prepared = prepareWorkoutForSubmission(response.workout, state.preferredSport);
    elements.workoutTextarea.value = JSON.stringify(prepared, null, 2);
    elements.submissionOutput.textContent = JSON.stringify(prepared, null, 2);
    state.renderedWorkout = prepared;
    state.editorDirty = true;
    showToast("Workout fetched.");
  } catch (error) {
    showToast(error.message || "Unable to fetch workout.", true);
  } finally {
    elements.fetchWorkoutBtn.disabled = !state.auth?.authenticated;
  }
};

const handleExerciseSearch = () => {
  const term = elements.exerciseSearch?.value || "";
  const results = searchExercises(term, 50);
  const container = elements.exerciseOptions;
  if (!container) {
    return;
  }
  container.innerHTML = "";
  results.forEach((exercise) => {
    const opt = document.createElement("option");
    opt.value = exercise.key;
    opt.label = `${exercise.label || exercise.key} (${exercise.category})`;
    container.appendChild(opt);
  });
};

const deepClone = (value) => JSON.parse(JSON.stringify(value));

const ensureSportType = (body, preferred = "hiit") => {
  const prefKey = SPORT_TYPES[preferred] ? preferred : "hiit";
  const pref = SPORT_TYPES[prefKey];

  body.sportType = body.sportType ? { ...body.sportType } : { ...pref };

  const st = body.sportType;
  if (st.sportTypeId === 9 && !st.sportTypeKey) st.sportTypeKey = "hiit";
  if (st.sportTypeId === 17 && !st.sportTypeKey) st.sportTypeKey = "strength_training";
  if (!st.sportTypeId && st.sportTypeKey === "hiit") st.sportTypeId = 9;
  if (!st.sportTypeId && st.sportTypeKey === "strength_training") st.sportTypeId = 17;

  if (!st.sportTypeId || !st.sportTypeKey) {
    body.sportType = { ...pref };
  }

  if (!Array.isArray(body.workoutSegments)) {
    body.workoutSegments = [];
  }

  body.workoutSegments.forEach((segment) => {
    segment.sportType = { ...body.sportType };
  });

  if (!body.subSportType) {
    body.subSportType = "GENERIC";
  }

  return body;
};

const normalizeStepOrder = (garmin) => {
  for (const segment of garmin.workoutSegments || []) {
    let order = 1;
    for (const step of segment.workoutSteps || []) {
      step.stepOrder = order++;
    }
    for (const repeat of (segment.workoutSteps || []).filter((s) => s.type === "RepeatGroupDTO")) {
      let inner = 1;
      for (const child of repeat.workoutSteps || []) {
        child.stepOrder = inner++;
      }
    }
  }
  return garmin;
};

const validateGuards = (garmin) => {
  const benign = state.playbook?.dsl?.defaults?.benignExercise;
  if (!benign) {
    throw new Error("MISSING_BENIGN_EXERCISE");
  }

  const segments = Array.isArray(garmin.workoutSegments) ? garmin.workoutSegments : [];
  if (!segments.length) {
    throw new Error("NO_SEGMENT");
  }

  for (const segment of segments) {
    if (!Array.isArray(segment.workoutSteps)) {
      segment.workoutSteps = [];
    }

    const warmup = segment.workoutSteps.find((s) => s.stepType?.stepTypeKey === "warmup");
    const cooldown = segment.workoutSteps.find((s) => s.stepType?.stepTypeKey === "cooldown");
    const ensureExercise = (step) => {
      if (!step.exerciseName || !step.category) {
        step.exerciseName = benign.key;
        step.category = benign.category;
      }
    };
    if (warmup) ensureExercise(warmup);
    if (cooldown) ensureExercise(cooldown);

    for (const repeat of segment.workoutSteps.filter((s) => s.type === "RepeatGroupDTO")) {
      if (!Number.isFinite(repeat.numberOfIterations) || repeat.numberOfIterations <= 0) {
        throw new Error(`INVALID_ITERATIONS at stepOrder ${repeat.stepOrder}`);
      }
    }

    const allSteps = segment.workoutSteps.flatMap((step) =>
      step.type === "RepeatGroupDTO" ? step.workoutSteps || [] : [step]
    );

    for (const step of allSteps) {
      const condKey = step.endCondition?.conditionTypeKey;
      if ((condKey === "time" || condKey === "reps") && (!Number.isFinite(step.endConditionValue) || step.endConditionValue <= 0)) {
        throw new Error(`INVALID_END_CONDITION_VALUE at stepOrder ${step.stepOrder}`);
      }
      if (step.targetType?.workoutTargetTypeKey === "heart.rate.zone" && !step.zoneNumber) {
        throw new Error(`MISSING_ZONE_NUMBER at stepOrder ${step.stepOrder}`);
      }
    }
  }

  return garmin;
};

const gatherUserContext = () => {
  const goal = elements.goalInput.value.trim();
  if (!goal) {
    throw new Error("Goal is required.");
  }

  const availability = elements.availabilityInput.value.trim();
  const equipment = elements.equipmentInput.value
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);

  const sessionMinutes = Number(elements.constraintMinutes.value);
  const constraints = {
    sessionMinutesMax: Number.isFinite(sessionMinutes) && sessionMinutes > 0 ? sessionMinutes : undefined,
    noHighImpact: Boolean(elements.constraintNoImpact.checked)
  };
  if (!constraints.sessionMinutesMax) {
    delete constraints.sessionMinutesMax;
  }
  if (!constraints.noHighImpact) {
    delete constraints.noHighImpact;
  }

  const profile = {
    sex: elements.profileSex.value || "unspecified",
    age: Number(elements.profileAge.value) || undefined,
    weightKg: Number(elements.profileWeight.value) || undefined
  };
  if (!profile.age) {
    delete profile.age;
  }
  if (!profile.weightKg) {
    delete profile.weightKg;
  }

  const context = {
    profile,
    goal,
    ...(availability && { availability }),
    equipment,
    preferences: {
      fastedTraining: Boolean(elements.prefFasted.checked),
      lowCarb: Boolean(elements.prefLowCarb.checked),
      includeWarmupCooldown: Boolean(elements.prefWarmCool.checked)
    },
    preferredSportType: state.preferredSport
  };

  if (!context.equipment.length) {
    delete context.equipment;
  }

  if (Object.keys(constraints).length) {
    context.constraints = constraints;
  }

  return context;
};

const getPlaybookVersion = () => state.playbook?.playbookVersion || "unknown";

const getPromptTemplate = () => (state.promptTemplate?.trim() ? state.promptTemplate : DEFAULT_PROMPT_TEMPLATE);

const compilePromptInstructions = (userContext) => {
  const template = getPromptTemplate();
  const contextJson = JSON.stringify(userContext, null, 2);
  return template.replace("{{STRINGIFIED_USER_CONTEXT_JSON}}", contextJson);
};

const buildBundleFilename = () => {
  const ts = new Date();
  const pad = (value) => String(value).padStart(2, "0");
  return `garmin_workout_bundle_${ts.getFullYear()}${pad(ts.getMonth() + 1)}${pad(ts.getDate())}_${pad(
    ts.getHours()
  )}${pad(ts.getMinutes())}.zip`;
};

const deriveInlineCategoryOptions = () => {
  const seen = new Set();
  const categories = [];
  getExercises().forEach((exercise) => {
    const cat = exercise.category;
    if (cat && !seen.has(cat)) {
      seen.add(cat);
      categories.push(cat);
    }
  });
  categories.sort((a, b) => a.localeCompare(b));
  return categories.slice(0, INLINE_CATEGORY_OPTION_LIMIT);
};

const populateInlineCategoryOptions = () => {
  const select = elements.inlineCategorySelect;
  if (!select) {
    return;
  }
  const categories = deriveInlineCategoryOptions();
  state.inlineCategoryOptions = categories;
  select.innerHTML = "";
  if (!categories.length) {
    select.disabled = true;
    state.selectedInlineCategories = [];
    return;
  }
  select.disabled = false;
  categories.forEach((category) => {
    const option = document.createElement("option");
    option.value = category;
    option.textContent = category;
    select.appendChild(option);
  });
  state.selectedInlineCategories = Array.from(select.selectedOptions).map((opt) => opt.value);
  handleInlineCategoryChange();
};

const handleInlineCategoryChange = () => {
  const select = elements.inlineCategorySelect;
  if (!select) {
    return;
  }
  state.selectedInlineCategories = Array.from(select.selectedOptions).map((opt) => opt.value);
};

const buildInlineCatalogSubset = (categories) => {
  const exercises = getExercises();
  const subset = [];
  const seen = new Set();

  if (categories && categories.length) {
    categories.forEach((category) => {
      let count = 0;
      for (const exercise of exercises) {
        if (exercise.category !== category || seen.has(exercise.key)) {
          continue;
        }
        subset.push(exercise);
        seen.add(exercise.key);
        count += 1;
        if (count >= INLINE_EXERCISE_PER_CATEGORY_LIMIT) {
          break;
        }
      }
    });
  } else {
    for (const exercise of exercises) {
      if (subset.length >= INLINE_DEFAULT_EXERCISE_LIMIT) {
        break;
      }
      if (!seen.has(exercise.key)) {
        subset.push(exercise);
        seen.add(exercise.key);
      }
    }
  }

  if (!subset.length && categories && categories.length) {
    return buildInlineCatalogSubset([]);
  }

  return subset;
};

const copyInlinePromptLite = async () => {
  try {
    if (!state.playbook) {
      throw new Error("Playbook/Catalog unavailable—reopen Garmin Connect and reload the extension.");
    }

    const userContext = gatherUserContext();
    const prompt = compilePromptInstructions(userContext);
    state.compiledPrompt = prompt;

    const playbookMin = deepClone({
      playbookVersion: state.playbook.playbookVersion,
      dsl: state.playbook.dsl,
      rendererRules: state.playbook.rendererRules,
      enums: state.playbook.enums
    });

    const catalogSubset = buildInlineCatalogSubset(state.selectedInlineCategories);
    const catalogMin = deepClone(catalogSubset);

    const inlinePrompt =
      `${prompt}\n\nPLAYBOOK_MIN:\n${JSON.stringify(playbookMin, null, 2)}\n\nEXERCISE_CATALOG_MIN:\n${JSON.stringify(
        catalogMin,
        null,
        2
      )}\n`;

    await navigator.clipboard.writeText(inlinePrompt);
    showToast("Inline prompt copied.");
  } catch (error) {
    showToast(error.message || "Failed to copy inline prompt.", true);
  }
};

const buildExportBundle = async () => {
  try {
    const playbook =
      state.playbook ||
      (() => {
        try {
          return getPlaybook();
        } catch (error) {
          throw new Error("Playbook/Catalog unavailable—reopen Garmin Connect and reload the extension.");
        }
      })();
    const playbookVersion = playbook?.playbookVersion;
    let playbookRaw;
    let catalogRaw;
    try {
      playbookRaw = getPlaybookRaw();
      catalogRaw = getExerciseCatalogRaw();
    } catch (error) {
      throw new Error("Playbook/Catalog unavailable—reopen Garmin Connect and reload the extension.");
    }

    const userContext = gatherUserContext();
    const promptText = compilePromptInstructions(userContext);
    state.compiledPrompt = promptText;
    const golden = buildGolden(playbookVersion);

    const zip = new JSZip();
    const basePath = "garmin_bundle/";
    zip.file(`${basePath}garmin_workout_playbook.json`, playbookRaw);
    zip.file(`${basePath}exercise_catalog_full.json`, catalogRaw);
    zip.file(`${basePath}prompt.txt`, promptText);
    zip.file(`${basePath}golden_assistant_output.json`, JSON.stringify(golden, null, 2));
    zip.file(`${basePath}README.txt`, README_TEXT);

    const blob = await zip.generateAsync({ type: "blob" });
    const bundleName = buildBundleFilename();

    const triggerDownload = (objectUrl) => {
      if (chrome?.downloads?.download) {
        chrome.downloads.download(
          {
            url: objectUrl,
            filename: bundleName,
            saveAs: true
          },
          (downloadId) => {
            if (chrome.runtime?.lastError || typeof downloadId !== "number") {
              const message = chrome.runtime?.lastError?.message || "Download failed.";
              showToast(message, true);
              URL.revokeObjectURL(objectUrl);
              return;
            }
            setTimeout(() => URL.revokeObjectURL(objectUrl), 30000);
            showToast(`Exported ${bundleName}`);
          }
        );
      } else {
        const anchor = document.createElement("a");
        anchor.href = objectUrl;
        anchor.download = bundleName;
        document.body.appendChild(anchor);
        anchor.click();
        document.body.removeChild(anchor);
        setTimeout(() => URL.revokeObjectURL(objectUrl), 30000);
        showToast(`Exported ${bundleName}`);
      }
    };

    const objectUrl = URL.createObjectURL(blob);
    triggerDownload(objectUrl);
  } catch (error) {
    showToast(error.message || "Failed to export bundle.", true);
  }
};

const buildJobPayload = (inlineDocs) => {
  if (!state.playbook) {
    throw new Error("Playbook not loaded yet.");
  }

  const userContext = gatherUserContext();
  const payload = state.jobTemplate ? deepClone(state.jobTemplate) : {
    meta: {},
    docs: {},
    userContext: {},
    outputContract: {},
    prompt: {}
  };

  payload.meta = payload.meta || {};
  payload.meta.version = JOB_VERSION;
  payload.meta.createdAt = new Date().toISOString();
  payload.meta.playbookVersion = getPlaybookVersion();

  payload.docs = payload.docs || {};
  payload.docs.playbookRef = "assets/garmin_workout_playbook.json";
  payload.docs.exerciseCatalogRef = "assets/exercise_catalog_full.json";
  if (inlineDocs) {
    payload.docs.playbookInline = deepClone(state.playbook);
    payload.docs.exerciseCatalogInline = deepClone(getExercises());
  } else {
    delete payload.docs.playbookInline;
    delete payload.docs.exerciseCatalogInline;
  }

  payload.userContext = userContext;
  if (!payload.userContext.equipment?.length) {
    delete payload.userContext.equipment;
  }
  if (payload.userContext.constraints && !Object.keys(payload.userContext.constraints).length) {
    delete payload.userContext.constraints;
  }

  payload.outputContract = payload.outputContract || {};
  payload.outputContract.mustReturn = payload.outputContract.mustReturn || "JSON ONLY";
  payload.outputContract.format = payload.outputContract.format || "assistant_output.json";
  payload.outputContract.schemaRef = "assets/assistant_output.schema.json";
  const mergedNotes = new Set([...(payload.outputContract.notes || []), ...OUTPUT_CONTRACT_NOTES]);
  payload.outputContract.notes = Array.from(mergedNotes);

  const compiledPrompt = compilePromptInstructions(userContext);
  payload.prompt = payload.prompt || {};
  payload.prompt.instructions = compiledPrompt;
  payload.prompt.examples =
    payload.prompt.examples || {
      preferredRecipes: ["density10", "pyramid_12_10_8_6_4"],
      avoid: ["random unsupported step types"]
    };
  state.compiledPrompt = compiledPrompt;

  return payload;
};

const updateJobPreview = (payload) => {
  elements.jobPreview.textContent = JSON.stringify(payload, null, 2);
  elements.jobPreview.classList.remove("hidden");
};

const exportJob = (inlineDocs) => {
  try {
    const payload = buildJobPayload(inlineDocs);
    state.jobPayload = payload;
    updateJobPreview(payload);
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "workout_job.json";
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setTimeout(() => URL.revokeObjectURL(url), 1500);
    showToast("AI job exported.");
  } catch (error) {
    showToast(error.message || "Failed to export job.", true);
  }
};

const copyPromptInstructions = async () => {
  try {
    let prompt = state.jobPayload?.prompt?.instructions || state.compiledPrompt;
    if (!prompt) {
      const userContext = gatherUserContext();
      prompt = compilePromptInstructions(userContext);
      state.compiledPrompt = prompt;
    }
    await navigator.clipboard.writeText(prompt);
    showToast("Prompt copied.");
  } catch (error) {
    showToast(error.message || "Copy failed.", true);
  }
};

const resetImport = () => {
  state.importedWorkouts = [];
  state.selectedImportedIndex = null;
  elements.importedWorkoutsContainer.innerHTML = "";
  elements.importedWorkoutsContainer.classList.add("hidden");
  elements.importedPreview.textContent = "No workout selected.";
  elements.importStatus.textContent = "Awaiting file...";
  if (elements.importFileInput) {
    elements.importFileInput.value = "";
  }
};

const applyPreferredSportToUI = () => {
  elements.preferredSportRadios.forEach((radio) => {
    radio.checked = radio.value === state.preferredSport;
  });
};

const loadPreferredSportType = async () => {
  try {
    const stored = await chrome.storage.local.get("preferredSportType");
    const value = stored.preferredSportType;
    state.preferredSport = SPORT_TYPES[value] ? value : "hiit";
  } catch (error) {
    state.preferredSport = "hiit";
  }
  applyPreferredSportToUI();
};

const ensureWarmCoolExercises = (workout) => {
  const benign = state.playbook?.dsl?.defaults?.benignExercise;
  if (!benign) {
    return;
  }

  const segments = Array.isArray(workout.workoutSegments) ? workout.workoutSegments : [];
  segments.forEach((segment) => {
    const steps = Array.isArray(segment.workoutSteps) ? segment.workoutSteps : [];
    steps.forEach((step) => {
      if (step?.type === "RepeatGroupDTO" && Array.isArray(step.workoutSteps)) {
        step.workoutSteps.forEach((child) => {
          if (!child || !child.stepType) {
            return;
          }
          const key = child.stepType.stepTypeKey;
          if ((key === "warmup" || key === "cooldown") && !child.exerciseName) {
            child.exerciseName = benign.key;
            child.category = benign.category;
          }
        });
      }

      if (!step?.stepType) {
        return;
      }

      const key = step.stepType.stepTypeKey;
      if ((key === "warmup" || key === "cooldown") && !step.exerciseName) {
        step.exerciseName = benign.key;
        step.category = benign.category;
      }
    });
  });
};

const ensureHeartRateTargets = (workout) => {
  const segments = Array.isArray(workout.workoutSegments) ? workout.workoutSegments : [];
  segments.forEach((segment) => {
    const steps = Array.isArray(segment.workoutSteps) ? segment.workoutSteps : [];
    steps.forEach((step) => {
      const fixStep = (s) => {
        if (!s || !s.targetType) {
          return;
        }
        if (s.targetType.workoutTargetTypeKey === "heart.rate.zone" && (s.zoneNumber === undefined || s.zoneNumber === null)) {
          s.zoneNumber = 3;
        }
      };

      if (step.type === "RepeatGroupDTO" && Array.isArray(step.workoutSteps)) {
        step.workoutSteps.forEach(fixStep);
      }
      fixStep(step);
    });
  });
};

const ensureStepMetadata = (workout) => {
  const stepMap = state.playbook?.enums?.stepType || {};
  const condMap = state.playbook?.enums?.conditionType || {};
  const tgtMap = state.playbook?.enums?.targetType || {};
  let idCounter = 1;

  const nextId = () => idCounter++;

  const normaliseStepType = (step) => {
    if (!step.stepType) {
      return;
    }
    const key = step.stepType.stepTypeKey || step.stepTypeKey;
    if (!key) {
      return;
    }
    const id = stepMap[key];
    step.stepType = {
      stepTypeId: id || step.stepType.stepTypeId || 0,
      stepTypeKey: key,
      displayOrder: step.stepType.displayOrder || id || 0
    };
  };

  const normaliseTarget = (step) => {
    if (!step.targetType) {
      return;
    }
    const key = step.targetType.workoutTargetTypeKey || step.targetTypeKey;
    if (!key) {
      return;
    }
    const id = tgtMap[key];
    step.targetType = {
      workoutTargetTypeId: id || step.targetType.workoutTargetTypeId || 1,
      workoutTargetTypeKey: key,
      displayOrder: step.targetType.displayOrder || id || 1
    };
  };

  const normaliseEndCondition = (step) => {
    if (!step.endCondition) {
      return;
    }
    const key = step.endCondition.conditionTypeKey || step.endConditionKey;
    if (!key) {
      return;
    }
    const id = condMap[key];
    step.endCondition = {
      conditionTypeId: id || step.endCondition.conditionTypeId || 0,
      conditionTypeKey: key,
      displayOrder: step.endCondition.displayOrder || id || 0,
      displayable: step.endCondition.displayable !== undefined ? step.endCondition.displayable : key !== "iterations"
    };
  };

  const segments = Array.isArray(workout.workoutSegments) ? workout.workoutSegments : [];
  segments.forEach((segment, segIdx) => {
    if (typeof segment.segmentOrder !== "number") {
      segment.segmentOrder = segIdx + 1;
    }
    if (!Array.isArray(segment.workoutSteps)) {
      segment.workoutSteps = [];
    }

    let repeatChildOrder = 1;
    segment.workoutSteps = segment.workoutSteps.map((step, idx) => {
      const copy = { ...step };
      copy.stepOrder = Number.isFinite(copy.stepOrder) ? copy.stepOrder : idx + 1;
      copy.stepId = Number.isFinite(copy.stepId) ? copy.stepId : nextId();
      normaliseStepType(copy);
      normaliseTarget(copy);
      normaliseEndCondition(copy);

      if (copy.type === "RepeatGroupDTO") {
        repeatChildOrder = 1;
        copy.workoutSteps = Array.isArray(copy.workoutSteps) ? copy.workoutSteps.map((child) => {
          const childCopy = { ...child };
          childCopy.stepOrder = Number.isFinite(childCopy.stepOrder) ? childCopy.stepOrder : repeatChildOrder++;
          childCopy.stepId = Number.isFinite(childCopy.stepId) ? childCopy.stepId : nextId();
          normaliseStepType(childCopy);
          normaliseTarget(childCopy);
          normaliseEndCondition(childCopy);
          return childCopy;
        }) : [];

        copy.childStepId = copy.workoutSteps[0]?.stepId ?? copy.childStepId ?? null;
      }

      return copy;
    });
  });
};

const prepareWorkoutForSubmission = (workout, preferredSport = state.preferredSport || "hiit") => {
  if (!state.playbook) {
    throw new Error("Playbook not loaded yet.");
  }

  const clone = deepClone(workout);
  ensureSportType(clone, preferredSport);
  normalizeStepOrder(clone);
  ensureWarmCoolExercises(clone);
  ensureHeartRateTargets(clone);
  ensureStepMetadata(clone);
  validateGuards(clone);

  const validation = validateWorkoutJson(clone);
  if (!validation.valid) {
    const firstError = validation.errors?.[0];
    throw new Error(
      firstError ? `${firstError.path || ""} ${firstError.message}`.trim() : "Schema validation failed"
    );
  }

  return clone;
};

const normalizeImportedWorkout = (entry, index) => {
  if (!entry || typeof entry !== "object") {
    throw new Error(`Workout entry ${index + 1} is invalid.`);
  }

  if (!entry.dsl || typeof entry.dsl !== "object") {
    throw new Error(`Workout ${entry.name || index + 1} missing DSL block.`);
  }

  const dsl = entry.dsl;
  let garminJson = entry.garminJson;

  if (!garminJson) {
    garminJson = toGarminFromRecipe(dsl, state.playbook);
  }

  const sanitized = prepareWorkoutForSubmission(garminJson, state.preferredSport);

  return {
    name: entry.name || `Workout ${index + 1}`,
    dsl,
    garminJson: sanitized,
    meta: entry.meta || {}
  };
};

const processAssistantOutput = (data) => {
  if (!data || typeof data !== "object") {
    throw new Error("assistant_output.json is not an object.");
  }

  if (state.playbook?.playbookVersion && data.meta?.playbookVersion !== state.playbook.playbookVersion) {
    throw new Error("meta.playbookVersion must match the active playbook.");
  }

  const structureCheck = validateAssistantOutput(data);
  if (!structureCheck.valid) {
    const firstError = structureCheck.errors?.[0];
    throw new Error(
      firstError ? `${firstError.path || "assistant_output"} ${firstError.message}` : "assistant output schema invalid"
    );
  }

  const workouts = Array.isArray(data.workouts) ? data.workouts : [];
  if (!workouts.length) {
    throw new Error("No workouts found in assistant_output.json.");
  }

  if (data.meta?.preferredSportType && SPORT_TYPES[data.meta.preferredSportType]) {
    state.preferredSport = data.meta.preferredSportType;
    chrome.storage.local.set({ preferredSportType: state.preferredSport }).catch(() => {});
    applyPreferredSportToUI();
  }

  return workouts.map((entry, idx) => normalizeImportedWorkout(entry, idx));
};

const renderImportedWorkoutsList = () => {
  const container = elements.importedWorkoutsContainer;
  container.innerHTML = "";

  if (!state.importedWorkouts.length) {
    container.classList.add("hidden");
    return;
  }

  state.importedWorkouts.forEach((workout, idx) => {
    const item = document.createElement("div");
    item.className = "imported-workout-item";

    const meta = document.createElement("div");
    meta.className = "meta";
    meta.innerHTML = `<strong>${workout.name}</strong><span>${workout.garminJson?.workoutSegments?.[0]?.workoutSteps?.length || 0} steps</span>`;

    const actions = document.createElement("div");
    actions.className = "actions compact";

    const previewBtn = document.createElement("button");
    previewBtn.className = "secondary";
    previewBtn.textContent = "Preview";
    previewBtn.addEventListener("click", () => selectImportedWorkout(idx));

    const useBtn = document.createElement("button");
    useBtn.className = "primary";
    useBtn.textContent = "Use";
    useBtn.addEventListener("click", () => {
      selectImportedWorkout(idx);
      applyImportedWorkoutToEditor();
    });

    actions.appendChild(previewBtn);
    actions.appendChild(useBtn);

    item.appendChild(meta);
    item.appendChild(actions);
    container.appendChild(item);
  });

  container.classList.remove("hidden");
};

const selectImportedWorkout = (index) => {
  const workout = state.importedWorkouts[index];
  if (!workout) {
    showToast("Workout not found.", true);
    return;
  }
  state.selectedImportedIndex = index;
  elements.importedPreview.textContent = JSON.stringify(
    {
      name: workout.name,
      dsl: workout.dsl,
      garminJson: workout.garminJson
    },
    null,
    2
  );
  showToast(`Selected ${workout.name}.`);
};

const applyImportedWorkoutToEditor = () => {
  const workout = state.importedWorkouts[state.selectedImportedIndex ?? -1];
  if (!workout) {
    showToast("Select a workout first.", true);
    return;
  }
  elements.workoutTextarea.value = JSON.stringify(workout.garminJson, null, 2);
  elements.recipeTextarea.value = JSON.stringify(workout.dsl, null, 2);
  elements.renderedOutput.textContent = JSON.stringify(workout.garminJson, null, 2);
  state.renderedWorkout = workout.garminJson;
  state.editorDirty = true;
  state.recipeDirty = true;
  elements.workoutIdInput.value = "";
  showToast(`${workout.name} loaded into editor.`);
};

const handleImportFile = async (fileList) => {
  if (!state.playbook) {
    showToast("Playbook not loaded yet.", true);
    return;
  }

  if (!fileList || !fileList.length) {
    resetImport();
    return;
  }

  const file = fileList[0];
  try {
    resetImport();
    elements.importStatus.textContent = `Reading ${file.name}...`;
    const text = await file.text();
    let parsed;
    try {
      parsed = JSON.parse(text);
    } catch (error) {
      const message = "Invalid JSON.";
      elements.importStatus.textContent = `Error: ${message}`;
      showToast(message, true);
      return;
    }
    const gateMessage = fastGateCheck(parsed);
    if (gateMessage) {
      elements.importStatus.textContent = `Error: ${gateMessage}`;
      showToast(gateMessage, true);
      return;
    }
    const flattened = findFlattenedFieldViolations(parsed);
    if (flattened.length) {
      const violation = flattened[0];
      const message = `Flattened fields at ${violation.path}: ${violation.keys.join(", ")}. Use nested stepType/endCondition/targetType and 'endConditionValue'.`;
      elements.importStatus.textContent = `Error: ${message}`;
      showToast(message, true);
      return;
    }
    const workouts = processAssistantOutput(parsed);
    state.importedWorkouts = workouts;
    state.selectedImportedIndex = workouts.length ? 0 : null;
    renderImportedWorkoutsList();
    if (workouts.length) {
      selectImportedWorkout(0);
      elements.importStatus.textContent = `Loaded ${workouts.length} workout(s).`;
    } else {
      elements.importStatus.textContent = "No workouts found.";
    }
    showToast(`Imported ${workouts.length} workout(s).`);
  } catch (error) {
    resetImport();
    elements.importStatus.textContent = `Error: ${error.message}`;
    showToast(error.message || "Failed to import assistant output.", true);
  }
};

const loadPlaybookData = async () => {
  try {
    state.playbook = await initPlaybook();
    state.recipes = listRecipes();
    populateRecipeSelect();
    populateExerciseOptions();
    populateInlineCategoryOptions();
  } catch (error) {
    showToast(error.message || "Failed to load playbook assets.", true);
  }
};

const loadTemplateAssets = async () => {
  try {
    const [promptText, jobTemplate] = await Promise.all([
      fetch(chrome.runtime.getURL("assets/recipe_studio_prompt_template.txt"))
        .then((r) => (r.ok ? r.text() : ""))
        .catch(() => ""),
      fetch(chrome.runtime.getURL("assets/workout_job_template.json"))
        .then((r) => (r.ok ? r.json() : null))
        .catch(() => null)
    ]);

    if (promptText) {
      state.promptTemplate = promptText;
    }

    if (jobTemplate) {
      state.jobTemplate = jobTemplate;
    }
  } catch (error) {
    console.warn("Failed to load recipe studio templates", error);
  }
};

const registerEventListeners = () => {
  elements.stepButtons.forEach((btn) =>
    btn.addEventListener("click", () => {
      setActiveStep(btn.dataset.step);
    })
  );

  if (elements.copyPromptBtn) {
    elements.copyPromptBtn.addEventListener("click", copyPromptInstructions);
  }
  if (elements.exportJobBtn) {
    elements.exportJobBtn.addEventListener("click", () =>
      exportJob(Boolean(elements.inlineDocsCheckbox?.checked))
    );
  }
  if (elements.exportBundleBtn) {
    elements.exportBundleBtn.addEventListener("click", async () => {
      if (elements.exportBundleBtn.disabled) {
        return;
      }
      elements.exportBundleBtn.disabled = true;
      try {
        await buildExportBundle();
      } finally {
        elements.exportBundleBtn.disabled = false;
      }
    });
  }
  if (elements.copyInlinePromptBtn) {
    elements.copyInlinePromptBtn.addEventListener("click", copyInlinePromptLite);
  }
  if (elements.inlineCategorySelect) {
    elements.inlineCategorySelect.addEventListener("change", handleInlineCategoryChange);
  }

  elements.preferredSportRadios.forEach((radio) =>
    radio.addEventListener("change", () => {
      if (!radio.checked) {
        return;
      }
      state.preferredSport = radio.value;
      chrome.storage.local.set({ preferredSportType: state.preferredSport }).catch(() => {});
    })
  );

  elements.showExportsBtn.addEventListener("click", showExports);
  elements.hideExportsBtn.addEventListener("click", hideExports);
  elements.copyExportsBtn.addEventListener("click", copyExports);

  elements.refreshWorkoutsBtn.addEventListener("click", loadRecentWorkouts);
  elements.refreshWorkoutListBtn.addEventListener("click", loadRecentWorkouts);
  elements.copyWorkoutBtn.addEventListener("click", copyWorkout);
  elements.sendToPromptBtn.addEventListener("click", sendWorkoutToPost);

  elements.loadRecipeBtn.addEventListener("click", loadRecipeById);
  elements.copyRecipeBtn.addEventListener("click", copyRecipe);
  elements.savePromptBtn.addEventListener("click", saveRecipe);
  elements.renderRecipeBtn.addEventListener("click", renderRecipe);
  elements.validateRenderedBtn.addEventListener("click", () => {
    const raw = elements.renderedOutput.textContent?.trim();
    if (!raw) {
      showToast("Render a recipe first.", true);
      return;
    }
    try {
      const parsed = JSON.parse(raw);
      validateRendered(parsed);
    } catch (error) {
      showToast(error.message || "Rendered JSON invalid.", true);
    }
  });
  elements.copyRenderedBtn.addEventListener("click", copyRendered);
  elements.sendRenderedToPostBtn.addEventListener("click", sendRenderedToPost);
  if (elements.exerciseSearch) {
    elements.exerciseSearch.addEventListener("input", handleExerciseSearch);
  }

  elements.resetImportBtn.addEventListener("click", resetImport);
  elements.importFileInput.addEventListener("change", (event) => handleImportFile(event.target.files));
  elements.sendImportedToPostBtn.addEventListener("click", applyImportedWorkoutToEditor);

  elements.recipeTextarea.addEventListener("input", () => {
    state.recipeDirty = true;
  });

  elements.workoutTextarea.addEventListener("input", () => {
    state.editorDirty = true;
  });

  elements.validateBtn.addEventListener("click", validateWorkoutTextarea);
  elements.postWorkoutBtn.addEventListener("click", postWorkout);
  elements.updateWorkoutBtn.addEventListener("click", updateWorkout);
  elements.fetchWorkoutBtn.addEventListener("click", fetchWorkoutById);

  elements.downloadBtn.addEventListener("click", handleDownload);
  elements.syncBtn.addEventListener("click", handleSyncRequest);
  elements.cancelBtn.addEventListener("click", handleCancelSync);
  elements.clearSessionBtn.addEventListener("click", clearSession);
};

chrome.runtime.onMessage.addListener((message) => {
  switch (message?.type) {
    case "authUpdate":
      updateAuthPanel(message.payload);
      break;
    case "authExpired":
      showToast(message.payload?.message || "Session expired.", true);
      updateAuthPanel({ ...(state.auth || {}), authenticated: false, error: message.payload?.message });
      break;
    case "workoutState":
      applyWorkoutState(message.payload);
      break;
    case "syncStarted":
      handleSyncStart();
      break;
    case "syncProgress":
      updateProgress(message.payload);
      break;
    case "syncComplete":
      handleSyncComplete(message.payload);
      break;
    case "syncError":
      handleSyncError(message.payload);
      break;
    case "syncReset":
      updateProgress(null);
      updateSummary(null);
      break;
    default:
      break;
  }
});

const init = async () => {
  updateStepper();
  initDateInputs();
  renderWorkoutDetails(null);
  registerEventListeners();
  resetImport();
  await Promise.all([requestPopupState(), loadPlaybookData(), loadPreferredSportType(), loadTemplateAssets()]);
};

init();
