"use strict";
// copy_entities.js — Entity Duplication + Text Clone Pipeline
// Creates NEW entities from scratch, manually copying properties from originals.
//
// Usage: qcad-bin -platform offscreen -no-gui -autostart copy_entities.js <input.dxf> <output.dwg>
//
// CUSTOMIZE the constants below for your specific duplication task.

include("scripts/library.js");

// ========== CUSTOMIZE THESE FOR YOUR TASK ==========
var SOURCE_Y_LEVELS = [20.125, 19.875, 19.625];   // y-levels of entities to clone
var Y_OFFSET = -0.75;                               // vertical shift for cloned entities
var LINE_Y_TOLERANCE = 0.03;                        // how close a LINE's y must be to a source level
var TEXT_RENAMES = {                                // exact text matches → new text
    "PLC21 (FUTURE)":           "PLC22",
    "TO DWG. B-SAR-280-02732": "TO DWG. B-SAR-280-02733",
    "CA-1451":                  "CA-1452"
};
// ===================================================

function main() {
    if (args.length < 2) { print("FAIL: need input output"); return; }
    var inputFile  = args[args.length - 2];
    var outputFile = args[args.length - 1];
    if (!new QFileInfo(inputFile).isAbsolute()) {
        inputFile = RSettings.getLaunchPath() + QDir.separator + inputFile;
    }

    var doc = new RDocument(new RMemoryStorage(), new RSpatialIndexSimple());
    var di = new RDocumentInterface(doc);
    if (di.importFile(inputFile) !== RDocumentInterface.IoErrorNoError) {
        print("FAIL: Import failed");
        return;
    }

    // PHASE 0: Unlock/unhide/thaw ALL layers BEFORE adding entities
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

    var allIds = doc.queryAllEntities();
    var addOp = new RAddObjectsOperation();
    var newLines = 0;
    var newTexts = 0;

    // PHASE 1: Clone LINE entities at source y-levels
    for (var i = 0; i < allIds.length; i++) {
        var entity = doc.queryEntity(allIds[i]);
        if (!entity || entity.getType() !== RS.EntityLine) continue;
        var data = entity.getData();
        var sy = data.getStartPoint().getY();
        var ey = data.getEndPoint().getY();
        for (var j = 0; j < SOURCE_Y_LEVELS.length; j++) {
            var srcY = SOURCE_Y_LEVELS[j];
            if (Math.abs(sy - srcY) < LINE_Y_TOLERANCE && Math.abs(ey - srcY) < LINE_Y_TOLERANCE) {
                var newStart = new RVector(data.getStartPoint().getX(), sy + Y_OFFSET);
                var newEnd   = new RVector(data.getEndPoint().getX(),   ey + Y_OFFSET);
                var newData  = new RLineData(newStart, newEnd);
                var newEntity = new RLineEntity(doc, newData);
                newEntity.setLayerName(entity.getLayerName());
                newEntity.setColor(entity.getColor());
                addOp.addObject(newEntity);
                newLines++;
                break;
            }
        }
    }

    // PHASE 2: Clone only TEXT entities matching rename keys
    for (var i = 0; i < allIds.length; i++) {
        var entity = doc.queryEntity(allIds[i]);
        if (!entity || entity.getType() !== RS.EntityText) continue;
        var data = entity.getData();
        var origText = data.getText();
        if (!TEXT_RENAMES.hasOwnProperty(origText)) continue;

        var td = new RTextData();
        var p = data.getPosition();
        var newPos = new RVector(p.getX(), p.getY() + Y_OFFSET);
        td.setPosition(newPos);
        td.setAlignmentPoint(newPos);
        td.setText(TEXT_RENAMES[origText]);
        td.setTextHeight(data.getTextHeight());
        td.setFontName(data.getFontName());
        td.setVAlign(data.getVAlign());
        td.setHAlign(data.getHAlign());
        td.setDrawingDirection(RS.LeftToRight);
        td.setLineSpacingStyle(RS.Exact);
        td.setLineSpacingFactor(1.0);
        var newEntity = new RTextEntity(doc, td);
        newEntity.setLayerName(entity.getLayerName());
        newEntity.setColor(entity.getColor());
        addOp.addObject(newEntity);
        newTexts++;
        print("  Text: '" + origText + "' -> '" + TEXT_RENAMES[origText] + "'");
    }

    di.applyOperation(addOp);
    print("Added " + newLines + " wires + " + newTexts + " labels");

    var ok = di.exportFile(outputFile, "R32 (2018) DWG");
    print(ok ? "SUCCESS: " + outputFile : "FAIL: Export error");
}

if (typeof(including) === "undefined" || !including) main();
