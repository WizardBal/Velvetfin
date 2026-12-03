#!/usr/bin/env python3
"""Validate behavior inventory traceability and write an honest coverage receipt.

behaviours.yaml is JSON-compatible YAML so this gate needs only the Python stdlib.
Tests prove behaviors with `// proves: VF-0001, VF-0002` (or `# proves:`) comments.
Behavior IDs in xUnit test display names also declare unit evidence.
The source file and evidence level are recorded; annotations are not treated as a
passing test result. A later runner receipt is required to establish execution.
"""
from __future__ import annotations

import argparse
import json
import re
import sys
from collections import defaultdict
from pathlib import Path

from release_evidence import sha256, write_receipt
from release_counts import PART_A, RETIRED_PART_A
from corpus_evidence import ENDPOINTS, case_ids

ROOT = Path(__file__).resolve().parents[1]
INVENTORY = ROOT / 'plugin' / 'tests' / 'behaviours.yaml'
CHECKLIST = ROOT / 'plugin' / 'tests' / 'manual-checklist.md'
ID_RE = re.compile(r'\bVF-\d{4}\b')
ANNOTATION_RE = re.compile(r'^\s*(?://|#|/\*)\s*proves\s*:\s*(.*)', re.I)
TEST_DECL_RE = re.compile(r'\b(?:test|it|specify)\s*\(|\[(?:Fact|Theory|Test|TestCase)\]|\b(?:public|private|internal)\s+(?:async\s+)?(?:Task|void)\s+\w*Test\w*', re.I)
XUNIT_DISPLAY_NAME_RE = re.compile(
    r'^\s*\[(?:Fact|Theory|InstalledWebFixturesTheory)\(\s*DisplayName\s*=\s*"((?:[^"\\]|\\.)*)"'
)
LEVELS = {'unit', 'rig', 'browser', 'manual'}
RISKS = {'low', 'medium', 'high'}


def load_inventory() -> list[dict]:
    # JSON is a strict subset of YAML and avoids a PyYAML dependency.
    try:
        raw = json.loads(INVENTORY.read_text(encoding='utf-8'))
    except (OSError, json.JSONDecodeError) as exc:
        raise ValueError(f'cannot parse JSON-compatible YAML {INVENTORY}: {exc}') from exc
    if not isinstance(raw, dict) or raw.get('schema_version') != 1 or raw.get('id_prefix') != 'VF-':
        raise ValueError('inventory must declare schema_version 1 and id_prefix VF-')
    records = raw.get('behaviours')
    if not isinstance(records, list):
        raise ValueError('inventory field behaviours must be a list')
    required = {'id', 'area', 'given', 'when', 'then', 'level', 'risk', 'since', 'source'}
    seen: set[str] = set()
    for index, record in enumerate(records, 1):
        if not isinstance(record, dict):
            raise ValueError(f'behavior #{index} is not an object')
        missing = sorted(required - record.keys())
        if missing:
            raise ValueError(f'behavior #{index} is missing fields: {", ".join(missing)}')
        if not re.fullmatch(r'VF-\d{4}', str(record['id'])):
            raise ValueError(f'behavior #{index} has invalid ID {record["id"]!r}')
        if record['id'] in seen:
            raise ValueError(f'duplicate behavior ID {record["id"]}')
        seen.add(record['id'])
        for key in required - {'source'}:
            if not isinstance(record[key], str) or not record[key].strip():
                raise ValueError(f'{record["id"]}: {key} must be a non-empty string')
        if record['level'] not in LEVELS:
            raise ValueError(f'{record["id"]}: invalid level {record["level"]!r}')
        if record['risk'] not in RISKS:
            raise ValueError(f'{record["id"]}: invalid risk {record["risk"]!r}')
        source = record['source']
        if not (isinstance(source, str) and source.strip()) and not (isinstance(source, list) and source and all(isinstance(s, str) and s.strip() for s in source)):
            raise ValueError(f'{record["id"]}: source must be a non-empty string or list')
    return records


