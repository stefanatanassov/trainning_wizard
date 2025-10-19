import {
  RATE_LIMIT_MS,
  wait,
  getDefaultDateRange,
  normalizeRange,
  createMonthlyChunks,
  diffInDays,
  generateFilename
} from "./utils.js";
import { initPlaybook } from "./playbook.js";

const AUTH_STORAGE_KEY = "authState";
const SYNC_STORAGE_KEY = "lastSyncResult";
const SYNC_META_KEY = "lastSyncMeta";
const LAST_FETCHED_WORKOUT_KEY = "lastFetchedWorkout";
const LAST_SUBMITTED_WORKOUT_KEY = "lastSubmittedWorkout";
const LAST_WORKOUT_PROMPT_KEY = "lastWorkoutPrompt";

const API_PROXY_BASE = "https://connect.garmin.com/modern/proxy";
const USER_INFO_URL = "https://connect.garmin.com/modern/currentuser-service/user/info";
const WORKOUTS_ENDPOINT = `${API_PROXY_BASE}/activitylist-service/activities/search/activities`;
const WORKOUT_COLLECTION_ENDPOINT = "https://connect.garmin.com/gc-api/workout-service/workouts";
const WORKOUT_DETAIL_ENDPOINT = "https://connect.garmin.com/gc-api/workout-service/workout";
const WORKOUT_LIST_LIMIT = 20;
const SPORT_TYPES = {
  hiit: { sportTypeId: 9, sportTypeKey: "hiit" },
  strength_training: { sportTypeId: 17, sportTypeKey: "strength_training" }
};

const RANGE_DATASETS = [
  {
    key: "dailySummaries",
    label: "Daily summaries",
    buildUrl: (displayName, chunk) =>
      `${API_PROXY_BASE}/usersummary-service/usersummary/daily/${displayName}?fromDate=${chunk.from}&toDate=${chunk.to}`
  },
  {
    key: "heartRate",
    label: "Heart rate",
    buildUrl: (displayName, chunk) =>
      `${API_PROXY_BASE}/wellness-service/wellness/dailyHeartRate/${displayName}?fromDate=${chunk.from}&toDate=${chunk.to}`
  },
  {
    key: "sleep",
    label: "Sleep",
    buildUrl: (displayName, chunk) =>
      `${API_PROXY_BASE}/wellness-service/wellness/dailySleep/${displayName}?fromDate=${chunk.from}&toDate=${chunk.to}`
  },
  {
    key: "stress",
    label: "Stress",
    buildUrl: (displayName, chunk) =>
      `${API_PROXY_BASE}/wellness-service/wellness/dailyStress/${displayName}?fromDate=${chunk.from}&toDate=${chunk.to}`
  },
  {
    key: "bodyBattery",
    label: "Body Battery",
    buildUrl: (displayName, chunk) =>
      `${API_PROXY_BASE}/wellness-service/wellness/bodyBattery/${displayName}?fromDate=${chunk.from}&toDate=${chunk.to}`
  },
  {
    key: "vo2Max",
    label: "VO2 Max",
    optional: true,
    buildUrl: (displayName, chunk) =>
      `${API_PROXY_BASE}/wellness-service/vitals/dailyVo2Max/${displayName}?fromDate=${chunk.from}&toDate=${chunk.to}`
  },
  {
    key: "hrv",
    label: "HRV",
    optional: true,
    buildUrl: (displayName, chunk) =>
      `${API_PROXY_BASE}/wellness-service/wellness/dailyHrv/${displayName}?fromDate=${chunk.from}&toDate=${chunk.to}`
  }
];

const defaultAuthState = () => ({
  csrfToken: null,
  realApiCookie: null,
  bearerToken: null,
  userAgent: null,
  displayName: null,
  userProfileId: null,
  lastUpdated: null,
  lastValidated: null,
  authenticated: false,
  error: null
});

let authState = defaultAuthState();
let lastSyncResult = null;
let lastSyncMeta = null;
let lastFetchedWorkout = null;
let lastSubmittedWorkout = null;
let lastWorkoutPrompt = null;
let workoutCacheById = {};
let syncInProgress = false;
let activeSyncController = null;

const init = async () => {
  const stored = await chrome.storage.local.get([
    AUTH_STORAGE_KEY,
    SYNC_STORAGE_KEY,
    SYNC_META_KEY,
    LAST_FETCHED_WORKOUT_KEY,
    LAST_SUBMITTED_WORKOUT_KEY,
    LAST_WORKOUT_PROMPT_KEY
  ]);

  if (stored[AUTH_STORAGE_KEY]) {
    authState = { ...defaultAuthState(), ...stored[AUTH_STORAGE_KEY] };
  }

  if (stored[SYNC_STORAGE_KEY]) {
    lastSyncResult = stored[SYNC_STORAGE_KEY];
  }

  if (stored[SYNC_META_KEY]) {
    lastSyncMeta = stored[SYNC_META_KEY];
  }

  if (stored[LAST_FETCHED_WORKOUT_KEY]) {
    lastFetchedWorkout = stored[LAST_FETCHED_WORKOUT_KEY];
  }

  if (stored[LAST_SUBMITTED_WORKOUT_KEY]) {
    lastSubmittedWorkout = stored[LAST_SUBMITTED_WORKOUT_KEY];
  }

  if (stored[LAST_WORKOUT_PROMPT_KEY]) {
    lastWorkoutPrompt = stored[LAST_WORKOUT_PROMPT_KEY];
  }

  await initPlaybook().catch((error) => {
    console.warn("Failed to initialise playbook assets:", error);
  });
};

