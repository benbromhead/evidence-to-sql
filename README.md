# evidence-to-sql

Turn unstructured filing text into queryable DuckDB tables where every nonempty field joins back to an exact verified quote, reported values sit beside superseded note duplicates without SQL join expansion, and missing disclosures remain `NULL` instead of `0`.

**Live Static Demo:** [https://benbromhead.github.io/evidence-to-sql/](https://benbromhead.github.io/evidence-to-sql/) — browse the archived live `osp-gen1` run (2026-12-09) or switch to the offline synthetic fixture replay directly in your browser (no backend or API key required).

## How `osp-gen1` is used

1. **Input:** Each normalized FY2025 filing (UTF-8 with LF line endings) is sent alongside its 6 structured financial and ESG questions (revenue, total debt, active credit facility limit, cash & equivalents, convertible notes principal, and Scope 3 emissions).
2. **`osp-gen1` extraction (`POST /v1/extract_batch`, `return_evidence=true`):** One batch call per filing (3 calls total) evaluates all 6 questions in a single pass over the document. `osp-gen1` returns exact half-open Unicode character offsets `[start, end)` for supported figures, or an explicit abstention when a filing omits a disclosure.
3. **Verified SQL result:** Every returned quote is sliced client-side against the SHA-256-hashed filing text, loaded into DuckDB (`sources`, `findings`, `evidence_spans`), and re-verified inside SQL with `substr(...)`. Absent disclosures remain `NULL` instead of `0`, and role-scoped joins prevent duplicate row inflation or stale-note leakage.

## Measured `osp-gen1` performance (2026-12-09)

Measured run of `python -m demo duckdb --mode live` against Lanius `osp-gen1` (full output in [`examples/live_osp_gen1_output.txt`](examples/live_osp_gen1_output.txt) and raw JSON in [`examples/live_osp_gen1_report.json`](examples/live_osp_gen1_report.json)):

| Telemetry Metric | Measured Value (`2026-12-09`) |
| --- | --- |
| Endpoint & calls | `POST /v1/extract_batch` (`return_evidence=true`) · **3 calls** (1 per filing × 6 questions = 18 rows) |
| Accuracy & valid spans | **18/18** passed · **14/14** SQL-verified spans (100%) · **4/4** correct `NULL` abstentions |
| Billed input tokens | **1,797 tokens** (`680` Aurora, `600` Meridian, `517` Solstice) |
| Measured cost | **$0.000054 USD** (`$5.391e-05` exact) |
| Provider compute latency (`latency_ms`) | **746.2 ms** warm avg (`770.9 ms` Meridian, `721.4 ms` Solstice) · **2,386.0 ms** on call 1 cold start |
| End-to-end client latency | **1.03 s** warm avg (`1,039.0 ms` Meridian, `1,026.8 ms` Solstice) · **58.52 s** on call 1 cold start (`60.59 s` total wall time) |

| Downstream Quality Metric | Regex Naive Baseline | Live `osp-gen1` + DuckDB |
| --- | --- | --- |
| Overall findings passed | 10/18 | **18/18** |
| Valid SQL-verified span slices | 0/18 | **14/14** (100%) |
| Correct value + gold evidence (supported) | 0/14 | **14/14** (100%) |
| Correct `NULL` abstention (absent fields) | 0/4 | **4/4** (100%) |
| Scope 3 `AVG` (`tCO2e`) | 13,733.33 (0-coerced) | **41,200.0** (`NULL`-safe) |
| Total Debt `SUM` (`USD_M`) | $300.0M (hit stale note) | **$275.7M** |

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
