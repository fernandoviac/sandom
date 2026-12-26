;; JPEG container rules for the MozJPEG encoder binding
;; (src/output/jpeg-encoder.js): the encoding request rules and the ICC
;; profile segments that follow the JFIF segment (ICC.1, annex B.4), as
;; Chrome writes the JPEG of a display-p3 canvas.
;;
;; A standalone module: the adaptive JPEG library loads it without the
;; renderer core.
;;
;; Memory. Messages at MESSAGE (256 bytes). The input buffer at INPUT holds
;; the option keys (each followed by a zero byte) for a request check, or
;; the JPEG and then the profile for an insertion; the output follows it.
(module
  (memory (export "memory") 1)

  (global $MESSAGE i32 (i32.const 1024)) (; host ;)
  (global $INPUT i32 (i32.const 4096)) (; host ;)
  (global $inputLength (mut i32) (i32.const 0))
  (global $output (mut i32) (i32.const 0))
  (global $outputLength (mut i32) (i32.const 0))
  (global $SEGMENT_CAPACITY i32 (i32.const 65519))

  ;; The MozJPEG settings of every encode: baseline Huffman coding with
  ;; optimized tables, no smoothing, YCbCr (MozJPEG color space 3),
  ;; quantization table set 3, one trellis loop and no other trellis pass,
  ;; automatic subsampling with chroma subsampling 2, and one quality for
  ;; both planes.
  (global $MOZJPEG_BASELINE i32 (i32.const 1)) (; host ;)
  (global $MOZJPEG_PROGRESSIVE i32 (i32.const 0)) (; host ;)
  (global $MOZJPEG_ARITHMETIC i32 (i32.const 0)) (; host ;)
  (global $MOZJPEG_OPTIMIZE_CODING i32 (i32.const 1)) (; host ;)
  (global $MOZJPEG_SMOOTHING i32 (i32.const 0)) (; host ;)
  (global $MOZJPEG_COLOR_SPACE i32 (i32.const 3)) (; host ;)
  (global $MOZJPEG_QUANT_TABLE i32 (i32.const 3)) (; host ;)
  (global $MOZJPEG_TRELLIS_MULTIPASS i32 (i32.const 0)) (; host ;)
  (global $MOZJPEG_TRELLIS_OPT_ZERO i32 (i32.const 0)) (; host ;)
  (global $MOZJPEG_TRELLIS_OPT_TABLE i32 (i32.const 0)) (; host ;)
  (global $MOZJPEG_TRELLIS_LOOPS i32 (i32.const 1)) (; host ;)
  (global $MOZJPEG_AUTO_SUBSAMPLE i32 (i32.const 1)) (; host ;)
  (global $MOZJPEG_CHROMA_SUBSAMPLE i32 (i32.const 2)) (; host ;)
  (global $MOZJPEG_SEPARATE_CHROMA_QUALITY i32 (i32.const 0)) (; host ;)

  ;; Messages: zero-terminated, by index.
  (data (i32.const 2048)
    "JPEG encoder: width and height must be positive integers\00"
    "JPEG encoder: pixels must be a tightly packed RGBA8 array\00"
    "JPEG encoder: options accept only quality and profile\00"
    "JPEG encoder: profile must be a non-empty Uint8Array\00"
    "JPEG encoder: quality must be an integer from 0 through 100\00"
    "JPEG encoder: the encoded image does not start with SOI\00"
    "JPEG encoder: an ICC profile of \00"
    " bytes needs more than 255 APP2 segments\00"
    "quality\00" "profile\00" "ICC_PROFILE\00")

  (func $ensure (param $end i32) (result i32)
    (local $needed i32) (local $current i32)
    (local.set $needed (i32.shr_u (i32.add (local.get $end) (i32.const 65535)) (i32.const 16)))
    (local.set $current (memory.size))
    (if (i32.gt_u (local.get $needed) (local.get $current))
      (then
        (if (i32.eq (memory.grow (i32.sub (local.get $needed) (local.get $current))) (i32.const -1))
          (then (return (i32.const 0))))))
    (i32.const 1))

  (func $piece (param $index i32) (result i32)
    (local $at i32)
    (local.set $at (i32.const 2048))
    (block $found (loop $pieces
      (br_if $found (i32.eqz (local.get $index)))
      (loop $text
        (local.set $at (i32.add (local.get $at) (i32.const 1)))
        (br_if $text (i32.load8_u (i32.sub (local.get $at) (i32.const 1)))))
      (local.set $index (i32.sub (local.get $index) (i32.const 1)))
      (br $pieces)))
    (local.get $at))

  (func $length (param $text i32) (result i32)
    (local $length i32)
    (block $done (loop $bytes
      (br_if $done (i32.eqz (i32.load8_u (i32.add (local.get $text) (local.get $length)))))
      (local.set $length (i32.add (local.get $length) (i32.const 1)))
      (br $bytes)))
    (local.get $length))

  (func $equal (param $left i32) (param $right i32) (param $length i32) (result i32)
    (local $index i32)
    (block $done (loop $bytes
      (br_if $done (i32.ge_u (local.get $index) (local.get $length)))
      (if (i32.ne (i32.load8_u (i32.add (local.get $left) (local.get $index))) (i32.load8_u (i32.add (local.get $right) (local.get $index))))
        (then (return (i32.const 0))))
      (local.set $index (i32.add (local.get $index) (i32.const 1)))
      (br $bytes)))
    (i32.const 1))

  ;; Writes message $index at MESSAGE; returns its length.
  (func $message (param $index i32) (result i32)
    (local $text i32) (local $length i32)
    (local.set $text (call $piece (local.get $index)))
    (local.set $length (call $length (local.get $text)))
    (memory.copy (global.get $MESSAGE) (local.get $text) (local.get $length))
    (local.get $length))

  (func (export "message_address") (result i32) (global.get $MESSAGE))
  (func (export "output_address") (result i32) (global.get $output))
  (func (export "output_length") (result i32) (global.get $outputLength))

  ;; Reserves the input buffer; returns its address or 0.
  (func (export "input_buffer") (param $bytes i32) (result i32)
    (global.set $inputLength (local.get $bytes))
    (if (i32.eqz (call $ensure (i32.add (global.get $INPUT) (local.get $bytes)))) (then (return (i32.const 0))))
    (global.get $INPUT))

  (func $positiveInteger (param $value f64) (result i32)
    (i32.and (f64.eq (f64.trunc (local.get $value)) (local.get $value))
      (i32.and (f64.eq (f64.sub (local.get $value) (local.get $value)) (f64.const 0)) (f64.gt (local.get $value) (f64.const 0)))))

  ;; Checks an encoding request (NaN for a value that is not a number):
  ;; positive integer dimensions, eight-bit RGBA pixels of width * height *
  ;; 4 samples, an options object whose keys (in the input buffer) are only
  ;; quality and profile, a non-empty Uint8Array profile when present and
  ;; an integer quality from 0 through 100. Returns 0, or the length of the
  ;; error message at message_address.
  (func (export "request_check")
    (param $width f64) (param $height f64) (param $pixelsAreBytes i32) (param $pixelsLength f64)
    (param $optionsAreObject i32) (param $keyCount i32) (param $profilePresent i32) (param $profileIsBytes i32)
    (param $profileLength f64) (param $quality f64) (result i32)
    (local $key i32) (local $length i32)
    (if (i32.eqz (i32.and (call $positiveInteger (local.get $width)) (call $positiveInteger (local.get $height))))
      (then (return (call $message (i32.const 0)))))
    (if (i32.or (i32.eqz (local.get $pixelsAreBytes))
          (f64.ne (local.get $pixelsLength) (f64.mul (f64.mul (local.get $width) (local.get $height)) (f64.const 4))))
      (then (return (call $message (i32.const 1)))))
    (if (i32.eqz (local.get $optionsAreObject)) (then (return (call $message (i32.const 2)))))
    (local.set $key (global.get $INPUT))
    (block $keysDone (loop $keys
      (br_if $keysDone (i32.eqz (local.get $keyCount)))
      (local.set $length (call $length (local.get $key)))
      (if (i32.eqz (i32.or
            (i32.and (i32.eq (local.get $length) (i32.const 7)) (call $equal (local.get $key) (call $piece (i32.const 8)) (i32.const 7)))
            (i32.and (i32.eq (local.get $length) (i32.const 7)) (call $equal (local.get $key) (call $piece (i32.const 9)) (i32.const 7)))))
        (then (return (call $message (i32.const 2)))))
      (local.set $key (i32.add (local.get $key) (i32.add (local.get $length) (i32.const 1))))
      (local.set $keyCount (i32.sub (local.get $keyCount) (i32.const 1)))
      (br $keys)))
    (if (i32.and (local.get $profilePresent)
          (i32.or (i32.eqz (local.get $profileIsBytes)) (f64.le (local.get $profileLength) (f64.const 0))))
      (then (return (call $message (i32.const 3)))))
    (if (i32.eqz (i32.and (f64.eq (f64.trunc (local.get $quality)) (local.get $quality))
          (i32.and (f64.ge (local.get $quality) (f64.const 0)) (f64.le (local.get $quality) (f64.const 100)))))
      (then (return (call $message (i32.const 4)))))
    (i32.const 0))

  ;; The decimal text of $value at $at; returns the end.
  (func $decimal (param $at i32) (param $value i32) (result i32)
    (local $divisor i32)
    (local.set $divisor (i32.const 1))
    (block $sized (loop $size
      (br_if $sized (i32.lt_u (i32.div_u (local.get $value) (local.get $divisor)) (i32.const 10)))
      (local.set $divisor (i32.mul (local.get $divisor) (i32.const 10)))
      (br $size)))
    (loop $digit
      (i32.store8 (local.get $at) (i32.add (i32.const 48) (i32.div_u (local.get $value) (local.get $divisor))))
      (local.set $at (i32.add (local.get $at) (i32.const 1)))
      (local.set $value (i32.rem_u (local.get $value) (local.get $divisor)))
      (local.set $divisor (i32.div_u (local.get $divisor) (i32.const 10)))
      (br_if $digit (local.get $divisor)))
    (local.get $at))

  ;; The JPEG in the input buffer with the profile after it in APP2
  ;; segments after its JFIF APP0 segment: each segment holds
  ;; "ICC_PROFILE", a zero byte, its one-based number, the segment count and
  ;; at most 65519 profile bytes. Returns 0 with the JPEG at output_address,
  ;; or the length of the error message.
  (func (export "icc_insert") (param $jpegLength i32) (param $profileLength i32) (result i32)
    (local $jpeg i32) (local $profile i32) (local $insertAt i32) (local $count i32) (local $index i32)
    (local $chunk i32) (local $at i32) (local $segmentLength i32) (local $end i32)
    (local.set $jpeg (global.get $INPUT))
    (local.set $profile (i32.add (global.get $INPUT) (local.get $jpegLength)))
    (if (i32.or (i32.ne (i32.load8_u (local.get $jpeg)) (i32.const 0xff)) (i32.ne (i32.load8_u offset=1 (local.get $jpeg)) (i32.const 0xd8)))
      (then (return (call $message (i32.const 5)))))
    (local.set $insertAt (i32.const 2))
    (if (i32.and (i32.eq (i32.load8_u offset=2 (local.get $jpeg)) (i32.const 0xff)) (i32.eq (i32.load8_u offset=3 (local.get $jpeg)) (i32.const 0xe0)))
      (then (local.set $insertAt (i32.add (i32.const 4)
        (i32.or (i32.shl (i32.load8_u offset=4 (local.get $jpeg)) (i32.const 8)) (i32.load8_u offset=5 (local.get $jpeg)))))))
    (local.set $count (i32.div_u (i32.add (local.get $profileLength) (i32.sub (global.get $SEGMENT_CAPACITY) (i32.const 1)))
      (global.get $SEGMENT_CAPACITY)))
    (if (i32.gt_u (local.get $count) (i32.const 255))
      (then
        (local.set $at (i32.add (global.get $MESSAGE) (call $message (i32.const 6))))
        (local.set $at (call $decimal (local.get $at) (local.get $profileLength)))
        (memory.copy (local.get $at) (call $piece (i32.const 7)) (i32.const 40))
        (return (i32.sub (i32.add (local.get $at) (i32.const 40)) (global.get $MESSAGE)))))
    ;; Each segment adds its marker, length, identifier, number and count.
    (global.set $output (i32.and (i32.add (i32.add (local.get $profile) (local.get $profileLength)) (i32.const 15)) (i32.const -16)))
    (global.set $outputLength (i32.add (i32.add (local.get $jpegLength) (local.get $profileLength)) (i32.mul (local.get $count) (i32.const 18))))
    (if (i32.eqz (call $ensure (i32.add (global.get $output) (global.get $outputLength))))
      (then (return (i32.const -2))))
    (memory.copy (global.get $output) (local.get $jpeg) (local.get $insertAt))
    (local.set $at (i32.add (global.get $output) (local.get $insertAt)))
    (block $done (loop $segments
      (br_if $done (i32.ge_u (local.get $index) (local.get $count)))
      (local.set $chunk (i32.sub (local.get $profileLength) (i32.mul (local.get $index) (global.get $SEGMENT_CAPACITY))))
      (if (i32.gt_u (local.get $chunk) (global.get $SEGMENT_CAPACITY)) (then (local.set $chunk (global.get $SEGMENT_CAPACITY))))
      (local.set $segmentLength (i32.add (local.get $chunk) (i32.const 16)))
      (i32.store8 (local.get $at) (i32.const 0xff))
      (i32.store8 offset=1 (local.get $at) (i32.const 0xe2))
      (i32.store8 offset=2 (local.get $at) (i32.shr_u (local.get $segmentLength) (i32.const 8)))
      (i32.store8 offset=3 (local.get $at) (i32.and (local.get $segmentLength) (i32.const 0xff)))
      ;; "ICC_PROFILE" and its zero byte.
      (memory.copy (i32.add (local.get $at) (i32.const 4)) (call $piece (i32.const 10)) (i32.const 12))
      (i32.store8 offset=16 (local.get $at) (i32.add (local.get $index) (i32.const 1)))
      (i32.store8 offset=17 (local.get $at) (local.get $count))
      (memory.copy (i32.add (local.get $at) (i32.const 18))
        (i32.add (local.get $profile) (i32.mul (local.get $index) (global.get $SEGMENT_CAPACITY))) (local.get $chunk))
      (local.set $at (i32.add (local.get $at) (i32.add (local.get $chunk) (i32.const 18))))
      (local.set $index (i32.add (local.get $index) (i32.const 1)))
      (br $segments)))
    (memory.copy (local.get $at) (i32.add (local.get $jpeg) (local.get $insertAt)) (i32.sub (local.get $jpegLength) (local.get $insertAt)))
    (i32.const 0))
)