const broadcast = (payload) => {
  chrome.runtime.sendMessage(payload, () => {
    void chrome.runtime.lastError;
  });
};

const splitCookieString = (cookieString) => {
  if (!cookieString || typeof cookieString !== "string") {
    return [];
  }

  return cookieString
    .split(";")
    .map((part) => part.trim())
    .filter(Boolean);
};

const extractCookieValue = (cookieString, name) => {
  if (!cookieString || !name) {
    return null;
  }

  const target = name.toLowerCase();

  for (const chunk of splitCookieString(cookieString)) {
    const [key, ...rest] = chunk.split("=");
    if (!key) {
      continue;
    }

    if (key.trim().toLowerCase() === target) {
      return rest.join("=").trim();
    }
  }

  return null;
};

const ensureCsrfInCookie = (cookieString) => {
  if (!cookieString) {
    return null;
  }

  if (!authState.csrfToken) {
    return cookieString;
  }

  const hasCsrf = splitCookieString(cookieString).some((part) => {
    return part.toLowerCase().startsWith("connect-csrf-token=");
  });

  if (hasCsrf) {
    return cookieString;
  }

  const separator = cookieString.endsWith(";") ? " " : "; ";
  return `${cookieString}${separator}connect-csrf-token=${authState.csrfToken}`;
};

const DISPLAY_NAME_PATHS = [
  ["displayName"],
  ["userName"],
  ["user", "displayName"],
  ["user", "username"],
  ["username"],
  ["profile", "displayName"],
  ["profile", "username"],
  ["userProfile", "displayName"],
  ["userProfile", "userName"],
  ["userProfile", "ownerDisplayName"],
  ["profileView", "displayName"],
  ["fullName"],
  ["ownerDisplayName"],
  ["athlete", "displayName"]
];

const PROFILE_ID_PATHS = [
  ["userProfileId"],
  ["userProfile", "profileId"],
  ["profile", "profileId"],
  ["user", "profileId"],
  ["profileView", "profileId"],
  ["athlete", "profileId"],
  ["userData", "profileId"]
];

const getValueAtPath = (obj, path) =>
  path.reduce((acc, key) => {
    if (acc && typeof acc === "object" && key in acc) {
      return acc[key];
    }
    return undefined;
  }, obj);

const extractDisplayName = (payload) => {
  if (!payload) {
    return null;
  }

  if (typeof payload === "string") {
    try {
      const parsed = JSON.parse(payload);
      return extractDisplayName(parsed);
    } catch (error) {
      return null;
    }
  }

  if (Array.isArray(payload)) {
    for (const item of payload) {
      const value = extractDisplayName(item);
      if (value) {
        return value;
      }
    }
    return null;
  }

  if (typeof payload !== "object") {
    return null;
  }

  for (const path of DISPLAY_NAME_PATHS) {
    const value = getValueAtPath(payload, path);
    if (typeof value === "string" && value.trim()) {
      return value.trim();
    }
  }

  for (const key of Object.keys(payload)) {
    const value = payload[key];
    if (value && typeof value === "object") {
      const nested = extractDisplayName(value);
      if (nested) {
        return nested;
      }
    }
  }

  return null;
};

const extractProfileId = (payload) => {
  if (!payload) {
    return null;
  }

  if (typeof payload === "string") {
    try {
      const parsed = JSON.parse(payload);
      return extractProfileId(parsed);
    } catch (error) {
      return null;
    }
  }

  if (Array.isArray(payload)) {
    for (const item of payload) {
      const value = extractProfileId(item);
      if (value) {
        return value;
      }
    }
    return null;
  }

  if (typeof payload !== "object") {
    return null;
  }

  for (const path of PROFILE_ID_PATHS) {
    const value = getValueAtPath(payload, path);
    if (typeof value === "number" && Number.isFinite(value)) {
      return value;
    }
    if (typeof value === "string" && value.trim()) {
      const numeric = Number(value.trim());
      if (!Number.isNaN(numeric)) {
        return numeric;
      }
    }
  }

  for (const key of Object.keys(payload)) {
    const nested = extractProfileId(payload[key]);
    if (nested) {
      return nested;
    }
  }

  return null;
};

