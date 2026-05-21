# Session Checkpoint
## Date: YYYY-MM-DD
## Active Task
[Brief description of current goal]

## Progress
- [x] Completed item 1
- [x] Completed item 2
- [ ] Pending item 3

## Key Files
| File | Description |
|------|-------------|
| `test_real_data_pipeline.py` | Main pipeline script |
| `execute_and_review.py` | DXF text search + spatial entity finder |
| `data_dir/` | PDF + DWG + DXF test files |
| `pipeline_output/` | Per-pair JSON reports, review queue DB, audit logs |

## Key Fixes Applied in This Session
1. Describe each fix so future agents don't re-discover it

## Resume Command
If session restarts, run: `python3 test_real_data_pipeline.py --pair all --live-vlm`

## Last Action
[What was the last command/result before context reset]

## Blocked / Needs User Input
[Anything waiting on user]

---

## ⚠️ Gateway Shutdown Guidance

If the Hermes gateway prints **"⚠️ Gateway shutting down — Your current task will be interrupted"** during long operations, this is **normal context compaction**, not a crash.

**What happened:** The conversation context window filled up (128K–256K tokens). Long DXF parsing, large JSON dumps, or repeated tool calls trigger automatic handoff.

**What survives:** All files written to disk, git commits, database changes, and the kanban task list.

**What the next agent receives:** A handoff summary with "Active Task" section. They will resume from exactly where you left off.

**Your job before shutdown:**
1. Commit any code changes (`git commit -am "wip: ..."`)
2. Save intermediate files (DXF, DWG, JSON logs) to disk
3. Update this SESSION_STATE.md with "Last Action" and "Blocked"

**Never panic. The next agent will continue.**
