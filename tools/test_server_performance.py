"""Compatibility entry point for the native counter tests."""
from pathlib import Path
from runpy import run_path

if __name__ == '__main__':
    run_path(str(Path(__file__).resolve().parents[1] / 'tests/perf/test_server_performance.py'), run_name='__main__')
