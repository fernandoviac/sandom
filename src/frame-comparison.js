// The entry `sandom/frame-comparison`: the comparison of images on the GPU
// (docs/specifications/gpu-command-stream.md#frame-comparison) for a
// caller that has a device and textures, and no renderer.
//
//   const comparison = createFrameComparison(device, {
//     width, height, format, tileSize, historySlots, ringDepth, policy, budget,
//     result(record) {}, failure(error) {},
//   });
//   comparison.candidate(texture, frameSequence, damage)  "recorded" | "dropped" | "refused"
//   comparison.epoch(width, height, format)
//   comparison.read(kind, region, { reply, throw })
//   comparison.statistics()
//   comparison.whenEntryFree({ reply, throw })
//   comparison.destroy({ reply, throw })
//
// The comparison owns a renderer core and a GPU binding on `device`, and
// releases both in destroy(). Renderer-core owns each rule of the
// comparison (src/gpu-frame-comparison.js); candidate() calls the records of
// one candidate in their fixed order and executes them.
import { createGpuBinding } from "./gpu-binding.js";
import { createGpuFrameComparison, GpuFrameComparisonError } from "./gpu-frame-comparison.js";
import { instantiateRendererCore } from "./wasm/renderer-core-binary.js";

export { GpuFrameComparisonError };

export function createFrameComparison(device, options) {
  const core = instantiateRendererCore().exports;
  const binding = createGpuBinding(core, device);
  let owner;
  try {
    owner = createGpuFrameComparison(binding, { ...options, device });
  } catch (error) {
    // The binding has no pending completion; a failed release rejects
    // unhandled, beside the creation error that the caller receives.
    binding.destroy();
    throw error;
  }
  return Object.freeze({
    // Starts a new epoch for images of another size or format.
    epoch(width, height, format) {
      owner.epoch(width, height, format);
    },
    // Gives `texture` to the comparison as the next image and executes the
    // comparison on the device. `damage` is null for unknown damage, or an
    // array of [x, y, width, height] rectangles since the image before. The
    // record of a "recorded" candidate arrives at `result`. "refused" (wait
    // policy, full ring): give the image again after whenEntryFree.
    candidate(texture, frameSequence, damage = null) {
      binding.beginFrame();
      const encoder = core.gpu_encoder_create(binding.stream);
      const status = owner.candidate(encoder, texture, frameSequence, damage);
      core.gpu_frame_submit(binding.stream, encoder, 0, 0);
      if (status !== "refused") owner.submit();
      binding.execute();
      return status;
    },
    // Reads a rectangle of an accepted image: kind "image" replies
    // { words }, kind "mask" replies { bits }, one bit for each pixel, 1
    // where the image differs from the accepted image before it.
    read(kind, region, operation) {
      owner.read(kind, region, operation);
    },
    // Cumulative work since creation: { gpuCopyBytes, workgroups, hostBytes }.
    statistics() {
      return owner.statistics();
    },
    // Replies when the ring has room for the next candidate.
    whenEntryFree(operation) {
      owner.whenEntryFree(operation);
    },
    // Releases the comparison after each requested record, then its binding.
    destroy(operation) {
      owner.destroy({
        reply: () => binding.destroy().then(() => operation.reply(), (error) => operation.throw(error)),
        throw: (error) => operation.throw(error),
      });
    },
  });
}
