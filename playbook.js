let PLAYBOOK = null;
let PLAYBOOK_RAW = "";
let EXERCISES = [];
let EXERCISES_RAW = "";
let ASSISTANT_SCHEMA = null;
let playbookInitPromise = null;
let workoutValidator = null;
let assistantOutputValidator = null;

const ASSET_PLAYBOOK = "assets/garmin_workout_playbook.json";
const ASSET_EXERCISES = "assets/exercise_catalog_full.json";
const ASSET_ASSISTANT_SCHEMA = "assets/assistant_output.schema.json";

const DEFAULT_WEIGHT_UNIT = {
  unitId: 8,
  unitKey: "kilogram",
  factor: 1000
};

const ensureArray = (value) => (Array.isArray(value) ? value : []);

const createValidator = (schema) => {
  if (!schema || typeof schema !== "object") {
    return () => ({ valid: true, errors: [] });
  }

  const validateNode = (currentSchema, data, path, errors) => {
    if (!currentSchema || typeof currentSchema !== "object") {
      return;
    }

    const {
      type,
      required,
      properties,
      items,
      enum: enumValues,
      minLength,
      minItems,
      anyOf
    } =
      currentSchema;

    const report = (message) => {
      errors.push({ path, message });
    };

    if (type) {
      const types = Array.isArray(type) ? type : [type];
      const matchesType = types.some((expected) => {
        switch (expected) {
          case "object":
            return data !== null && typeof data === "object" && !Array.isArray(data);
          case "array":
            return Array.isArray(data);
          case "string":
            return typeof data === "string";
          case "integer":
            return Number.isInteger(data);
          case "number":
            return typeof data === "number" && Number.isFinite(data);
          case "boolean":
            return typeof data === "boolean";
          case "null":
            return data === null;
          default:
            return true;
        }
      });

      if (!matchesType) {
        report(`Expected ${types.join(" or ")}`);
        return;
      }
    }

    if (minLength !== undefined && typeof data === "string" && data.length < minLength) {
      report(`Expected string length >= ${minLength}`);
    }

    if (enumValues && !enumValues.includes(data)) {
      report(`Value not in enum: ${enumValues.join(", ")}`);
    }

    if (required && typeof data === "object" && data !== null) {
      for (const key of required) {
        if (!(key in data)) {
          report(`Missing required property "${key}"`);
        }
      }
    }

    if (properties && typeof data === "object" && data !== null && !Array.isArray(data)) {
      for (const [key, propSchema] of Object.entries(properties)) {
        if (key in data) {
          validateNode(propSchema, data[key], `${path}.${key}`, errors);
        }
      }
    }

    if (Array.isArray(data) && items) {
      if (minItems !== undefined && data.length < minItems) {
        report(`Expected at least ${minItems} items`);
      }

      data.forEach((item, idx) => {
        validateNode(items, item, `${path}[${idx}]`, errors);
      });
    }

    if (anyOf && Array.isArray(anyOf) && anyOf.length > 0) {
      const anyValid = anyOf.some((option) => {
        const tmpErrors = [];
        validateNode(option, data, path, tmpErrors);
        return tmpErrors.length === 0;
      });
      if (!anyValid) {
        report("Value does not match any allowed schema");
      }
    }
  };

  return (data) => {
    const errors = [];
    validateNode(schema, data, "$", errors);
    return { valid: errors.length === 0, errors };
  };
};

const fetchAssetJson = async (path) => {
  const response = await fetch(chrome.runtime.getURL(path));
  if (!response.ok) {
    throw new Error(`Failed to load ${path}`);
  }
  const text = await response.text();
  return {
    text,
    json: JSON.parse(text)
  };
};

