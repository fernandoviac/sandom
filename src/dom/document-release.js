import { releaseHeldLayout } from "./live-geometry.js";

// The release of what a document holds, for each owner of a document: the
// prepared document of a session (prepared-document.js) and the DOM of
// createSandomDOM (sandom-dom.js). Each step runs although an earlier step
// failed; the failures leave together.
export async function releaseDocument(document) {
  const errors = [];
  // The layout that the document holds for its getters.
  try {
    releaseHeldLayout(document);
  } catch (error) {
    errors.push(error);
  }
  // The document's scripts stop, and its window bindings leave the
  // realm that holds them.
  try {
    document._scriptProcessing?.release();
  } catch (error) {
    errors.push(...(error instanceof AggregateError ? error.errors : [error]));
  }
  try {
    document._styleSystem.releaseFonts();
  } catch (error) {
    errors.push(error);
  }
  try {
    await document._resources.release();
  } catch (error) {
    errors.push(...(error instanceof AggregateError ? error.errors : [error]));
  }
  // Each canvas context gives back its resource, so the image index
  // the canvas holds returns to the table.
  try {
    await document._shutdownCanvasContexts();
  } catch (error) {
    errors.push(error);
  }
  // The document's nodes give back the resources they bind now, rather
  // than when the garbage collector finalizes the document, so a
  // long-lived renderer can reclaim their image indices at once.
  try {
    document._domCore.releaseDocumentResourceBindings(document._coreHandle);
  } catch (error) {
    errors.push(error);
  }
  return errors;
}