const setAuthState = (updates) => {
  const next = { ...authState, ...updates };
  next.lastUpdated = Date.now();

  if (Object.prototype.hasOwnProperty.call(updates, "realApiCookie")) {
    if (updates.realApiCookie) {
      next.authenticated = true;
      next.error = null;
    } else {
      next.authenticated = false;
    }
  } else if (next.realApiCookie) {
    next.authenticated = true;
    next.error = null;
  }

  authState = next;
  return chrome.storage.local.set({ [AUTH_STORAGE_KEY]: authState }).then(() => {
    broadcast({ type: "authUpdate", payload: sanitizeAuthState(authState) });
  });
};

const getWorkoutState = () => ({
  lastFetchedWorkout,
  lastSubmittedWorkout,
  lastWorkoutPrompt
});

const setLastFetchedWorkout = async (workout) => {
  lastFetchedWorkout = workout || null;
  await chrome.storage.local.set({ [LAST_FETCHED_WORKOUT_KEY]: lastFetchedWorkout });
  broadcast({ type: "workoutState", payload: getWorkoutState() });
};

const setLastSubmittedWorkout = async (workout) => {
  lastSubmittedWorkout = workout || null;
  await chrome.storage.local.set({ [LAST_SUBMITTED_WORKOUT_KEY]: lastSubmittedWorkout });
  broadcast({ type: "workoutState", payload: getWorkoutState() });
};

const setLastWorkoutPrompt = async (promptText) => {
  lastWorkoutPrompt = typeof promptText === "string" && promptText.trim() ? promptText : null;
  await chrome.storage.local.set({ [LAST_WORKOUT_PROMPT_KEY]: lastWorkoutPrompt });
  broadcast({ type: "workoutState", payload: getWorkoutState() });
};

const cacheWorkoutsById = (workouts) => {
  if (!Array.isArray(workouts)) {
    return;
  }

  const nextCache = { ...workoutCacheById };
  for (const workout of workouts) {
    if (!workout || typeof workout !== "object") {
      continue;
    }

    const id = workout.workoutId ?? workout.id;
    if (id !== undefined && id !== null) {
      nextCache[String(id)] = workout;
    }
  }

  workoutCacheById = nextCache;
};

const sanitizeAuthState = (state) => ({
  authenticated: Boolean(state.authenticated && state.realApiCookie),
  hasCsrf: Boolean(state.csrfToken),
  hasCookie: Boolean(state.realApiCookie),
  hasBearer: Boolean(state.bearerToken),
  userAgent: state.userAgent || null,
  displayName: state.displayName || null,
  userProfileId: state.userProfileId || null,
  lastUpdated: state.lastUpdated || null,
  lastValidated: state.lastValidated || null,
  error: state.error || null
});

const getCookie = (details) =>
  new Promise((resolve) => {
    chrome.cookies.get(details, resolve);
  });

const refreshCsrfFromCookies = async () => {
  const csrfCookie = await getCookie({
    url: "https://connect.garmin.com",
    name: "connect-csrf-token"
  });

  if (csrfCookie?.value) {
    await setAuthState({ csrfToken: csrfCookie.value });
  }
};

const ensureAuthPresent = async () => {
  if (!authState.realApiCookie) {
    throw new Error("Session cookie not captured. Visit connect.garmin.com to refresh login.");
  }

  if (!authState.csrfToken) {
    await refreshCsrfFromCookies();
  }

  if (!authState.csrfToken) {
    throw new Error("CSRF token not available yet. Interact with Garmin Connect and try again.");
  }
};

