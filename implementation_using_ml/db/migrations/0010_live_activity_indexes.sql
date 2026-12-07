-- SPDX-FileCopyrightText: 2026 Meddle S.r.l.
-- SPDX-License-Identifier: Apache-2.0

-- A backward jump still appends to the live dashboard's recording-time pages.
CREATE INDEX suspect_events_wall_lookup ON app.suspect_events (unit_id, wall_ts DESC, id DESC);
CREATE INDEX decisions_wall_lookup ON app.decisions (unit_id, wall_ts DESC, id DESC);
