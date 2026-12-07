# Compressor ML replay

Run `start.bat` with Docker Desktop running. The dashboard opens at http://localhost:8090.
Compose project `compressor-ml` owns its database and volumes. The simulator reads
`data/MetroPT3(AirCompressor).csv`. The local inference service loads
`models/compressor_sensor_models_v1.joblib` with scikit-learn 1.6.1.

Use Play and Jump to in Simulation. Decisions follow the original suspect-event and
episode schedule. The model sees the actual replay samples, including injected changes.
Five minutes of contiguous prior history and three consecutive unusual readings are
required for a sensor to contribute evidence. A replay discontinuity clears history.
The decision sheet shows the flagged sensor values and expected values. Expand
Decision input to inspect every sensor score and its threshold.

The 15 predictors identify deviations. The catalog matcher ranks the retrieved fault
candidates from those deviations. Support and severity describe the match and the triggered detector rule; they are not trained probabilities of a particular fault.
When the named cause scores below the ticket threshold, an active sensor can open
an inspection ticket if at least 85% of its readings in the last five minutes
exceed its trained threshold. That window requires five additional minutes of
prior model history. The inspection score is the observed exceedance fraction,
rather than a probability assigned to a component fault. Severity uses the
triggered detector rules' severity hints. Local decisions have zero token usage. The original project documentation is in
UPSTREAM-README.md and docs/.
