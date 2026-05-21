#!/usr/bin/env python3
"""
PDF Annotation → DXF Text Clear → DWG Pipeline

Generic pipeline for clearing text entities in a DXF based on PDF annotations.
Uses raw-byte handle replacement (no entity parsing) — safe on LibreDWG DXFs.

Usage:
    python3 pdf_dxf_clear_pipeline.py \
        --pdf input.pdf \
        --dxf input.dxf \
        --out-dxf output.dxf \
        --out-dwg output.dwg \
        --qcad /home/hongbin/opt/qcad-3.32.7-pro-linux-qt6-x86_64/qcad-bin

Output:
    - Clean DXF with target TEXT entities cleared to single dot (minimal visual noise)
    - Clean DWG via QCAD Pro headless ODA export (TrueView-compatible)
    - JSON log with cleared handles, positions, and original text

Replacement value: single dot `'.'` — minimally visible, valid for all parsers.
AutoCAD TrueView rejects empty string and whitespace-only values.
"""
import argparse
import json
import math
import subprocess
import tempfile
import textwrap
import os
from pathlib import Path


def replace_text_after_handle(raw_bytes: bytes, handle: str, replacement: bytes = b'.') -> bytes:
    """Find handle as group-code-5 in raw DXF (first match only), replace next group-code-1 value."""
    handle_pat = b'\r\n  5\r\n' + handle.upper().encode() + b'\r\n'
    h_pos = raw_bytes.find(handle_pat)
    if h_pos == -1:
        raise ValueError(f"Handle '{handle}' not found as group-code-5 entity handle in DXF")

    search_start = h_pos + len(handle_pat)
    gc1_pos = raw_bytes.find(b'\r\n  1\r\n', search_start)
    if gc1_pos == -1:
        raise ValueError(f"Group code 1 not found after handle '{handle}'")

    val_start = gc1_pos + len(b'\r\n  1\r\n')
    val_end = raw_bytes.find(b'\r\n', val_start)
    if val_end == -1:
        raise ValueError(f"Malformed group code 1 value after handle '{handle}'")

    return raw_bytes[:val_start] + replacement + raw_bytes[val_end:]


def fix_layer_flags(raw_bytes: bytes) -> bytes:
    """Reset all LAYER table flags from 1 (frozen) to 0 (unfrozen).

    QCAD and LibreDWG roundtrips silently change layer flags from 0 to 1,
    which hides all content in AutoCAD TrueView. This fix operates only
    inside the LAYER table section. The value is padded to width 5.
    """
    layer_start = raw_bytes.find(b'TABLE\r\n  2\r\nLAYER\r\n')
    if layer_start == -1:
        return raw_bytes  # no LAYER table — pass through
    layer_end = raw_bytes.find(b'ENDTAB', layer_start)
    if layer_end == -1:
        return raw_bytes  # malformed — pass through

    layer_section = raw_bytes[layer_start:layer_end]
    fixed_section = layer_section.replace(b'\r\n 70\r\n     1\r\n', b'\r\n 70\r\n     0\r\n')
    return raw_bytes[:layer_start] + fixed_section + raw_bytes[layer_end:]