def candidate_test_files() -> list[Path]:
    files: set[Path] = set()
    for base in (ROOT / 'tests/unit', ROOT / 'tests/browser', ROOT / 'tests/rig', ROOT / 'tests/perf', ROOT / 'tests/server', ROOT / 'plugin' / 'harness', ROOT / 'plugin' / 'tests', ROOT / 'plugin' / 'tools' / 'rig'):
        if base.exists():
            files.update(p for p in base.rglob('*') if p.is_file() and p.suffix.lower() in {'.cs', '.js', '.cjs', '.mjs', '.py', '.ts'})
    tools = ROOT / 'tools'
    if tools.exists():
        files.update(p for p in tools.iterdir() if p.is_file() and re.match(r'(check|test)_.*\.(?:cjs|mjs|js|py|ts)$', p.name))
        files.update(p for p in [tools / 'run_browser_matrix.cjs'] if p.is_file())
        for base in (tools / 'rig', tools / 'browser', tools / 'perf', tools / 'controls'):
            if base.exists():
                files.update(p for p in base.rglob('*') if p.is_file() and p.suffix.lower() in {'.py', '.js', '.cjs', '.mjs', '.ts'})
    excluded_parts = {'obj', 'bin', 'node_modules', '.test-results', '__pycache__'}
    return sorted(p for p in files if not (excluded_parts & set(p.relative_to(ROOT).parts)) and p.name != 'check_inventory.py')


def scan_evidence(inventory: list[dict]) -> tuple[dict[str, list[dict]], list[dict]]:
    known = {r['id'] for r in inventory}
    proofs: dict[str, list[dict]] = defaultdict(list)
    unknown: list[dict] = []
    for path in candidate_test_files():
        try:
            lines = path.read_text(encoding='utf-8', errors='replace').splitlines()
        except OSError:
            continue
        rel = path.relative_to(ROOT).as_posix()
        # The C# harness uses service doubles. The exact interruption owner also
        # orchestrates real-server probes; other controls remain unit evidence.
        rig_owner = rel == 'tools/controls/installer_interruptions.py'
        level = 'rig' if rig_owner or rel.startswith(('tools/rig/', 'plugin/tests/rig/', 'plugin/tools/rig/')) else 'unit'
        # This classifies declared test ownership only. Executed browser/rig
        # reports establish that the intended runner actually ran assertions.
        if '/browser/' in rel or rel.startswith('plugin/tests/browser/') or rel == 'tools/run_browser_matrix.cjs':
            level = 'browser'
        for i, line in enumerate(lines):
            ids: set[str] = set()
            match = ANNOTATION_RE.search(line)
            if match:
                ids.update(ID_RE.findall(match.group(1)))
            # An ID in a test declaration/name is also explicit evidence.
            if TEST_DECL_RE.search(line):
                ids.update(ID_RE.findall(line))
            if path.suffix == '.cs' and (named_test := XUNIT_DISPLAY_NAME_RE.match(line)):
                ids.update(ID_RE.findall(named_test.group(1)))
            for behavior_id in sorted(ids):
                if behavior_id not in known:
                    unknown.append({'id': behavior_id, 'file': rel, 'line': i + 1})
                    continue
                proofs[behavior_id].append({'file': rel, 'line': i + 1, 'level': level,
                                            'evidence': 'annotation' if match else 'test-name'})
    return proofs, unknown


