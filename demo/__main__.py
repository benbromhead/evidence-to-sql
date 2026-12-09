"""CLI entry point: `python -m demo duckdb --mode fixture|live`."""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

from demo.live_client import DEFAULT_MAX_CALLS, LiveModeError
from demo.runner import execute_duckdb_demo, format_terminal_report, write_json_report


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="python -m demo",
        description="Evidence-backed financial filings in DuckDB (local fixture replay or opt-in live Lanius API).",
    )
    subparsers = parser.add_subparsers(dest="command", required=True)

    hd = subparsers.add_parser(
        "duckdb",
        help="Run the 3-filing x 6-field DuckDB evidence-to-SQL pipeline and baseline comparison.",
    )
    hd.add_argument(
        "--mode",
        choices=("fixture", "live"),
        default="fixture",
        help="Execution mode: 'fixture' (default, 100%% offline synthetic replay) or 'live' (opt-in Lanius API).",
    )
    hd.add_argument(
        "--max-calls",
        type=int,
        default=DEFAULT_MAX_CALLS,
        help=f"Maximum allowed live API calls when --mode live is used (default: {DEFAULT_MAX_CALLS}).",
    )
    hd.add_argument(
        "--json-out",
        type=Path,
        default=None,
        help="Optional file path to write the full JSON report and per-case metric rows.",
    )
    hd.add_argument(
        "--db-out",
        type=str,
        default=":memory:",
        help="Optional DuckDB database file path to persist tables (default: :memory:).",
    )
    return parser


def main(argv: list[str] | None = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)

    if args.command == "duckdb":
        try:
            result = execute_duckdb_demo(
                mode=args.mode,
                max_calls=args.max_calls,
                db_path=args.db_out,
            )
        except LiveModeError as exc:
            print(f"ERROR (--mode live): {exc}", file=sys.stderr)
            return 2

        print(format_terminal_report(result))
        if args.json_out is not None:
            write_json_report(result, args.json_out)
        return 0

    parser.error(f"Unknown command: {args.command}")
    return 2


if __name__ == "__main__":
    raise SystemExit(main())