export async function initPlaybook() {
  if (PLAYBOOK) {
    return PLAYBOOK;
  }

  if (!playbookInitPromise) {
    playbookInitPromise = (async () => {
      const [pbAsset, exerciseAsset, assistantSchema] = await Promise.all([
        fetchAssetJson(ASSET_PLAYBOOK),
        fetchAssetJson(ASSET_EXERCISES),
        fetch(chrome.runtime.getURL(ASSET_ASSISTANT_SCHEMA)).then((r) => r.json())
      ]);

      PLAYBOOK_RAW = pbAsset.text;
      PLAYBOOK = pbAsset.json;
      EXERCISES_RAW = exerciseAsset.text;
      EXERCISES = ensureArray(exerciseAsset.json);
      workoutValidator = createValidator(PLAYBOOK?.schemas?.workoutJsonSchema);
      ASSISTANT_SCHEMA = assistantSchema;
      assistantOutputValidator = createValidator(ASSISTANT_SCHEMA);

      return PLAYBOOK;
    })().catch((error) => {
      playbookInitPromise = null;
      throw error;
    });
  }

  return playbookInitPromise;
}

export const getPlaybook = () => {
  if (!PLAYBOOK) {
    throw new Error("Playbook has not been initialised. Call initPlaybook() first.");
  }
  return PLAYBOOK;
};

export const getPlaybookRaw = () => {
  if (!PLAYBOOK_RAW) {
    throw new Error("Playbook source not loaded.");
  }
  return PLAYBOOK_RAW;
};

export const getExercises = () => EXERCISES;

export const getExerciseCatalogRaw = () => {
  if (!EXERCISES_RAW) {
    throw new Error("Exercise catalog source not loaded.");
  }
  return EXERCISES_RAW;
};

export const searchExercises = (term, limit = 20) => {
  if (!term) {
    return EXERCISES.slice(0, limit);
  }
  const normalized = term.trim().toLowerCase();
  if (!normalized) {
    return EXERCISES.slice(0, limit);
  }

  const results = [];
  for (const entry of EXERCISES) {
    const label = entry.label || entry.key;
    if (label.toLowerCase().includes(normalized) || entry.category.toLowerCase().includes(normalized)) {
      results.push(entry);
      if (results.length >= limit) {
        break;
      }
    }
  }

  return results;
};

export const listRecipes = () => {
  const pb = getPlaybook();
  return ensureArray(pb.recipes);
};

export const getRecipeById = (id) => {
  const pb = getPlaybook();
  return ensureArray(pb.recipes).find((recipe) => recipe.id === id) || null;
};

export const validateWorkoutJson = (body) => {
  if (!workoutValidator) {
    return { valid: true, errors: [] };
  }
  return workoutValidator(body);
};

export const validateAssistantOutput = (body) => {
  if (!assistantOutputValidator) {
    return { valid: true, errors: [] };
  }
  return assistantOutputValidator(body);
};

export const getAssistantSchema = () => ASSISTANT_SCHEMA;

const normaliseStepType = (pb, key) => {
  const stepTypeMap = pb.enums?.stepType || {};
  const id = stepTypeMap[key];
  if (!id) {
    throw new Error(`Unsupported step type key: ${key}`);
  }
  return {
    stepTypeId: id,
    stepTypeKey: key,
    displayOrder: id
  };
};

const normaliseTargetType = (pb, key) => {
  const targetMap = pb.enums?.targetType || {};
  const id = targetMap[key];
  if (!id) {
    throw new Error(`Unsupported target type key: ${key}`);
  }
  return {
    workoutTargetTypeId: id,
    workoutTargetTypeKey: key,
    displayOrder: id
  };
};

const normaliseConditionType = (pb, key) => {
  const condMap = pb.enums?.conditionType || {};
  const id = condMap[key];
  if (!id) {
    throw new Error(`Unsupported condition type key: ${key}`);
  }
  return {
    conditionTypeId: id,
    conditionTypeKey: key,
    displayOrder: id,
    displayable: key !== "iterations"
  };
};

const attachExercise = (step, exercise) => {
  if (exercise && exercise.key) {
    step.exerciseName = exercise.key;
    step.category = exercise.category;
  }
};

