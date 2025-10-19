export const buildGolden = (playbookVersion) => ({
  workouts: [
    {
      name: "EMOM 12 — 45s On / 15s Off (Lat Pulldown)",
      dsl: {
        sport: "hiit",
        warmup: {
          timeSec: 300,
          exercise: { key: "_3_WAY_CALF_RAISE", category: "CALF_RAISE" }
        },
        block: {
          type: "repeat",
          iterations: 12,
          work: {
            mode: "time",
            value: 45,
            exercise: { key: "_30_DEGREE_LAT_PULLDOWN", category: "PULL_UP" },
            hrZone: 2,
            weightKg: 30
          },
          rest: { timeSec: 15 }
        },
        cooldown: {
          timeSec: 300,
          exercise: { key: "_3_WAY_CALF_RAISE", category: "CALF_RAISE" }
        }
      },
      garminJson: {
        workoutName: "EMOM 12 — 45s On / 15s Off (Lat Pulldown)",
        sportType: { sportTypeId: 9, sportTypeKey: "hiit" },
        subSportType: "GENERIC",
        workoutSegments: [
          {
            segmentOrder: 1,
            sportType: { sportTypeId: 9, sportTypeKey: "hiit" },
            workoutSteps: [
              {
                type: "ExecutableStepDTO",
                stepOrder: 1,
                stepType: { stepTypeId: 1, stepTypeKey: "warmup" },
                endCondition: { conditionTypeId: 2, conditionTypeKey: "time" },
                endConditionValue: 300,
                targetType: { workoutTargetTypeId: 1, workoutTargetTypeKey: "no.target" },
                exerciseName: "_3_WAY_CALF_RAISE",
                category: "CALF_RAISE",
                description: "Warm-up 5:00"
              },
              {
                type: "RepeatGroupDTO",
                stepOrder: 2,
                stepType: { stepTypeId: 6, stepTypeKey: "repeat" },
                numberOfIterations: 12,
                workoutSteps: [
                  {
                    type: "ExecutableStepDTO",
                    stepOrder: 1,
                    stepType: { stepTypeId: 3, stepTypeKey: "interval" },
                    endCondition: { conditionTypeId: 2, conditionTypeKey: "time" },
                    endConditionValue: 45,
                    targetType: { workoutTargetTypeId: 4, workoutTargetTypeKey: "heart.rate.zone" },
                    zoneNumber: 2,
                    exerciseName: "_30_DEGREE_LAT_PULLDOWN",
                    category: "PULL_UP",
                    weightValue: 30,
                    weightUnit: { unitKey: "kilogram" },
                    description: "Work 45s (Z2)"
                  },
                  {
                    type: "ExecutableStepDTO",
                    stepOrder: 2,
                    stepType: { stepTypeId: 5, stepTypeKey: "rest" },
                    endCondition: { conditionTypeId: 2, conditionTypeKey: "time" },
                    endConditionValue: 15,
                    targetType: { workoutTargetTypeId: 1, workoutTargetTypeKey: "no.target" },
                    description: "Rest 15s"
                  }
                ],
                endCondition: { conditionTypeId: 7, conditionTypeKey: "iterations" }
              },
              {
                type: "ExecutableStepDTO",
                stepOrder: 3,
                stepType: { stepTypeId: 2, stepTypeKey: "cooldown" },
                endCondition: { conditionTypeId: 2, conditionTypeKey: "time" },
                endConditionValue: 300,
                targetType: { workoutTargetTypeId: 1, workoutTargetTypeKey: "no.target" },
                exerciseName: "_3_WAY_CALF_RAISE",
                category: "CALF_RAISE",
                description: "Cool-down 5:00"
              }
            ]
          }
        ]
      }
    }
  ],
  meta: {
    playbookVersion: playbookVersion || "unknown"
  }
});
