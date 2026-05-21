# VLM-CAD Pitfalls & Workarounds Quick Reference

Session-hardened knowledge from live Phase A/B pipeline builds.

## Tier Router

- `TierRouter.route(text)` returns `RouteResult` dataclass, NOT a raw `Tier` enum.
- Access tier via `result.tier == Tier.EZDXF`, not `result == Tier.EZDXF`.
- T4 (VLM+X11) triggers on: "rearrange", "reorder", "resize", "rotate", "explode", "fix", "correct", "adjust".

## DXF Editor

- **Always call `.load()` first**: `editor = DXFEditor(path); editor.load()`.
- Without `.load()`, `self.index` is `None` → `AttributeError: 'NoneType' object has no attribute 'search_exact'`.

## VLM Models

- **Warmup delay**: First Ollama call loads ~6GB model → 30–60s. Test scripts use `timeout=600`.
- **Auto-select logic**: `VLMClient.auto_select("vision")` checks VRAM budget (default 12GB × 0.85 headroom).
- **JSON extraction**: Models wrap JSON in ````json ... ````. `VLMClient._extract_json()` handles both markdown and raw blocks. Always check `parsed_json is not None`.

## Confidence Scoring

- Composite methods: `weighted_product` (default), `weighted_sum`, `min`.
- Human review triggered when ≥2 layers fail their thresholds.
- Fast path: single exact-match → skip VLM disambiguation.

## Environment Mismatch

- **Hermes venv**: ezdxf lives in `~/.hermes/venv/` (Python 3.11). System `python3` often lacks it.
  Use: `~/.hermes/venv/bin/python3 script.py`
- **LibreDWG bindings**: Compiled for pyenv 3.11.9. Match Python version exactly.
  Wrapper: `/usr/local/bin/libredwg-python`

## ODA File Converter

- `QT_QPA_PLATFORM=offscreen` **does NOT work**. Must use `xvfb-run`.
- Only batch mode (directories). One file per directory for single-file conversion.
- Headless-broken Qt6 GUI. AppImage needs FUSE or `--appimage-extract`.

## DXF Binary-Level Editing (LibreDWG Round-Trip)

When editing LibreDWG-generated DXFs that must round-trip back through `dxf2dwg`/`dwg2dxf`:

- **⚠️ Deleting entities breaks cross-references** — Removing an entity from the `ENTITIES` section leaves its handle referenced in the `OBJECTS` section. `dxf2dwg` fails with "Object handle not found" and aborts.
- **✅ Safe workaround: clear text instead** — Set group-code-1 (text content) to an empty string: `b'\r\n'`. The entity remains in DXF but becomes invisible. This preserves all handle references and passes `dxf2dwg` validation.
- **CRLF preservation is mandatory** — DXF uses `\r\n` line endings. Python's default line-separator logic silently converts them. Open file in text mode with `newline=''` and write in binary mode, or read lines with `str.splitlines(keepends=True)` instead of `f.readlines()`.
- **Group-code vs value trap** — A raw line `'  0\r\n'` is a **group code** (new entity starts). A line `'0\r\n'` is a **value** (e.g., layer name "0"). Code that checks `line.strip() == '0'` to detect entity boundaries will split at layer names, corrupting the entity block. Check for the space-padded group-code prefix: `line == '  0\r\n'` (not `line.strip() == '0'`).
- **Entity block length isn't fixed** — A TEXT entity may be 25+ lines (including `10`, `20`, `30`, `40`, `1`, `7`, `11`, `21`, `31`, `100` sub-entries). A naive `block[:4]` won't capture the text value. Always read until the next `line == '  0\r\n'`.
- **Empty group-code-1 values are valid for LibreDWG but rejected by ezdxf** — Setting a TEXT entity's text to empty string (`group_code_1_line + '\r\n'`) produces a DXF that `dxf2dwg` converts successfully, but `ezdxf.readfile()` rejects it with `Invalid group code "" at line N`. For the VLM-CAD pipeline, validate with LibreDWG round-trip, not ezdxf. If ezdxf inspection is required, replace empty text with `" "` (single space).
- **Python text-based clone data loss** — When inserting new entity blocks into a DXF, always use **concatenation** (`raw[:insert] + new + raw[insert:]`), never overwrite. A 51-entity clone that loses 55 KB of post-ENTITIES data means the insertion logic replaced instead of expanded the file.
  - **Guard:** `assert len(output_bytes) > len(input_bytes), "Data loss detected"`
  - **Duplicate handles:** After insertion, regex-scan for duplicate group-code-5 values. If found, strip ALL group-code-5 values from cloned blocks — QCAD ODA will reassign them on import.
  - **Insertion point:** Before the last `  0\r\nENDSEC\r\n` in the ENTITIES section, verified by checking that `ENDSEC` still follows later.

