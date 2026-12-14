"""Keep release metadata out of the generated Python API reference."""

import argparse
from pathlib import Path


def normalize(readme: str, version: str) -> str:
    """Remove the generator's package version line without losing API metadata."""
    lines = readme.splitlines(keepends=True)
    package_version = f"- Package version: {version}"
    matching = [line for line in lines if line.rstrip("\r\n") == package_version]
    if len(matching) != 1:
        raise ValueError("Expected exactly one generated package version line")
    lines.remove(matching[0])
    return "".join(lines)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("version")
    args = parser.parse_args()
    args.output.write_text(normalize(args.source.read_text(), args.version))