const fetchWithAuth = async (url, options = {}, attempt = 1) => {
  const { context, ...restOptions } = options || {};
  const headers = new Headers(restOptions.headers || {});

  if (authState.csrfToken && !headers.has("connect-csrf-token")) {
    headers.set("connect-csrf-token", authState.csrfToken);
  }

  if (authState.bearerToken && !headers.has("authorization")) {
    headers.set("authorization", authState.bearerToken);
  }

  headers.set("accept", headers.get("accept") || "application/json, text/javascript, */*; q=0.01");
  headers.set("x-requested-with", headers.get("x-requested-with") || "XMLHttpRequest");
  headers.set(
    "referer",
    headers.get("referer") || context?.referer || "https://connect.garmin.com/modern/"
  );
  if (!headers.has("origin")) {
    headers.set("origin", context?.origin || "https://connect.garmin.com");
  }
  if (authState.userAgent && !headers.has("user-agent")) {
    headers.set("user-agent", authState.userAgent);
  }
  if (!headers.has("accept-language")) {
    const language =
      (typeof navigator !== "undefined" && (navigator.languages?.[0] || navigator.language)) ||
      "en-US,en;q=0.9";
    headers.set("accept-language", language);
  }
  if (!headers.has("x-lang")) {
    const primaryLang =
      (typeof navigator !== "undefined" && (navigator.languages?.[0] || navigator.language)) ||
      "en-US";
    headers.set("x-lang", primaryLang);
  }
  if (!headers.has("sec-fetch-mode")) {
    headers.set("sec-fetch-mode", "cors");
  }
  if (!headers.has("sec-fetch-site")) {
    headers.set("sec-fetch-site", "same-origin");
  }
  if (authState.realApiCookie && !headers.has("cookie")) {
    headers.set("cookie", ensureCsrfInCookie(authState.realApiCookie));
  }

  const controller = options.signal ? null : activeSyncController;
  const response = await fetch(url, {
    ...restOptions,
    method: restOptions.method || "GET",
    headers,
    credentials: "include",
    cache: "no-store",
    signal: restOptions.signal || controller?.signal
  });

  if (response.status === 401 || response.status === 403) {
    const reason = `Authorization failed (${response.status})`;
    await setAuthState({
      authenticated: false,
      error: reason
    });
    throw new Error(reason);
  }

  if (response.status === 429) {
    if (attempt >= 3) {
      throw new Error("Garmin rate limited the request. Try again later.");
    }
    await wait(RATE_LIMIT_MS * attempt);
    return fetchWithAuth(url, options, attempt + 1);
  }

  if (!response.ok) {
    const text = await response.text();
    throw new Error(`Request failed (${response.status}): ${text.slice(0, 200)}`);
  }

  const contentType = response.headers.get("content-type") || "";
  if (contentType.includes("application/json")) {
    return response.json();
  }

  return response.text();
};

const normalizeWorkoutList = (payload) => {
  if (!payload) {
    return [];
  }
  if (Array.isArray(payload)) {
    return payload;
  }
  if (Array.isArray(payload?.workouts)) {
    return payload.workouts;
  }
  if (Array.isArray(payload?.results)) {
    return payload.results;
  }
  if (payload?.workoutList && Array.isArray(payload.workoutList)) {
    return payload.workoutList;
  }
  if (Array.isArray(payload?.data)) {
    return payload.data;
  }
  return [];
};

const fetchRecentWorkouts = async (limit = WORKOUT_LIST_LIMIT) => {
  await ensureAuthPresent();
  const size = Math.max(1, Math.min(Number(limit) || WORKOUT_LIST_LIMIT, 999));

  const params = new URLSearchParams({
    start: "1",
    limit: String(size),
    myWorkoutsOnly: "true",
    sharedWorkoutsOnly: "false",
    orderBy: "WORKOUT_NAME",
    orderSeq: "ASC",
    includeAtp: "false",
    _: Date.now().toString()
  });

  const url = `${WORKOUT_COLLECTION_ENDPOINT}?${params.toString()}`;

  const response = await fetchWithAuth(url, {
    context: { referer: "https://connect.garmin.com/modern/workouts" }
  });

  const workouts = normalizeWorkoutList(response);

  if (!workouts.length) {
    throw new Error(
      "Garmin returned an empty workout list. Refresh the Workouts page in your browser to capture fresh cookies, then retry."
    );
  }

  cacheWorkoutsById(workouts);

  return { workouts, source: "workouts" };
};

const fetchWorkoutDetail = async (workoutId) => {
  await ensureAuthPresent();
  if (!workoutId) {
    throw new Error("Workout ID is required.");
  }
  const detailUrl = `${WORKOUT_DETAIL_ENDPOINT}/${workoutId}?includeAudioNotes=true`;
  const response = await fetchWithAuth(detailUrl, {
    context: { referer: "https://connect.garmin.com/modern/workouts" }
  });

  let workout = null;

  if (Array.isArray(response) && response.length) {
    workout = response[0];
  } else if (response && typeof response === "object") {
    if (response.workout && typeof response.workout === "object") {
      workout = response.workout;
    } else {
      workout = response;
    }
  }

  const cacheKey = String(workoutId);
  if (!workout || (typeof workout === "object" && !Array.isArray(workout) && !Object.keys(workout).length)) {
    workout = workoutCacheById[cacheKey] || null;
    if (!workout) {
      throw new Error("Workout detail unavailable. Refresh the workouts list and try again.");
    }
  } else {
    cacheWorkoutsById([workout]);
  }

  await setLastFetchedWorkout(workout);
  return workout;
};

const REQUIRED_WORKOUT_KEYS = ["workoutName", "sportType"];

const validateWorkoutPayload = (payload) => {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    throw new Error("Workout must be a JSON object.");
  }

  for (const key of REQUIRED_WORKOUT_KEYS) {
    if (!(key in payload)) {
      throw new Error(`Workout is missing required field: ${key}`);
    }
  }

  if (typeof payload.workoutName !== "string" || !payload.workoutName.trim()) {
    throw new Error("workoutName must be a non-empty string.");
  }

  const sportTypeValid =
    typeof payload.sportType === "string" ||
    (payload.sportType &&
      typeof payload.sportType === "object" &&
      (payload.sportType.sportTypeKey || payload.sportType.sportTypeId));

  if (!sportTypeValid) {
    throw new Error("sportType must be a string or Garmin sportType object.");
  }

  const hasFlatSteps = Array.isArray(payload.steps) && payload.steps.length > 0;
  const hasSegmentSteps =
    Array.isArray(payload.workoutSegments) &&
    payload.workoutSegments.some(
      (segment) => segment && Array.isArray(segment.workoutSteps) && segment.workoutSteps.length > 0
    );

  if (!hasFlatSteps && !hasSegmentSteps) {
    throw new Error("Workout must include either a non-empty steps array or workoutSegments with steps.");
  }

  return payload;
};