def qcad_headless_convert(dxf_path: Path, dwg_path: Path, qcad_bin: Path) -> None:
    """Convert DXF → DWG using QCAD Pro headless ECMAScript (ODA R32 clean DWG)."""
    script = textwrap.dedent(f'''\
    include("scripts/library.js");
    function main() {{
        var inputFile  = "{dxf_path.resolve()}";
        var outputFile = "{dwg_path.resolve()}";
        var storage = new RMemoryStorage();
        var spatialIndex = new RSpatialIndexSimple();
        var doc = new RDocument(storage, spatialIndex);
        var di = new RDocumentInterface(doc);
        print("Importing DXF...");
        var importResult = di.importFile(inputFile);
        if (importResult !== RDocumentInterface.IoErrorNoError) {{
            qWarning("ERROR: Cannot import DXF (code " + importResult + ")");
            qcad.quit(1); return;
        }}
        print("  Entities: " + doc.queryAllEntities().length);
        print("Exporting DWG...");
        var formats = ["DWG R32 (2018)", "R32 (2018) DWG", "DWG", "R32"];
        var success = false;
        for (var i = 0; i < formats.length; i++) {{
            if (di.exportFile(outputFile, formats[i])) {{
                print("  Exported: " + formats[i]); success = true; break;
            }}
        }}
        if (!success) {{ qWarning("ERROR: All DWG export attempts failed."); qcad.quit(1); return; }}
        print("SUCCESS: " + outputFile);
        if (typeof(QCoreApplication) !== 'undefined') QCoreApplication.quit(0);
    }}
    if (typeof(including) === 'undefined' || including === false) main();
    ''')
    qcad_dir = qcad_bin.parent.resolve()
    with tempfile.NamedTemporaryFile(mode='w', suffix='.js', delete=False) as f:
        f.write(script)
        script_path = Path(f.name)

    env = {**os.environ, 'LD_LIBRARY_PATH': f'{qcad_dir}:{qcad_dir / "plugins"}:{os.environ.get("LD_LIBRARY_PATH","")}'}
    cmd = [str(qcad_bin), '-no-gui', '-platform', 'offscreen', '-allow-multiple-instances',
           '-autostart', str(script_path)]
    print(f"QCAD headless: {' '.join(cmd)}")
    result = subprocess.run(cmd, capture_output=True, text=True, env=env)
    print(f"  exit={result.returncode}")
    script_path.unlink(missing_ok=True)
    if not dwg_path.exists():
        print("  ERROR: QCAD did not create DWG")
        for line in result.stderr.split('\n')[:10]:
            print(f"    {line}")


def pdf_rect_to_dxf_bbox(rect, scale_x, scale_y, offset_x, offset_y, margin=2.0):
    return (rect[0]*scale_x+offset_x-margin, rect[1]*scale_y+offset_y-margin,
            rect[2]*scale_x+offset_x+margin, rect[3]*scale_y+offset_y+margin)


def find_entities_in_bbox(msp, bbox):
    for ent in msp:
        try:
            if ent.dxftype() in ('TEXT', 'MTEXT'):
                pos = (ent.dxf.insert.x, ent.dxf.insert.y)
            elif ent.dxftype() in ('LWPOLYLINE', 'LINE'):
                bb = ent.get_bbox()
                pos = ((bb[0][0]+bb[1][0])/2, (bb[0][1]+bb[1][1])/2)
            elif hasattr(ent.dxf, 'center'):
                pos = (ent.dxf.center.x, ent.dxf.center.y)
            else:
                continue
            if bbox[0] <= pos[0] <= bbox[2] and bbox[1] <= pos[1] <= bbox[3]:
                txt = getattr(ent.dxf, 'text', getattr(ent, 'text', ''))
                yield (ent.dxftype(), str(txt)[:60], ent.dxf.handle, pos)
        except Exception:
            continue


