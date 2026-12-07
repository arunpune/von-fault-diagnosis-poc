import type { Candidate } from "../retrieval/types.ts";
import { REGISTRY } from "../detection/rules/index.ts";
import type { Sample } from "@fdp/contracts";
import { matchContextOf, observedFromEvent, scoreSignalMoves } from "../retrieval/match.ts";
import { gatingConfidence, ABSTAIN_BELOW_SUPPORT } from "./rules/index.ts";
import { buildState, stateDigest, type SignalLabels } from "./state.ts";
import { DecisionError, NONE_OF_THESE, type DecisionBackend } from "./types.ts";

interface SensorReading {
  tag: string;
  actual: number;
  expected: number;
  threshold: number;
  score: number;
  active: boolean;
  persistence: number;
}

export function createSensorBackend(labels: SignalLabels): DecisionBackend {
  const model = "compressor-sensor-models-v1";
  const history: Sample[] = [];
  let previous = -Infinity;
  return {
    name: "ml",
    model,
    observe(sample) {
      const time = Date.parse(sample.sim_ts);
      if (sample.flags.discontinuity || sample.flags.missing || time <= previous || time - previous > 60_000) history.length = 0;
      previous = time;
      if (sample.flags.missing) return;
      history.push(sample);
      // Five minutes per prediction plus two prior readings for sustained alerts.
      while (history[0] && Date.parse(history[0].sim_ts) < time - 660_000) history.shift();
    },
    async decide(input, options) {
      const start = Date.now();
      let result: { ready: boolean; sensors: SensorReading[] };
      try {
        const response = await fetch("http://sensor-model:8000/predict", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ samples: history }),
          signal: options?.signal ?? AbortSignal.timeout(15000),
        });
        if (!response.ok) throw new Error("Inference HTTP " + response.status);
        result = await response.json() as typeof result;
      } catch (error) {
        throw new DecisionError("network", "Sensor inference failed: " + String(error));
      }
      const flagged = result.sensors.filter(row => row.active);
      const evidence = new Map(observedFromEvent(input.event.observations).map(row => [row.signal, row]));
      for (const row of flagged) evidence.set(row.tag, {
        signal: row.tag, level: row.actual > row.expected ? "above_normal" : "below_normal",
        trend: evidence.get(row.tag)?.trend ?? "flat",
      });
      const supports = input.candidates.map(candidate => ({
        id: candidate.fault_id,
        score: flagged.some(row => candidate.signal_moves.some(move => move.signal === row.tag)) ? scoreSignalMoves([...evidence.values()], candidate.signal_moves, matchContextOf(input.event)).score : 0,
      })).sort((a, b) => b.score - a.score);
      const best = supports[0]?.score ?? 0;
      let choice = best >= ABSTAIN_BELOW_SUPPORT ? supports[0]!.id : NONE_OF_THESE;
      const support = Object.fromEntries(supports.map(row => [row.id, row.score]));
      let confidence = choice === NONE_OF_THESE ? 0 : gatingConfidence(supports.map(row => row.score));
      const persistent = flagged.slice().sort((a,b) => b.persistence - a.persistence)[0];
      let inspection: Candidate | undefined;
      if (persistent && persistent.persistence >= 0.85 && confidence < 0.85) {
        const tag = persistent.tag;
        const label = labels[tag] ?? tag;
        const name = "Inspect sustained " + label.toLowerCase() + " deviation";
        choice = "inspect_" + tag;
        confidence = persistent.persistence;
        support[choice] = confidence;
        inspection = {
          fault_id: choice, name, subsystem: "control", benign: false,
          summary: "Repeated readings exceed the trained sensor threshold. The underlying cause is undetermined.",
          checks: ["Compare the actual and expected readings and review the associated operating state."],
          remedy: "Investigate the sensor and operating condition before assigning a component fault.",
          signal_moves: [{signal: tag, direction: persistent.actual > persistent.expected ? "high" : "low"}],
          signal_moves_text: [], conditions: [{condition_id: input.event.symptom_key, title: "Persistent sensor deviation", likelihood: "unknown", alarms: []}],
          parts: [], maintenance: [], related_alarms: [], manual_ref: {section: "ML inspection policy"},
          source: "tables", retrieval: {catalog: 0, text: 0, vector: 0, rrf: 0},
        };
      }
      const weights = { ...support, [NONE_OF_THESE]: 1 - best };
      const sum = Object.values(weights).reduce((a, b) => a + b, 0);
      const probabilities = Object.fromEntries(Object.entries(weights).map(([key, value]) => [key, value / sum]));
      const state = { ...buildState(input, labels), sensor_predictions: result };
      const summary = flagged.map(row =>
        (labels[row.tag] ?? row.tag) + " " + row.actual.toFixed(2) + " (expected " + row.expected.toFixed(2) + ")"
      );
      const rationale = inspection && persistent ? ("Inspection evidence: " + Math.round(100 * confidence) + "% of readings outside the model threshold over five minutes. Cause unresolved. " + summary.join(", ")).slice(0,280) : !result.ready ? "Collecting five minutes of continuous telemetry."
        : summary.length ? ("Sustained model deviations: " + summary.join(", ")).slice(0, 280)
        : "All 15 sensors are within the sustained-alert thresholds.";
      // Severity is an operational summary of concurrent sensor alerts.

      const levels = ["low", "medium", "high", "critical"] as const;
      const hints = REGISTRY.filter(rule => input.event.rule_ids.includes(rule.id)).map(rule => levels.indexOf(rule.severity_hint));
      const score = flagged.length ? Math.max(0, ...hints) : 0;
      return {
        ...(inspection ? {inspection} : {}), backend: "ml", model, choice, probabilities, support, rationale,
        confidence,
        severity: { level: levels[score]!, score, confidence: 1,
          probabilities: Object.fromEntries(levels.map((_, i) => [String(i), Number(i === score)])) },
        usage: { input_tokens: 0, output_tokens: 0 }, latency_ms: Date.now() - start,
        state, state_digest: stateDigest(state), raw: { response: result },
      };
    },
  };
}

