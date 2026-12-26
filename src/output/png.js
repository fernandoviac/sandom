import { defaultPngCodec } from '../png-codec.js';
import { PNG_ABI } from '../png-abi.js';
import { transformImageForOutput } from './color-transform.js';
import { buildDisplayP3Profile } from './icc-profile.js';
import { callOutputFormats, ENCODER_FORMAT, OUTPUT_PNG_DISPLAY_P3 } from './format-policy.js';
import { encodeHostValues } from '../wasm/host-values.js';

/** One central color transform, then native-precision PNG sample packing. */
export async function encodePngOutput(descriptor, request) {
  return await encodePngOutputWithCodec(defaultPngCodec, descriptor, request);
}

// The request facts come from output_encoder_request and output_png_profile
// of core/build/output-formats.wat.
export async function encodePngOutputWithCodec(codec, descriptor, request) {
  callOutputFormats('output_encoder_request', [ENCODER_FORMAT.PNG], [encodeHostValues([request?.format])]);
  const { pixels, width, height } = transformImageForOutput(descriptor, request);
  const displayP3 = callOutputFormats('output_png_profile', [],
    [encodeHostValues([request.colorEncoding.primaries])]).result === OUTPUT_PNG_DISPLAY_P3;
  return await codec.encode(codecSamples(pixels, request.bitDepth), width, height, {
    bitDepth: request.bitDepth,
    colorEncoding: request.colorEncoding,
    compressionLevel: request.codecOptions.compressionLevel,
    profile: displayP3 ? buildDisplayP3Profile() : null,
    masteringDisplay: request.masteringDisplay,
    contentLightLevel: request.contentLightLevel,
  });
}

// The samples that the codec takes: the float32 signal, or past the codec's
// limit of decoded bytes (a tall still), the integer samples of the
// output's bit depth, packed by the codec's own rule (NaN is 0, a sample
// clamps to [0, 1] and rounds half up).
function codecSamples(pixels, bitDepth) {
  if (pixels.byteLength <= PNG_ABI.limits.decodedBytes) return pixels;
  const scale = bitDepth === 16 ? 65535 : 255;
  const packed = bitDepth === 16 ? new Uint16Array(pixels.length) : new Uint8Array(pixels.length);
  for (let index = 0; index < pixels.length; index++) {
    const sample = pixels[index];
    packed[index] = Number.isNaN(sample) ? 0 : Math.floor(Math.min(1, Math.max(0, sample)) * scale + 0.5);
  }
  return packed;
}