## Entity Duplication (Cloning)

- **T2/T3 contamination** — Broad y-range cloning (e.g. `y ∈ [19.0, 20.7]`) catches neighboring terminal rows. Identify terminal centers first, then use tight bands (±0.35 per terminal) or explicit exclusion lists.
- **Cable tag circles missed** — LWPOLYLINE circles around cable tags (e.g. `CA-1451`) often sit slightly above the terminal cluster and are missed by geometric filters. **Explicitly whitelist** these by handle (e.g. `9A79`) regardless of position.
- **Terminal label duplication** — Row labels like `(2)`, `(3)` in the source region get cloned to the destination, creating duplicates alongside native labels `(7)`, `(8)`. Exclude label TEXTs matching `^\(\d+\)$` or `^Terminal \d+$` from source handles.
- **Ground symbols inside clone regions** — Short ground-reference lines adjacent to instrument labels (e.g. near F174) represent electrical ground wiring, not annotation strokes. Preserve them unless explicitly requested for deletion.
- 🔷**Spatial collision check before placement** — When cloning callouts, cable tags, or symbols to a new x,y position, the automated pipeline currently has NO text-to-text collision detection. This caused the V21 CA-1452 tag to overlap the "TO DWG. B-SAR-280-02732" note at x=20.875. Before finalizing clone placement, scan existing TEXT/MTEXT entities within a bbox of ±0.6 units around the insertion point, sorted by y proximity. If any text entity is within 0.4 units vertically, present the user with explicit options (e.g., "Option A: shift right by +0.5 x" vs "Option B: shift down by -0.25 y"). Do not silently place overlapping text.
- **Shift entire assembly, not individual entities** — When relocating a callout group attached to a wire, extend the wire AND shift all dependent symbols (WFEND, WECOIL, bracket, leader, tag, notes) by the same Δx. Shifting one entity and not others causes the tag to float off the wire. See `references/pair3-v19-v24-iteration-log.md`.
- **Content verification before deletion** — Before deleting any entity by handle, verify at least TWO attributes (type + text content) match intent. In V20, deleting what was thought to be an empty bracket actually removed the CA-1452 TEXT (9A8E), leader LINE (9A8F), and LWPOLYLINE bracket (9A9O). An empty generic bracket (9A8A) was preserved instead. Always read entity content before deleting.

## QCAD ODA Export & BLOCK Section Stripping

- **QCAD ODA export strips BLOCK definitions** containing ATTDEF/ATTRIB data. A 314 KB original DWG becomes ~75 KB after QCAD export. This destroys title-block revision rows, sheet metadata, and block attribute defaults.
- **Implication**: If the task requires editing BLOCK-level data (revision history, title blocks, sheet numbers), the original DWG must be preserved and edited with a DWG-native editor (AutoCAD, full QCAD GUI, or ODA SDK direct write). The VLM-CAD pipeline (which works at DXF ENTITIES level) can only edit modelspace entities.
- **Workaround for modelspace edits**: Edit visible text in ENTITIES (e.g. drawing number suffix `00002-01`→`00002-02` at handle `97B8`), but flag to user that title-block data inside BLOCKS is lost on QCAD re-export.
- **Workaround for BLOCK edits**: Use DXF BLOCK-section text replacement, then convert back to DWG with LibreDWG `dxf2dwg` (if file was originally from LibreDWG) or ODA File Converter with "preserve blocks" option. **Never** rely on QCAD headless export for block fidelity.

