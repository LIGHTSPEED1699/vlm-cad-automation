# VLM Visual Verification (Screenshot-Based)

A working VLM visual verification pipeline was prototyped using `qwen2.5vl` via the local Ollama API. This is **not** the full 4-tier pipeline described in the main SKILL.md — it is a standalone screenshot-analysis approach for validating DWG/DXF output.

## When to Use

- You have a DWG/DXF file and need a second pair of "eyes" to check it
- The user has TrueView and sees issues the programmatic checker missed
- You want to compare original vs. modified drawings side-by-side
- Terminal labels, wire routing, or text placement need visual validation

## Working Prototype (Session: 2026-05-16)

### 1. Render DXF to PNG
```python
import ezdxf
from ezdxf.addons.drawing import Frontend, RenderContext, matplotlib
import matplotlib.pyplot as plt

def render_dxf_to_png(dxf_path, png_path, figsize=(24, 16), dpi=200):
    doc = ezdxf.readfile(dxf_path)
    fig = plt.figure(figsize=figsize)
    ax = fig.add_axes([0, 0, 1, 1])
    ax.set_aspect("equal")
    ax.axis("off")
    ctx = RenderContext(doc)
    out = matplotlib.MatplotlibBackend(ax)
    frontend = Frontend(ctx, out)
    frontend.draw_layout(doc.modelspace(), finalize=True)
    fig.savefig(png_path, format="png", bbox_inches="tight", pad_inches=0.02, dpi=dpi)
    plt.close(fig)
```

### 2. Send to VLM via Ollama
```python
import requests, base64

def vlm_analyze_drawing(png_path, prompt, model="qwen2.5vl:latest",
                         url="http://192.168.2.15:11434/api/generate", timeout=120):
    with open(png_path, "rb") as f:
        img_data = base64.b64encode(f.read()).decode("utf-8")
    payload = {
        "model": model,
        "prompt": prompt,
        "images": [img_data],
        "stream": False,
        "options": {"num_ctx": 8192, "temperature": 0.3}
    }
    r = requests.post(url, json=payload, timeout=timeout)
    r.raise_for_status()
    return r.json().get("response", "")
```

### 3. Prompt Engineering for CAD
- Provide **context** about intended modifications
- Ask **specific questions** about terminal rows, wire counts, label duplicates
- Request **structured output** (GOOD / NEEDS_WORK / ERROR with explanation)
- For side-by-side comparisons, explicitly label LEFT=original, RIGHT=modified

### Example Prompt
```
You are reviewing an updated electrical CAD drawing screenshot.
The original had terminals 3,4,5,6 with wires.
The update clones wire geometry from terminals 4-6 to new terminals 7-9.

PAY SPECIAL ATTENTION to terminals 4 through 9:
1. Do you see terminal labels (4), (5), (6), (7), (8), (9)? Any duplicates?
2. Do the wires for 7-9 look like clones of 4-6 wires?
3. Any anomalies, extra labels, or missing elements?
```

## Key Pitfall: Renderer vs. TrueView Gap

The `ezdxf` matplotlib backend does NOT render all entities with the same fidelity as AutoCAD TrueView or QCAD. Line weights, hatch patterns, and some block attributes may be missing or visually different.

**Consequence:** A VLM analyzing the rendered PNG may declare "GOOD" while TrueView shows errors.

**Mitigation:**
1. Use VLM verification as a **screening step**, not final approval
2. Generate **zoomed crops** (not just full-page renders) for detail inspection
3. Ask the VLM specifically about **text labels** and **wire segment counts** — these are usually rendered correctly
4. Always request user TrueView confirmation for the final DWG

## Key Pitfall: VLM Can Miss Subtle Structural Errors

The VLM spotted terminal labels correctly (7, 8, 9, 10) but did NOT identify that the underlying DXF had been corrupted by wrong-handle cloning. Visual analysis validates appearance, not data structure.

**Mitigation:** Combine VLM visual checks with programmatic entity-level verification (handle integrity, y-position mapping, entity counts per zone).

## Session-Specific Discoveries

### Pair 3 V7 Failure (2026-05-16)
The VLM declared V7 "GOOD" — no duplicate labels, wires cloned correctly — but TrueView showed five errors:
1. Cloning applied to 8-10 instead of 7-9
2. Wrong source terminal used (T4 instead of T5 as first wire)
3. Wire labels (B), (W) not copied
4. GND label overlapping with other text
5. Partial deletion of T7 wires

**Root cause:** The V7 script cloned **BLOCK DEFINITION** handles (y≈10.0 in BLOCKS section) instead of **instantiated wire geometry** handles in the ENTITIES section. The VLM saw a visually coherent screenshot because the wrong clones were still wires, just in wrong positions.

**Lesson:** VLM visual verification cannot catch handle-level data corruption. Always pair with programmatic handle verification.
