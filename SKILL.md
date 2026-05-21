---
name: vlm-cad-automation
description: Build and operate a VLM-assisted CAD/DWG editing pipeline — PDF annotation ingestion, 4-tier execution (ezdxf/QCAD/ODA/VLM+X11), multi-layer confidence scoring, and tamper-evident audit infrastructure.
tags: [vlm, cad, dwg, dxf, qcad, ollama, vision-model, automation, pdf-annotation, confidence-scoring, audit]
version: 1.2.0
author: Hermes Agent
metadata:
  hermes:
    category: data-science
    related_skills: [dwg-edit]
---

## VLM-Assisted CAD/DWG Automation Pipeline

Automate DWG/DXF editing from PDF markup annotations using a tiered hybrid pipeline that routes each annotation to the most reliable execution path, with optional VLM disambiguation and verification.

**Related:** Pair 1 completion → `references/pair1-completion-status.md`.

**Related:** Pair 3 recovery + revision lessons → `references/recover-deleted-entities.md` and `references/revision-block-attdef-lesson.md`.

**Related:** Pair 1 V11 ground-reference lesson → `references/pair1-v11-ground-reference.md`.

**Related:** Pair 3 terminal-cloning lessons → `references/pair3-v10-explicit-cloning.md`, `references/pair3-v8-handle-discovery.md`, `references/pair3-v17-geometry-clone.md`, `references/pair3-collision-detection.md`, and `references/pair3-v19-v24-iteration-log.md` (mistake-to-acceptance timeline).

## When to Use This Skill

- A PDF drawing has markup annotations (text, arrows, highlights) that specify changes
- You need to convert those annotations into actual DWG/DXF edits
- The drawings are complex enough that simple text replacement isn't sufficient
- You want confidence scoring and audit trails for production reliability
- You're building a system that needs graceful degradation when VLM confidence is low
- You are editing DXFs produced by LibreDWG `dwg2dxf` (which have complex OBJECTS-section cross-references)

## Architecture Overview

```
PDF Input ──→ Tier Router ──→ T1/T2/T3/T4 ──→ edit ──→ Visual Verification ──→ output
                    ↓                                ↓
              3-Phase VLM Pipeline          Confidence Scorer
              (T4 last resort only)         Human Review Queue
                                            Audit Logger
```

### 4 Execution Tiers

| Tier | Method | When | Speed | Reliability |
|------|--------|------|-------|-------------|
| **T1** | ezdxf Python DXF edit | Text/color/layer changes on DXF | <1s | High |
| **T2** | QCAD ECMAScript headless | DWG-native edits, blocks | 3–10s | High |
| **T3** | ODA File Converter bridge | DWG→DXF→edit→DWG round-trip | ~60s | Medium |
| **T4** | VLM + X11 automation | Ambiguous/interactive operations | 16–33s | Low (~4%) |

### Fallback Pipeline: Direct DWG Deletion (Option C)

When the standard T1/T2 pipeline produces DXFs with corrupted layer state (hidden layers after QCAD export), bypass DXF entirely:

```
Original DWG → dwg2dxf → ezdxf delete by handle → fix layer colors → QCAD ODA export → Clean DWG
```

**Why this works:** Original DWGs preserve handle stability and layer state. The DXF produced by `dwg2dxf` is only an intermediate for ezdxf editing; QCAD ODA exports a clean DWG from the fixed DXF. All 73 targets found by exact handle match, 145 entities remain, 14 layers ON, 0 `ACAD_LAYERSTATES`. See `references/direct-dwg-deletion-pipeline.md` for full validated workflow.

**When to use:** After `fix_layer_visibility.py` + `qcad_dxf2dwg.js` still produces hidden layers (Root Cause D).

1. **Phase 1 — Instruction Parser**: annotation text → structured JSON action plan (action_type, target_name, replacement_name, confidence)
2. **Phase 2 — Target Disambiguator**: DXF metadata search + optional vision confirmation → resolved entity handle + coordinates
3. **Phase 3 — Post-Action Verifier**: before/after screenshot comparison → PASSED/WARNING/FAILED

## Component File Map

| # | File | Role | Tier | Status |
|---|------|------|------|--------|
| 1 | `tier_router.py` | Rule-based classifier: annotation → T1/T2/T3/T4 | All | Required |
| 2 | `vlm_client.py` | Unified Ollama client with vision support, JSON extraction | T4 | Required for T4 |
| 3 | `vlm_instruction_parser.py` | Phase 1: parse annotation → JSON plan | T4 | Required for T4 |
| 4 | `vlm_disambiguator.py` | Phase 2: metadata+vision target resolution | T4 | Required for T4 |
| 5 | `vlm_verifier.py` | Phase 3: post-action screenshot verification | All | Optional |
| 6 | `dxf_editor.py` | ezdxf DXF editing (text replace, move, delete) | T1 | Required for T1 |
| 7 | `visual_verifier.py` | Render DWG/DXF → PNG/PDF for pixel-diff or VLM-compare | All | Recommended |
| 8 | `confidence_scorer.py` | Multi-layer scoring + safety gates | All | Recommended |
| 9 | `review_queue.py` | SQLite human-review queue with Discord export | All | Recommended |
| 10 | `audit_logger.py` | Tamper-evident hash-chained audit log | All | Required for production |
| 11 | `test_phase_a_pipeline.py` | Integration tests for Phase A | — | Dev |
| 12 | `test_phase_b_pipeline.py` | Integration tests for Phase B (VLM components) | — | Dev |
| 13 | `cloud_deletion_pipeline.py` | **End-to-end V12 pipeline.** PDF cloud → handle list → deletion → layer fix → DWG export. 90% automated, 10% overrides for edge cases. Tested against Pair 1 (102 handles, 1080 entities, 45.8 KB DWG). | All | Production |

## Trigger Conditions for Each Tier

**T1 (ezdxf)** — use for:
- "Change X to Y" (text replacement)
- "Delete X"
- "Color change to Red"
- "Move to layer Z"

**T2 (QCAD ECMAScript)** — use for:
- Block replacement "Replace BlockA with BlockB"
- "Move BlockA to (150, 200)"
- Any operation on DWG where DXF round-trip would lose geometry

**T3 (ODA bridge)** — use for:
- Input is DWG, edit is simple text-only, and ezdxf direct editing isn't available

**T4 (VLM+X11)** — use for:
- "Rearrange the layout"
- Ambiguous: "Fix this"
- Any operation with no API path

## Ollama Model Stack

On RTX 3060 12GB, the optimal pair is `qwen2.5vl:latest` (~6GB) + `glm-ocr:latest` (~3.5GB).

| Role | Model | VRAM | Why |
|------|-------|------|-----|
| Primary VLM | `qwen2.5vl:latest` | ~6GB | Native JSON, best 3B vision model for diagrams |
| OCR specialist | `glm-ocr:latest` | ~3.5GB | #1 OmniDocBench accuracy |
| Instruction parse | `gemma4:e4b` | ~9.6GB | Quick classification (requires GPU swap) |

Only one large + one small model fits simultaneously. Use `VLMClient.auto_select(task)` to pick.

## Confidence Scoring

Per R4 VAUQ-inspired multi-layer scoring:

| Layer | Input | Threshold | Action Below |
|-------|-------|-----------|-------------|
| Annotation parsing | Phase 1 confidence | <0.70 | Human review |
| Metadata-verification match | VLM coords vs DXF coords distance | >100px | Human review |
| Coordinate consistency | 3× run variance | σ>50px | Human review |
| Post-action verification | Phase 3 confidence | <0.80 | Rollback + human review |

**Gate logic**: ≥2 layers below threshold → automatic human review queue entry.

```python
from confidence_scorer import ConfidenceScorer

report = scorer.score(
    annotation_confidence=0.85,
    metadata_distance_px=45.0,
    coordinate_variance_px=12.0,
    post_action_confidence=0.92,
)
# report.overall_passed, report.human_review_required, report.composite_score
```

## Audit Logger (Production)

Every action gets a tamper-evident log entry with SHA-256 hash chain:

```python
from audit_logger import AuditLogger

aid = logger.log(
    tier=1,
    annotation="Change Blu to Wht",
    parsed_instruction={"action_type": "replace_text"},
    confidence_report={"composite": 0.92},
    verification_status="PASSED",
    before_file="/path/to/original.dwg",
    after_file="/path/to/modified.dwg",
)

# Verify chain integrity
integrity = logger.verify_chain()
assert integrity["integrity"] == "OK"
```

## Review Queue (Discord Integration)

```python
from review_queue import ReviewQueue

rid = q.enqueue(
    annotation="Rearrange layout",
    tier=4,
    confidence_report={"composite": 0.45, "human_review": True},
)

# Export for Discord webhook
discord_msg = q.export_for_discord(rid)
```

## Integration Test Run

```bash
# Phase A (rule-based router + visual verifier)
python3 ~/.hermes/skills/vlm-cad-automation/scripts/test_phase_a_pipeline.py

# Phase B (VLM pipeline + confidence + audit)
python3 ~/.hermes/skills/vlm-cad-automation/scripts/test_phase_b_pipeline.py
```

Both should report all suites passed.

### Common Pitfalls

#### Mixed-Scale Cloud Annotations — PIP Is a Guide, Not Ground Truth

A single PDF can contain cloud annotations that appear to map to different regions under different coordinate transforms. The correct mapping depends on the DWG's internal coordinate convention.

**PIP can be misleading for thin/narrow cloud annotations.** Review clouds marked as strikethrough-style bands (C1 and C3 in Pair 1 were ~0.4 units tall) can show 0 entities via strict point-in-polygon while still correctly marking the region. The actual deletion targets are identified more precisely by the **strikethrough Line annotations** inside each cloud group.

**Diagnosis:** Test all 4 candidate transforms, but use PIP counts as a guide only. When PIP shows 0 for some clouds under ALL mappings, check annotation structure — thin Line (strikethrough) annotations inside the cloud group point to exact entity rows. Use the union of cloud polygon (with buffer) + strikethrough line proximity for entity matching. **User visual confirmation of overlays always overrides PIP counts.**

**Recommended tool:** Generate overlay screenshots (one per mapping) showing entity positions as colored dots and cloud polygons as dashed outlines labeled with entity counts. Use dark background, figsize 8×5, DPI 100, target <30 KB per image. Send each in a separate Discord message.

---

### Quick Diagnosis: Blank Canvas in QCAD/AutoCAD

When a DWG/DXF opens without error but shows only grid/axes:

| Check | Method | Result | Meaning |
|-------|--------|--------|---------|
| **Layer flags** | `ezdxf`: `layer.dxf.flags` | `0` = thawed, `1` = frozen | Frozen = use `convert_dxf2dwg_thaw.js` |
| **Layer colors** | `ezdxf`: `layer.dxf.color` | positive = ON, **negative = OFF** | OFF = use `fix_layer_visibility.py` |
| **Both** | Both checks | `flags=1` AND `color<0` | Both broken — fix colors first, then thaw |
| **DWG writer** | TrueView Recover dialog | errors > 0 | LibreDWG `dxf2dwg` used — re-export with QCAD Pro ODA |

```python
import ezdxf
doc = ezdxf.readfile('suspect.dxf')
for layer in doc.layers:
    print(f"{layer.dxf.name:15} flags={layer.dxf.flags} color={layer.dxf.color}")
    # color < 0  →  layer is OFF (Root Cause B)
    # flags == 1 →  layer is frozen (Root Cause A)
```

---

### Layer Visibility Root Causes (2026-05-10 Update)

| Root Cause | Symptom (QCAD diagnostic) | When It Happens | Fix |
|------------|--------------------------|-----------------|-----|
| **A** LAYER `flags=1` (frozen) | `isFrozen()=true` | QCAD headless export / LibreDWG roundtrip | ECMAScript `setFrozen(false)` |
| **B** Negative `color` (layer OFF) | `color < 0`, `isOff()=true` | DXF source has negative `62` values | `fix_layer_visibility.py` |
| **C** DWG internal state OFF | `color > 0`, `isOff()=true` | ODA writer bakes OFF from import | `setOff(false)` in ECMAScript |
| **D** QCAD force_visible script silently fails | `isOff()=false` after script, but DWG opens hidden anyway | DXF had negative colors before QCAD import | **Avoid DXF round-trip**. Edit original DWG directly. |

**Root Cause D** (2026-05-10): `qcad_dxf2dwg_force_visible.js` fixes the in-memory `RLayer` state, but the ODA export writer appears to cache the original import-time layer state for some files. Pair 2 works fine; Pair 1 still produces a hidden DWG. When this happens, **the correct solution is Option C: bypass DXF entirely** and edit the original DWG directly. See `references/direct-dwg-deletion-pipeline.md`.

---

