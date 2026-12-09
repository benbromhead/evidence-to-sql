# evidence-to-sql

Turn unstructured filing text into queryable DuckDB tables where every nonempty field joins back to an exact verified quote, reported values sit beside superseded note duplicates without SQL join expansion, and missing disclosures remain `NULL` instead of `0`.

**Live Static Demo:** [https://benbromhead.github.io/evidence-to-sql/](https://benbromhead.github.io/evidence-to-sql/) — browse the archived live `osp-gen1` run (2026-12-09) or switch to the offline synthetic fixture replay directly in your browser (no backend or API key required).

## Live `osp-gen1` Run (2026-12-09)

Measured run of `python -m demo duckdb --mode live` against the Lanius API (`POST /v1/extract_batch`, 3 calls — one per filing × 6 questions = 18 rows; full output in [`examples/live_osp_gen1_output.txt`](examples/live_osp_gen1_output.txt) and JSON in [`examples/live_osp_gen1_report.json`](examples/live_osp_gen1_report.json)):

| Metric | Regex Naive Baseline | Live `osp-gen1` + DuckDB |
| --- | --- | --- |
| Overall findings passed | 10/18 | **18/18** |
| Valid SQL-verified span slices | 0/18 | **14/14** (100%) |
| Correct value + gold evidence (supported) | 0/14 | **14/14** (100%) |
| Correct `NULL` abstention (absent fields) | 0/4 | **4/4** (100%) |
| Scope 3 `AVG` (`tCO2e`) | 13,733.33 (0-coerced) | **41,200.0** (`NULL`-safe) |
| Total Debt `SUM` (`USD_M`) | $300.0M (hit stale note) | **$275.7M** |

**Measured API telemetry:** `1,797` billed input tokens across `3` calls (`$0.000054` USD total). Warm calls averaged `1.03s` end-to-end (`746ms` provider latency: `771ms` Meridian, `721ms` Solstice); the first call (`aurora_fy2025`) experienced a `58.5s` end-to-end cold start (`2.39s` provider latency, `60.59s` total pipeline wall time).

## Sample Output (Offline Synthetic Fixture Replay)

Excerpt from `python -m demo duckdb --mode fixture` (full output in [`examples/fixture_replay_output.txt`](examples/fixture_replay_output.txt); synthetic sample filings, live API not run):

```text
evidence-to-sql | duckdb | SYNTHETIC FIXTURE REPLAY (offline; live not run)
Fixture: annual-filings-v1 (3 fictional FY2025 filings x 6 fields = 18 rows)

2. REPORTED DEBT BESIDE STALE DUPLICATE NOTE (SAME SINGLE SELECT, NO ROW EXPANSION)
Case: aurora_fy2025::total_debt (Aurora Timber & Rail Corp.)
  Reported Value  : $118.5 million  [fixtures/filings/filing_aurora_2025.txt:L12-L12 [1115:1186]]
  Exact Quote     : "Reported FY2025 total consolidated debt carrying value: $118.5 million."
  Stale Duplicate : [fixtures/filings/filing_aurora_2025.txt:L7-L7 [667:747]]
  Stale Note Quote: "preliminary Q3 schedules listed a superseded total debt figure of $134.0 million"

3. SQL JOIN CARDINALITY CHECK (`demo/queries/join_fanout_demo.sql`)
  unsafe_unfiltered_left_join    -> rows=20  SUM(total_debt)=$488.2M
  role_scoped_primary_join       -> rows=18  SUM(total_debt)=$275.7M

4. BASELINE COMPARISON: REGEX + VALUE-ONLY vs NORMALIZED RECEIPT STREAM
Metric                                   Regex Naive Baseline  Receipt Stream (DuckDB)
Valid verified span slices                               0/18                    14/14
Correct value on supported (n=14)                       10/14                    14/14
Right evidence (value + gold span)                       0/14                    14/14
Correct abstention (NULL, n=4)                            0/4                      4/4
Evidence recall (supported)                              0.0%                   100.0%
```

## Quickstart

Requires Python 3.11+. Default `--mode fixture` runs completely offline on synthetic filings.

```bash
python3 -m venv .venv && source .venv/bin/activate
pip install -e ".[dev]"

# Run the offline DuckDB pipeline and baseline comparison
python -m demo duckdb --mode fixture

# Optional: write JSON report or persist the DuckDB database
python -m demo duckdb --mode fixture --json-out report.json --db-out filings.duckdb

# Run the test suite
python -m pytest -q
```

### Optional Live Mode

To run the same filings against the [Lanius API](https://api.lanius.ai/docs) (`POST /v1/extract_batch`), set `LANIUS_API_KEY` and pass `--mode live`:

```bash
export LANIUS_API_KEY="your-key-here"
python -m demo duckdb --mode live --max-calls 5
```

If `LANIUS_API_KEY` is unset, `--mode live` exits with an error instead of falling back to fixture data.

### Web UI

Serve the static bundle or run the Vite dev server locally (Node.js 22+):

```bash
# Serve the prebuilt static bundle
python3 -m http.server 8000 --directory web/dist

# Or develop / rebuild from source
cd web && npm ci && npm run dev
```

## DuckDB Schema

| Table | Purpose |
| --- | --- |
| `sources` | Exact submitted filing text and UTF-8 SHA-256 digest (`3` filings) |
| `findings` | One row per `(source_id, field_name)` question; absent disclosures remain `NULL` (`18` rows) |
| `evidence_spans` | Verified Unicode code-point quotes keyed by `(source_id, field_name, span_role)` |
| `baseline_findings` | Naive regex baseline output for side-by-side comparison |

## License

- Code: MIT ([`LICENSE`](LICENSE))
- Synthetic fixtures: CC0 1.0 Universal ([`DATA_LICENSE.md`](DATA_LICENSE.md))
