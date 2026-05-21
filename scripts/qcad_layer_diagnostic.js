/*
 * qcad_layer_diagnostic.js
 * QCAD Pro headless layer-state probe.
 *
 * Prints every layer’s name, color code (may be negative), ON/OFF state,
 * and FROZEN/THAWED state. Use to diagnose blank-canvas DWGs/DXFs.
 *
 * Usage:
 *   export QCADDIR=/path/to/qcad-3.32.7-pro-linux-qt6-x86_64
 *   LD_LIBRARY_PATH="$QCADDIR:$QCADDIR/plugins" \
 *     $QCADDIR/qcad-bin -no-gui -platform offscreen -allow-multiple-instances \
 *     -autostart qcad_layer_diagnostic.js <input.dwg|dxf>
 */
include("scripts/library.js");

function main() {
    var inputFile = args[args.length - 1];
    if (!inputFile || inputFile.indexOf("-") === 0) {
        print("ERROR: Please provide a DWG or DXF file path.");
        QCoreApplication.exit(1);
        return;
    }

    var fi = new QFileInfo(inputFile);
    if (!fi.isAbsolute()) {
        inputFile = RSettings.getLaunchPath() + QDir.separator + inputFile;
    }

    print("=== Diagnostic: " + inputFile + " ===");

    var doc = new RDocument(new RMemoryStorage(), new RSpatialIndexSimple());
    var di  = new RDocumentInterface(doc);
    var rc  = di.importFile(inputFile);
    if (rc !== RDocumentInterface.IoErrorNoError) {
        print("ERROR: importFile failed with code " + rc);
        QCoreApplication.exit(1);
        return;
    }

    var layers = doc.queryAllLayers();
    print("Total layers: " + layers.length);
    var hiddenCount = 0;
    var frozenCount = 0;
    var offCount    = 0;
    var negativeColorCount = 0;

    for (var i = 0; i < layers.length; i++) {
        var layer = doc.queryLayer(layers[i]);
        if (!layer) continue;

        var name       = layer.getName();
        var color      = layer.getColor();
        var colorValue = color.getColor();  // may be < 0 (layer OFF)
        var visible    = layer.isOff() ? "OFF" : "ON ";
        var frozen     = layer.isFrozen() ? "FROZEN" : "THAWED";

        print("  " + name + " | color=" + colorValue + " | state=" + visible + " | " + frozen);

        if (colorValue < 0) { negativeColorCount++; hiddenCount++; }
        if (layer.isOff())   { offCount++;    hiddenCount++; }
        if (layer.isFrozen()){ frozenCount++; hiddenCount++; }
    }

    print("--- Summary ---");
    print("  Negative color indices (layer OFF): " + negativeColorCount);
    print("  Layers marked OFF:                  " + offCount);
    print("  Layers marked FROZEN:               " + frozenCount);
    print("  Hidden total (any cause):            " + hiddenCount);
    QCoreApplication.exit(0);
}

if (typeof(including) === 'undefined' || including === false) {
    main();
}