def endpoint_registry_declarations(inventory: list[dict]) -> tuple[list[tuple[str, int]], list[str]]:
    """Read the runner's bounded registry; these are declarations, not results.

    Fail closed if the runner's generation structure or the independently
    validated endpoint/variant mapping changes. Execution remains subject to
    corpus_evidence's raw same-run receipt validation.
    """
    path = ROOT / 'plugin/tools/rig/e2e/endpoint-corpus.js'
    if not path.is_file():
        return [], []
    try:
        source = path.read_text(encoding='utf-8')
        block = re.search(r'^const endpoints=\[\s*\n(.*?)^\];', source, re.M | re.S)
        if not block:
            raise ValueError('endpoint registry missing or ambiguous')
        entries = []
        for line in block.group(1).splitlines():
            match = re.fullmatch(r"\s*\{name:'([a-z-]+)',base:(\d+),pattern:.+,method:'(?:GET|POST)'\},?\s*", line)
            if not match:
                raise ValueError('unrecognized endpoint registry entry')
            entries.append((match.group(1), int(match.group(2))))
        expected_ids = case_ids('endpoint-faults')
        expected = [(name, int(expected_ids[index * 4][3:])) for index, name in enumerate(ENDPOINTS)]
        if entries != expected:
            raise ValueError('endpoint registry has missing, duplicate, unknown, reordered or incorrectly mapped entries')
        markers = ["for(const endpoint of endpoints)for(let variant=0;variant<4;variant++)",
                   "const id='VF-'+String(endpoint.base+variant).padStart(4,'0')",
                   "['401','503-recovery','malformed','stale-navigation'][variant]",
                   'behaviorIds:[id]']
        if any(source.count(marker) != 1 for marker in markers):
            raise ValueError('endpoint variant generation changed or is ambiguous')
        generated = [(f'VF-{base + variant:04}', source[:block.start(1)].count('\n') + index + 1)
                     for index, (_, base) in enumerate(entries) for variant in range(4)]
        ids = [identifier for identifier, _ in generated]
        known = {row['id'] for row in inventory}
        if ids != expected_ids or len(ids) != len(set(ids)) or not set(ids) <= known:
            raise ValueError('endpoint generated IDs are duplicate, unknown, missing or inconsistent with the independent corpus')
        return generated, []
    except (OSError, UnicodeError, ValueError, IndexError) as exc:
        return [], [str(exc)]


