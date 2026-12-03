"""Reproducible hostile strings for the browser boundary lane B.5."""
import argparse
import json
from pathlib import Path

STRINGS = {
    "empty": "", "html": '<img src=x onerror="window.__velvetfinXss=true">',
    "script": '<script>window.__velvetfinXss=true</script>',
    "css": 'red; } body { display:none } /*',
    "unbroken": "W" * 1200,
}
# Every string reaches the page through the same text-only path, so a field keeps
# only the strings it can fail on. Plugin drawing code renders the fields with all five.
DRAWN = ["empty", "html", "script", "css", "unbroken"]
FIELDS = {"Name": DRAWN, "Overview": DRAWN, "Genres": DRAWN,
          "Studios": ["html", "unbroken"], "Tags": ["html", "unbroken"],
          "CollectionName": ["empty", "html", "unbroken"], "LibraryName": DRAWN,
          "UserName": ["html"], "PersonName": ["html", "unbroken"]}


def string_cases():
    return [{"field": field, "case": name, "value": STRINGS[name],
             "assertions": ["rendered-as-text", "xss-sentinel-unset", "no-external-request"]}
            for field, names in FIELDS.items() for name in names]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, default=Path(".test-results/boundary-corpus.json"))
    args = parser.parse_args()
    document = {"schema": 1, "strings": string_cases(),
                "execution": "pending: corpus generation is not assertion evidence"}
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(document, ensure_ascii=False, indent=2) + "\n", encoding="utf-8", newline="\n")
    print(f"Corpus: {len(document['strings'])} string cases")


if __name__ == "__main__":
    main()