export const toGarminFromRecipe = (recipe, pb = getPlaybook()) => {
  if (!recipe || typeof recipe !== "object") {
    throw new Error("Recipe must be an object.");
  }

  const defaults = pb?.dsl?.defaults || {};
  const sportObj = defaults.sportType;
  if (!sportObj) {
    throw new Error("Playbook defaults missing sportType.");
  }
  const benign = defaults.benignExercise || null;

  const steps = [];
  let stepOrder = 1;
  let stepIdCounter = 1;

  const newStepId = () => stepIdCounter++;
  const assignStepOrder = (override) => {
    if (override !== undefined) {
      const numeric = Number(override);
      if (Number.isFinite(numeric)) {
        if (numeric >= stepOrder) {
          stepOrder = numeric + 1;
        }
        return numeric;
      }
    }
    const current = stepOrder;
    stepOrder += 1;
    return current;
  };

  const pushWarmCool = (phase, cfg) => {
    if (!cfg) {
      return;
    }
    const exercise = cfg.exercise || benign;
    const step = {
      type: "ExecutableStepDTO",
      stepId: newStepId(),
      stepOrder: assignStepOrder(),
      stepType: normaliseStepType(pb, phase),
      endCondition: normaliseConditionType(pb, "time"),
      endConditionValue: cfg.timeSec,
      targetType: normaliseTargetType(pb, "no.target")
    };
    attachExercise(step, exercise);
    steps.push(step);
  };

  pushWarmCool("warmup", recipe.warmup);

  const buildExecutableStep = (key, config, orderOverride) => {
    const step = {
      type: "ExecutableStepDTO",
      stepId: newStepId(),
      stepOrder: assignStepOrder(orderOverride),
      stepType: normaliseStepType(pb, key),
      targetType: normaliseTargetType(pb, "no.target"),
      endConditionValue: 0
    };

    if (config.mode === "reps") {
      step.endCondition = normaliseConditionType(pb, "reps");
      step.endConditionValue = config.value;
    } else if (config.mode === "time") {
      step.endCondition = normaliseConditionType(pb, "time");
      step.endConditionValue = config.value;
    } else {
      step.endCondition = normaliseConditionType(pb, "time");
      step.endConditionValue = config.timeSec;
    }

    if (config.hrZone) {
      step.targetType = normaliseTargetType(pb, "heart.rate.zone");
      step.zoneNumber = config.hrZone;
    }

    if (config.weightKg) {
      step.weightValue = config.weightKg;
      step.weightUnit = DEFAULT_WEIGHT_UNIT;
    }

    attachExercise(step, config.exercise);

    return step;
  };

  if (recipe.block?.type === "repeat") {
    const block = recipe.block;
    const groupOrder = assignStepOrder();
    const workStep = buildExecutableStep("interval", block.work, assignStepOrder());
    const childSteps = [workStep];

    if (block.rest) {
      const restStep = buildExecutableStep("rest", { mode: "rest", timeSec: block.rest.timeSec }, assignStepOrder());
      childSteps.push(restStep);
    }

    const repeatGroup = {
      type: "RepeatGroupDTO",
      stepId: newStepId(),
      stepOrder: groupOrder,
      stepType: normaliseStepType(pb, "repeat"),
      numberOfIterations: block.iterations,
      smartRepeat: false,
      skipLastRestStep: false,
      endCondition: normaliseConditionType(pb, "iterations"),
      endConditionValue: block.iterations,
      workoutSteps: childSteps
    };

    repeatGroup.childStepId = childSteps[0]?.stepId || null;
    steps.push(repeatGroup);
  } else if (recipe.block?.type === "linear") {
    const block = recipe.block;
    ensureArray(block.steps).forEach((stepCfg) => {
      if (stepCfg.mode === "rest") {
        steps.push(buildExecutableStep("rest", { mode: "rest", timeSec: stepCfg.timeSec }));
      } else {
        steps.push(buildExecutableStep("interval", stepCfg));
      }
    });
  } else {
    throw new Error(`Unsupported block type "${recipe.block?.type}"`);
  }

  pushWarmCool("cooldown", recipe.cooldown);

  return {
    sportType: sportObj,
    subSportType: "GENERIC",
    workoutName: recipe.name,
    description: recipe.description || null,
    estimatedDurationInSecs: 0,
    estimatedDistanceInMeters: 0,
    estimatedDistanceUnit: { unitKey: null },
    workoutSegments: [
      {
        segmentOrder: 1,
        sportType: sportObj,
        workoutSteps: steps
      }
    ],
    isWheelchair: false
  };
};