def checklist_ids() -> set[str]:
    if not CHECKLIST.exists():
        return set()
    # IDs count only when they are visible on a markdown checklist line.
    return {m.group(1) for line in CHECKLIST.read_text(encoding='utf-8', errors='replace').splitlines()
            if re.match(r'^\s*[-*]\s+\[[ xX]\]', line)
            for m in re.finditer(r'\b(VF-\d{4})\b', line)}


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--receipt', type=Path, default=ROOT / '.test-results' / 'inventory-receipt.json')
    args = parser.parse_args()
    try:
        inventory = load_inventory()
    except ValueError as exc:
        print(f'INVENTORY ERROR: {exc}', file=sys.stderr)
        return 2
    proofs, unknown = scan_evidence(inventory)
    endpoint_declarations, registry_errors = endpoint_registry_declarations(inventory)
    for bid, line in endpoint_declarations:
        proofs[bid].append({'file': 'plugin/tools/rig/e2e/endpoint-corpus.js', 'line': line,
                            'level': 'rig', 'evidence': 'validated-generated-registry'})
    checklist = checklist_ids()
    uncovered = []
    high_risk_gaps = []
    manual_gaps = []
    by_area: dict[str, dict] = defaultdict(lambda: {'total': 0, 'automated_evidence': 0, 'manual_checklist': 0, 'uncovered': 0})
    details = []
    for record in inventory:
        bid = record['id']
        evidence = proofs.get(bid, [])
        manual_ready = record['level'] == 'manual' and bid in checklist
        if not evidence and not manual_ready:
            uncovered.append(bid)
            by_area[record['area']]['uncovered'] += 1
        if record['level'] == 'manual' and not manual_ready:
            manual_gaps.append(bid)
        qualified = [e for e in evidence if e['level'] in {'rig', 'browser'}]
        if record['risk'] == 'high' and not qualified:
            high_risk_gaps.append(bid)
        stats = by_area[record['area']]
        stats['total'] += 1
        if evidence:
            stats['automated_evidence'] += 1
        if manual_ready:
            stats['manual_checklist'] += 1
        details.append({**record, 'evidence': evidence, 'manual_checklist_present': manual_ready,
                        'status': 'evidence-declared' if evidence else ('manual-checklist-only' if manual_ready else 'uncovered')})

    # The private planning review is intentionally absent from source releases.
    # Its published Part A numbering remains independently checked here.
    mapped = {str(source).split('review:Part A ', 1)[1]
              for row in inventory for source in ([row['source']] if isinstance(row['source'], str) else row['source'])
              if isinstance(source, str) and 'review:Part A ' in source}
    unmapped_part_a = sorted(PART_A - mapped)
    area_rows = dict(sorted(by_area.items()))
    receipt = {
        'schema_version': 2,
        'inventory': INVENTORY.relative_to(ROOT).as_posix(),
        'inventory_count': len(inventory),
        'test_scan_roots': ['tests/unit', 'tests/browser', 'tests/rig', 'tests/perf', 'tests/server', 'plugin/harness', 'plugin/tests', 'plugin/tools/rig', 'tools/check_*/tools/test_*', 'tools/run_browser_matrix.cjs', 'tools/rig', 'tools/browser', 'tools/perf', 'tools/controls'],
        'test_evidence_is_not_a_pass_result': True,
        'areas': area_rows,
        'evidence_declared_count': sum(bool(proofs.get(r['id'])) for r in inventory),
        'manual_checklist_only_count': sum(r['level'] == 'manual' and r['id'] in checklist and not proofs.get(r['id']) for r in inventory),
        'uncovered': uncovered,
        'high_risk_without_rig_or_browser': high_risk_gaps,
        'manual_missing_checklist_line': manual_gaps,
        'unknown_ids_in_tests': unknown,
        'endpoint_registry_errors': registry_errors,
        'part_a_items': sorted(PART_A),
        'part_a_retired': sorted(RETIRED_PART_A),
        'part_a_unmapped': unmapped_part_a,
        'behaviors': details,
    }
    args.receipt.parent.mkdir(parents=True, exist_ok=True)
    hashed = [INVENTORY, Path(__file__).resolve(), ROOT / 'tools/corpus_evidence.py', ROOT / 'tools/release_counts.py', *candidate_test_files()]
    if CHECKLIST.is_file():
        hashed.append(CHECKLIST)
    receipt['hashes'] = {p.relative_to(ROOT).as_posix(): sha256(p) for p in hashed if p.is_relative_to(ROOT) and p.is_file()}
    receipt['passed'] = not bool(uncovered or high_risk_gaps or manual_gaps or unknown or unmapped_part_a or registry_errors)
    # Bind declarations to the exact inventory, checker, tests and build. This
    # does not turn a declaration into an execution proof.
    write_receipt(args.receipt, receipt, root=ROOT)

    print(f'Behavior inventory: {len(inventory)} entries; evidence declarations are not execution passes.')
    print('\nArea coverage (declared evidence / total; manual checklist separately):')
    for area, values in area_rows.items():
        print(f'  {area}: {values["automated_evidence"]}/{values["total"]} evidence, {values["manual_checklist"]} manual, {values["uncovered"]} uncovered')
    print(f'\nUncovered behavior IDs ({len(uncovered)}):')
    print('  ' + (', '.join(uncovered) if uncovered else 'none'))
    print(f'High-risk behaviors without rig/browser evidence ({len(high_risk_gaps)}):')
    print('  ' + (', '.join(high_risk_gaps) if high_risk_gaps else 'none'))
    print(f'Manual behaviors missing checklist lines ({len(manual_gaps)}): ' + (', '.join(manual_gaps) if manual_gaps else 'none'))
    print(f'Unknown behavior IDs in tests ({len(unknown)}): ' + (', '.join(f"{x['id']}@{x['file']}:{x['line']}" for x in unknown) if unknown else 'none'))
    print(f'Endpoint registry errors ({len(registry_errors)}): ' + ('; '.join(registry_errors) if registry_errors else 'none'))
    print(f'Part A items without inventory mapping ({len(unmapped_part_a)}): ' + (', '.join(unmapped_part_a) if unmapped_part_a else 'none'))
    print(f'Receipt: {args.receipt.relative_to(ROOT) if args.receipt.is_relative_to(ROOT) else args.receipt}')
    failed = bool(uncovered or high_risk_gaps or manual_gaps or unknown or unmapped_part_a or registry_errors)
    return 1 if failed else 0


if __name__ == '__main__':
    raise SystemExit(main())
