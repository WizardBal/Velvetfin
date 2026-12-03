"""Count Coverlet's production source locations independently of its host paths."""
from pathlib import Path
import re
import xml.etree.ElementTree as ET


ASSEMBLY = 'Jellyfin.Plugin.Velvetfin.dll'
SOURCE_PREFIX = 'plugin/src/Jellyfin.Plugin.Velvetfin/'
BRANCH_FIELDS = ('Line', 'Offset', 'EndOffset', 'Path', 'Ordinal')
PLATFORMS = ('windows', 'linux')
BOUNDARIES = {'prepared': 'Prepared', 'truncated': 'Truncated', 'partial': 'Partial',
              'complete': 'Complete', 'repeat-recovery': 'Repeated'}
WINDOWS_ONLY_TESTS = {
    'M-8 read-only completed journal cleanup preserves and publishes the committed settings',
    'M-8 restart recognizes the exact committed settings and removes the formerly read-only journal',
    'Windows auxiliary creation installs its protected DACL before sensitive bytes exist',
    'Windows damaged snapshot remains private and recovery retains the restrictive target DACL',
    'Windows privacy control confirms an ordinary file inherits the broad directory grant',
    'Windows settings journal does not inherit a broader directory DACL',
    'a committed save remains successful when a reader prevents journal cleanup',
    'restart recognizes a committed journal and cleans it after the reader releases it',
}


def normalize_coverlet(report, root, inputs):
    if not isinstance(report, dict) or set(report) != {ASSEMBLY}:
        raise ValueError('Coverlet must report exactly the production plugin')
    files = report[ASSEMBLY]
    if not isinstance(files, dict) or not files:
        raise ValueError('Coverlet did not report any production source files')

    normalized = {}
    for location, classes in files.items():
        try:
            path = Path(location).resolve().relative_to(root.resolve()).as_posix()
        except ValueError as error:
            raise ValueError('Coverlet source path escapes the server inputs') from error
        if not path.startswith(SOURCE_PREFIX) or not path.endswith('.cs') or path not in inputs:
            raise ValueError('Coverlet source is not a bound production C# file: ' + path)
        if path in normalized:
            raise ValueError('Coverlet source path is duplicated: ' + path)
        normalized[path] = classes
    return normalized


def coverage_slots(report):
    slots = {'lines': {}, 'branches': {}, 'methods': {}}
    for file, classes in report.items():
        for class_name, methods in classes.items():
            for name, method in methods.items():
                lines = method['Lines']
                for number, hits in lines.items():
                    if not number.isascii() or not number.isdecimal() or int(number) <= 0 or str(int(number)) != number:
                        raise ValueError('Coverlet reported an invalid line number')
                    if type(hits) is not int or hits < 0:
                        raise ValueError('Coverlet reported invalid line hits')
                    line = (file, int(number))
                    slots['lines'][line] = slots['lines'].get(line, False) or hits > 0
                if lines:
                    slots['methods'][(file, class_name, name)] = any(hits > 0 for hits in lines.values())

                for branch in method['Branches']:
                    if set(branch) != {*BRANCH_FIELDS, 'Hits'} or any(type(value) is not int for value in branch.values()):
                        raise ValueError('Coverlet reported an invalid branch location')
                    if branch['Line'] <= 0 or branch['Hits'] < 0:
                        raise ValueError('Coverlet reported invalid branch lines or hits')
                    signature = (file, class_name, name, *(branch[field] for field in BRANCH_FIELDS))
                    if signature in slots['branches']:
                        raise ValueError('Coverlet reported a duplicate branch location')
                    slots['branches'][signature] = branch['Hits'] > 0
    if any(not entries for entries in slots.values()):
        raise ValueError('Coverlet must measure production lines, branches and methods')
    return slots


def measure(report):
    return {metric: {'total': len(hits), 'covered': sum(hits.values())}
            for metric, hits in coverage_slots(report).items()}


def method_records(report):
    return {(file, class_name, name): method for file, classes in report.items()
            for class_name, methods in classes.items() for name, method in methods.items()}


def branch_records(method):
    return {tuple(branch[field] for field in BRANCH_FIELDS): branch for branch in method['Branches']}


def combine_coverlet(windows, linux):
    coverage_slots(windows)
    coverage_slots(linux)
    first, second = method_records(windows), method_records(linux)
    if first.keys() != second.keys():
        raise ValueError('Windows and Linux coverage locations differ by method')

    combined = {}
    for (file, class_name, name), method in first.items():
        other = second[file, class_name, name]
        a, b = branch_records(method), branch_records(other)
        if method['Lines'].keys() != other['Lines'].keys() or a.keys() != b.keys():
            raise ValueError('Windows and Linux coverage locations differ in ' + file + ': ' + name)
        lines = {number: max(hits, other['Lines'][number]) for number, hits in method['Lines'].items()}
        branches = [{**row, 'Hits': max(row['Hits'], b[key]['Hits'])} for key, row in a.items()]
        combined.setdefault(file, {}).setdefault(class_name, {})[name] = {'Lines': lines, 'Branches': branches}
    return combined


def journal_permission_methods(platform):
    suffix = 'the existing Windows DACL' if platform == 'windows' else 'existing Unix mode bits'
    return {f'settings {boundary} retains {suffix}': prefix + 'RecoveryRetainsPermissions'
            for boundary, prefix in BOUNDARIES.items()}


