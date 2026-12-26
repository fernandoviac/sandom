;; The argument rules of sample packing through @sandom/color
;; (src/output/packing.js). Each check returns 0, or the length of its
;; RangeError message at message_address.
;;
;; A standalone module: the adaptive JPEG library packs samples without the
;; renderer core.
(module
  (memory (export "memory") 1)

  (data (i32.const 1024) "color packing requires positive signed-32-bit dimensions")
  (data (i32.const 1088) "color signal packing requires 8, 10, 12, or 16 bits")
  (data (i32.const 1152) "color signal packing requires 3 or 4 channels")
  (data (i32.const 1216) "RGB packing requires complete RGBA pixels")
  (data (i32.const 1280) "color row stride must be an unsigned-32-bit byte count")
  (data (i32.const 1344) "color byte packing size rejected")

  (global $MESSAGE i32 (i32.const 2048)) (; host ;)
  (global $packedLength (mut f64) (f64.const 0))

  (func (export "message_address") (result i32) (global.get $MESSAGE))
  (func (export "packed_length") (result f64) (global.get $packedLength))

  (func $fail (param $text i32) (param $length i32) (result i32)
    (memory.copy (global.get $MESSAGE) (local.get $text) (local.get $length))
    (local.get $length))

  (func $integer (param $value f64) (result i32)
    (i32.and (f64.eq (f64.sub (local.get $value) (local.get $value)) (f64.const 0))
      (f64.eq (f64.trunc (local.get $value)) (local.get $value))))

  ;; Image dimensions: positive signed 32-bit integers (NaN for a value
  ;; that is not a number).
  (func (export "dimensions_check") (param $width f64) (param $height f64) (result i32)
    (if (i32.or
          (i32.or (i32.eqz (call $integer (local.get $width))) (i32.eqz (call $integer (local.get $height))))
          (i32.or (i32.or (f64.le (local.get $width) (f64.const 0)) (f64.le (local.get $height) (f64.const 0)))
            (i32.or (f64.gt (local.get $width) (f64.const 2147483647)) (f64.gt (local.get $height) (f64.const 2147483647)))))
      (then (return (call $fail (i32.const 1024) (i32.const 56)))))
    (i32.const 0))

  ;; A row stride: an unsigned 32-bit byte count.
  (func (export "row_stride_check") (param $rowStride f64) (result i32)
    (if (i32.or (i32.eqz (call $integer (local.get $rowStride)))
          (i32.or (f64.lt (local.get $rowStride) (f64.const 0)) (f64.gt (local.get $rowStride) (f64.const 4294967295))))
      (then (return (call $fail (i32.const 1280) (i32.const 54)))))
    (i32.const 0))

  ;; Signal packing of $sampleCount float RGBA samples to $bits bits and
  ;; $channels channels: 8, 10, 12 or 16 bits, 3 or 4 channels, complete
  ;; RGBA pixels for 3 channels. packed_length gives the packed byte length.
  (func (export "signal_check") (param $sampleCount f64) (param $bits f64) (param $channels f64) (result i32)
    (if (i32.eqz (i32.or (i32.or (f64.eq (local.get $bits) (f64.const 8)) (f64.eq (local.get $bits) (f64.const 10)))
          (i32.or (f64.eq (local.get $bits) (f64.const 12)) (f64.eq (local.get $bits) (f64.const 16)))))
      (then (return (call $fail (i32.const 1088) (i32.const 51)))))
    (if (i32.eqz (i32.or (f64.eq (local.get $channels) (f64.const 3)) (f64.eq (local.get $channels) (f64.const 4))))
      (then (return (call $fail (i32.const 1152) (i32.const 45)))))
    ;; pixels.length % 4 for a count of whole samples.
    (if (i32.and (f64.eq (local.get $channels) (f64.const 3))
          (f64.ne (f64.sub (local.get $sampleCount) (f64.mul (f64.floor (f64.div (local.get $sampleCount) (f64.const 4))) (f64.const 4)))
            (f64.const 0)))
      (then (return (call $fail (i32.const 1216) (i32.const 41)))))
    (global.set $packedLength
      (f64.mul
        (select (local.get $sampleCount) (f64.mul (f64.div (local.get $sampleCount) (f64.const 4)) (f64.const 3))
          (f64.eq (local.get $channels) (f64.const 4)))
        (select (f64.const 1) (f64.const 2) (f64.eq (local.get $bits) (f64.const 8)))))
    (i32.const 0))

  ;; That @sandom/color sizes packed bytes as their own length.
  (func (export "bytes_check") (param $packedLength f64) (param $length f64) (result i32)
    (if (f64.ne (local.get $packedLength) (local.get $length))
      (then (return (call $fail (i32.const 1344) (i32.const 32)))))
    (i32.const 0))
)