### Full Pitfall List — `router.route(text)` returns a dataclass with `.tier` (a `Tier` enum), not a raw string. Access via `result.tier == Tier.EZDXF`.

2. **RouteResult field is `reasoning`, not `reason`** — The skill previously claimed `.reason`; the actual attribute is `.reasoning`.

3. **VLMClient ctor takes `model=`, not `model_name=`** — `VLMClient(model="qwen2.5vl:latest")` is correct; `model_name=` raises `TypeError`.

4. **InstructionParser class name** — Import `InstructionParser` from `vlm_instruction_parser`, not `VLMInstructionParser`.

5. **AuditLogger takes `db_path=` and `jsonl_path=`** — Not a single `log_file=` parameter. Both paths are required for full operation.

6. **ReviewQueue.enqueue parameter names** — Takes `tier` (int, 1–4), `parsed_json` (dict), and `confidence_report` (dict). It does NOT take `audit_id`.

7. **Mock VLM client must implement `.chat()`, not `.call()`** — `InstructionParser.parse()` calls `self.client.chat(messages)`. A `.call()` method will never be invoked.

10. **VLM models need warmup** — First call to Ollama loads the model into VRAM (~30–60s).`VLMClient._extract_json()` handles ````json` and raw `}` delimiters, but always check `result.parsed_json is not None`.

14. **VLM models return *string* confidence values, not floats** — qwen2.5vl may return `"confidence": "low"` or `"medium"` or `"high"` instead of numeric. This crashes `float()` conversion. A `_parse_confidence` helper mapping `"high"→0.9`, `"medium"→0.6`, `"low"→0.3` is required. `InstructionParser` was patched 2026-05-07 to handle this.

15. **LibreDWG-generated DXFs may have corrupted material tables** — ezdxf's `doc.saveas()` can fail with `AttributeError: 'str' object has no attribute 'dxf'` on LibreDWG-converted DXFs (material table corruption). Workaround: use direct ASCII string replacement (`sed` or `str.replace` on the file) for simple text edits, then round-trip through `dxf2dwg`/`dwg2dxf` for format fixes.

16. **LibreCAD dxf2pdf produces very low-res output** — The `librecad dxf2pdf` command generates small PDFs that don't scale well for visual diff. For high-resolution review renders, use ezdxf's `matplotlib` backend or `headless LibreCAD export` at high DPI, not the built-in dxf2pdf.

17. **Gateway shutdown mid-task = context compaction, NOT a crash** — Hermes context windows are limited (128K–256K tokens). Long DXF parsing loops, large JSON dumps, or repeated tool-call transcripts fill the buffer, triggering automatic compaction + shutdown. The system will print "⚠️ Gateway shutting down — Your current task will be interrupted." Files on disk survive. The next agent receives a handoff summary and resumes from the "Active Task" section. Always commit work to disk before responding. Write a `SESSION_STATE.md` checkpoint file at the workspace root so future agents know where to resume. **Never panic — this is normal.**

23. **LibreDWG `dwg2dxf` DXFs are structurally different from hand-built DXFs** — They contain `OBJECTS` sections with layer dictionaries, material tables, and handle references that pure ezdxf output does not. Operations that work on ezdxf-generated DXFs (like `.delete_entity()` then `.saveas()`) silently corrupt these files when you add or remove handles without updating `OBJECTS`.

24. **Never add new entities to a LibreDWG DXF** — New handles (even valid hex like `FF01`) are not registered in the `OBJECTS` section's handle allocation table. `dxf2dwg` aborts with `Object handle not found` warnings. For "add label" operations, use LibreCAD/QCAD as a separate post-processing step on the DWG, not on the raw DXF.

25. **Empty text (`''`) breaks AutoCAD TrueView; use single space (`' '`) instead** — When clearing TEXT entity text via group-code-1 replacement, `value='\r\n'` (empty) passes LibreDWG `dxf2dwg` but fails AutoCAD/TrueView validation with "Invalid group code". Use `value=' \r\n'` (single space) — invisible in the drawing, valid for all parsers. Verified on TrueView 2020 with DXF R2000 output from LibreDWG.

37. **QCAD Pro headless ECMAScript requires `-platform offscreen` AND must call `qcad-bin` directly** — QCAD Pro 3.32.x on Ubuntu needs `qcad-bin -platform offscreen -no-gui -autostart script.js` to run without an X11 display. The `-no-gui` flag alone is NOT sufficient on Qt6 builds. **Crucially**, the `qcad` wrapper script hardcodes `-platform xcb` at the end of its launcher line, overriding any `-platform offscreen` you pass. Always call `qcad-bin` directly with `LD_LIBRARY_PATH="$QCADDIR:$QCADDIR/plugins"`. The global `args[]` array (not `application.arguments`) holds command-line arguments. Verified on QCAD Pro 3.32.7 Qt6. See `references/qcad-pro-ecmascript-automation.md`.

38. **LibreCAD ≠ QCAD Pro for automation** — LibreCAD (free Ubuntu package) does NOT support ECMAScript, `-no-gui`, or `-autostart`. Only QCAD Pro (~$42) has the automation interface. The two are often confused because LibreCAD's Save-As dialog also shows "OpenDesign" formats, but that uses the same ODA File Converter backend, not ECMAScript.

39. **ODA/QCAD re-save rewrites the DWG object model from scratch** — When you open a LibreDWG-produced DWG in LibreCAD and use File → Save As → DWG R32 [2018] (OpenDesign), the resulting file is ~3× smaller (e.g., 67 KB vs 213 KB). This happens because ODA discards corrupted handle streams, unstable class objects, and redundant references, producing a clean DWG that opens in AutoCAD TrueView without Recover. File size reduction is a positive signal, not data loss.

40. **LibreDWG `dxf2dwg` cannot produce AutoCAD-compatible DWGs for complex files** — Even a zero-edit round-trip (`dwg2dxf` → `dxf2dwg`) can produce a DWG that AutoCAD TrueView treats as damaged, with identical error/object counts on both edited and unmodified files. This is a LibreDWG **writer** limitation, not an edit bug. Signs: `dxf2dwg` exit=1 with warnings but writes DWG; `dwg2dxf` produces DXFs with "Invalid boundary_handles size 1" HATCH warnings and "Object handle not found" warnings (~50+); TrueView Recover shows identical error/object counts on edited and unmodified round-trip DWGs; file size stays roughly the same (no object-model rewrite). **Fix:** use LibreDWG for DXF extraction and editing only; deliver the DXF to an AutoCAD workstation for final Save As .dwg, or re-save through LibreCAD/QCAD GUI → DWG R32 [2018] (OpenDesign). For forensic detail see `references/libredwg-vs-oda-forensic-comparison.md`. For headless DWG generation, see `references/qcad-pro-ecmascript-automation.md`.

41. **Handle replacement must use strict group-code-5 matching** — A naive `raw_bytes.find(handle.encode() + b'\r\n')` will match handle substrings inside coordinate values (e.g., `3240` inside `13.83878324078082`), causing the script to replace the wrong entity's text. **Fix:** require the exact pattern `b'\r\n  5\r\n' + handle + b'\r\n'`. For the two-stage bug and verification script, see `references/dxf-handle-replacement-pitfalls.md`.

42. **Extra CRLF injection cascades to "Failed to decode DXF file"** — If the replacement text includes its own `\r\n` terminators, the first corrupted entity shifts all subsequent byte offsets. The second handle replacement now finds the wrong group-code-1, corrupting yet another entity. The cascade continues until `dxf2dwg` aborts with "Failed to decode DXF file" and writes **no DWG at all** (exit=1). **Fix:** replace with `b'.'` only, letting the original terminator remain. See `references/dxf-handle-replacement-pitfalls.md` § "Extra CRLF Injection Bug".

43. **PDF bbox matching produces false positives on non-TEXT entities** — CIRCLE and ELLIPSE entities with no text field may be selected by annotation bbox overlap. They naturally skip text replacement (no group-code-1), but counting them as "failures" in verification is misleading. **Fix:** filter by entity type before counting results, or verify post-clear that skipped entities are the expected non-TEXT types. See `references/dxf-handle-replacement-pitfalls.md` § "False Positive Filter".

44. **TrueView "empty" display is a zoom issue, not file corruption** — If TrueView opens the DWG without error but shows only grid/axes, the file is structurally valid. Content exists but is off-screen because TrueView's initial view is not at drawing extents. **Fix:** double-click mouse wheel (Zoom Extents) or click the **"Model"** tab (not "Layout1"). For full diagnosis see `references/dxf-handle-replacement-pitfalls.md` § "TrueView 'Empty' Display".

45. **Layer Freeze Bug — QCAD/LibreDWG roundtrip corrupts LAYER table flags** — QCAD headless export and LibreDWG `dwg2dxf` roundtrips silently change all `LAYER` table `flags` from `0` (unfrozen) to `1` (frozen). TrueView and QCAD then hide all content. The DXF value is right-aligned width-5 (`"     1"`), so naive `replace(b' 70\r\n1\r\n', ...)` misses it. **Fix:** post-process the DXF after text clearing but before QCAD export: find `TABLE\r\n  2\r\nLAYER\r\n` → `ENDTAB` section, then replace `b'\r\n 70\r\n     1\r\n'` with `b'\r\n 70\r\n     0\r\n'`. Verify with `ezdxf` that `layer.dxf.flags == 0` for all layers. For code and context see `references/dxf-handle-replacement-pitfalls.md` § "Layer Freeze Bug". The pipeline template (`templates/pdf_dxf_clear_pipeline.py`) includes `fix_layer_flags()` for this.

46. **QCAD ECMAScript can thaw layers before DWG export** — Instead of post-processing the DXF, use `RModifyObjectsOperation()` inside the ECMAScript to modify layer state after `importFile()` and before `exportFile()`. Loop `doc.queryAllLayers()`, check `layer.isFrozen()`, call `layer.setFrozen(false)`, then `op.addObject(layer, false)` and `di.applyOperation(op)`. This produces a DWG with all layers unfrozen that opens visible in both TrueView and QCAD. Verified on QCAD Pro 3.32.7 Qt6. See `references/qcad-pro-ecmascript-automation.md` § "Layer Manipulation" and the `convert_dxf2dwg_thaw.js` template in `templates/qcad_ecmascript/`.

48. **QCAD Pro's ODA engine produces clean DWGs; LibreDWG `dxf2dwg` does not** — For the same valid DXF input, LibreDWG `dxf2dwg` produces a DWG that AutoCAD TrueView treats as damaged (~90 errors, ~50 objects erased, exact counts vary by file). After recovery the drawing is intact. QCAD Pro 3.32.7 uses the ODA engine for DWG export and produces a DWG that opens in TrueView without any Recover dialog. Both have identical geometry and entity counts; the difference is only binary format conformance. **Recommended pipeline:** (1) fix DXF with `fix_layer_visibility.py` if needed, (2) convert to DWG with QCAD Pro headless ECMAScript (`templates/qcad_ecmascript/qcad_dxf2dwg.js`), (3) validate by opening in TrueView directly. Never use LibreDWG `dxf2dwg` for production DWG generation. See `references/post-conversion-dwg-validation.md` § "LibreDWG `dxf2dwg` Produces AutoCAD-Incompatible DWGs".

49. **Layer OFF (negative color) is a separate bug from layer frozen, and affects multiple drawing pairs** — DXF group code `62` in the LAYER table controls both color and ON/OFF state: positive = ON, negative = OFF. A DXF where every layer has `62 = -7`, `-1`, `-2`, etc. will open completely blank even though `flags = 0` (not frozen). This was first found in Pair 1 (13 layers) and then confirmed in Pair 2 (15 layers: `0`, `Defpoints`, `E-POWR`, `E-SYMB`, `E-TEXT`, `EQUIP`, `UTILITY`, `CONTIN`, `MTO-BAL`, `MEDIUM`, `LOGO1`, `LOGO8`, `LOGO198`, `LOGO168`, `TEXT`). The ECMAScript thaw script (pitfall 46) only calls `isFrozen()` / `setFrozen(false)` — it will report "All layers already thawed" and do nothing. **Diagnosis:** check LAYER table `62` values with `ezdxf` — if negative, this is a color/OFF bug, not a freeze bug. **Fix:** post-process the DXF to strip negative signs from `62` values using `scripts/fix_layer_visibility.py`, then convert to DWG. The actual color index stays the same (e.g., `-7` → `7` = white), so visual appearance is unchanged once visible. See `references/layer-freeze-bug.md` § "Root Cause B — Negative Color Indices (Layer OFF)".

50. **LibreDWG `dwg2dxf` roundtrip corrupts LAYER flags — do NOT trust it for layer validation** — After fixing layer flags in the source DXF, running `dwg2dxf` on the QCAD-exported DWG for validation will report `flags=1` again because LibreDWG's DXF writer also rewrites the LAYER table incorrectly. **Fix:** validate layer states on the **source DXF** (before conversion), not on the roundtrip DXF. Entity counts and geometry remain valid for roundtrip checking; layer states do not. See `references/post-conversion-dwg-validation.md` § "Known Limitations".

51. **Cloud polygon bbox envelopes select far more entities than the cloud actually covers** — PDF `Polygon` annotations (cloud markers, bubbles) have a rectangular `bbox` that tightly encloses the polygon's control points. When projected to DXF coordinates, this bbox captures everything inside the *envelope* — which is typically 3×–10× more entities than the actual cloud boundary. For Pair 1 with `margin=2.0`, four cloud bboxes enclosed **76 entities total** (3.2× more than with `margin=0.2`). The old pipeline cleared **63 of 84 TEXT entities** — catastrophic over-deletion. The fixed pipeline with `margin=0.2` + entity-type filter + confidence scoring caught only **8 correctly targeted wire labels**. **Fix:** (1) Reduce `margin` from `2.0` to `0.2` DXF units (area reduction 3.8×–10.4× per cloud), (2) filter to `('TEXT', 'MTEXT')` only, (3) score each candidate by geometric proximity + text-overlap with the annotation, (4) apply `min_confidence=0.30`, (5) cap at top-3 per annotation. See `references/annotation-text-polygon-association.md` § "Production Caution: Fixed Pipeline" for exact algorithm and results.

52. **Use polygon vertices, NOT bounding rectangles, for cloud annotations** — PDF Polygon annotations store per-vertex coordinates in `annot.vertices`. CAD PDF exports use `DXF = PDF / 72` (1 unit = 72 points). Transform vertices, then ray-cast point-in-polygon against TEXT entity coordinates. Deterministic, <1s, no VLM. Calibrate with LINE annotation endpoints: they should match nearest DXF entities within 0.5 DXF units. See `references/pdf-cloud-vertex-extraction.md`.

42. **Empty text (`''`) breaks AutoCAD TrueView; use single space (`' '`) instead** — When clearing TEXT entity text via group-code-1 replacement, `value='\r\n'` (empty) passes LibreDWG `dxf2dwg` but fails AutoCAD/TrueView validation with "Invalid group code". Use `value=' \r\n'` (single space) — invisible in the drawing, valid for all parsers. Verified on TrueView 2020 with DXF R2000 output from LibreDWG.

43. **Never add new entities to a LibreDWG DXF** — New handles (even valid hex like `FF01`) are not registered in the `OBJECTS` section's handle allocation table. `dxf2dwg` aborts with `Object handle not found` warnings. For "add label" operations, use LibreCAD/QCAD as a separate post-processing step on the DWG, not on the raw DXF.

37. **Verification script: `scripts/verify_dxf_handle_integrity.py`** — After any handle-based DXF edit, run this standalone script to confirm all target handles appear exactly once as group-code-5 and have the expected replacement value. Catches both the coordinate-substring bug and the OBJECTS-double-match bug.

## DXF/DWG → PDF Generation

Three paths for producing review/archival PDFs on a headless Linux system. See `references/dxf-to-pdf-generation.md` for full detail.

| Path | Tool | Headless? | Speed | Best For |
|------|------|-----------|-------|----------|
| **A** | ezdxf + matplotlib | ✅ Yes | ~2s | Quick review renders, automated outputs |
| **B** | LibreCAD `dxf2pdf` | ❌ No | Hangs | Workstations with active display only |
| **C** | LibreDWG round-trip + ezdxf | ✅ Yes | ~10s | Complex DXFs that ezdxf can't parse directly |

**Key workflow:** If ezdxf fails on a raw LibreDWG DXF (common), round-trip through `dxf2dwg` → `dwg2dxf` first. This cleans structural quirks (empty group-code-1, corrupted tables) and produces ezdxf-safe DXF.

```python
# Quick path A example
import ezdxf
from ezdxf.addons.drawing import Frontend, RenderContext, matplotlib
import matplotlib.pyplot as plt

