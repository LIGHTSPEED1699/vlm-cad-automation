# Pair 3 V19 Lesson: Revision Data is BLOCK-Level ATTDEF, Not Modelspace ATTRIB

## Session
2026-05-18. Pair 3 V19 DWG revision update pipeline.

## User Request
> "the revision history and number were shown in the original 3.dwg file. the changes to revision are shown in pdf markup 3.pdf. please proceed updating this dwg file"

## Investigation

1. **ezdxf modelspace query** on the PLAINS-D-CAN INSERT [47E7] found only **one** attached ATTRIB instance: tag=`PIPELINE_SYSTEM`, text empty.
2. **Block definition scan** in the BLOCKS section of `3.dxf` revealed ATTDEF entries:
   - tag="Revision", default text="A"
   - tag="Drawn Date", default text="`200x/xx/xx`"
   - tag="Line 1-8 Revision", default text empty
   - tag="Line 1-8 Revision Date", default text empty
   - tag="Line 1-8 Drawn", default text empty
3. **Binary string extraction** from `3.dwg` found "01", "00" in the binary, confirming revision data exists in the original DWG but is encoded differently than modelspace TEXT.

## Root Cause

The revision history table in the PLAINS-D-CAN title block stores its data as **ATTDEF default text values within the BLOCK definition**, not as modelspace ATTRIB instances. When the drawing is exported via QCAD ODA headless (`qcad-bin` ECMAScript), the BLOCKS section is stripped down (~76% size loss), and ATTDEF defaults are lost because QCAD ODA does not need them for a pure modelspace DWG export.

## Implication for VLM-CAD Pipeline

The VLM-CAD pipeline (which edits ENTITIES-level DXF and exports DWG via QCAD ODA) **cannot preserve or edit BLOCK-level ATTDEF data** because:
- QCAD ODA export strips BLOCK definitions and re-creates them without ATTDEF defaults
- Text-based editing of the ENTITIES section cannot reach into BLOCK definitions
- Any programmatic revision update must happen at the BLOCK definition level before QCAD ODA conversion (after which it is permanently lost)

## Mitigation Options

| Option | Approach | Pros | Cons |
|--------|----------|------|------|
| A | Use the **original DWG**, open in AutoCAD/QCAD GUI, edit block definition directly | Preserves all block data, user expects | Not programmatic; requires manual CAD work |
| B | Add **standalone TEXT/MTEXT** in modelspace mimicking the revision table | Programmatic via ezdxf/ezdxf add-on | Not tied to block; won't update block definition; may overlap if block is later edited |
| C | Edit DXF **BLOCKS section** text directly, then convert with LibreDWG `dxf2dwg` (not QCAD ODA) | Fully programmatic | dxf2dwg incompatible with AutoCAD 2018+; may lose other ODA-specific features |

## User Decision

User chose **Option A** — they will handle revision manually in QCAD/AutoCAD after confirming mechanical wire fixes are correct.

## Lesson for Future Tasks

When a user asks to update "revision history", "title block", or "sheet data":
1. First determine WHERE the data lives: modelspace TEXT, modelspace ATTRIB, or BLOCK ATTDEF defaults.
2. If BLOCK ATTDEF: warn the user immediately that QCAD ODA export will destroy this data. Offer to:
   - Provide a clean DXF with BLOCKS section intact (for manual edit)
   - Or add standalone modelspace TEXT as a non-block placeholder
3. Never assume title-block data is editable via the standard ENTITIES-level DXF pipeline.

## Files
- `3.dwg` — Original DWG retaining PLAINS-D-CAN BLOCK ATTDEF data ( revision "01" strings in binary)
- `3_FINAL_v19.dwg` — QCAD ODA exported; BLOCK data lost; revision not updated
- `3_cloned_v19.dxf` — Intermediate DXF with BLOCKS section preserved (but not yet edited for revision)
