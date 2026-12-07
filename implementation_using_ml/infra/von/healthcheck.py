# SPDX-FileCopyrightText: 2026 Meddle S.r.l.
# SPDX-License-Identifier: Apache-2.0

"""Require an actual model answer before accepting diagnosis traffic."""

import json
import urllib.request


def main() -> None:
    body = {
        "model": "von-1.3.0",
        "state": "The unit is operating normally.",
        "questions": {
            "ready": {
                "type": "choice",
                "instructions": "What is the unit's operating condition?",
                "criteria": {
                    "normal": "The unit is operating normally.",
                    "fault": "The unit has a fault.",
                },
            }
        },
    }
    request = urllib.request.Request(
        "http://127.0.0.1:8000/v1/systemone",
        data=json.dumps(body).encode("utf-8"),
        headers={"Content-Type": "application/json"},
    )
    with urllib.request.urlopen(request, timeout=85) as response:
        result = json.load(response)
    if (
        result.get("answers", {}).get("ready", {}).get("type") != "choice"
        or result.get("usage", {}).get("input_tokens", 0) <= 0
    ):
        raise RuntimeError("Von did not return a model answer")


if __name__ == "__main__":
    main()