doc = ezdxf.readfile("input.dxf")
fig = plt.figure(figsize=(20, 14))
ax = fig.add_axes([0, 0, 1, 1])
ax.set_aspect("equal"); ax.axis("off")
ctx = RenderContext(doc)
out = matplotlib.MatplotlibBackend(ax)
Frontend(ctx, out).draw_layout(doc.modelspace(), finalize=True)
fig.savefig("output.pdf", format="pdf", bbox_inches="tight", pad_inches=0.05)
```

**Reusable script:** `scripts/dxf_to_pdf.py` — standalone converter with automatic round-trip fallback.

**Naming safety rule:** Generated PDFs must never overwrite the user's source-of-truth annotated PDF. Write to `pipeline_output/review_pdfs/` with `generated_` prefix.

## Environment Notes

- **QCAD Pro license** (~$37) is already purchased and installed on Spot's homelab
- **LibreDWG** built at `/media/sdddata1/libredwg/` with Python 3.11 bindings
- **ODA File Converter** requires `xvfb-run` (Qt6 GUI, not truly headless)
- **ezdxf** is in the Hermes venv (`~/.hermes/venv/bin/python3`)
- **matplotlib** is in the Hermes venv for vector PDF rendering

## References

- `references/pair3-clone-lessons.md` — Pair 3 terminal wire cloning pipeline: handle allocation, dy/dx offsets, QCAD export limitations, verification checklist. Proven on 2026-05-15.
- `references/entity-duplication-pipeline.md` — QCAD ECMAScript entity cloning with spatial offset + text rename. Proven pattern for Pair 3 (clone wires 4/5/6 → 7/8/9). Covers API limitations (no `.clone()`, no `.setData()`, no `.add()`), layer unlocking prerequisite, and exact-string matching for text renames. **Updated 2026-05-13** with cloud coordinate mismatch diagnosis and fallback option.
- `references/cloud-pdf-coordinate-mismatch.md` — **Cloud PDF coordinate mismatch (2026-05-13).** When a cloud markup PDF's polygon vertices map to an empty or wrong region after all standard transforms, the PDF may have been drawn on a zoomed/cropped view. Full raw data, 6-variant test results, and resolution options for proceeding without the cloud.
- `references/pdf-annotation-handling.md` — Source-of-truth preservation: distinguishing user-uploaded annotated PDFs from generated review PDFs, PyMuPDF extraction, file integrity checks, annotation classification (FreeText vs. decorative), and safe naming conventions
- `references/test-data-pairs.md` — Detailed reference for the 3 production test drawing pairs (Pair 1/2/3) including DXF entity listings, executed edits, and reproduction commands
- `references/real-data-integration.md` — DWG→DXF conversion, PDF annotation extraction, module APIs, mock client interface, and production confidence scoring results from live data (2026-05-07)
- `references/dxf-to-pdf-generation.md` — DXF/DWG → PDF: 3 generation paths (ezdxf+matplotlib, LibreCAD, round-trip), naming safety, source-integrity verification
- `references/libredwg-vs-oda-forensic-comparison.md` — Forensic comparison of LibreDWG vs ODA/QCAD DWG writers: error signatures, file size analysis, control test procedure, and corrected pipeline
- `references/dxf-handle-replacement-pitfalls.md` — Handle-based DXF text replacement: coordinate-substring bug, OBJECTS-section double-match bug, extra CRLF injection bug, replacement value compatibility table, QCAD headless conversion template, TrueView empty-display diagnosis, false positive filtering, and control test for LibreDWG vs AutoCAD
- `references/direct-dwg-deletion-pipeline.md` — **Option C (2026-05-10).** Validated fallback when DXF round-trip layer visibility fails. Delete by exact handle match from original DXF, fix layer colors, export via QCAD ODA. Produces clean DWG with all layers ON, 0 `ACAD_LAYERSTATES`, 0 `DICTIONARY`, 0 `XRECORD`. All 73 targets found, 145 remain. See pitfalls 60–62 for ezdxf material-table and handle-match workarounds.

- `templates/pdf_dxf_clear_pipeline.py` — **Recommended.** Full PDF→DXF→DWG pipeline template. Takes `--pdf`, `--dxf`, `--out-dxf`, `--out-dwg`, `--libredwg`. Uses strict handle matching, single-space replacement, and produces JSON log. Copy and customize for new drawing pairs.
- `references/annotation-rect-based-deletion-v2.md` — **Hybrid entity deletion pipeline (v6, 2026-05-11).** Bbox for large clouds, strict polygon PIP for thin/narrow clouds, structural line exclusion, explicit handle additions for edge-case entities. Includes version comparison table (v1=104, v5=96, v6=93), implementation code, and Pair 1 validation data.
- `references/entity-labeling-overlay.md` — **Entity-labeled overlay screenshots.** When multiple PDF→DXF coordinate transforms are plausible, render overlay images with entity HANDLE (TYPE) labels inside each cloud bounding box. The user correlates labels back to the original drawing to confirm which mapping is correct. Includes matplotlib+ezdxf implementation, Discord size limits, and Google Drive fallback.
- `references/dwg-slow-loading-diagnosis.md` — **DWG slow-loading diagnosis.** A clean DWG (no corruption, no layer-state dicts, no dangling refs) can still take 3+ minutes to open in TrueView if the source DXF had structural differences from ODA-native format. Diagnosis script, fixes, and prevention.
- `references/layer-freeze-bug.md` — **Layer Freeze Bug.** QCAD headless export and LibreDWG roundtrip silently corrupt LAYER table flags (0→1), hiding all content in TrueView/QCAD. Symptoms, root cause, DXF post-process fix, ECMAScript thaw fix, and validation traps.
- `references/post-conversion-dwg-validation.md` — **Post-conversion verification checklist.** After any DWG converter (QCAD, LibreDWG, ODA), roundtrip through `dwg2dxf` → `ezdxf` to compare entity counts, layer names, colors, VPORT settings, and `$EXTMIN`/`$EXTMAX` against the source. Catches silent entity drops, handle reassignment, and viewport corruption.
- `references/qcad-pro-ecmascript-automation.md` — QCAD Pro headless ECMAScript: verified APIs (`args[]`, `importFile`, `exportFile`, `RModifyObjectsOperation`), `-platform offscreen` + `qcad-bin` launcher pattern, layer manipulation, error patterns, and ECMAScript templates
- `references/annotation-text-polygon-association.md` — Mapping FreeText instruction annotations to cloud/polygon markers: centroid distance algorithm, PDF-to-DXF coordinate mapping, dry-run delete reports, overlap detection, and production safety thresholds for bbox vs. actual cloud shape
- `references/over-deletion-analysis-pair1.md` — **Over-deletion post-mortem (2026-05-10).** VLM bbox/distance pipeline deleted 73 entities but only 29 were inside PDF cloud polygons. 44 over-deleted orphans listed with handles, positions, and root cause (distance matching instead of strict point-in-polygon containment).
- `references/wiring-reference-line-exclusions.md` — **Wiring / reference line exclusions (2026-05-13).** Short L-shaped POLYLINEs (n=3, total length <1.0) connecting instrument tags to ground-reference symbols must be preserved even when they fall inside cloud polygons. Incident: handle 4B6E (F174 ground lines) wrongly deleted in V10, restored in V11. Diagnostic pattern and mitigation for schematic drawings.
- `references/v9-v10-correction-analysis.md` — **V9→V10 correction analysis (2026-05-12).** Five categories of V9 failures: HATCH PolyEdgePath vertices empty, boundary PIP misses, content-based text sweep needed, bidirectional label-box matching, HATCH dot counting. Includes code patterns for HATCH edge extraction and label-box matching.
- `references/pair2-pipeline-results.md` — **Pair 2 pipeline run (2026-05-12).** Single cloud, 17 entities deleted, 100% automated match, 15 layer fixes. Includes non-deletion instruction inventory.
- `scripts/fix_layer_visibility.py` — Standalone DXF layer color fixer. Detects negative color indices (`62 = -7`) in the LAYER table and makes them positive, turning all layers ON. Use when QCAD/TrueView shows blank canvas but `flags=0` (not frozen). See `references/layer-freeze-bug.md` § "Root Cause B".
54. **QCAD-native DWGs can inherit negative layer colors from the source DXF** — When a DWG produced by QCAD Pro headless starts with all layers hidden, the root cause is NOT in the QCAD export itself but in the **source DXF's LAYER table** having negative `62` values (e.g., `-7`, `-1`). QCAD Pro ODA engine faithfully exports whatever it received — it does NOT correct negative color codes. LibreDWG `dwg2dxf` roundtrip output also exhibits this (`62 = -7` → `-7` again). **Diagnosis:** run `qcad_layer_diagnostic.js` (or `ezdxf`) on the DWG or its roundtrip DXF to check `62` values. **Fix:** run `fix_layer_visibility.py` on the **source DXF BEFORE QCAD export**, or directly on the DWG by importing into QCAD GUI and running the ECMAScript thaw+recolor script. See `references/qcad-pro-ecmascript-automation.md` § "Layer Manipulation" and `references/layer-freeze-bug.md` § "Root Cause B".

69. **A QCAD-exported DWG with all-positive layer colors can still open with hidden layers** — This is a distinct bug from negative-color OFF (pitfall 49) and frozen-layer freeze (pitfall 45). Even when the source DXF has all `62 > 0` (verified with ezdxf), QCAD Pro ODA export may produce a DWG that opens with all layers hidden. This happens because the ODA export writer appears to cache or derive layer OFF state from the original import-time state, not from the final in-memory layer state.
**Diagnosis:** Run QCAD headless `qcad_layer_diagnostic.js` on the DWG — if `isOff()` returns `true` despite `color > 0`, this is Root Cause C (DWG internal state OFF). See `references/layer-freeze-bug.md` § "Root Cause C — DWG Internal Layer State".
**Fix (pre-export):** In the QCAD ECMAScript, after `importFile()`, loop all layers and call `layer.setColor(Math.abs(color))` then `layer.setOff(false)` before `exportFile()`. This ensures the ODA writer receives visible layer state. See pitfall 46 for thaw + OFF fix combined.
**Fix (post-export):** Open DWG in QCAD GUI, click "Show All Layers" or run ECMAScript `layer.setOff(false)` then Save As.
**Prevention:** The canonical pipeline is: (1) `fix_layer_visibility.py` on DXF → (2) QCAD ECMAScript with `setColor(abs) + setOff(false)` → (3) export DWG. Step 2 is needed because step 1 alone is not always sufficient.

**2026-05-11 update:** All three known programmatic approaches have been confirmed to FAIL for Root Cause C:
1. Pre-fixing DXF 62 values to positive + force-visible QCAD script → "Fixed 0 layer states" → DWG still hidden
2. Double-pass (open hidden DWG → QCAD force setOff(false) → re-export) → "Fixed 0 layer states" → DWG still hidden
3. The ODA writer appears to cache layer visibility from an internal source that is neither the DXF 62 values nor the runtime RLayer state

**Only reliable fix**: Open in AutoCAD/TrueView (auto-recovery shows all layers) or manually "Show All Layers" in QCAD → Save. Accept this as a known ODA writer limitation. All QCAD-exported DWGs for this workflow will start with hidden layers.

70. **ezdxf `doc.saveas()` introduces structural differences that break layer visibility in QCAD ODA exports** — When you load a LibreDWG DXF in ezdxf, delete entities, and call `doc.saveas()` (even ASCII), the resulting DXF gains:
- A `Defpoints` layer with `290=0` (IsLayerOn=False)
- Different `ACAD_XDICTIONARY` object formatting (single-line vs multi-line)
- Different `DICTIONARY` object indentation

These structural changes cause QCAD ODA export to produce a DWG that opens with ALL layers hidden, **even though the layer table values (flags=0, colors positive) are identical to a working reference DWG**. The binary `LAYER` table entries and string distances are also identical — the difference is subtle and may involve ODA-specific metadata not visible in DXF.
**This was confirmed on Pair 1 (2026-05-11):** `1_CLEAN.dxf` (ezdxf deleted + ezdxf saved) vs. `1_MODIFIED_FIXED_VISIBLE.dxf` (ODA re-saved) had identical ezdxf `layer.dxf.color` and `layer.dxf.flags` but produced different DWG layer visibility. See `references/direct-dwg-deletion-pipeline.md` § "The ODA Re-Save Factor".
**Fix:** Do NOT use `doc.saveas()` for LibreDWG DXFs. Instead:
1. Perform **text-based entity deletion** on the original DXF (string operations on the raw ASCII file)
2. Fix layer colors via text replacement in the DXF ASCII
3. Export with QCAD ODA (or use the ODA-re-saved reference as a starting point)

71. **The only reliable source for layer-visible DXF is an ODA re-save (LibreCAD/QCAD GUI → Save As DXF)** — LibreDWG `dwg2dxf` produces DXFs with layer-state issues (negative colors, frozen flags). QCAD ODA Save As produces clean DXFs with correct layer states. LibreCAD → Save As → DXF R2018 produces a clean DXF that, when edited via text-based deletion and re-exported via QCAD ODA, yields a layer-visible DWG. If you only have a LibreDWG DXF, re-save it through LibreCAD GUI first to get a clean ODA DXF, then edit that.

72. **A DWG can take 3+ minutes to open in AutoCAD TrueView even with clean binary structure** — If a DWG has no corruption markers (no null runs, no 0xFF runs, no `ACAD_LAYERSTATES`, no dangling references), but still opens extremely slowly (3+ minutes) in TrueView, the cause is likely **ODA object-map rebuilding** from a DXF source that had structural differences (even subtle ones like different `ACAD_XDICTIONARY` formatting). The ODA engine spends time reconstructing handle references and validating the object graph. This is NOT file corruption — the drawing is intact once loaded.
**Confirmed 2026-05-11 on Pair 1:** `1_FINAL.dwg` (71 KB, AC1032, 0 dangling refs, 0 layer-state dicts) took ~3 minutes in TrueView but opened fine with all layers visible. `1_QCAD_NATIVE.dwg` (similar size, same format) opened instantly. The difference was the DXF source: `1_FINAL.dxf` had been through ezdxf text-based deletion on the original ASCII, while `1_QCAD_NATIVE.dwg` was saved directly from QCAD GUI.
**Prevention:** For fastest DWG loading, start from an ODA-re-saved DXF (LibreCAD/QCAD GUI Save-As) rather than a raw LibreDWG DXF, even if both produce valid geometry. See `references/dwg-slow-loading-diagnosis.md`.

73. **Entity-labeled overlay screenshots are essential for verifying coordinate mapping** — When multiple coordinate transforms are plausible, the only reliable way to confirm which one is correct is to render overlay images showing:
- All DXF entities as colored symbols by type (cyan=LINE, green=TEXT, orange=CIRCLE, red=INSERT)
- PDF cloud polygons as red outlines labeled C0, C1, C2, C3 with entity counts
- Yellow text labels with `HANDLE (TYPE)` on every entity inside each cloud

**Implementation (tested 2026-05-11):** Use matplotlib with ezdxf at `figsize=(10, 6.5), dpi=120` with dark background (`#0d1117`). Entity counts in cloud labels let the user verify at a glance without needing to read every handle. Keep image size under ~60 KB for reliable Discord delivery. See `references/entity-labeling-overlay.md` for code template.

