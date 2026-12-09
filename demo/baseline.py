"""Regex + naive value-only extraction baseline.

Demonstrates common failure modes of value-only regex ETL pipelines on financial filings:
1. Grabs superseded/comparative debt duplicates from notes before Item 8 balance sheets.
2. Grabs retired legacy credit facilities instead of active facilities (or fails to abstain).
3. Coerces missing numeric disclosures to 0.0 instead of preserving SQL NULL.
4. Produces no verifiable span receipts (no digest, offsets, or line numbers).
"""

from __future__ import annotations

import re

from demo.receipts import FindingRecord, QuestionCase, SourceDocument

# Straightforward first-match field regexes typical of naive regex ETL scripts.
FIELD_PATTERNS: dict[str, re.Pattern[str]] = {
    "total_revenue": re.compile(
        r"total\s+consolidated\s+revenue[^$\n]{0,40}\$([0-9,]+(?:\.[0-9]+)?)\s*million",
        re.IGNORECASE,
    ),
    "total_debt": re.compile(
        r"total\s+(?:consolidated\s+)?debt[^$\n]{0,50}\$([0-9,]+(?:\.[0-9]+)?)\s*million",
        re.IGNORECASE,
    ),
    "active_credit_facility_limit": re.compile(
        r"revolving\s+credit\s+facility[^$\n]{0,70}\$([0-9,]+(?:\.[0-9]+)?)\s*million",
        re.IGNORECASE,
    ),
    "cash_and_equivalents": re.compile(
        r"cash\s+and\s+cash\s+equivalents[^$\n]{0,40}\$([0-9,]+(?:\.[0-9]+)?)\s*million",
        re.IGNORECASE,
    ),
    "convertible_notes_principal": re.compile(
        r"convertible\s+senior\s+notes[^$\n]{0,70}\$([0-9,]+(?:\.[0-9]+)?)\s*million",
        re.IGNORECASE,
    ),
    "scope3_emissions_tco2e": re.compile(
        r"Scope\s*3[^0-9\n]{0,50}([0-9,]+(?:\.[0-9]+)?)\s*tCO2e",
        re.IGNORECASE,
    ),
}


def run_regex_naive_baseline(
    sources: dict[str, SourceDocument],
    cases: list[QuestionCase],
) -> list[FindingRecord]:
    """Run first-match regex extraction with naive missing->0.0 coercion and no span receipts."""
    results: list[FindingRecord] = []
    for case in cases:
        src = sources[case.source_id]
        pattern = FIELD_PATTERNS[case.field_name]
        match = pattern.search(src.full_text)
        if match:
            raw_num = match.group(1).replace(",", "")
            val = float(raw_num)
            if case.unit == "USD_M":
                val_text = f"${match.group(1)} million"
            else:
                val_text = f"{match.group(1)} tCO2e"
            results.append(
                FindingRecord(
                    case_id=case.case_id,
                    source_id=case.source_id,
                    field_name=case.field_name,
                    question=case.question,
                    status="extracted_unverified",
                    value_num=val,
                    value_text=val_text,
                    value_unit=case.unit,
                    spans=(),  # Value-only baseline emits no verifiable span receipts.
                )
            )
        else:
            # Classic naive ETL failure mode: silently coerces absent field to 0.0 instead of NULL.
            results.append(
                FindingRecord(
                    case_id=case.case_id,
                    source_id=case.source_id,
                    field_name=case.field_name,
                    question=case.question,
                    status="coerced_zero",
                    value_num=0.0,
                    value_text="$0.0 million" if case.unit == "USD_M" else "0 tCO2e",
                    value_unit=case.unit,
                    spans=(),
                )
            )
    return results