def platform_cases(platform):
    permissions = set(journal_permission_methods(platform))
    return permissions | WINDOWS_ONLY_TESTS if platform == 'windows' else permissions


def require_journal_permissions(trx, platform):
    namespace = {'t': 'http://microsoft.com/schemas/VisualStudio/TeamTest/2010'}
    report = ET.parse(trx)
    rows = report.findall('t:Results/t:UnitTestResult', namespace)
    definitions = report.findall('t:TestDefinitions/t:UnitTest', namespace)
    by_id = {}
    for definition in definitions:
        for method in definition.findall('t:TestMethod', namespace):
            if platform == 'linux' and method.get('className') == 'Velvetfin.Tests.SettingsJournalWindowsTests':
                raise ValueError('Windows-only journal checks must be absent from the Linux test inventory')
            by_id.setdefault(definition.get('id'), []).append((method.get('className'), method.get('name')))
    owner = 'Velvetfin.Tests.SettingsJournalBoundaryTests'
    for name, method in journal_permission_methods(platform).items():
        matches = [row for row in rows if row.get('testName') == name]
        if len(matches) != 1 or matches[0].get('outcome') != 'Passed':
            raise ValueError('Expected one passing journal permission result for ' + name)
        test_id = matches[0].get('testId')
        if not test_id or by_id.get(test_id) != [(owner, method)]:
            raise ValueError('Unexpected journal permission test method for ' + name)


def combined_tests(windows, linux):
    inventories = {}
    for platform, report in zip(PLATFORMS, (windows, linux)):
        inventory = {}
        for row in report:
            name = row.get('name')
            if not isinstance(name, str) or not name.strip() or name in inventory or row.get('passed') is not True:
                raise ValueError('Invalid ' + platform + ' server test inventory')
            inventory[name] = row
        if not platform_cases(platform) <= inventory.keys():
            raise ValueError('Missing ' + platform + ' native journal checks')
        inventories[platform] = inventory
    common = [{name: row for name, row in inventories[platform].items() if name not in platform_cases(platform)}
              for platform in PLATFORMS]
    if not common[0] or common[0] != common[1]:
        raise ValueError('Windows and Linux common server test inventories differ')
    return list((inventories['windows'] | inventories['linux']).values())


def require_platform_inputs(report, platform, inputs, version):
    if not isinstance(report, dict) or type(report.get('schema')) is not int or report['schema'] != 1:
        raise ValueError('Invalid native server coverage report for ' + platform)
    if report.get('platform') != platform:
        raise ValueError('Unexpected platform in the ' + platform + ' server coverage report')
    if report.get('hashes') != inputs:
        raise ValueError('Stale or incomplete server coverage inputs for ' + platform)
    digest = report.get('assemblySha256')
    if report.get('assemblyVersion') != version or not isinstance(digest, str) or not re.fullmatch('[0-9a-f]{64}', digest):
        raise ValueError('Invalid tested server assembly for ' + platform)
    if not isinstance(report.get('tests'), list) or any(not isinstance(row, dict) for row in report['tests']):
        raise ValueError('Invalid server test inventory for ' + platform)
    files = report.get('coverage')
    if not isinstance(files, dict) or not files or any(not path.startswith(SOURCE_PREFIX) or not path.endswith('.cs')
                                                       or path not in inputs for path in files):
        raise ValueError('Unbound production coverage locations for ' + platform)


def cobertura(report, summary):
    slots = coverage_slots(report)
    rates = {metric: str(summary[metric]['covered'] / summary[metric]['total']) for metric in ('lines', 'branches')}
    stats = {'line-rate': rates['lines'], 'branch-rate': rates['branches'], 'complexity': '0'}
    root = ET.Element('coverage', {**stats, 'version': 'Velvetfin', 'timestamp': '0',
                                  'lines-covered': str(summary['lines']['covered']),
                                  'lines-valid': str(summary['lines']['total']),
                                  'branches-covered': str(summary['branches']['covered']),
                                  'branches-valid': str(summary['branches']['total'])})
    ET.SubElement(ET.SubElement(root, 'sources'), 'source').text = '.'
    package = ET.SubElement(ET.SubElement(root, 'packages'), 'package', {'name': ASSEMBLY, **stats})
    files = ET.SubElement(package, 'classes')
    branch_lines = {}
    for (file, _class_name, _method, line, *_), hit in slots['branches'].items():
        branch_lines.setdefault((file, line), []).append(hit)
    for file in sorted(report):
        lines = {line: hit for (source, line), hit in slots['lines'].items() if source == file}
        branches = [hit for (source, _), hits in branch_lines.items() if source == file for hit in hits]
        item = ET.SubElement(files, 'class', {'name': Path(file).stem, 'filename': file, 'complexity': '0',
                                             'line-rate': str(sum(lines.values()) / len(lines)),
                                             'branch-rate': str(sum(branches) / len(branches)) if branches else '1'})
        ET.SubElement(item, 'methods')
        line_items = ET.SubElement(item, 'lines')
        for number, hit in sorted(lines.items()):
            line = ET.SubElement(line_items, 'line', {'number': str(number), 'hits': str(int(hit)), 'branch': 'false'})
            outcomes = branch_lines.get((file, number))
            if outcomes:
                covered = sum(outcomes)
                line.set('branch', 'true')
                line.set('condition-coverage', f'{covered / len(outcomes):.0%} ({covered}/{len(outcomes)})')
    return ET.tostring(root, encoding='utf-8', xml_declaration=True)
