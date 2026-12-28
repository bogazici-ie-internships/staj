#!/usr/bin/env python3
"""Reject workflow action majors that do not target Node 24.

UPDATE-07 (D-141): checks every workflow, not only the Pages deploy. Each `uses:` must be one of ALLOWED,
pinned to exactly that major (or be the local reusable workflow); each workflow must contain its REQUIRED actions
exactly the stated number of times. A major is added here only after its action.yml at that tag says
`runs.using: node24` (or `composite`, built on such actions).

The layout is checked too: ci.yml and deploy.yml both call checks.yml, ci.yml reads no secret, nothing inherits
secrets, and deploy waits for checks.yml without overriding a failure.
"""

from __future__ import annotations

import argparse
import re
import sys
from pathlib import Path


ALLOWED = {
    "actions/checkout": "v7",
    "actions/setup-python": "v6",
    "actions/setup-node": "v7",
    "actions/upload-pages-artifact": "v5",
    "actions/deploy-pages": "v5",
    "actions/upload-artifact": "v7",
    "actions/download-artifact": "v8",
}

# The one local reference: the reusable workflow that holds every check.
CHECKS = "./.github/workflows/checks.yml"

REQUIRED = {
    "checks.yml": {"actions/checkout": 3, "actions/setup-python": 1, "actions/setup-node": 3,
                   "actions/upload-artifact": 2, "actions/download-artifact": 1,
                   "actions/upload-pages-artifact": 1},
    "ci.yml": {CHECKS: 1},
    "deploy.yml": {CHECKS: 1, "actions/deploy-pages": 1},
    "visual-baselines.yml": {"actions/checkout": 1, "actions/upload-artifact": 1},
}

# (file, pattern, must it match?, message)
LAYOUT = [
    ("ci.yml", r"\bsecrets\b", False, "PR denetimi sır okuyamaz"),
    ("ci.yml", r"publish:\s*true", False, "PR denetimi yayın build'i yapamaz"),
    ("ci.yml", r"secrets:\s*inherit", False, "secrets: inherit yasak"),
    ("deploy.yml", r"secrets:\s*inherit", False, "secrets: inherit yasak"),
    ("deploy.yml", r"(?m)^\s+publish:\s*true\s*$", True, "checks.yml publish: true ile çağrılmalı"),
    ("deploy.yml", r"(?m)^  deploy:\n    needs: build\b", True, "deploy işi build (checks.yml) işini beklemeli"),
    ("deploy.yml", r"always\(\)|!cancelled\(\)|continue-on-error", False, "başarısız denetim yayını durdurmalı"),
    ("checks.yml", r"continue-on-error", False, "başarısız denetim yayını durdurmalı"),
    ("checks.yml", r"secrets\.PORTAL_TOKEN", False, "yedek sır adı yalnız deploy.yml'de"),
]

WORKFLOWS = Path(".github/workflows")

USES_PATTERN = re.compile(
    r"^\s*(?:-\s+)?uses:\s*(?P<reference>[^\s#]+)",
    flags=re.MULTILINE,
)


class WorkflowActionError(ValueError):
    """Raised when a workflow uses an unsupported action reference."""


def validate(path: Path) -> None:
    source = path.read_text(encoding="utf-8")
    references = [match.group("reference") for match in USES_PATTERN.finditer(source)]
    for reference in references:
        if reference == CHECKS:
            continue
        action, _, major = reference.partition("@")
        if action not in ALLOWED:
            raise WorkflowActionError(f"{path.name}: izin verilmeyen action: {reference}")
        if major != ALLOWED[action]:
            raise WorkflowActionError(
                f"{path.name}: desteklenmeyen action: {reference}; beklenen {action}@{ALLOWED[action]}")
    for action, expected in REQUIRED.get(path.name, {}).items():
        count = sum(1 for reference in references if reference.partition("@")[0] == action)
        if count < expected:
            raise WorkflowActionError(f"{path.name}: zorunlu action eksik: {action} ({count}/{expected})")
        if count > expected:
            raise WorkflowActionError(f"{path.name}: tekrarlı action: {action} ({count}/{expected})")
    for name, pattern, wanted, message in LAYOUT:
        if name == path.name and bool(re.search(pattern, source)) != wanted:
            raise WorkflowActionError(f"{path.name}: {message}")


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("workflow", nargs="*", type=Path,
                        help="workflow files (default: every file in .github/workflows that REQUIRED names)")
    args = parser.parse_args(argv)
    paths = args.workflow or [WORKFLOWS / name for name in REQUIRED]
    try:
        for path in paths:
            validate(path)
    except (OSError, WorkflowActionError) as exc:
        print(f"workflow actions invalid: {exc}", file=sys.stderr)
        return 1
    print("workflow actions valid: " + ", ".join(path.name for path in paths))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