const applyWorkoutVersioning = (payload, options = {}) => {
  const copy = { ...payload };
  if (options.versionWithDate) {
    const dateSuffix = new Date().toISOString().slice(0, 10);
    const baseName = copy.workoutName.replace(/\s+\[\d{4}-\d{2}-\d{2}\]$/, "");
    copy.workoutName = `${baseName} [${dateSuffix}]`;
  }
  return copy;
};

const normalizeSportType = (sportType) => {
  if (!sportType) {
    return null;
  }

  if (typeof sportType === "string") {
    const key = sportType.toLowerCase();
    const mapping = SPORT_TYPES[key];
    return mapping ? { ...mapping } : { sportTypeKey: key, displayOrder: 0 };
  }

  if (typeof sportType === "object") {
    const copy = { ...sportType };
    if (copy.sportTypeKey) {
      copy.sportTypeKey = copy.sportTypeKey.toLowerCase();
    }
    const mapping = SPORT_TYPES[copy.sportTypeKey];
    if (mapping) {
      copy.sportTypeId = mapping.sportTypeId;
      copy.sportTypeKey = mapping.sportTypeKey;
    } else if (copy.sportTypeId === 9 && !copy.sportTypeKey) {
      copy.sportTypeKey = "hiit";
    } else if (copy.sportTypeId === 17 && !copy.sportTypeKey) {
      copy.sportTypeKey = "strength_training";
    }
    if (!copy.sportTypeId && copy.sportTypeKey === "hiit") {
      copy.sportTypeId = 9;
    }
    if (!copy.sportTypeId && copy.sportTypeKey === "strength_training") {
      copy.sportTypeId = 17;
    }
    return copy;
  }

  return null;
};

const normalizeWorkoutForSubmission = (payload) => {
  const copy = { ...payload };
  copy.sportType = normalizeSportType(copy.sportType);
  copy.subSportType = copy.subSportType ?? "GENERIC";

  if (!copy.sportType) {
    throw new Error("Unable to normalize sportType for submission.");
  }

  if (Array.isArray(copy.steps)) {
    copy.steps = copy.steps.map((step) => ({ ...step }));
  }

  if (Array.isArray(copy.workoutSegments)) {
    copy.workoutSegments = copy.workoutSegments.map((segment) => {
      const segCopy = { ...segment };
      segCopy.sportType = { ...copy.sportType };
      if (Array.isArray(segCopy.workoutSteps)) {
        segCopy.workoutSteps = segCopy.workoutSteps.map((step) => ({ ...step }));
      }
      return segCopy;
    });
  } else {
    copy.workoutSegments = [];
  }

  return copy;
};

const submitWorkoutPayload = async (payload, options = {}) => {
  await ensureAuthPresent();
  const validated = validateWorkoutPayload(payload);
  const normalized = normalizeWorkoutForSubmission(validated);
  const toSend = applyWorkoutVersioning(normalized, options);

  const response = await fetchWithAuth(WORKOUT_DETAIL_ENDPOINT, {
    method: "POST",
    headers: {
      "content-type": "application/json;charset=UTF-8"
    },
    body: JSON.stringify(toSend),
    context: {
      referer: "https://connect.garmin.com/modern/workouts",
      origin: "https://connect.garmin.com"
    }
  });

  cacheWorkoutsById(Array.isArray(response) ? response : [response]);
  await setLastSubmittedWorkout(response);
  return response;
};

const updateExistingWorkout = async (workoutId, payload) => {
  await ensureAuthPresent();
  if (!workoutId && workoutId !== 0) {
    throw new Error("Workout ID is required for update.");
  }

  const validated = validateWorkoutPayload(payload);
  const normalized = normalizeWorkoutForSubmission(validated);

  const response = await fetchWithAuth(`${WORKOUT_DETAIL_ENDPOINT}/${workoutId}`, {
    method: "PUT",
    headers: {
      "content-type": "application/json;charset=UTF-8"
    },
    body: JSON.stringify(normalized),
    context: {
      referer: "https://connect.garmin.com/modern/workouts",
      origin: "https://connect.garmin.com"
    }
  });

  cacheWorkoutsById(Array.isArray(response) ? response : [response]);
  await setLastSubmittedWorkout(response);
  return response;
};

