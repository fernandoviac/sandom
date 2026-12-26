// The capabilities that a document's realm takes from its host, which the
// realm does not show as host globals (host-global-inventory.js): a realm
// whose host offers WebGPU (`navigator.gpu`) gives its components Sandom's
// GPU-thread facade of it (src/dom/component-environment.js).
const realmsOfferingGpu = new WeakSet();

// Records that `globalObject`, a realm that a host created, offers WebGPU
// when its host does.
export function inheritHostGpu(globalObject) {
  if (globalThis.navigator != null && "gpu" in globalThis.navigator) realmsOfferingGpu.add(globalObject);
}

export function realmInheritsGpu(globalObject) {
  return realmsOfferingGpu.has(globalObject);
}
