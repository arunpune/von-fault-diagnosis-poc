"""Local inference on the same prior-only windows used during Colab training."""
import json
import os
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path

import joblib
import numpy as np
import pandas as pd

TAGS = dict(zip(
    "TP2 TP3 H1 DV_pressure Reservoirs Oil_temperature Motor_current COMP DV_eletric Towers MPG LPS Pressure_switch Oil_level Caudal_impulses".split(),
    "discharge_pressure line_pressure separator_discharge_pressure dryer_purge_pressure reservoir_pressure oil_temperature motor_current intake_closed load_valve dryer_tower regulator_contact low_pressure_switch purge_switch oil_level_ok flow_pulse".split(),
    strict=True,
))
BUNDLE = joblib.load(Path(os.environ.get("SENSOR_MODEL_PATH", "/models/compressor_sensor_models_v1.joblib")))
if set(TAGS) != set(BUNDLE["models"]):
    raise ValueError("Model does not contain the expected 15 sensors")
for estimator in BUNDLE["models"].values():
    estimator.n_jobs = 1


def predict(samples):
    if not samples:
        return {"ready": False, "sensors": []}
    times = pd.to_datetime([s["sim_ts"] for s in samples], utc=True)
    data = pd.DataFrame(
        [{col: s["values"][tag] for col, tag in TAGS.items()} for s in samples],
        index=times, dtype="float32",
    )
    gap = data.index.to_series().diff().dt.total_seconds()
    if (gap.dropna() <= 0).any() or (gap > BUNDLE["max_gap_seconds"]).any():
        raise ValueError("History must be one contiguous replay segment")
    count = BUNDLE["consecutive_readings"]
    window = pd.Timedelta(minutes=BUNDLE["history_minutes"])
    if len(data) < count or times[-count] - times[0] < window:
        return {"ready": False, "sensors": []}

    past = data.rolling(window, closed="left", min_periods=2)
    analog = BUNDLE["analog"]
    features = pd.concat([
        data.shift(1).add_suffix("_previous"), past.mean().add_suffix("_mean_5m"),
        past.min()[analog].add_suffix("_min_5m"), past.max()[analog].add_suffix("_max_5m"),
    ], axis=1).loc[max(times[0] + window, times[-1] - window):, BUNDLE["feature_columns"]].astype("float32")
    results = []
    for col, model in BUNDLE["models"].items():
        actual = data.loc[features.index, col].to_numpy()
        predicted = model.predict(features)
        if col in analog:
            scores = np.abs(actual - predicted)
        else:
            probabilities = model.predict_proba(features)
            scores = 1 - (probabilities * (model.classes_[None, :] == actual[:, None])).sum(axis=1)
        threshold = float(BUNDLE["thresholds"][col])
        results.append(dict(tag=TAGS[col], actual=float(actual[-1]), expected=float(predicted[-1]),
                            score=float(scores[-1]), threshold=threshold,
                            active=bool(np.all(scores[-count:] > threshold)),
                            persistence=float(np.mean(scores > threshold)) if (times[-1] - times[0] >= 2 * window and len(scores) >= 5) else 0.0))
    return {"ready": True, "sensors": results}


class Handler(BaseHTTPRequestHandler):
    def reply(self, status, value):
        body = json.dumps(value, allow_nan=False).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        self.reply(200, {"sensors": len(TAGS)}) if self.path == "/health" else self.send_error(404)

    def do_POST(self):
        if self.path != "/predict":
            return self.send_error(404)
        length = int(self.headers.get("Content-Length", 0))
        if not 0 < length <= 4194304:
            return self.send_error(413)
        try:
            result = predict(json.loads(self.rfile.read(length))["samples"])
        except (ValueError, TypeError, KeyError) as error:
            return self.reply(422, {"error": str(error)})
        self.reply(200, result)


if __name__ == "__main__":
    HTTPServer(("0.0.0.0", 8000), Handler).serve_forever()
