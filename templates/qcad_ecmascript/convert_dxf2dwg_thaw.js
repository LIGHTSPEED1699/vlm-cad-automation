/**
 * Headless DXF to DWG converter for QCAD Pro — with layer thaw
 * All layers are thawed (unfrozen) after import and before DWG export.
 *
 * Usage:
 *   export QCADDIR="$HOME/opt/qcad-3.32.7-pro-linux-qt6-x86_64"
 *   export QT_QPA_PLATFORM=offscreen
 *   export LD_LIBRARY_PATH="$QCADDIR:$QCADDIR/plugins"
 *   "$QCADDIR/qcad-bin" -no-gui -platform offscreen -allow-multiple-instances \
 *     -autostart convert_dxf2dwg_thaw.js input.dxf output.dwg
 */
include("scripts/library.js");

function main() {
    // args[]: [qcad flags..., script path, input.dxf, output.dwg]
    var inputFile  = args[args.length - 2];
    var outputFile = args[args.length - 1];

    if (!inputFile || !outputFile || inputFile.indexOf("-") === 0) {
        print("Usage: qcad-bin -autostart convert_dxf2dwg_thaw.js <input.dxf> <output.dwg>");
        qcad.quit(1);
        return;
    }

    // Resolve relative paths against launch dir
    if (!new QFileInfo(inputFile).isAbsolute()) {
        inputFile = RSettings.getLaunchPath() + QDir.separator + inputFile;
    }
    if (!new QFileInfo(outputFile).isAbsolute()) {
        outputFile = RSettings.getLaunchPath() + QDir.separator + outputFile;
    }

    print("Converting DXF -> DWG (with layer thaw)");
    print("  from: " + inputFile);
    print("  to  : " + outputFile);

    var storage = new RMemoryStorage();
    var spatialIndex = new RSpatialIndexSimple();
    var doc = new RDocument(storage, spatialIndex);
    var di = new RDocumentInterface(doc);

    print("Importing DXF...");
    var importResult = di.importFile(inputFile);
    if (importResult !== RDocumentInterface.IoErrorNoError) {
        qWarning("ERROR: Cannot import DXF (code " + importResult + ")");
        qcad.quit(1);
        return;
    }
    print("  Imported. Entities: " + doc.queryAllEntities().length);

    // THAW all layers
    print("Thawing all layers...");
    var layerIds = doc.queryAllLayers();
    print("  Layer count: " + layerIds.length);

    var op = new RModifyObjectsOperation();
    var thawCount = 0;
    var offCount = 0;   // layers that are OFF (negative color), not frozen
    for (var i = 0; i < layerIds.length; i++) {
        var layer = doc.queryLayer(layerIds[i]);
        if (layer !== null) {
            var layerName = layer.getName();
            var wasFrozen = layer.isFrozen();
            var color = layer.getColor();
            if (wasFrozen) {
                layer.setFrozen(false);
                op.addObject(layer, false);
                print("    Thawed: " + layerName);
                thawCount++;
            } else if (color < 0) {
                // Layer is OFF (negative color index) — this script can't fix it
                print("    OFF (negative color): " + layerName + " (color=" + color + ")");
                offCount++;
            } else {
                print("    OK: " + layerName);
            }
        }
    }
    if (thawCount > 0) {
        di.applyOperation(op);
        print("  Applied thaw operation (" + thawCount + " layers).");
    } else {
        print("  No frozen layers found.");
    }
    if (offCount > 0) {
        print("WARNING: " + offCount + " layer(s) are OFF (negative color index).");
        print("  This script only thaws frozen layers; it does NOT turn OFF layers ON.");
        print("  Fix: run fix_layer_visibility.py on the DXF before conversion.");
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
