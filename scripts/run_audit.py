"""Regenerate the scorecard using the sibling SEO Evaluation Tool checkout."""

import argparse
import os
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory


ROOT = Path(__file__).resolve().parents[1]


def parse_args(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--targets", type=Path, default=ROOT / "data" / "targets.json")
    parser.add_argument("--out-dir", type=Path, default=ROOT / "site" / "data")
    return parser.parse_args(argv)


def resolve_tool_path(root):
    override = os.environ.get("SEO_TOOL_PATH")
    if override:
        return Path(override).expanduser().resolve()

    try:
        common_dir = subprocess.run(
            ["git", "rev-parse", "--path-format=absolute", "--git-common-dir"],
            cwd=root, capture_output=True, text=True, check=True,
        ).stdout.strip()
        root = Path(common_dir).parent
    except (OSError, subprocess.CalledProcessError):
        pass
    return root.parent / "seo-evaluation-tool"


def main(argv=None):
    args = parse_args(argv)
    tool_path = resolve_tool_path(ROOT)
    if not (tool_path / "inventory" / "batch.py").is_file():
        print(
            f"Audit engine not found at {tool_path}. Set SEO_TOOL_PATH to an "
            "seo-evaluation-tool checkout containing inventory/batch.py.",
            file=sys.stderr,
        )
        return 1

    sys.path.insert(0, str(tool_path))
    try:
        from inventory.batch import load_targets, run_batch, write_scorecard

        targets = load_targets(args.targets)
        scorecard = run_batch(targets)
        args.out_dir.mkdir(parents=True, exist_ok=True)
        output = args.out_dir / "scorecard.json"
        with TemporaryDirectory(prefix=".scorecard-", dir=args.out_dir) as temporary:
            staged = write_scorecard(scorecard, temporary)
            os.replace(staged, output)
    except (ImportError, OSError, ValueError) as error:
        print(f"Audit failed: {error}", file=sys.stderr)
        return 1
    finally:
        sys.path.remove(str(tool_path))

    print(f"Wrote {output} with {scorecard['summary']['reachable']} of {len(targets)} homepages scored.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
