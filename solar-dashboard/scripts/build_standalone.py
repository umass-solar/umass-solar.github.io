#!/usr/bin/env python3
"""
Compile modular Solar Incentive Policy Planner sources (`src/` + `data/national_solar_data.js`)
into:
  1. `index.html`: Self-contained zero-server dashboard (can be opened directly in any browser).
  2. `dev.html`: Multi-file developer harness loading individual `src/` scripts.
"""

from pathlib import Path

WORKSPACE_ROOT = Path(__file__).resolve().parent.parent

STANDALONE_CSS_FALLBACK = """
    html:not(.dark) {
      --background: #f8fafc;
      --foreground: #0f172a;
      --card: #ffffff;
      --secondary: #f1f5f9;
      --muted-foreground: #64748b;
      --border: #e2e8f0;
      --primary: #2563eb;
    }
    html.dark {
      --background: #0b1120;
      --foreground: #f1f5f9;
      --card: #111827;
      --secondary: #1e293b;
      --muted-foreground: #94a3b8;
      --border: #1f2937;
      --primary: #3b82f6;
    }
    @media (prefers-color-scheme: dark) {
      html:not(.light) {
        --background: #0b1120;
        --foreground: #f1f5f9;
        --card: #111827;
        --secondary: #1e293b;
        --muted-foreground: #94a3b8;
        --border: #1f2937;
        --primary: #3b82f6;
      }
    }
""".strip()

MODULE_REL_PATHS = [
    "data/national_solar_data.js",
    "src/models/behavior.js",
    "src/models/objectives.js",
    "src/models/optimizer.js",
    "src/ui/mapCanvas.js",
    "src/ui/charts.js",
    "src/ui/app.js",
]


def main():
    template = (WORKSPACE_ROOT / "src" / "template.html").read_text(encoding="utf-8")

    inline_scripts = []
    dev_script_tags = []
    for rel in MODULE_REL_PATHS:
        code = (WORKSPACE_ROOT / rel).read_text(encoding="utf-8")
        inline_scripts.append(f"  <script>\n{code}\n  </script>")
        dev_script_tags.append(f'  <script src="{rel}"></script>')

    bundled_js_block = "\n".join(inline_scripts)
    dev_js_block = "\n".join(dev_script_tags)

    standalone_html = template.replace("/* __STANDALONE_FALLBACK_VARS__ */", STANDALONE_CSS_FALLBACK).replace(
        "<!-- __BUNDLED_SCRIPTS__ -->", bundled_js_block
    )
    index_path = WORKSPACE_ROOT / "index.html"
    index_path.write_text(standalone_html, encoding="utf-8")

    dev_html = template.replace("/* __STANDALONE_FALLBACK_VARS__ */", STANDALONE_CSS_FALLBACK).replace(
        "<!-- __BUNDLED_SCRIPTS__ -->", dev_js_block
    )
    dev_path = WORKSPACE_ROOT / "dev.html"
    dev_path.write_text(dev_html, encoding="utf-8")

    print(f"Built {index_path.name} ({index_path.stat().st_size / 1024:.1f} KB)")
    print(f"Built {dev_path.name} ({dev_path.stat().st_size / 1024:.1f} KB)")


if __name__ == "__main__":
    main()