const clearSessionData = async () => {
  authState = defaultAuthState();
  lastSyncResult = null;
  lastSyncMeta = null;
  lastFetchedWorkout = null;
  lastSubmittedWorkout = null;
  lastWorkoutPrompt = null;
  workoutCacheById = {};
  syncInProgress = false;
  activeSyncController = null;

  await chrome.storage.local.remove([
    SYNC_STORAGE_KEY,
    SYNC_META_KEY,
    LAST_FETCHED_WORKOUT_KEY,
    LAST_SUBMITTED_WORKOUT_KEY,
    LAST_WORKOUT_PROMPT_KEY
  ]);

  await chrome.storage.local.set({ [AUTH_STORAGE_KEY]: authState });

  broadcast({ type: "authUpdate", payload: sanitizeAuthState(authState) });
  broadcast({ type: "workoutState", payload: getWorkoutState() });
  broadcast({ type: "syncReset" });
};

const parseJsonCookie = (value) => {
  if (!value) {
    return null;
  }

  try {
    return JSON.parse(decodeURIComponent(value));
  } catch (error) {
    return null;
  }
};

const decodeProfileCookie = (value) => {
  const parsed = parseJsonCookie(value);
  return parsed ? extractDisplayName(parsed) : null;
};

const fetchDisplayName = async () => {
  if (authState.displayName) {
    return authState.displayName;
  }

  const info = await fetchWithAuth(USER_INFO_URL);
  let displayName = extractDisplayName(info);
  let profileId = extractProfileId(info);

  if (!displayName && authState.realApiCookie) {
    const cookie = authState.realApiCookie;
    displayName =
      extractCookieValue(cookie, "GARMIN-USERNAME") ||
      extractCookieValue(cookie, "GARMIN_USER_NAME") ||
      extractCookieValue(cookie, "GARMINUSER");

    if (!displayName || !profileId) {
      const profileCookie = extractCookieValue(cookie, "GCProfile");
      const profilePayload = parseJsonCookie(profileCookie);
      if (!displayName) {
        displayName = decodeProfileCookie(profileCookie) || displayName;
      }
      if (!profileId && profilePayload) {
        profileId = extractProfileId(profilePayload);
      }
    }
  }

  if (!displayName) {
    throw new Error("Unable to determine Garmin display name.");
  }

  await setAuthState({
    displayName,
    userProfileId: profileId || authState.userProfileId || null,
    authenticated: true,
    lastValidated: Date.now(),
    error: null
  });

  return displayName;
};

const fetchWorkouts = async (range, progress) => {
  const workouts = [];
  let start = 0;
  const pageSize = 100;
  const cutoff = new Date(`${range.startDate}T00:00:00Z`);
  let keepFetching = true;

  while (keepFetching) {
    progress({
      stage: "workouts",
      message: `Fetching workouts ${start} – ${start + pageSize}`
    });

    const url = `${WORKOUTS_ENDPOINT}?start=${start}&limit=${pageSize}`;
    const page = await fetchWithAuth(url);

    if (!Array.isArray(page) || page.length === 0) {
      break;
    }

    workouts.push(...page);
    const oldest = page[page.length - 1];
    const oldestDateString =
      oldest?.startTimeLocal || oldest?.startTimeGMT || oldest?.activityTime || oldest?.startTimeUTC;

    if (!oldestDateString) {
      keepFetching = false;
    } else {
      const oldestDate = new Date(oldestDateString);
      if (Number.isNaN(oldestDate.getTime()) || oldestDate < cutoff || page.length < pageSize) {
        keepFetching = false;
      }
    }

    start += pageSize;
    await wait(RATE_LIMIT_MS);
  }

  return workouts.filter((workout) => {
    const dateString =
      workout?.startTimeLocal || workout?.startTimeGMT || workout?.startTimeUTC || workout?.activityStartDate;

    if (!dateString) {
      return false;
    }

    const workoutDate = new Date(dateString);
    if (Number.isNaN(workoutDate.getTime())) {
      return false;
    }

    return workoutDate >= new Date(`${range.startDate}T00:00:00Z`) &&
      workoutDate <= new Date(`${range.endDate}T23:59:59Z`);
  });
};

const fetchRangeDataset = async (config, displayName, range, chunks, onChunkComplete) => {
  const results = [];
  const errors = [];

  for (const chunk of chunks) {
    let chunkResult = null;
    let chunkError = null;
    try {
      const data = await fetchWithAuth(config.buildUrl(displayName, chunk));
      chunkResult = data;
      results.push({
        range: chunk,
        data
      });
    } catch (error) {
      if (error.name === "AbortError") {
        throw error;
      }
      chunkError = error;
      errors.push({
        dataset: config.key,
        range: chunk,
        message: error.message
      });

      if (!config.optional && /Authorization failed/.test(error.message)) {
        throw error;
      }
    }

    if (typeof onChunkComplete === "function") {
      onChunkComplete(chunk, {
        data: chunkResult,
        error: chunkError
      });
    }

    await wait(RATE_LIMIT_MS);
  }

  return { results, errors };
};