## Deletion Boundary Precision (Ground Symbols & Labels)

- **Ground-reference lines near labels** — short vertical/horizontal lines adjacent to instrument labels (e.g. F174) represent electrical ground continuity, not annotation strokes. They often fall inside cloud polygons during vertex-level intersection tests.
- **Whitelist rule**: Before finalizing handle lists, scan for short LINE/POLYLINE segments (length < 0.3) near kept labels and flag them for manual review. If the user confirms they are ground symbols, add them to a keep-whitelist by handle.
- **Label text cluster protection** — When cloud polygons are drawn around the drawing area (not around specific entities), instrument labels (101–108, Tb703) and their F-label boxes may unintentionally fall inside the polygon. These must be identified by proximity to label text (y-spacing ≤ 0.15) and excluded from deletion lists even if their vertices test inside the cloud.

## Cloud Deletion Boundary Rules (V13-Hardened)

These rules were refined across V9→V13 iterations on live engineering drawings.

### Strict vs Expanded PIP Classification

| Test | Radius | Meaning | Action |
|------|--------|---------|--------|
| `contains_point(pt, radius=-0.08)` | Inward contraction | Strictly inside cloud interior | DELETE |
| `contains_point(pt, radius=+0.08)` | Outward expansion | On or near cloud boundary | REVIEW (likely KEEP) |
| Neither | — | Outside cloud | KEEP |

**Only entities that pass the strict inward test are unambiguously inside.** Boundary-touching entities (expanded catches them, strict does not) are **NOT deletion targets**.

### Wiring-Symbol Exclusion Rule

Short POLYLINE segments (n≤8 vertices, total length < 0.5 units, any standard color) located inside a cloud annotation may represent:

- Ground-reference wiring symbols
- Terminal jumpers
- Instrument reference connections

**There is NO reliable automated way to distinguish these from deletion targets.** The safe pipeline:

1. Generate a "review list" of all short POLYLINEs inside each cloud
2. Present handles + description to the user
3. Default to KEEP; delete only after explicit user approval

### Specific False Positive Patterns

| Pattern | Entity | Why Caught | Why Kept |
|---------|--------|-----------|----------|
| Ground L-shape | POLYLINE n=3, color=7 | Inside C1/C2 cloud interior | Wiring ground reference (e.g. F174→GND). User describes these as "two short lines on the right side of F174" representing electrical ground wiring. These are single L-shaped POLYLINE entities (horizontal + vertical segments, total length < 0.5 units) that appear visually as two connected short lines. |
| Arrow triangle | POLYLINE n=4, color=1 | Expanded PIP near C3 boundary | Callout arrow (instrument tag → power label) |
| Label text on edge | TEXT (e.g. "F194") | Expanded PIP on C3 max-y boundary | Instrument tag, not inside cloud |

### Verification Workflow

After generating a deletion list:

```python
from matplotlib.path import Path as MplPath

strict_inside = []
boundary_touching = []
outside = []

for e in candidate_entities:
    pt = entity_center(e)
    if cloud_poly.contains_point(pt, radius=-0.08):
        strict_inside.append(e.handle)
    elif cloud_poly.contains_point(pt, radius=+0.08):
        boundary_touching.append(e.handle)
    else:
        outside.append(e.handle)

# Delete ONLY strict_inside
# boundary_touching → user review list
# outside → keep
```

## Integration Test Results (Expected)

- Phase A: 4/4 suites pass (tier_router, dxf_editor, visual_verifier, end-to-end)
- Phase B: 8/8 suites pass (VLM client, parser, disambiguator, scorer, queue, logger, verifier, e2e)
