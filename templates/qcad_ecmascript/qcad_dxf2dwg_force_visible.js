/**
 * Headless DXF to DWG converter for QCAD Pro with ON/OFF layer fix.
 * Use this when you need to guarantee the exported DWG opens with all layers visible.
 * Handles both negative DXF color indices (Root Cause B) and DWG internal layer
 * state OFF (Root Cause C) in one pass.
 *
 * Usage:
 *   export QCADDIR="$HOME/opt/qcad-3.32.7-pro-linux-qt6-x86_64"
 *   export QT_QPA_PLATFORM=offscreen
 *   export LD_LIBRARY_PATH="$QCADDIR:$QCADDIR/plugins"
 *   "$QCADDIR/qcad-bin" -no-gui -platform offscreen -allow-multiple-instances \
 *     -autostart qcad_dxf2dwg_force_visible.js input.dxf output.dwg
 *
 * This script ALWAYS forces all layers ON before export. It is safe to run even
 * on DXFs that already have positive colors — the operations are idempotent.
 */
include("scripts/library.js");

function main() {
    var inputFile  = args[args.length - 2];
    var outputFile = args[args.length - 1];

    if (!inputFile || !outputFile || inputFile.indexOf("-") === 0) {
        print("Usage: qcad-bin -autostart qcad_dxf2dwg_force_visible.js <input.dxf> <output.dwg>");
        qcad.quit(1);
        return;
    }

    if (!new QFileInfo(inputFile).isAbsolute()) {
        inputFile = RSettings.getLaunchPath() + QDir.separator + inputFile;
    }
    if (!new QFileInfo(outputFile).isAbsolute()) {
        outputFile = RSettings.getLaunchPath() + QDir.separator + outputFile;
    }

    print("Converting DXF -> DWG with forced-visible layers");
    print("  from: " + inputFile);
    print("  to  : " + outputFile);

    var storage = new RMemoryStorage();
    var spatialIndex = new RSpatialIndexSimple();
    var doc = new RDocument(storage, spatialIndex);
    var di = new RDocumentInterface(doc);

    print("Importing DXF...");
    var rc = di.importFile(inputFile);
    if (rc !== RDocumentInterface.IoErrorNoError) {
        qWarning("ERROR: import failed code=" + rc);
        qcad.quit(1);
        return;
    }

    var layerIds = doc.queryAllLayers();
    print("Total layers: " + layerIds.length);

    var op = new RModifyObjectsOperation();
    var fixedCount = 0;

    for (var i = 0; i < layerIds.length; i++) {
        var layer = doc.queryLayer(layerIds[i]);
        if (!layer) continue;

        var name       = layer.getName();
        var colorValue = layer.getColor().getColor(); // may be negative
        var wasOff     = layer.isOff();
        var wasFrozen  = layer.isFrozen();
        var needsFix   = false;

        // Fix negative color (Root Cause B)
        if (colorValue < 0) {
            layer.getColor().setColor(Math.abs(colorValue));
            needsFix = true;
            print("  [FIX-B] " + name + " color " + colorValue + " -> " + Math.abs(colorValue));
        }

        // Fix OFF state (Root Cause C)
        if (wasOff) {
            layer.setOff(false);
            needsFix = true;
            print("  [FIX-C] " + name + " was OFF -> ON");
        }

        // Fix frozen state (Root Cause A)
        if (wasFrozen) {
            layer.setFrozen(false);
            needsFix = true;
            print("  [FIX-A] " + name + " was FROZEN -> THAWED");
        }

        if (needsFix) {
            op.addObject(layer, false);
            fixedCount++;
        }
    }

    if (fixedCount > 0) {
        di.applyOperation(op);
        print("Applied visibility fix to " + fixedCount + " layer(s).");
    } else {
        print("All layers already visible — no fix needed.");
    }

    print("Exporting DWG...");
    var formats = ["DWG R32 (2018)", "R32 (2018) DWG", "DWG", "R32"];
    var success = false;
    for (var i = 0; i < formats.length; i++) {
        if (di.exportFile(outputFile, formats[i])) {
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

    print("SUCCESS: " + outputFile);
    if (typeof(QCoreApplication) !== 'undefined') {
        QCoreApplication.quit(0);
    }
}

if (typeof(including) === 'undefined' || including === false) {
    main();
}