const summarizeDataset = (dataset) => {
  if (!Array.isArray(dataset)) {
    return 0;
  }

  return dataset.length;
};

const runSync = async (range) => {
  await ensureAuthPresent();
  const displayName = await fetchDisplayName();

  const chunks = createMonthlyChunks(range.startDate, range.endDate);
  const totalSteps = 1 + chunks.length * RANGE_DATASETS.length;
  let completedSteps = 0;

  const emitProgress = (payload) => {
    broadcast({
      type: "syncProgress",
      payload: {
        ...payload,
        completed: completedSteps,
        total: totalSteps
      }
    });
  };

  emitProgress({ stage: "preparing", message: "Starting Garmin data sync" });

  const workouts = await fetchWorkouts(range, emitProgress);
  completedSteps += 1;
  emitProgress({
    stage: "workouts",
    message: `Collected ${workouts.length} workouts in range`
  });

  const datasetMap = {};
  const errors = [];

  for (const dataset of RANGE_DATASETS) {
    const { results, errors: datasetErrors } = await fetchRangeDataset(
      dataset,
      displayName,
      range,
      chunks,
      (chunk, info) => {
        completedSteps += 1;
        emitProgress({
          stage: dataset.key,
          message: info.error
            ? `Failed ${dataset.label}: ${chunk.from} → ${chunk.to}`
            : `Captured ${dataset.label}: ${chunk.from} → ${chunk.to}`
        });
      }
    );

    datasetMap[dataset.key] = results;
    errors.push(...datasetErrors);
  }

  const result = {
    startDate: range.startDate,
    endDate: range.endDate,
    fetchedAt: new Date().toISOString(),
    displayName,
    totals: {
      workouts: workouts.length,
      days: diffInDays(range.startDate, range.endDate)
    },
    datasets: {
      workouts,
      ...datasetMap
    },
    errors
  };

  lastSyncResult = result;
  lastSyncMeta = {
    startDate: range.startDate,
    endDate: range.endDate,
    fetchedAt: result.fetchedAt,
    totals: {
      workouts: workouts.length,
      datasets: Object.fromEntries(
        Object.entries(datasetMap).map(([key, value]) => [key, summarizeDataset(value)])
      ),
      errors: errors.length
    }
  };

  await chrome.storage.local.set({
    [SYNC_STORAGE_KEY]: lastSyncResult,
    [SYNC_META_KEY]: lastSyncMeta
  });

  return result;
};

const startSync = async (range) => {
  if (syncInProgress) {
    throw new Error("Sync already running.");
  }

  syncInProgress = true;
  activeSyncController = new AbortController();

  broadcast({
    type: "syncStarted",
    payload: {
      range
    }
  });

  try {
    const result = await runSync(range);
    broadcast({
      type: "syncComplete",
      payload: {
        meta: lastSyncMeta,
        filename: generateFilename("garmin-sync", result.startDate, result.endDate)
      }
    });
  } catch (error) {
    if (error.name !== "AbortError") {
      broadcast({
        type: "syncError",
        payload: {
          message: error.message || "Sync failed unexpectedly."
        }
      });
    }
  } finally {
    syncInProgress = false;
    activeSyncController = null;
  }
};