74. **Discord drops PNG attachments unpredictably — keep under ~30 KB and send each in a separate message** — Large overlay images (~2.4–2.9 MB at 200 DPI) fail silently. Even ~55 KB PNGs (figsize 10×7, DPI 120) can be dropped — the user sees only the accompanying text, not the image. Sending multiple images in one message increases the chance ALL images are dropped.
**Confirmed working parameters (2026-05-11):**
- Use `figsize=(8, 5)`, `dpi=100` — targets ~25–30 KB per PNG
- Dark background (`fig.get_facecolor() = '#1a1a2e'`, `ax.set_facecolor('#0d1117'`)
- Send each image in a **separate message** via `MEDIA:` — do not bundle multiple images in one message
- If Discord drops an image, regenerate at smaller size and resend individually

**Anti-patterns (proven to fail):** Sending 2.9 MB files; sending 55 KB files in the same message as other images; relying on Discord to display any image >50 KB reliably.

**Alternative delivery:** If Discord still drops them, provide direct local filesystem paths (e.g., `/tmp/swap_xy.png`) or copy to Google Drive — but verify the sync client is actually running first. On Spot's homelab, `/home/hongbin/Documents/GoogleDrive/` is a local folder that does NOT auto-sync; no Google Drive sync daemon is active. Files copied there remain local-only.

77. **Page-divider lines and border lines can intersect multiple cloud annotations — always verify before deleting** — In landscape letter-size drawings (1224×792 PDF, 17×11 DXF), a single LINE entity like `4832` running from (11.69,10.61) to (11.69,2.07) at color=256 (BYLAYER) may appear in BOTH C1 and C3 cloud rectangles. This is typically a page structural element (divider, border), not a cloud target. When building the deletion list, check if a LINE entity spanning >80% of the page height/width falls inside a thin cloud strip — it's almost certainly a border, not a deletion target. Color=256 (BYLAYER) and extreme length are strong indicators. **Always exclude long structural lines from deletion.**

78. **Deleting graphical shapes has much higher visual impact than deleting text labels** — When users compare two DWG versions and say one "deleted more", they may be perceiving the removal of circles, squares, and connecting lines (POLYLINE n=2/5/100) as more impactful than removing text labels (TEXT entities), even if the text-label version actually deleted more total entities. In Pair 1, v2 had 104 deletions (including 46 text false positives) while v6 had 93 (all graphical shapes, no text false positives). Users perceived v6 as "deleting more" because the clouded areas looked empty without their graphical symbols, even though v6 actually removed 11 fewer entities. **When presenting comparison results, explicitly note the type of entities deleted (text vs. graphical) and their visual impact, not just the count.**

80. **delete_entities_text.py built-in layer fix sometimes fails — use fix_layer_visibility.py as a separate step** — The script's built-in negative 62→positive regex fix can fail because bytearray slicing may change line endings (CRLF→LF) after entity deletion. When the regex expects `\r\n 62\r\n-7\r\n` but the file now has `\n 62\n-7\n`, the pattern won't match. **Always verify** layer colors after running the script with ezdxf (`for layer in doc.layers: assert layer.dxf.color > 0`). If negative colors remain, run `fix_layer_visibility.py` as a separate post-processing step, which handles both CRLF and LF line endings correctly by reading the file as raw text and doing global replacement of `\n  62\n-NUM\n` patterns.

75. **Text-based DXF entity deletion by handle is the only reliable method for preserving layer visibility** — When `ezdxf.delete_entity()` + `doc.saveas()` corrupts layer state (Pitfall 70), the alternative is raw ASCII string deletion:
1. Parse the DXF to find the byte range of each entity (from its `  0\nTYPE\n` to the next `  0\n`)
2. Verify the entity contains the target handle (`  5\nHANDLE\n`)
3. Remove that byte range from the file
4. Write the modified file back
This preserves all original formatting, OBJECTS-section cross-references, and layer table structure. After deletion, fix layer colors with text replacement, then export via QCAD ODA.
**Confirmed 2026-05-11:** `1_FINAL.dxf` (46 entities deleted via text-based removal, 172 remain) exported via QCAD ODA to `1_FINAL.dwg` opened with ALL layers visible in TrueView — whereas the ezdxf-saveas version (`1_CLEAN.dxf`) produced a hidden-layer DWG from the same source.
**Code:** See `references/direct-dwg-deletion-pipeline.md` § "Text-Based Deletion Method".

