export function fastGateCheck(data) {
  if (!data || typeof data !== "object") {
    return "Invalid JSON.";
  }
  if (!data.workouts || !Array.isArray(data.workouts) || data.workouts.length < 1) {
    return "Missing workouts array.";
  }
  if (!data.meta || typeof data.meta.playbookVersion !== "string") {
    return "Missing meta.playbookVersion.";
  }

  const dslViolations = [];
  const visitDsl = (node, path) => {
    if (!node || typeof node !== "object") {
      return;
    }
    if (Array.isArray(node)) {
      node.forEach((item, idx) => visitDsl(item, `${path}[${idx}]`));
      return;
    }
    Object.entries(node).forEach(([key, value]) => {
      if (key === "valueSec") {
        dslViolations.push(`${path}.${key}`);
      }
      visitDsl(value, path ? `${path}.${key}` : key);
    });
  };

  for (let wi = 0; wi < data.workouts.length; wi += 1) {
    const w = data.workouts[wi];
    if (!w.name || typeof w.name !== "string" || w.name.trim().length < 3) {
      return "Workout.name invalid.";
    }
    if (!w.garminJson) {
      return "Missing garminJson.";
    }

    if (w.dsl) {
      visitDsl(w.dsl, `workouts[${wi}].dsl`);
      if (dslViolations.length) {
        return `Flattened fields at ${dslViolations[0]}: valueSec. Use DSL {"mode":"time"|"reps","value":...}; never "valueSec".`;
      }
    }

    const gj = w.garminJson;

    if (!gj.sportType || !gj.sportType.sportTypeId || !gj.sportType.sportTypeKey) {
      return "garminJson.sportType missing id/key.";
    }
    if (gj.subSportType !== "GENERIC") {
      return "garminJson.subSportType must be 'GENERIC'.";
    }

    if (!gj.workoutSegments || !Array.isArray(gj.workoutSegments) || gj.workoutSegments.length === 0) {
      return "No workoutSegments.";
    }
    for (const seg of gj.workoutSegments) {
      if (
        !seg.sportType ||
        seg.sportType.sportTypeId !== gj.sportType.sportTypeId ||
        seg.sportType.sportTypeKey !== gj.sportType.sportTypeKey
      ) {
        return "Segment sportType must mirror top-level sportType.";
      }
      if (!seg.workoutSteps || !Array.isArray(seg.workoutSteps) || seg.workoutSteps.length === 0) {
        return "Segment missing workoutSteps.";
      }
      const orders = seg.workoutSteps
        .map((x) => x.stepOrder)
        .filter((value) => Number.isFinite(value))
        .sort((a, b) => a - b);
      for (let i = 0; i < orders.length; i += 1) {
        if (orders[i] !== i + 1) {
          return "Non-contiguous stepOrder in segment.";
        }
      }

      for (const st of seg.workoutSteps) {
        if (st.type === "RepeatGroupDTO") {
          if (typeof st.numberOfIterations !== "number" || st.numberOfIterations <= 0) {
            return "RepeatGroupDTO missing numberOfIterations.";
          }
          if (
            !st.endCondition ||
            st.endCondition.conditionTypeKey !== "iterations" ||
            st.endCondition.conditionTypeId !== 7
          ) {
            return "RepeatGroupDTO must have endCondition iterations(7).";
          }
          if (!st.workoutSteps || !Array.isArray(st.workoutSteps) || st.workoutSteps.length < 1) {
            return "RepeatGroupDTO missing child steps.";
          }
          const chOrders = st.workoutSteps
            .map((x) => x.stepOrder)
            .filter((value) => Number.isFinite(value))
            .sort((a, b) => a - b);
          for (let i = 0; i < chOrders.length; i += 1) {
            if (chOrders[i] !== i + 1) {
              return "Non-contiguous child stepOrder in RepeatGroupDTO.";
            }
          }
        }

        if (st.targetType && st.targetType.workoutTargetTypeKey === "heart.rate.zone" && typeof st.zoneNumber !== "number") {
          return "Heart rate zone target requires zoneNumber 1..5.";
        }

        if (typeof st.weightValue === "number" && !st.weightUnit) {
          return "weightValue present but weightUnit missing {unitKey:'kilogram'}.";
        }
      }
    }
  }

  return null;
}

export function findFlattenedFieldViolations(doc) {
  const bannedStepKeys = new Set(["stepTypeId", "durationTypeId", "durationValue", "targetTypeId", "valueSec"]);
  const violations = [];

  const checkStep = (step, path) => {
    if (!step || typeof step !== "object") {
      return;
    }
    const keys = [];
    bannedStepKeys.forEach((key) => {
      if (Object.prototype.hasOwnProperty.call(step, key)) {
        keys.push(key);
      }
    });
    if (keys.length) {
      violations.push({ path, keys });
    }
    const isRepeat =
      step.type === "RepeatGroupDTO" ||
      step?.stepType?.stepTypeKey === "repeat";
    if (isRepeat && Array.isArray(step.workoutSteps)) {
      step.workoutSteps.forEach((child, idx) =>
        checkStep(child, `${path}.workoutSteps[${idx}]`)
      );
    }
  };

  try {
    const workouts = Array.isArray(doc?.workouts) ? doc.workouts : [];
    workouts.forEach((workout, wi) => {
      const segments = Array.isArray(workout?.garminJson?.workoutSegments)
        ? workout.garminJson.workoutSegments
        : [];
      segments.forEach((segment, si) => {
        const steps = Array.isArray(segment?.workoutSteps)
          ? segment.workoutSteps
          : [];
        steps.forEach((step, sj) =>
          checkStep(step, `workouts[${wi}].garminJson.workoutSegments[${si}].workoutSteps[${sj}]`)
        );
      });
    });
  } catch {
    return [{ path: "$", keys: ["parse_error"] }];
  }

  return violations;
}
