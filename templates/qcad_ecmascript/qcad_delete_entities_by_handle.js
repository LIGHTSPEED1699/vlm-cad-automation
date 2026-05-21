/**
 * Delete entities by handle directly from a DWG and export to a new DWG.
 *
 * Usage:
 *   export QCADDIR="$HOME/opt/qcad-3.32.7-pro-linux-qt6-x86_64"
 *   export QT_QPA_PLATFORM=offscreen
 *   export LD_LIBRARY_PATH="$QCADDIR:$QCADDIR/plugins"
 *   "$QCADDIR/qcad-bin" -no-gui -platform offscreen -allow-multiple-instances \
 *     -autostart qcad_delete_entities_by_handle.js /path/to/input.dwg /path/to/output.dwg \
 *     handle1 handle2 handle3 ...
 *
 * Handles must be clean hex strings without quotes (e.g., 325B, not "325B").
 *
 * This script:
 * 1. Imports the DWG via QCAD Pro ODA reader
 * 2. Queries each entity by its handle
 * 3. Deletes them via RDeleteObjectsOperation
 * 4. Exports to a new DWG
 *
 * If any handle is not found, a warning is printed but the script continues.
 * If zero handles are found at all, the output file is NOT written and the
 * script exits with code=1.
 *
 * Layer state from the input DWG is preserved (this is the main advantage
 * over round-tripping through DXF).
 */
include("scripts/library.js");

function main() {
    // args: [qcad, -no-gui, ..., -autostart, thisScript.js, input.dwg, output.dwg, handle1, handle2, ...]
    var n = args.length;
    if (n < 4) {
        print("Usage: qcad-bin -autostart qcad_delete_entities_by_handle.js <input.dwg> <output.dwg> [handle1] [handle2] ...");
        qcad.quit(1);
        return;
    }

    var inputDwg  = args[n - 2];
    var outputDwg = args[n - 1];

    // All args between script path and inputDwg are handles
    var handles = [];
    for (var i = 0; i < n - 2; i++) {
        var a = args[i];
        // Skip flags and the script path itself
        if (a.indexOf("-") === 0) continue;
        if (a.indexOf(".js") !== -1) continue;
        if (a === inputDwg || a === outputDwg) continue;
        handles.push(a.toUpperCase().trim());
    }

    print("=== Direct DWG Entity Deletion ===");
    print("Input:  " + inputDwg);
    print("Output: " + outputDwg);
    print("Handles to delete: " + handles.length);

    if (handles.length === 0) {
        qWarning("ERROR: No handles provided.");
        qcad.quit(1);
        return;
    }

    var storage = new RMemoryStorage();
    var spatialIndex = new RSpatialIndexSimple();
    var doc = new RDocument(storage, spatialIndex);
    var di = new RDocumentInterface(doc);

    print("Importing DWG...");
    var rc = di.importFile(inputDwg, "DWG");
    if (rc !== RDocumentInterface.IoErrorNoError) {
        qWarning("ERROR: import failed code=" + rc);
        qcad.quit(1);
        return;
    }

    var op = new RDeleteObjectsOperation();
    var deleted = 0;
    var notFound = [];

    for (var i = 0; i < handles.length; i++) {
        var h = handles[i];
        try {
            var id = doc.queryObjectByHandle(parseInt(h, 16));
            if (id !== RObject.INVALID_ID) {
                op.deleteObject(id);
                deleted++;
                print("  → Deleted handle=" + h);
            } else {
                notFound.push(h);
                qWarning("  → WARNING: handle not found: " + h);
            }
        } catch (e) {
            notFound.push(h);
            qWarning("  → WARNING: error querying handle " + h + ": " + e);
        }
    }

    if (notFound.length > 0) {
        qWarning("Not found: " + notFound.join(", "));
    }
    if (deleted === 0) {
        qWarning("ERROR: Zero handles found. Not writing output.");
        qcad.quit(1);
        return;
    }

    print("Deleting " + deleted + " entities...");
    di.applyOperation(op);
    print("Deleted.");

    print("Exporting DWG...");
    var formats = ["DWG R32 (2018)", "R32 (2018) DWG", "DWG", "R32"];
    var success = false;
    for (var i = 0; i < formats.length; i++) {
        if (di.exportFile(outputDwg, formats[i])) {
            print("  Exported with format: " + formats[i]);
            success = true;
            break;
        }
    }

    if (!success) {
        qWarning("ERROR: All DWG export attempts failed.");
        qcad.quit(1);
        return;
    }

    print("SUCCESS: " + outputDwg);
    qcad.quit(0);
}

if (typeof(including) === 'undefined' || including === false) {
    main();
}
