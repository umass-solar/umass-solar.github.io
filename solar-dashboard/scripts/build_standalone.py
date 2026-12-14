#!/usr/bin/env python3
"""
Compile modular Solar Incentive Policy Planner sources into:
  1. `index.html`: Self-contained zero-server standalone bundle (opens offline).
  2. `dev.html`: Multi-file developer harness loading individual `src/` assets.
"""

from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent

JS_MODULES = [
    "data/national_solar_data.js",
    "src/models/behavior.js",
    "src/models/objectives.js",
    "src/models/optimizer.js",
    "src/ui/mapCanvas.js",
    "src/ui/area.js",
    "src/ui/core.js",
    "src/ui/charts.js",
    "src/ui/local.js",
    "src/ui/guide.js",
    "src/ui/export.js",
    "src/ui/app.js",
]


def main():
    template = (ROOT / "src" / "template.html").read_text(encoding="utf-8")
    css = (ROOT / "src" / "styles.css").read_text(encoding="utf-8")

    inline_scripts = []
    dev_scripts = []
    for rel in JS_MODULES:
        code = (ROOT / rel).read_text(encoding="utf-8")
        inline_scripts.append(f"  <script>\n{code}\n  </script>")
        dev_scripts.append(f'  <script src="{rel}"></script>')

    standalone = (
        template.replace("<!-- __STYLES__ -->", f"<style>\n{css}\n  </style>")
        .replace("<!-- __BUNDLED_SCRIPTS__ -->", "\n".join(inline_scripts))
    )
    index_path = ROOT / "index.html"
    index_path.write_text(standalone, encoding="utf-8")

    dev_html = (
        template.replace("<!-- __STYLES__ -->", '<link rel="stylesheet" href="src/styles.css" />')
        .replace("<!-- __BUNDLED_SCRIPTS__ -->", "\n".join(dev_scripts))
    )
    dev_path = ROOT / "dev.html"
    dev_path.write_text(dev_html, encoding="utf-8")

    print(f"Built {index_path.name} ({index_path.stat().st_size / 1024:.1f} KB)")
    print(f"Built {dev_path.name} ({dev_path.stat().st_size / 1024:.1f} KB)")


if __name__ == "__main__":
    main()