**IMPORTANT:** The text-based entity deletion script (`scripts/delete_entities_text.py`) operates ONLY on the ENTITIES section of the DXF, using regex to find `0\nENTITYTYPE\n...5\nHANDLE` patterns. It correctly skips HEADER, TABLES, BLOCKS, and OBJECTS sections. However, naively deleting entity text by scanning the full file for handle lines WILL corrupt ATTRIB sub-entities (which don't start with `0\n` but are embedded inside INSERT entities). The proven script uses section-aware regex to avoid this. When building deletion lists from coordinate matching, always start from the ORIGINAL DXF (not a previously modified one) to preserve handle stability.

**V2/v6 correction workflow (2026-05-11):** When user identifies false positives after initial deletion:
1. Re-extract deletion targets from ORIGINAL DXF (not modified version) using corrected containment method
2. For large clouds: use bbox (annot.rect) intersection testing
3. For thin clouds: use strict polygon PIP + explicit handle additions for confirmed targets
4. Add structural line exclusions (page dividers, borders)
5. Build new handle list with user exclusion overrides
6. Re-run text-based deletion on original DXF
7. Fix layer colors via text replacement
8. Re-export via QCAD Pro ODA engine with force-visible script

Each iteration starts from the original file — never chain modifications on modified files, as handle references and entity boundaries shift.

56. **Vision tool times out on large CAD drawings with Cloud providers**

57. **There is no universal "center-y hybrid rule" for per-cloud mapping selection** — The earlier `center_y > 700 → pymupdf y-flip, <700 → raw_direct` heuristic was an artifact of incomplete testing. The correct approach is to test all 4 candidate transforms against the actual entity data and select the mapping where ALL clouds find ≥1 entity. See Pitfall #68 for the full test protocol. Per-cloud selection is only justified when NO single mapping works for all clouds (true zoom-level mismatch) — see `references/pdf-cloud-mixed-scale-mapping.md` § "Zoom-Level Mismatch".

58. **LINE annotation endpoints disambiguate exact deletion targets inside clouds** — Each cloud contains 1–3 short `Line` annotations (dashes) drawn *inside* the cloud polygon, pointing at the specific entity to delete. LINE endpoints map to DXF entities at 1:72 scale with `0.1–0.3` DXF unit precision — far tighter than polygon envelopes. The endpoint uses the **same mapping as its parent cloud**, but LINE annotations themselves can be tested against both `pymupdf` and `raw_direct` coordinates; pick the mapping that gives the closest match. **Production use:** For each LINE annotation inside a cloud, find which endpoint is in the cloud polygon, map that endpoint to DXF coordinates at the cloud's selected scale, and return the nearest TEXT/LINE/CIRCLE entity within 1.5 DXF units. See `references/pdf-cloud-mixed-scale-mapping.md` § "Fallback: LINE Annotation Disambiguation".

59. **PDF xref labels do NOT match user-expected cloud identities** — The xref number (e.g., xref=23, 27, 34, 38) is the internal PDF object ID for the annotation, not the visual position. On Pair 1, xref=27 and xref=38 were both narrow vertical rectangles in raw coordinates, but the user described C3 as "large like C2." This suggests the annotation recording order was non-spatial, or a zoom factor distorted the raw coordinate scale for certain clouds. **Fix:** Treat xref→identity as unverified until the user confirms which colored box on the annotated drawing corresponds to which number. Always show a PIL-annotated preview image with overlaid cloud bboxes (using raw portrait coordinates for intuitive orientation) before executing deletions. See `references/pdf-cloud-mixed-scale-mapping.md` § "Cloud Identity Swapping".

60. **ezdxf `doc.entitydb.get()` does not find entities in LibreDWG DXFs — use modelspace iterator instead** — Even when `int(handle, 16)` is a valid handle present in the file, `doc.entitydb.get(int_h)` returns `None` on LibreDWG-generated DXFs. The entity database is either not fully populated or uses a different handle representation. **Fix:** iterate through `doc.modelspace()` and match `entity.dxf.handle.upper()` against the target handle string. This is slower but guaranteed to work:

```python
# WRONG — returns None for valid handles
entity = doc.entitydb.get(int(handle, 16))

# RIGHT — finds entities by handle in LibreDWG DXFs
for entity in msp:
    if entity.dxf.handle.upper() == target_handle:
        msp.delete_entity(entity)
```

61. **ezdxf `doc.saveas()` crashes on LibreDWG DXFs with corrupted material tables** — LibreDWG `dwg2dxf` output often contains a material table with `'ByLayer'` stored as a string instead of an `ezdxf` material object. Calling `doc.saveas()` triggers `update_all()` → `_update_header_vars()` → `self.materials.get("ByLayer").dxf.handle`, which raises `AttributeError: 'str' object has no attribute 'dxf'`. **Fix:** Use `doc.write(fp)` on a binary file handle, or `doc.saveas(path, fmt='asc')` to bypass the material table update entirely. The ASCII format does not trigger the header variable update that crashes on corrupted material tables.

62. **A DWG with no `ACAD_LAYERSTATES` can still open with hidden layers** — Binary scans of `1.dwg`, `1_CLEAN.dwg`, and `2_FIXED_VISIBLE.dwg` all show **0 occurrences** of `ACAD_LAYERSTATES`, `DICTIONARY`, `XRECORD`, `frozen`, `FROZEN`, `off`, or `OFF`. Layer visibility is controlled purely by the LAYER table `62` values in DXF (positive = ON, negative = OFF) or equivalent ODA layer state in DWG. There are no hidden layer-state dictionaries. **Implication:** If a DWG opens with hidden layers after fixing DXF colors, the issue is NOT a cached `ACAD_LAYERSTATES` record — it is either (a) the QCAD export writer is reading the layer state from a different source than the `62` value, or (b) the source DXF had negative colors during QCAD import and the ODA writer cached that state. **Fix:** Ensure `fix_layer_visibility.py` runs on the source DXF BEFORE QCAD export, and verify with `ezdxf` that all `62` values are positive before invoking QCAD.

63. **Option C "direct DWG" is actually "original DXF intermediate" — no tool can edit DWG natively** — True direct DWG editing (DWG → edit → DWG without DXF intermediate) is **impossible** with available open-source tools:
- ezdxf: cannot read DWG at all
- QCAD headless: `importFile(dwgPath)` returns **code 3** (parse failure) for all tested DWGs
- LibreDWG `dxf2dwg`: can read DWG but **corrupts AutoCAD compatibility** on write
- ODA File Converter: GUI-only, no headless CLI

**Validated Option C pipeline:**
```
Original DWG → dwg2dxf (LibreDWG) → ezdxf delete by handle → fix layer colors → QCAD ODA export → Clean DWG
```

The "direct" aspect means: **skip the corrupted round-trip chain** (`MODIFIED` → `BACK` → `QCAD` → etc.) and start from the **original untouched DXF companion file** (`1.dxf`). This preserves handle stability and avoids material-table corruption. All 73 targets found by exact handle match, 145 entities remain, 14 layers ON. See `references/direct-dwg-deletion-pipeline.md` § "Validated Option C Pipeline (2026-05-10)".

64. **ezdxf `doc.entitydb.get()` fails on LibreDWG DXFs — iterate modelspace instead** — Even for valid handles present in the file, `doc.entitydb.get(int(handle, 16))` returns `None` on LibreDWG-generated DXFs. The entity database is not fully populated by ezdxf for these files.

```python
# WRONG — returns None
entity = doc.entitydb.get(int("325D", 16))

# RIGHT — guaranteed match
for entity in doc.modelspace():
    if entity.dxf.handle.upper() == "325D":
        doc.modelspace().delete_entity(entity)
```

65. **ezdxf `doc.saveas()` crashes on LibreDWG DXFs with corrupted material tables** — LibreDWG `dwg2dxf` output stores `'ByLayer'` as a raw string in the material table instead of an ezdxf object. `doc.saveas()` triggers `update_all()` → `self.materials.get("ByLayer").dxf.handle` which raises `AttributeError: 'str' object has no attribute 'dxf'`.

**Fixes:**
1. **Neither `doc.saveas(fmt='asc')` nor `doc.write(fp)` work** — both trigger `update_all()` → `_update_header_vars()` → material-table crash on LibreDWG DXFs. Verified May 2026: both paths fail identically.
2. **Only text-based DXF editing works** for LibreDWG DXFs: raw string operations on the ASCII file (deletion via handle-aware regex, layer fix via `fix_layer_visibility.py`). Never use ezdxf write/saveas on these files.

66. **VLM-based bbox matching causes catastrophic over-deletion** — The `1_deletion_log.json` was generated using the old VLM pipeline's bbox overlap + distance scoring, NOT actual point-in-polygon containment against PDF cloud vertices. For Pair 1:
- **73 entities deleted** (per log)
- **Only 29 inside any cloud polygon** (correct)
- **44 over-deleted** (outside all clouds)

The 44 orphans included: `Tank Level`, `Transmitter`, `SPAN`, `O-100 %`, `0-6.3 ft` (gauge cluster), `Loop`/`Powered`/`Local`/`Level`/`Display` (local panel), `#1 Blk`/`#1 Wht`/`C972` (bottom wiring), `C957`/`MTB`/`FIELD`/`101`/`102`/`104` (bottom right cluster), and many others.

**Fix:** Replace bbox/distance matching with **strict point-in-polygon containment** using the raw `/Vertices` from each PDF `PolygonCloud` annotation, scaled 1:72 to DXF coordinates. See `references/over-deletion-analysis-pair1.md` for full entity listing and per-cloud containment results.

67. **Cloud-annotated deletion requires a hybrid matching strategy: bbox for large clouds, polygon for thin clouds** — The v5 approach of using PDF annotation `rect` (bounding rectangle) for ALL clouds over-deletes when thin/narrow clouds have wide bounding rectangles. The v4 approach of PIP + strikethrough-line proximity caused 25 false positives. The v6 hybrid approach resolves both:

**Hybrid entity matching (v6, validated 2026-05-11):**
- **Large clouds** (height >1 DXF unit): Use `annot.rect`-based bbox intersection testing. These clouds have generous margins where bbox and polygon boundaries are similar.
- **Thin/narrow clouds** (height <1 DXF unit): Use strict polygon PIP with small buffer (0.03 units). Thin cloud bounding rectangles often span 4+ DXF units horizontally, catching entities far outside the actual cloud. Use the polygon shape instead.
- **Explicit additions for thin clouds**: When a thin cloud's polygon misses entities the user confirms should be deleted (e.g., thin red lines passing just outside the polygon boundary), add those handles explicitly by entity type and color (color=1 POLYLINEs through C1/C3 strips).
- **Structural line exclusion**: Always exclude page-divider or border LINES (spanning >80% of page height/width, color=256 BYLAYER) even if they intersect cloud rectangles. These are structural, not deletion targets.

**Pipeline for cloud-annotated deletion (v6, 2026-05-11):**
1. Extract raw `/Vertices` AND `rect` from each PDF `Polygon` annotation (type=6 only)
2. Determine the correct coordinate mapping by testing all 4 candidate transforms — see Pitfall #68
3. Classify each cloud as "large" (bbox height >1 DXF unit) or "thin" (bbox height <1 DXF unit)
4. For large clouds: use bbox-based entity intersection testing (`annot.rect` converted to DXF coordinates)
5. For thin clouds: use polygon PIP with 0.03-unit buffer, plus explicit handle additions for known edge-case entities
6. Apply **user exclusion list** for entities that should be preserved regardless of geometric containment
7. Exclude structural lines (page dividers, borders — identified by extreme length + color=256)
8. Delete all matched entities via text-based DXF edit (`delete_entities_text.py`)
9. Fix layer colors (positive `62` values) via text-based DXF edit
10. Export clean DWG via QCAD Pro ODA engine with force-visible script

**Pair 1 results comparison:**

| Version | Count | Method | Issues |
|---------|-------|--------|--------|
| v1 (PIP+strikethrough) | 104 | PIP expanded + line proximity tol=0.8 | 25 false positives |
| v2/v5 (bbox only) | 96 | annot.rect for all clouds | Over-catches thin clouds (C1/C3 too wide) |
| v3/v6 (hybrid) | 93 | bbox for large + polygon for thin | Label boxes wrongly deleted; HATCH dots missed |
| v4/v7 (hybrid+HATCH+labels) | 92 | hybrid + HATCH inclusion + label box exclusion | Missing +24V texts, red vertical line |
| v8 (hybrid+HATCH+labels+text) | 95 | v7 + explicit text/line additions for cloud-verified entities | C1/C3 on wrong side → white dots & red line missed |
| v9 (spatial-classified) | 112 | Classified clouds LEFT/RIGHT by polygon position, not annotation order | Wrongly deleted label boxes + texts; HATCH edge testing missed; boundary PIP missed |
| v10 (edge-tested+label-restore) | 105 | V9 − 18 wrongly deleted label boxes/texts + 11 HATCH-edge/boundary/content additions | Ground-reference L-shape on F174 wrongly deleted |
| v11 (ground-line-restore) | 104 | V10 − 1 ground-reference POLYLINE (4B6E) | Boundary-touching arrow+F194 wrongly deleted |
| v12 (boundary-touching-restore) | 102 | V11 − 2 boundary-touching entities (4067 arrow + 4152 F194) | wiring ground symbol (4B6E) still wrongly deleted; user reports it represents F174 ground connection |
| v13 (wiring-symbol-restore) | 101 | V12 − 1 wiring ground symbol (4B6E) restored | User-confirmed correct |
| Pair 2 (single-pass) | 17 | 1 cloud, 4-tier matching, 100% auto | Non-deletion instructions processed separately (pitfall #95) |
| **Pair 3 V2** | — | T4-T6 cloned to T7-T9; DXF→DWG blocked by QCAD ODA handle collision | Text-based clone abandoned; use ezdxf for any clone operation (pitfall #100) |

**v7 corrections over v6 (2026-05-11):**
- Restored 8 label-box POLYLINEs (n=5) that surround kept text entities (101, 102, 104, 105, 106, 108, F175, F176)
- Added 6 HATCH entities that render as filled circles ("dots") inside C0/C2 clouds — these appear as "yellow dots" and "white dots" in AutoCAD
- Added "Hydrogen Peroxide" text at (0.82, 8.12) that falls just outside C0 cloud bbox left edge but is visually inside the cloud

81. **HATCH entities render as filled circles ("dots") in AutoCAD — include them in cloud deletion lists** — In P&ID drawings, HATCH fill patterns with 99-edge circular paths (appear as `entity_type=HATCH` in ezdxf) render as small colored dots in AutoCAD/QCAD. When a user reports "yellow dots" or "white dots" still visible inside cloud markups, these are HATCH entities, not CIRCLE or POLYLINE entities.
**Diagnosis:** Search for `HATCH` entities in the DXF whose path edge/vertex coordinates fall inside cloud rectangles. A HATCH with 99 edges is typically a filled circle (approximated as a polygon). Test each HATCH's edge coordinates against cloud bboxes/polygons.
**CRITICAL: HATCH path structure varies — test both `path.vertices` AND `path.edges`.** Some HATCHes use `PolylinePath` (accessible via `path.vertices`) while others use `PolyEdgePath` (accessible only via `path.edges` with `.start`, `.end`, `.center` attributes on each `LineEdge`/`ArcEdge`). The ezdxf centroid calculation `sum(vertices)/len(vertices)` returns `(0,0)` for edge-based HATCHes because `path.vertices` is empty. **Fix:** For each HATCH, collect test points from ALL edge start/end/center coordinates, then test those against cloud polygons/bboxes:
```python
for e in msp.query('HATCH'):
    test_points = []
    for path in e.paths:
        if hasattr(path, 'edges'):  # PolyEdgePath
            for edge in path.edges:
                if hasattr(edge, 'start'): test_points.append(edge.start)
                if hasattr(edge, 'end'): test_points.append(edge.end)
                if hasattr(edge, 'center'): test_points.append(edge.center)
        if hasattr(path, 'vertices'):  # PolylinePath
            test_points.extend(path.vertices)
    # Test test_points against cloud polygons...
```
**Example (Pair 1, V9→V10):** HATCHes 48DD (3 circle paths in C0), 48DE (2 circle paths in C0), 48DF (3 circle paths in C2), 4B4C (1 DOTS-pattern rectangle in C0), 4D73 (3 ArcEdge circles in C2), 4B73 (SOLID triangle near C1), 4BA7 (SOLID triangle near C3) all reported centroid=(0,0) and were missed by vertex-only polygon testing. 4B4C is the "rectangle-shaped HATCH" on the drawing (DOTS pattern fill). Testing edge coordinates caught all of them.

82. **Preserve label-box POLYLINEs (n=5) that surround kept text entities** — When cloud deletions remove text labels but keep some texts (like instrument tag numbers 101, 102, etc.), the rectangle/border POLYLINEs (n=5 vertices) surrounding those kept texts must also be preserved. These "label boxes" are visually part of the text entity and deleting them leaves floating text without its border frame, which looks like broken formatting.
**Diagnosis:** For each kept TEXT entity, find the nearest n=5 POLYLINE whose centroid is within 0.15 DXF units. If the POLYLINE's centroid matches the TEXT insertion point within 0.25 units, it's a label box for that text.
**Implementation:** Build a "label box" set by matching POLYLINE n=5 handles to kept TEXT handles via proximity, then exclude those POLYLINE handles from the deletion list. In v6, 8 label boxes were incorrectly deleted; v7 restores them.

83. **Text entities whose insertion point falls just outside the cloud bbox should still be deleted if visually inside the cloud** — In P&ID drawings, text entities extend RIGHT from their insertion point. A text like "Hydrogen Peroxide" at (0.82, 8.12) has its insertion point 0.35 units left of the C0 cloud boundary (x=1.17), but the text content clearly extends into the cloud. When using bbox/polygon matching on insertion points alone, these entities are missed.
**Fix:** For TEXT entities, also check the insertion point PLUS an estimated text width (insertion.x + len(text) * height * 0.5) against cloud boundaries. Alternatively, include a manual override list for text entities identified by content ("Hydrogen Peroxide" in this case) that fall within 0.5 units of the cloud boundary.

84. **Automated cloud deletion always needs manual review — the most efficient workflow is one comprehensive pass, not iterative fixing** — Each iteration cycle (identify misses → rebuild handle list → delete → fix layers → convert → send to user → user opens DWG → reports back) takes 5+ minutes and multiple tool calls. To minimize cycles:
**Pre-flight checklist before producing the DWG:**
1. Verify ALL entity types are tested for cloud containment: TEXT, MTEXT, CIRCLE, LINE, ARC, ELLIPSE, POLYLINE, LWPOLYLINE, INSERT, **HATCH** (with edge-coordinate testing for PolyEdgePath HATCHes, not just vertex-based)
2. For TEXT entities inside cloud bounds, compute estimated bbox (insertion + text_width) and check that too — also do a **content-based sweep** for multi-word texts whose insertion points fall past cloud boundaries (e.g., "Hydrogen Peroxide Tank Level Display" at x=15)
3. Check for label-box POLYLINEs (n=5) surrounding kept texts — exclude them from deletion. **Must match bidirectionally:** find label boxes near KEPT texts (not just near deleted texts). Include F-series instrument tag boxes when the F-text is kept.
3b. Check for ground-reference POLYLINEs (n=3, L-shape) connecting kept instrument tags to ground symbols — exclude them. First vertex at box edge, total length <1.0 DXF unit. See Pitfall #92.
3c. Check for arrow POLYLINEs (n=4, color=1, small triangles <0.15 units) sitting between instrument tags and power labels near cloud boundaries — exclude them. See Pitfall #93.
3d. Run strict PIP test (radius=-0.08) on ALL deletion candidates. Any entity caught only by expanded PIP (radius ≥ 0) but not by strict PIP (radius < 0) is a boundary-touching false positive. Review these before including. See Pitfall #93.
4. Check for long structural lines (page dividers, borders) spanning >80% of page — exclude them
5. Verify thin cloud strips (height <1 DXF unit) have explicit edge-case handle additions
6. Cross-reference all user-reported false positives from previous iterations
7. Produce a comprehensive deletion list that includes entity types by visual impact: HATCH dots, circles (n=100 polylines), squares, connecting lines, red lines, text labels — all inside cloud bounds

**The "iterate until perfect" anti-pattern** (V2→V4→V5→V6→V7→V8) wastes hours. Instead, do ONE thorough analysis that includes ALL entity types from the start, then present the result with a clear visualization showing exactly what's deleted vs kept, organized by cloud region.

85. **"+24V" power supply labels and thin red vertical lines are common P&ID annotation targets that bbox/polygon matching misses** — In P&ID drawings, power supply labels like "+24V" and short vertical lines (color=1, red) connecting symbols are often inside cloud markups but have insertion points or endpoints that fall just outside cloud boundaries. These require explicit inclusion by content search ("+24V") or by entity type + color + position proximity (LINE color=1 within 0.3 units of a cloud edge).

86. **HATCH entities with circular paths render as "dots" in AutoCAD — always include them in cloud deletion matching** — P&ID drawings use HATCH fill patterns (often 99-edge circular paths) to create small filled circles ("dots") that represent instruments or connection points. In ezdxf, these appear as `HATCH` entities with `path.edges` containing circular arc edges. Their centroid is computed from path vertices, not a simple insertion point. Without explicit HATCH matching, these "dots" remain visible inside cloud markups and look like errors to the user.

87. **Cloud identity depends on Polygon annotation xref, NOT annotation sequence or LINE proximity — always verify spatial position** — When there are 4 cloud annotations (2 large + 2 thin strips), the thin strips may be on the OPPOSITE side of the drawing from the large clouds. Do NOT assume C1/C3 are near C0/C2 based on annotation ordering. In Pair 1, C0 and C2 are on the LEFT (x=1–5) while C1 and C3 are on the RIGHT (x=9–13.6). The LINE (strikethrough) annotations inside C1/C3 have x coordinates in the RIGHT side of the DXF. Previous code incorrectly grouped C1/C3 with C0/C2 on the left side, causing: (a) thin strip entities on the RIGHT were never targeted for deletion, (b) C1/C3 overlapped C0/C2 in overlay visualizations, making verification impossible, (c) entities inside C0/C2 that should have been caught (like white dots at x=2.05) were misassigned to C1/C3 and then excluded by the label-box filter. **Fix:** After extracting polygon vertices and mapping to DXF coordinates, classify clouds by spatial position (LEFT x<7 vs RIGHT x>7, TOP y>7 vs BOTTOM y<7) before building deletion lists.

88. **Label-box proximity matching must be bidirectional — match POLYLINEs to kept TEXTs AND match kept TEXTs to POLYLINEs** — When restoring wrongly-deleted label boxes, you need to find the nearest n=5 POLYLINE for EACH kept TEXT (not just the other way around). In V9, label boxes for F172, F174, F175, F176 were deleted because the proximity check only looked at which POLYLINEs were near deleted texts, not which POLYLINEs were near KEPT texts. **Fix:** Build the label-box preserve set by: (1) for each kept TEXT, find nearest POLYLINE n=5 within 0.25 DXF units of the TEXT centroid, (2) add those POLYLINE handles to the exclusion list, (3) also explicitly check texts at x≈5.2 (the C0/C2 right boundary) — these are label texts whose surrounding boxes might straddle the cloud boundary. Always include F-series (instrument tag) label boxes in the keep list when the F-text is kept.

89. **POLYLINE entities on cloud polygon boundaries need relaxed containment testing** — `matplotlib.path.Path.contains_point()` returns False for points exactly ON the polygon boundary. A POLYLINE like 4BB8 (strikethrough line between F172–B239) that starts/ends at exactly the cloud polygon's x-coordinate will not be caught by strict PIP. **Fix:** Use `contains_point(point, radius=-0.01)` for a slight inward tolerance, or add an explicit 0.02-unit buffer around cloud polygons when testing LINE/POLYLINE endpoints. For confirmed edge-case entities, add handles explicitly to the deletion list based on entity type + color + position (e.g., color=1 POLYLINEs running horizontally through the C1 strip).

90. **HATCH "dots" count multiplies by the number of boundary paths** — When a user reports "11 white dots", that's because a single HATCH entity can contain multiple boundary paths, each rendering as a separate visible dot. HATCH 48DD has 3 paths → 3 dots, 48DE has 2 paths → 2 dots, 48DF has 3 paths → 3 dots, 4D73 has 3 ArcEdge paths → 3 dots. Total: 3+2+3+3 = 11 dots. These are 4 HATCH entities but render as 11 visible dots. **When counting HATCH deletions, explain the path→dot relationship so the user can verify the count matches their observation.**

91. **Multi-word text spanning past cloud boundaries must be included by content search** — TEXT entities like "Hydrogen Peroxide Tank Level Display" are split into multiple TEXT entities (one per line: "Hydrogen Peroxide", "Tank Level", "Display") that may have insertion points at x≈15, past the rightmost cloud boundary. These cannot be caught by PIP or bbox alone. **Fix:** After geometric matching, do a secondary content-based sweep: search all TEXT entities for substrings of known cloud-annotated items (e.g., any text containing "Hydrogen", "Peroxide", "Tank Level", "Display" on the correct side of the drawing), and add them to the deletion list.

92. **POLYLINE L-shapes connecting instrument tags to ground symbols must be preserved** — In P&ID drawings, instrument tags (e.g., F174) may have short L-shaped POLYLINE connections to nearby ground-reference symbols. These POLYLINE n=3 entities (one horizontal segment + one vertical segment) extend from the instrument tag box edge to a ground chevron symbol. They fall inside cloud polygons during deletion matching and get wrongly deleted. **Diagnosis:** For each kept instrument tag (F-series), check if a POLYLINE n=3 has its first vertex at approximately the tag box's right edge x-coordinate. The ground-symbol connection lines are visually distinct from strikethrough marks — they extend from the tag box outward to a ground symbol, not across the drawing. **Example:** F174 at (8.60, 8.28) with box 36F3 (x=[8.37,9.17]) had ground-reference POLYLINE 4B6E at (9.17,8.35)→(9.39,8.35)→(9.39,8.20) — the first vertex matches the box right edge, the last vertex leads to the ground symbol below. **Fix:** For each kept instrument tag whose box is partially inside or near a cloud boundary, explicitly check for and preserve any short connecting POLYLINE (n=3, total length <1.0 DXF unit) that starts at the box edge and does not traverse across the cloud. Add to the exclusion list.

93. **Entities on or touching cloud polygon boundaries should NOT be deleted — use strict inside testing with negative margin** — When cloud annotations are drawn as rough visual markers, objects that merely touch or sit on the cloud boundary were not intended for deletion. Using `contains_point(pt, radius=+0.08)` catches boundary-touching entities as false positives. **Example:** F194 label at (9.458, 4.512) sits exactly on C3 cloud's max-y boundary (y_max=4.512) — not inside the cloud, but caught by expanded-margin PIP. Similarly, arrow handle 4067 at y=[4.63,4.69] is entirely outside C3 (y_max=4.512) but was caught during earlier boundary-expanded matching. **Rule:** entities whose containment depends solely on expanded-margin PIP (radius > 0) should be reviewed. Use `contains_point(pt, radius=-0.08)` (inward contraction) for strict inside testing. Entities that pass strict-PIP with `radius=-0.08` are genuinely inside; entities that only pass with `radius=+0.08` or `radius=0` but fail with `radius=-0.08` are boundary-touching and likely false positives. **Fix:** After geometric matching, filter the deletion list to remove entities that are only caught by expanded PIP (radius ≥ 0) but not by strict PIP (radius < 0). Present these boundary-touching candidates to the user for confirmation before including them.

94. **DWG→DXF conversion binary is at `/media/sdddata1/libredwg/bin/dwg2dxf`** — NOT under `src/`. Expect warnings (unstable class objects, handle-not-found, skip HATCH common handles) — these are normal for AutoCAD-sourced DWGs and don't affect entity geometry. The resulting DXF is usable for text-based editing and QCAD ODA re-export. **Pair 2 validated this:** `2.dwg` → `2.dxf` (~550KB) with warnings but correct entity counts.

95. **The pipeline handles cloud DELETION only — separate non-deletion instructions from the pipeline** — PDF markups often contain FreeText annotations for additions ("add BLK"), renames ("Change to TB-21"), and geometry changes ("make RELAY 15 box smaller") alongside cloud-based deletions. The `cloud_deletion_pipeline.py` automates the deletion step. Non-deletion instructions are separate follow-on work. See `references/modular-script-architecture.md` for the user's preferred modular approach: separate scripts per annotation type, chained via intermediate files, never mixing operations in a single script.

96. **Coordinate replacement MUST use anchored DXF group-code patterns — never naive substring match** — Numeric coordinate values in DXF can be substrings of other coordinates. In Pair 2, naive replacement of `3.53125` corrupted a different LWPOLYLINE with vertex `13.53125`. **Fix:** use full DXF patterns: `b'\r\n GC\r\nVALUE\r\n'` (e.g., `b'\r\n 10\r\n3.53125\r\n'` for group-code-10 coordinates). Replace ONLY within the targeted entity's byte block (found by handle). Count occurrences before/after and assert the correct number changed.

97. **Full pipeline causes OOM SIGKILL — split Phases 1-4 and 5-7 into separate process runs** — Running all 8 phases in a single Python invocation loads ezdxf, matplotlib, PyMuPDF, AND spawns QCAD sequentially. On memory-constrained systems, the OS OOM-killer terminates with exit code -9. **Fix:** Run Phases 1-4 (extraction → matching → handle list) as a single `execute_code` call, save handles to disk. Run Phases 5-7 (deletion → layer fix → QCAD export) as separate `terminal` calls. **Pair 1 and Pair 2 validated:** Phase 1-4 produced handle JSONs, then `delete_entities_text.py` + `fix_layer_visibility.py` + QCAD export all succeeded as separate steps.

99. **Confirm axis/direction BEFORE modifying geometry — never assume which edge to shrink** — When a user asks to "make X smaller" or "resize the box", the axis (x vs y, width vs height) and direction (top vs bottom, left vs right) are ambiguous. In Pair 2, "make RELAY 15 box smaller" was first interpreted as width reduction (right edge 3.531→2.531), but user corrected: height reduction from bottom (ymin 3.406→4.406), because deleted entities occupied the lower portion. **Always ask:** "Which dimension — width or height? From which side?" before editing coordinates. Never guess.

100. **Raw byte insertion into a LibreDWG DXF ENTITIES section ALWAYS corrupts — NEVER add bytes** — Inserting entity text blocks (even at ENDSEC boundary, even with proper CRLF) produces invalid DXF that neither ezdxf nor QCAD can parse. Corruption manifests as `Invalid group code "\n"`, `Invalid tag (code=290, value="     0  0")`, or concatenated entity types like `TEXT330`. This fails identically across all insertion points, all entity types, and all DXF version formats. **Fix:** Text-based DELETION on raw DXF bytes works (pitfall #75). All ADDITIONS (BLK, new labels) MUST go through QCAD ECMAScript `RAddObjectsOperation` + `di.applyOperation()`.

101. **QCAD ECMAScript data objects do NOT have `.clone()` or `.setData()` methods** — `RTextData`, `RLineData`, and other QCAD data classes do NOT expose `.clone()`. Entity objects like `RLineEntity` do NOT expose `.setData()`. Attempting either raises `TypeError: Property 'clone' of object RTextData [JS] is not a function` or `TypeError: Property 'setData' of object RLineEntity [JS] is not a function`. **Fix:** To clone an entity with modifications, create a **new data object** from scratch, copy fields manually via getter/setter methods, then create a **new entity** from that data:
```javascript
// WRONG
var newData = originalData.clone();  // TypeError
var newEntity = originalEntity.clone();
newEntity.setData(newData);          // TypeError

// RIGHT — manually reconstruct data, then create new entity
var newData = new RLineData(
    new RVector(origData.getStartPoint().getX(), origData.getStartPoint().getY() + offset),
    new RVector(origData.getEndPoint().getX(),   origData.getEndPoint().getY() + offset)
);
var newEntity = new RLineEntity(doc, newData);
newEntity.setLayerName(originalEntity.getLayerName());
newEntity.setColor(originalEntity.getColor());
newEntity.setLinetypeId(originalEntity.getLinetypeId());
newEntity.setLineweight(originalEntity.getLineweight());
var ao = new RAddObjectsOperation();
ao.addObject(newEntity);
di.applyOperation(ao);
```
For `RTextData`, the proven field set is: `setPosition()`, `setAlignmentPoint()`, `setText()`, `setTextHeight()`, `setFontName()`, `setVAlign()`, `setHAlign()`, `setDrawingDirection()`, `setLineSpacingStyle()`, `setLineSpacingFactor()`. Do NOT call `.clone()`, `.setWidth()`, `.setBold()`, `.setItalic()`, or `.setAngle()` — these methods may not exist. See `references/entity-duplication-pipeline.md` for full working script.

102. **`RVector` does NOT have `.add()` — construct a new vector instead** — `new RVector(x, y).add(dx, dy)` raises `TypeError: Property 'add' of object RVector [JS] is not a function`. **Fix:** always construct a new vector: `new RVector(origX + dx, origY + dy)`.

103. **Layers must be unlocked BEFORE `RAddObjectsOperation` adds objects — 'entity not editable (locked or hidden layer)'** — If any layer is `locked`, `off`, or `frozen`, QCAD's `RTransaction::addObject` will silently skip the entity with warning `entity not editable (locked or hidden layer)`. The transaction reports SUCCESS but the entity is NOT added. **Fix:** Before any entity addition, loop all layers and unlock/unhide/thaw them:
```javascript
var layerIds = doc.queryAllLayers();
var layerOp = new RModifyObjectsOperation();
for (var k = 0; k < layerIds.length; k++) {
    var layer = doc.queryLayer(layerIds[k]);
    if (!layer) continue;
    if (layer.isOff())    { layer.setOff(false);    layerOp.addObject(layer, false); }
    if (layer.isFrozen()) { layer.setFrozen(false); layerOp.addObject(layer, false); }
    if (layer.isLocked()) { layer.setLocked(false); layerOp.addObject(layer, false); }
}
di.applyOperation(layerOp);
```
**Must run this BEFORE `RAddObjectsOperation`, not after.** Layer unlocking is a prerequisite for entity addition, not a post-processing step. When creating NEW entities on locked layers, always unlock first.

107. **The `qcad` global object is NOT available in QCAD ECMAScript — use `QCoreApplication` instead** — QCAD's ECMAScript runtime does NOT expose a `qcad` global object. Referencing `qcad.quit(0)` raises `ReferenceError: qcad is not defined`. The script terminates without exporting the DWG. **Fix:** Use `QCoreApplication.quit(0)` (or `QCoreApplication.exit(0)`) for programmatic exit. Better yet, let the script end naturally — QCAD headless terminates automatically when `main()` returns. **Example of wrong vs right:**
```javascript
// WRONG — ReferenceError, DWG not exported
qcad.quit(0);

// RIGHT — clean exit
QCoreApplication.quit(0);
// Or simply let main() return normally
```
**Verified 2026-05-13:** `qcad_convert_v10_simple.js` failed silently because it referenced `qcad` object; switching to `QCoreApplication.quit(0)` in `qcad_convert_v9_simple.js` fixed the export.

101. **QCAD Pro ODA exports RTextEntity as MTEXT — roundtrip drops it** — QCAD Pro ODA engine converts `RTextEntity` to `MTEXT` in the output DWG. LibreDWG `dwg2dxf` roundtrip silently drops MTEXT entities (BLK will not appear in roundtrip DXF verification). **Proven addition pattern** (V8/V9, confirmed working on Pair 2):
```
var td = new RTextData();
td.setPosition(new RVector(x, y));
td.setAlignmentPoint(new RVector(x, y));
td.setTextHeight(0.1);           // match existing label heights
td.setText("BLK");
td.setFontName("Standard");
td.setLayerName("E-SYMB");
td.setVAlign(RS.VAlignBase);
td.setHAlign(RS.HAlignLeft);
var entity = new RTextEntity(doc, td);
var ao = new RAddObjectsOperation();
ao.addObject(entity);
di.applyOperation(ao);
```
**Verification:** Trust QCAD console output (prints loaded count + SUCCESS). Do NOT rely on LibreDWG roundtrip for text additions — it drops MTEXT. Confirm visually in QCAD/AutoCAD.

94. **DWG→DXF conversion uses `/media/sdddata1/libredwg/bin/dwg2dxf`, not `src/dwg2dxf`** — LibreDWG binaries are at `/media/sdddata1/libredwg/bin/dwg2dxf`. Expect warnings (unstable class objects, handle-not-found, skip HATCH common handles) — these are normal for AutoCAD-sourced DWGs and don't affect entity geometry. The resulting DXF is usable for text-based editing and QCAD ODA re-export.

95. **Non-deletion PDF instructions require separate tooling beyond cloud matching** — PDFs may contain FreeText annotations for text additions ("add BLK"), renames ("Change to TB-21"), and geometry modifications ("make RELAY 15 box smaller") in addition to cloud-based deletions. The `cloud_deletion_pipeline.py` handles deletion only; non-deletion instructions need text-based DXF editing. See `references/modular-script-architecture.md` for the user's preferred modular approach: separate scripts per annotation type, chained via intermediate files, never mixing operations in a single script.

97. **Full pipeline SIGKILLs from OOM — split Phases 1-4 and Phases 5-7 into separate process runs** — Running all 8 phases in a single `python3 cloud_deletion_pipeline.py` invocation loads ezdxf (large DXF parsing), matplotlib, PyMuPDF, AND spawns QCAD (heavy memory) sequentially. On systems with memory pressure (~125GB but heavy running processes), the OS OOM-killer terminates the process with SIGKILL (-9). **Fix:** Run Phases 1-4 (extraction → matching → filtering → handle list) as a standalone call to build the deletion handle list and save it to disk. Then run Phases 5-7 (deletion script → layer fix → QCAD export) as separate subprocess/terminal calls using the saved handle JSON. The pipeline script supports this via `--no-verify` and `--overrides` flags — run Phase 1-4 to generate the handle list, verify it, then run Phase 5-7 with the saved handles. **Pair 2 validated this pattern:** Phase 1-4 produced `/tmp/pair2/deletion_handles.json` (17 handles, 100% match), then `delete_entities_text.py` + `fix_layer_visibility.py` + QCAD export ran successfully as separate steps.

98. **Never insert raw byte blocks between DXF entity boundaries — append before ENDSEC only** — When adding entities via raw DXF text editing, inserting between `\r\n  0\r\n` boundary markers concatenates entity type names (e.g., `TEXT` + `330\r\n` → `TEXT330`), corrupting the entire file. **Safe insertion points:** (1) right before the ENDSEC marker (after all entities, before `\r\n  0\r\nENDSEC\r\n`), or (2) in a separate QCAD ECMAScript pass via `RAddObjectsOperation`. Entity cloning for addition: strip group code 5 (handle) from the cloned block — QCAD ODA reassigns handles during import.

96. **Coordinate text replacement must use anchored patterns — never naive substring match** — Numeric coordinate values in DWG/DXF can be substrings of other coordinates. In Pair 2, replacing all `3.53125` occurrences corrupted a different LWPOLYLINE with vertex x=`13.53125`. **Fix:** use full DXF group-code patterns: `b'\r\n 10\r\n3.53125\r\n'` (group code 10 followed by the value followed by CRLF), replace within the targeted entity block only. Count occurrences and verify only the expected number changed.

94. **Full pipeline SIGKILLs from OOM — split Phases 1-4 and Phases 5-7 into separate process runs** — Running all 8 phases in a single `python3 cloud_deletion_pipeline.py` invocation loads ezdxf (large DXF parsing), matplotlib, PyMuPDF, AND spawns QCAD (heavy memory) sequentially. On systems with memory pressure (~125GB but heavy running processes), the OS OOM-killer terminates the process with SIGKILL (-9). **Fix:** Run Phases 1-4 (extraction → matching → filtering → handle list) as a standalone call to build the deletion handle list and save it to disk. Then run Phases 5-7 (deletion script → layer fix → QCAD export) as separate subprocess/terminal calls using the saved handle JSON. The pipeline script supports this via `--no-verify` and `--overrides` flags — run Phase 1-4 to generate the handle list, verify it, then run Phase 5-7 with the saved handles. **Pair 2 validated this pattern:** Phase 1-4 produced `/tmp/pair2/deletion_handles.json` (17 handles, 100% match), then `delete_entities_text.py` + `fix_layer_visibility.py` + QCAD export ran successfully as separate steps.

68. **PDF→DXF coordinate mapping must be empirically verified per drawing pair — no single formula works for all rotated PDFs** — PyMuPDF `annot.vertices` coordinates are in the unrotated portrait MediaBox space. The mapping to DXF landscape depends on the DWG's internal coordinate convention (origin corner, axis direction), which varies between files.

**Test all four candidate transforms and use point-in-polygon counting against known entities:**

| Mapping | Formula | When it works |
|---------|---------|---------------|
| `raw_direct` | `(x/72, y/72)` | Simple landscape PDFs with no rotation |
| `swap_xy` | `(y/72, x/72)` | Portrait PDF with y→x, x→y swap |
| `pymupdf_yflip` | `(x/72, (page_h-y)/72)` | Portrait PDF with y-flip only |
| `pymupfi_swap` | `((page_h-y)/72, x/72)` | 270°-rotated portrait where DXF origin is at top-right |

**Correct mapping is the ONLY one where ALL cloud polygons find ≥1 entity via point-in-polygon.**

**Pair 1 verification (2026-05-11, 4 Polygon annotations + strikethrough Lines, page 1224×792):**

| Mapping | C0 | C1 | C2 | C3 | PIP total | User-confirmed? |
|---------|----|----|----|----|-----------|----------------|
| `raw_direct` | 11 | **0** | 24 | **0** | 35 | ❌ |
| `swap_xy` | 21 | **0** | 29 | **0** | 50 | ✅ |
| `pymupfi_swap` | 8 | 4 | 4 | 5 | 21 | ❌ |

**User ground-truth confirmed: `swap_xy` (`x_dxf = y_pdf/72, y_dxf = x_pdf/72`) is correct for Pair 1.** Despite C1 and C3 showing 0 entities via strict point-in-polygon (they are very thin horizontal strips in DXF space, ~0.4 units tall), the cloud positions align with the hand-drawn markup on the PDF.

**Why PIP alone is unreliable for thin annotations:** Review cloud C1 and C3 are narrow strikethrough-style markups. Entity insertion points fall just outside their tight polygon boundaries. Use the PDF annotation `rect` attribute (bounding rectangle) instead of expanded-polygon PIP — the rect provides accurate boundaries that catch thin elements. See Pitfall #67 for the corrected v2 pipeline.

**Verification protocol:**
1. Extract type=6 Polygon annotations (cloud boundaries) AND type=3 Line annotations (strikethroughs inside each cloud)
2. Test all 4 mapping transforms with point-in-polygon on entity centroids
3. **PIP counts are a GUIDE, not ground truth.** Thin clouds can show 0 entities while still correctly marking a region.
4. Generate overlay screenshots (dark bg, colored entity dots, red cloud outlines labeled with entity counts) for user visual confirmation
5. **User visual confirmation overrides automated PIP counts** when they conflict
6. For deletion target selection, use the annotation `rect` attribute converted to DXF coordinates for entity containment testing, NOT expanded-polygon PIP + line proximity union (which causes false positives)

**Share overlays via `MEDIA:/tmp/qcad_overlay_<mapping>.png`** — keep each under ~30 KB (figsize 8×5, DPI 100). Larger images get dropped by Discord silently. Send each overlay in a separate message.

**Production code:**
```python
import fitz, numpy as np
from matplotlib.path import Path as MPath

page = fitz.open(pdf_path)[0]
page_h = page.rect.height  # e.g. 1224
page_w = page.rect.width   # e.g. 792

def extract_annotations(pdf_path):
    """Extract Polygon, Line, and FreeText annotations with grouping."""
    pdf = fitz.open(pdf_path)
    clouds, lines, texts = {}, {}, {}
    ci = 0
    for annot in pdf[0].annots() or []:
        if annot.type[0] == 6 and len(annot.vertices) > 2:  # Polygon
            clouds[f"C{ci}"] = np.array(annot.vertices)
        elif annot.type[0] == 3:  # Line (strikethrough)
            lines[f"L{len(lines)}"] = np.array(annot.vertices)
        elif annot.type[0] == 2:  # FreeText
            texts[f"T{len(texts)}"] = annot.get_text()
    return clouds, lines, texts

MAPPINGS = {
    'raw_direct':    lambda v, ph: np.column_stack([v[:,0]/72, v[:,1]/72]),
    'swap_xy':       lambda v, ph: np.column_stack([v[:,1]/72, v[:,0]/72]),
    'pymupdf_yflip': lambda v, ph: np.column_stack([v[:,0]/72, (ph-v[:,1])/72]),
    'pymupfi_swap':  lambda v, ph: np.column_stack([(ph-v[:,1])/72, v[:,0]/72]),
}

# Delete targets: cloud polygon (expanded) UNION strikethrough line proximity
handles_to_delete = handles_inside_clouds(expanded=True) | handles_near_lines(tol=0.8)
```

**See `references/pdf-cloud-coordinate-mapping.md` for full derivation, annotation grouping, overlay code, and verification protocol.**

76. **Strikethrough Line annotations are useful for annotation grouping but NOT for primary entity matching — use hybrid bbox/polygon strategy instead** — PDF review markups contain three annotation types: Polygon (cloud outline), Line (strikethrough marks), and FreeText (instruction text). While Line annotations help group strikethrough marks with their parent cloud, using Line proximity matching for entity selection causes **catastrophic false positives**.

**v1 failure (Pair 1, 2026-05-11):** The union `pip_in_cloud(expanded) ∪ proximity_near_lines(tol=0.8)` selected 104 entities, but 25 were false positives (entities outside the cloud boundary that happened to be near strikethrough lines). The user identified Tb703, 101, 102, 104, 105, 106, 108, C957, #2 Blk, #2 Wht, F171, F172, F174, F175, F176, F178, B239, B240, 0v, A233, A234, 24v, F73, F194 as incorrectly deleted.

**v2/v5 failure (bbox-only):** Pure `annot.rect` for all clouds reduced false positives but over-deleted thin cloud strips. C1/C3 bounding rectangles span 4+ DXF units horizontally, catching entities outside the actual cloud.

**v6 correction — hybrid strategy:** Use `annot.rect` bbox for large clouds (height >1 unit) and strict polygon PIP for thin clouds (height <1 unit), plus explicit handle additions for edge-case entities and structural line exclusion. See Pitfall #67 and `references/annotation-rect-based-deletion-v2.md`.

**Always apply user exclusion lists:** After geometric matching, let the user review the deletion list and provide explicit keep/don't-delete overrides. User-identified false positives override any automated containment result.
- `scripts/verify_dxf_handle_integrity.py` — Post-edit verification: confirms all target handles appear exactly once as group-code-5 with expected replacement value
52. **The layer-visibility fix must run during QCAD conversion, not just on the source DXF** — `fix_layer_visibility.py` modifies DXF LAYER table color codes (negative `62` → positive `62`). While this fixes Root Cause B, QCAD Pro may still produce a DWG with hidden layers due to Root Cause C (DWG internal layer state). Running the Python fix alone is **no longer sufficient**.
**Correct sequence:** Use `qcad_dxf2dwg_force_visible.js` which applies all three fixes (thaw, recolor, setOff) during the same import→export cycle.
**Anti-pattern:** Export DXF to DWG with `qcad_dxf2dwg.js` and hope the DWG inherits visibility. It does not — always use `qcad_dxf2dwg_force_visible.js` unless you have independently verified the DWG opens visible. See `references/layer-freeze-bug.md` § "Root Cause C".

53. **A QCAD-native DWG can still open with hidden layers if the source DXF had negative color indices** — If a DWG produced by QCAD Pro headless starts with all layers hidden, the root cause is NOT in the QCAD export itself but in the source DXF's LAYER table having negative `62` values. QCAD Pro ODA engine does NOT correct these on import; it faithfully exports whatever it received. **Diagnosis:** check `ezdxf`: `layer.dxf.color < 0` on the source DXF (BEFORE QCAD export). **Fix:** run `fix_layer_visibility.py` on the DXF BEFORE QCAD export. See pitfall 52 above and `references/layer-freeze-bug.md` § "Root Cause B — Negative Color Indices (Layer OFF)".

54. **Using `qcad_dxf2dwg.js` instead of `qcad_dxf2dwg_force_visible.js` silently reintroduces hidden layers** — Even after running `fix_layer_visibility.py` on the source DXF to ensure all `62` values are positive, using the plain `qcad_dxf2dwg.js` export script (which does not manipulate layer state) may still produce a DWG where all layers are hidden in QCAD/AutoCAD. This happens because QCAD's ODA export writer appears to cache or derive layer OFF state from the original import-time layer state, independent of the final DXF `62` values. **Rule:** `qcad_dxf2dwg_force_visible.js` (which calls `setFrozen(false)` + `setOff(false)` + `setColor(Math.abs(color))` for every layer after import and before export) is the **default and required** export script. The plain `qcad_dxf2dwg.js` should only be used when you have independently verified the resulting DWG opens with all layers visible. **Verified 2026-05-10:** `1_CLEAN.dxf` (all 14 layers positive) exported via plain `qcad_dxf2dwg.js` produced `1_CLEAN.dwg` that still opened with all layers hidden in QCAD. Exporting the same DXF via `qcad_dxf2dwg_force_visible.js` produces a correctly visible DWG. See `references/layer-freeze-bug.md` § "Root Cause D — QCAD Export Caches Original Import State".

- `templates/pdf_dxf_clear_pipeline.py` — **Recommended.** Full PDF→DXF→DWG pipeline template. Takes `--pdf`, `--dxf`, `--out-dxf`, `--out-dwg`, `--libredwg`. Uses strict handle matching, single-space replacement, and produces JSON log. Copy and customize for new drawing pairs.
- `templates/qcad_ecmascript/qcad_dxf2dwg_force_visible.js` — **Recommended default.** QCAD Pro headless ECMAScript that combines DXF→DWG export with automatic layer-visibility fixing (thaw + turn ON + correct negative colors) in one pass. Safe even on already-visible DXFs (idempotent). Use as the default replacement for `qcad_dxf2dwg.js`.
- `templates/qcad_ecmascript/qcad_dxf2dwg.js` — QCAD Pro headless ECMAScript for clean DXF→DWG conversion (no layer manipulation). Use only when the DXF has already been pre-processed by `fix_layer_visibility.py` AND the resulting DWG is known to open correctly.
- `templates/qcad_ecmascript/convert_dxf2dwg_thaw.js` — ECMAScript template with layer thaw only (Fix A). Superseded by `qcad_dxf2dwg_force_visible.js`.
- `templates/pdf_dxf_clear_pipeline.py`
- `scripts/safe_dxf_text_clear.py` — Legacy entity-parsing approach. Still works for ezdxf-generated DXFs without `OBJECTS`-section cross-references, but fragile on LibreDWG DXFs.
- `scripts/dxf_to_pdf.py` — Standalone DXF/DWG → PDF converter with automatic LibreDWG round-trip fallback for ezdxf-incompatible DXFs.
- `scripts/test_phase_b_pipeline.py` — Integration test (standalone runnable)
- `scripts/qcad_clone_entities.js` — **Entity duplication template.** Clone LINE and TEXT entities with vertical offset + text rename. Used for Pair 3 wire duplication. Requires QCAD Pro headless. See `references/entity-duplication-pipeline.md`.
- `scripts/cloud_deletion_pipeline.py` — **Production V12 pipeline.** PDF cloud → deletion → layer fix → DWG. 90% automated with --overrides JSON for edge cases. Tested on Pair 1 (102 handles, 1080 entities) and Pair 2 (17 handles, 171 entities).
- `references/pair2-mixed-instructions-pipeline.md` — **Pair 2 run.** Mixed instructions (delete + add + rename + resize) requiring text-based DXF editing beyond cloud matching.
- `references/text-based-dxf-editing.md` — **Reusable guide.** Patterns for text rename, entity cloning (strip handle), anchored coordinate replacement, verification. Used when QCAD ECMAScript and ezdxf both fail.
