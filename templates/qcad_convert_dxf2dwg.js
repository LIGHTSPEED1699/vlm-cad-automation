// QCAD Pro headless DXF to DWG converter
// Usage:
//   qcad-bin -no-gui -platform offscreen -allow-multiple-instances \
//     -autostart /path/to/convert_dxf2dwg.js input.dxf output.dwg
//
// CRITICAL: Call qcad-bin directly, NOT the qcad wrapper script.
// The wrapper hardcodes -platform xcb which crashes without display.

include("scripts/library.js");
include("scripts/Tools/arguments.js");

function printHelp() {
    print("Usage: qcad-bin -autostart convert_dxf2dwg.js <input.dxf> <output.dwg>");
    print("");
    print("Converts a DXF file to DWG R32 (2018) format using QCAD Pro.");
    print("");
}

function main() {
    // args[] contains all qcad-bin flags first, then -autostart,
    // then this script path, then our actual file arguments.
    // Our arguments are always the last two entries.
    if (args.length < 3) {
        print("No input file given. Try -h for help.");
        qcad.quit(1);
        return;
    }

    if (testArgument(args, "h", "help")) {
        printHelp();
        qcad.quit(0);
        return;
    }

    var inputFile = args[args.length - 2];
    var outputFile = args[args.length - 1];

    if (!inputFile || inputFile.indexOf("-") === 0) {
        print("No valid input file. Try -h for help.");
        qcad.quit(1);
        return;
    }
    if (!outputFile || outputFile.indexOf("-") === 0) {
        print("No valid output file. Try -h for help.");
        qcad.quit(1);
        return;
    }

    // Resolve relative paths against launch directory
    if (!new QFileInfo(inputFile).isAbsolute()) {
        inputFile = RSettings.getLaunchPath() + QDir.separator + inputFile;
    }
    if (!new QFileInfo(outputFile).isAbsolute()) {
        outputFile = RSettings.getLaunchPath() + QDir.separator + outputFile;
    }

    print("Converting DXF -> DWG");
    print("  from: " + inputFile);
    print("  to  : " + outputFile);

    var storage = new RMemoryStorage();
    var spatialIndex = new RSpatialIndexSimple();
    var doc = new RDocument(storage, spatialIndex);
    var di = new RDocumentInterface(doc);

    print("Importing DXF...");
    var importResult = di.importFile(inputFile);
    if (importResult !== RDocumentInterface.IoErrorNoError) {
        qWarning("ERROR: Cannot import DXF file:", inputFile, "(code:", importResult, ")");
        qcad.quit(1);
        return;
    }
    print("  Imported successfully. Entities: " + doc.queryAllEntities().length);

    print("Exporting DWG...");
    var exportFormat = "DWG R32 (2018)";
    var exportSuccess = di.exportFile(outputFile, exportFormat);
    if (!exportSuccess) {
        qWarning("ERROR: Failed to export DWG with format '" + exportFormat + "'");
        qWarning("Trying fallback format 'R24 (2010) DXF'...");
        exportSuccess = di.exportFile(outputFile, "R24 (2010) DXF");
        if (!exportSuccess) {
            qWarning("ERROR: All export attempts failed.");
            qcad.quit(1);
            return;
        }
    }

    print("SUCCESS: Converted " + inputFile + " -> " + outputFile);
    qcad.quit(0);
}

if (typeof(including) === 'undefined' || including === false) {
    main();
}