def run(pdf_path: Path, dxf_path: Path, out_dxf: Path, out_dwg: Path, qcad_bin: Path, log_path: Path | None = None):
    import fitz
    import ezdxf

    # Load PDF
    doc = fitz.open(str(pdf_path))
    page = doc[0]
    all_annots = []
    for i, a in enumerate(page.annots()):
        r = a.rect
        text = (a.get_text() or "").strip()
        all_annots.append({"idx": i, "type": a.type[1], "text": text,
                           "rect": (r.x0, r.y0, r.x1, r.y1),
                           "cx": (r.x0+r.x1)/2, "cy": (r.y0+r.y1)/2})

    polygons = [a for a in all_annots if a["type"] == "Polygon"]
    delete_txts = [a for a in all_annots if a["type"] == "FreeText" and "delete" in a["text"].lower()]
    spare_txts = [a for a in all_annots if a["type"] == "FreeText" and "spare" in a["text"].lower()]
    print(f"Annotations total={len(all_annots)} polygons={len(polygons)} delete={len(delete_txts)} spare={len(spare_txts)}")

    # Compute scale
    dxf_doc = ezdxf.readfile(str(dxf_path))
    msp = dxf_doc.modelspace()
    pts = [(ent.dxf.insert.x, ent.dxf.insert.y) for ent in msp if ent.dxftype() in ('TEXT', 'MTEXT')]
    pts += [v for ent in msp if ent.dxftype() == 'LWPOLYLINE' for v in ent.get_points('xy')]
    if pts:
        xs, ys = zip(*pts)
        dxf_w, dxf_h = max(xs)-min(xs), max(ys)-min(ys)
        pdf_w, pdf_h = page.rect.width, page.rect.height
        scale_x, scale_y = dxf_w/pdf_w, dxf_h/pdf_h
        offset_x, offset_y = min(xs), min(ys)
    else:
        scale_x = scale_y = 1.0
        offset_x = offset_y = 0.0
    print(f"Scale: PDF→DXF = {scale_x:.4f}, {scale_y:.4f} Offset=({offset_x:.2f}, {offset_y:.2f})")

    def dist(a, b): return math.hypot(a["cx"]-b["cx"], a["cy"]-b["cy"])

    associations = []
    for t in delete_txts:
        nearest = min(polygons, key=lambda p: dist(t, p)) if polygons else None
        associations.append({"text": t, "polygon": nearest})

    all_targets = []
    for assoc in associations:
        t, p = assoc["text"], assoc["polygon"]
        if not p:
            continue
        bbox = pdf_rect_to_dxf_bbox(p["rect"], scale_x, scale_y, offset_x, offset_y)
        for etype, txt, handle, pos in find_entities_in_bbox(msp, bbox):
            all_targets.append({"handle": handle, "etype": etype, "text": txt, "pos": pos})

    seen = set()
    unique_targets = [d for d in all_targets if not (d["handle"] in seen or seen.add(d["handle"]))]
    print(f"Entities to clear: {len(unique_targets)}")
    for d in unique_targets[:10]:
        print(f"  {d['etype']:8s} {d['handle']} '{d['text'][:40]}'")

    # Edit DXF
    with open(dxf_path, 'rb') as f:
        raw = f.read()

    for d in unique_targets:
        raw = replace_text_after_handle(raw, d["handle"])

    # Post-process layer flags before QCAD export
    raw = fix_layer_flags(raw)

    with open(out_dxf, 'wb') as f:
        f.write(raw)
    print(f"Saved DXF: {out_dxf} ({out_dxf.stat().st_size} bytes)")

    # Convert to DWG via QCAD Pro headless (clean ODA R32 DWG)
    qcad_headless_convert(out_dxf, out_dwg, qcad_bin)
    if out_dwg.exists():
        print(f"  DWG: {out_dwg} ({out_dwg.stat().st_size} bytes)")
    else:
        print("  ERROR: DWG not created")

    # Log
    log = {
        "annotations": {"total": len(all_annots), "polygons": len(polygons),
                        "delete_texts": len(delete_txts), "spare_texts": len(spare_txts)},
        "cleared": [{"handle": d["handle"], "type": d["etype"], "text": d["text"],
                     "pos": [round(x, 4) for x in d["pos"]]} for d in unique_targets],
        "spare": [{"idx": t["idx"], "text": t["text"],
                   "pos": [round(t["cx"]*scale_x+offset_x, 4), round(t["cy"]*scale_y+offset_y+0.5, 4)]} for t in spare_txts],
        "files": {"dxf": str(out_dxf), "dwg": str(out_dwg),
                  "scale": [scale_x, scale_y], "offset": [offset_x, offset_y]},
    }
    log_path = log_path or out_dxf.with_suffix('.json').with_name(out_dxf.stem + '_log.json')
    with open(log_path, "w") as f:
        json.dump(log, f, indent=2, default=str)
    print(f"Log: {log_path}")


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description="PDF Annotation → DXF Text Clear → DWG")
    parser.add_argument("--pdf", required=True, type=Path)
    parser.add_argument("--dxf", required=True, type=Path)
    parser.add_argument("--out-dxf", required=True, type=Path)
    parser.add_argument("--out-dwg", required=True, type=Path)
    parser.add_argument("--qcad", default="/home/hongbin/opt/qcad-3.32.7-pro-linux-qt6-x86_64/qcad-bin", type=Path)
    parser.add_argument("--log", type=Path, default=None)
    args = parser.parse_args()
    run(args.pdf, args.dxf, args.out_dxf, args.out_dwg, args.qcad, args.log)