const initPromise = init().then(() => {
  broadcast({
    type: "authUpdate",
    payload: sanitizeAuthState(authState)
  });
  broadcast({
    type: "workoutState",
    payload: getWorkoutState()
  });
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  const { type } = message || {};

  if (type === "getPopupState") {
    (async () => {
      await initPromise;
      sendResponse({
        auth: sanitizeAuthState(authState),
        lastSyncMeta,
        syncInProgress,
        workoutState: getWorkoutState()
      });
    })();
    return true;
  }

  if (type === "startSync") {
    (async () => {
      try {
        await initPromise;
        const range = normalizeRange(message.range || getDefaultDateRange());
        startSync(range);
        sendResponse({ ok: true });
      } catch (error) {
        sendResponse({ ok: false, error: error.message });
      }
    })();
    return true;
  }

  if (type === "requestLatestData") {
    (async () => {
      await initPromise;
      sendResponse({
        ok: Boolean(lastSyncResult),
        data: lastSyncResult,
        meta: lastSyncMeta
      });
    })();
    return true;
  }

  if (type === "listWorkouts") {
    (async () => {
      try {
        await initPromise;
        const { workouts, source } = await fetchRecentWorkouts(message.limit);
        sendResponse({ ok: true, workouts, source });
      } catch (error) {
        sendResponse({ ok: false, error: error.message });
      }
    })();
    return true;
  }

  if (type === "getWorkoutDetail") {
    (async () => {
      try {
        await initPromise;
        const detail = await fetchWorkoutDetail(message.workoutId);
        sendResponse({ ok: true, workout: detail });
      } catch (error) {
        sendResponse({ ok: false, error: error.message });
      }
    })();
    return true;
  }

  if (type === "submitWorkout") {
    (async () => {
      try {
        await initPromise;
        const source = message?.workout;
        const options = message?.options || {};

        const payload =
          typeof source === "string" ? JSON.parse(source) : typeof source === "object" ? source : null;
        if (!payload) {
          throw new Error("Workout payload is required.");
        }

        const response = await submitWorkoutPayload(payload, options);
        sendResponse({ ok: true, workout: response });
      } catch (error) {
        sendResponse({ ok: false, error: error.message });
      }
    })();
    return true;
  }

  if (type === "updateWorkout") {
    (async () => {
      try {
        await initPromise;
        const workoutId = Number(message?.workoutId);
        if (!Number.isFinite(workoutId)) {
          throw new Error("Invalid workout id.");
        }
        const source = message?.workout;
        if (!source) {
          throw new Error("Workout payload is required.");
        }
        const response = await updateExistingWorkout(workoutId, source);
        sendResponse({ ok: true, workout: response });
      } catch (error) {
        sendResponse({ ok: false, error: error.message });
      }
    })();
    return true;
  }

  if (type === "getAuthData") {
    (async () => {
      await initPromise;
      const ua = authState.userAgent || (typeof navigator !== "undefined" ? navigator.userAgent : "");
      sendResponse({
        ok: true,
        cookies: authState.realApiCookie || "",
        csrfToken: authState.csrfToken || "",
        bearerToken: authState.bearerToken || "",
        userAgent: ua
      });
    })();
    return true;
  }

  if (type === "pageContext") {
    (async () => {
      await initPromise;
      const updates = {
        userAgent: message.userAgent || authState.userAgent || null,
        lastUpdated: Date.now()
      };
      void setAuthState(updates);
      sendResponse({ ok: true });
    })();
    return true;
  }

  if (type === "saveWorkoutPrompt") {
    (async () => {
      try {
        await initPromise;
        await setLastWorkoutPrompt(message?.promptText || "");
        sendResponse({ ok: true });
      } catch (error) {
        sendResponse({ ok: false, error: error.message });
      }
    })();
    return true;
  }

  if (type === "cancelSync") {
    (async () => {
      await initPromise;
      if (syncInProgress && activeSyncController) {
        activeSyncController.abort();
        syncInProgress = false;
        activeSyncController = null;
        broadcast({
          type: "syncError",
          payload: {
            message: "Sync cancelled."
          }
        });
        sendResponse({ ok: true });
      } else {
        sendResponse({ ok: false, error: "No sync in progress." });
      }
    })();
    return true;
  }

  if (type === "clearSessionData") {
    (async () => {
      try {
        await initPromise;
        await clearSessionData();
        sendResponse({ ok: true });
      } catch (error) {
        sendResponse({ ok: false, error: error.message });
      }
    })();
    return true;
  }

  return false;
});

chrome.webRequest.onBeforeSendHeaders.addListener(
  (details) => {
    if (!details.requestHeaders) {
      return;
    }

    const updates = {};

    for (const header of details.requestHeaders) {
      if (!header || !header.name || typeof header.value !== "string") {
        continue;
      }

      const name = header.name.toLowerCase();
      if (name === "connect-csrf-token") {
        updates.csrfToken = header.value;
      }

      if (name === "authorization") {
        updates.bearerToken = header.value;
      }

      if (name === "cookie" && /connect\.sid|sessionid|jwt_fgp/i.test(header.value)) {
        updates.realApiCookie = header.value;
      }
    }

    if (Object.keys(updates).length > 0) {
      void setAuthState(updates);
    }
  },
  { urls: ["https://connect.garmin.com/*"] },
  ["requestHeaders", "extraHeaders"]
);

chrome.cookies.onChanged.addListener((changeInfo) => {
  const { cookie, removed } = changeInfo;

  if (!cookie || !cookie.domain || !cookie.name) {
    return;
  }

  if (!/garmin\.com$/.test(cookie.domain)) {
    return;
  }

  if (removed && /connect\.sid|SESSIONID|JWT_FGP/i.test(cookie.name)) {
    void setAuthState({
      authenticated: false,
      realApiCookie: null,
      error: "Session cookie expired. Please sign in again."
    });
    broadcast({
      type: "authExpired",
      payload: {
        message: "Garmin session expired. Revisit Garmin Connect."
      }
    });
  }
});

chrome.runtime.onInstalled.addListener(() => {
  broadcast({
    type: "authUpdate",
    payload: sanitizeAuthState(authState)
  });
  broadcast({
    type: "workoutState",
    payload: getWorkoutState()
  });
});

chrome.runtime.onStartup.addListener(() => {
  broadcast({
    type: "authUpdate",
    payload: sanitizeAuthState(authState)
  });
  broadcast({
    type: "workoutState",
    payload: getWorkoutState()
  });
});
