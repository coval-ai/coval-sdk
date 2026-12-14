"""Package release versions must not change the generated API reference."""

from pathlib import Path
import subprocess
import sys


SCRIPT = Path(__file__).resolve().parents[1] / "scripts/normalize-generated-readme.py"
REFERENCE = "# SDK\n\n- API version: 1.0.0\n- Generator version: 7.22.0\n"


def normalize(tmp_path, version, readme):
    source = tmp_path / "source.md"
    output = tmp_path / "output.md"
    source.write_text(readme)
    result = subprocess.run(
        [sys.executable, str(SCRIPT), str(source), str(output), version],
        capture_output=True,
        text=True,
    )
    return result, output


def test_same_api_reference_stays_unchanged_after_version_bump(tmp_path):
    for version in ("0.9.66", "0.9.67"):
        readme = REFERENCE.replace(
            "- Generator version:", f"- Package version: {version}\n- Generator version:"
        )
        result, output = normalize(tmp_path, version, readme)
        assert result.returncode == 0, result.stderr
        assert output.read_bytes() == REFERENCE.encode()


def test_generator_format_change_does_not_replace_existing_reference(tmp_path):
    old_output = tmp_path / "output.md"
    old_output.write_text(REFERENCE)
    result, output = normalize(tmp_path, "0.9.67", REFERENCE + "- SDK version: 0.9.67\n")
    assert result.returncode != 0
    assert "Expected exactly one generated package version line" in result.stderr
    assert output.read_bytes() == REFERENCE.encode()
