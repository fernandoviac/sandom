;; Canonical RGBA pixel comparison (src/output/pixel-diff.js): the
;; per-pixel delta classification shared by the browser gallery and the
;; parity tests, its one-line verdict, and the geometric arc-crossing check
;; of rounded corners.
;;
;; Classification buckets each pixel by its largest RGB channel delta:
;; identical at or below the anti-aliasing tolerance, edge anti-aliasing
;; below the structural threshold, structural at or above it. The diff
;; image paints identical pixels as a dim grey of the Sandom pixel's luma,
;; edge pixels blue (40, 90, 200) and structural pixels magenta.
;;
;; The arc check casts rays outward through each expected corner arc every
;; 5 degrees, samples both rasters bilinearly every 0.25 pixel from 4
;; pixels inside the arc to 1.5 r + 3 pixels, and finds where each
;; raster's colour crosses the midpoint between Chrome's inside and outside
;; reference colours (averaged 1.5 to 3.5 pixels either side of the arc).
;; A ray counts only when Chrome shows an edge of at least 32 contrast
;; within 2.5 pixels of the arc; Sandom's crossing is measured however far
;; it lies. Ray directions come from the host's Math.cos and Math.sin.
;;
;; Memory: the binding writes the Sandom pixels, the Chrome pixels and the
;; arcs (cx, cy, r, a0, a1 as f64) into the input buffer; the diff image,
;; ray samples and texts follow it.
(module
  (import "math" "cos" (func $cos (param f64) (result f64)))
  (import "math" "sin" (func $sin (param f64) (result f64)))
  (memory (export "memory") 1)

  (global $INPUT i32 (i32.const 4096)) (; host ;)
  (global $scratch (mut i32) (i32.const 4096))
  (global $TEXT i32 (i32.const 1024)) (; host ;)
  (global $textLength (mut i32) (i32.const 0))

  (global $identical (mut f64) (f64.const 0))
  (global $edge (mut f64) (f64.const 0))
  (global $structural (mut f64) (f64.const 0))
  (global $maxDelta (mut f64) (f64.const 0))
  (global $ok (mut i32) (i32.const 0))
  (global $measured (mut f64) (f64.const 0))
  (global $skipped (mut f64) (f64.const 0))
  (global $maxDivergence (mut f64) (f64.const 0))
  (global $worstArc (mut i32) (i32.const -1))
  (global $worstAngle (mut f64) (f64.const 0))
  (global $worstChrome (mut f64) (f64.const 0))
  (global $worstSandom (mut f64) (f64.const 0))

  (data (i32.const 2048) "pixel buffers differ in length: \00 vs \00 STRUCTURAL px (max\ce\94 \00), \00 edge-AA\00PASS \e2\80\94 no structural diff (\00 edge-AA px\00, \00 corner-AA\00, max\ce\94 \00)\00Raster comparison needs equal sizes; it received \00 x \00 and \00Raster comparison needs equal device scales; it received \00% and \00%.\00Raster comparison needs equal color encodings; it received \00Raster comparison needs equal alpha modes; it received \00 device pixels.\00")

  (func (export "text_address") (result i32) (global.get $TEXT))
  (func (export "identical") (result f64) (global.get $identical))
  (func (export "edge") (result f64) (global.get $edge))
  (func (export "structural") (result f64) (global.get $structural))
  (func (export "max_delta") (result f64) (global.get $maxDelta))
  (func (export "ok") (result i32) (global.get $ok))
  (func (export "measured") (result f64) (global.get $measured))
  (func (export "skipped") (result f64) (global.get $skipped))
  (func (export "max_divergence") (result f64) (global.get $maxDivergence))
  (func (export "worst_arc") (result i32) (global.get $worstArc))
  (func (export "worst_angle") (result f64) (global.get $worstAngle))
  (func (export "worst_chrome") (result f64) (global.get $worstChrome))
  (func (export "worst_sandom") (result f64) (global.get $worstSandom))
  (func (export "diff_image_address") (result i32) (global.get $scratch))

  (func $ensure (param $end i32)
    (local $needed i32) (local $current i32)
    (local.set $needed (i32.shr_u (i32.add (local.get $end) (i32.const 65535)) (i32.const 16)))
    (local.set $current (memory.size))
    (if (i32.gt_u (local.get $needed) (local.get $current))
      (then
        (if (i32.eq (memory.grow (i32.sub (local.get $needed) (local.get $current))) (i32.const -1))
          (then (unreachable))))))

  ;; Reserves the input buffer; returns its address. Scratch follows it.
  (func (export "input_buffer") (param $bytes i32) (result i32)
    (global.set $scratch (i32.and (i32.add (i32.add (global.get $INPUT) (local.get $bytes)) (i32.const 15)) (i32.const -16)))
    (call $ensure (global.get $scratch))
    (global.get $INPUT))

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

  (func $appendPiece (param $index i32)
    (local $piece i32) (local $length i32)
    (local.set $piece (call $piece (local.get $index)))
    (block $done (loop $bytes
      (br_if $done (i32.eqz (i32.load8_u (i32.add (local.get $piece) (local.get $length)))))
      (local.set $length (i32.add (local.get $length) (i32.const 1)))
      (br $bytes)))
    (memory.copy (i32.add (global.get $TEXT) (global.get $textLength)) (local.get $piece) (local.get $length))
    (global.set $textLength (i32.add (global.get $textLength) (local.get $length))))

  ;; The decimal text of a non-negative whole number below 2^53.
  (func $appendWhole (param $value f64)
    (local $digits i64) (local $divisor i64) (local $at i32)
    (local.set $digits (i64.trunc_f64_u (local.get $value)))
    (local.set $divisor (i64.const 1))
    (block $sized (loop $size
      (br_if $sized (i64.lt_u (i64.div_u (local.get $digits) (local.get $divisor)) (i64.const 10)))
      (local.set $divisor (i64.mul (local.get $divisor) (i64.const 10)))
      (br $size)))
    (local.set $at (i32.add (global.get $TEXT) (global.get $textLength)))
    (loop $digit
      (i32.store8 (local.get $at) (i32.add (i32.const 48) (i32.wrap_i64 (i64.div_u (local.get $digits) (local.get $divisor)))))
      (local.set $at (i32.add (local.get $at) (i32.const 1)))
      (local.set $digits (i64.rem_u (local.get $digits) (local.get $divisor)))
      (local.set $divisor (i64.div_u (local.get $divisor) (i64.const 10)))
      (br_if $digit (i64.ne (local.get $divisor) (i64.const 0))))
    (global.set $textLength (i32.sub (local.get $at) (global.get $TEXT))))

  ;; Returns 0 when both buffers hold the same byte count, or the length of
  ;; the error message at text_address.
  (func (export "length_check") (param $sandom f64) (param $chrome f64) (result i32)
    (if (f64.eq (local.get $sandom) (local.get $chrome)) (then (return (i32.const 0))))
    (global.set $textLength (i32.const 0))
    (call $appendPiece (i32.const 0))
    (call $appendWhole (local.get $sandom))
    (call $appendPiece (i32.const 1))
    (call $appendWhole (local.get $chrome))
    (global.get $textLength))

  ;; Returns 0 when two rasters can be compared: equal device size, equal
  ;; device scale, and (as the host found) equal color encoding and alpha
  ;; mode. Otherwise returns the length of the error message at
  ;; text_address; the host appends the two names after an encoding or
  ;; alpha message.
  (func (export "raster_compare_check")
    (param $leftWidth f64) (param $leftHeight f64) (param $rightWidth f64) (param $rightHeight f64)
    (param $leftScale f64) (param $rightScale f64) (param $sameEncoding i32) (param $sameAlpha i32) (result i32)
    (global.set $textLength (i32.const 0))
    (if (i32.or (f64.ne (local.get $leftWidth) (local.get $rightWidth)) (f64.ne (local.get $leftHeight) (local.get $rightHeight)))
      (then
        (call $appendPiece (i32.const 11))
        (call $appendWhole (local.get $leftWidth))
        (call $appendPiece (i32.const 12))
        (call $appendWhole (local.get $leftHeight))
        (call $appendPiece (i32.const 13))
        (call $appendWhole (local.get $rightWidth))
        (call $appendPiece (i32.const 12))
        (call $appendWhole (local.get $rightHeight))
        (call $appendPiece (i32.const 19))
        (return (global.get $textLength))))
    (if (f64.ne (local.get $leftScale) (local.get $rightScale))
      (then
        (call $appendPiece (i32.const 14))
        (call $appendWhole (call $round (f64.mul (local.get $leftScale) (f64.const 100))))
        (call $appendPiece (i32.const 15))
        (call $appendWhole (call $round (f64.mul (local.get $rightScale) (f64.const 100))))
        (call $appendPiece (i32.const 16))
        (return (global.get $textLength))))
    (if (i32.eqz (local.get $sameEncoding))
      (then
        (call $appendPiece (i32.const 17))
        (return (global.get $textLength))))
    (if (i32.eqz (local.get $sameAlpha))
      (then
        (call $appendPiece (i32.const 18))
        (return (global.get $textLength))))
    (i32.const 0))

  ;; ECMAScript Math.round.
  (func $round (param $value f64) (result f64)
    (local $floor f64)
    (local.set $floor (f64.floor (local.get $value)))
    (select (f64.add (local.get $floor) (f64.const 1)) (local.get $floor)
      (f64.ge (f64.sub (local.get $value) (local.get $floor)) (f64.const 0.5))))

  (func $delta (param $left i32) (param $right i32) (result i32)
    (local $difference i32)
    (local.set $difference (i32.sub (i32.load8_u (local.get $left)) (i32.load8_u (local.get $right))))
    (select (local.get $difference) (i32.sub (i32.const 0) (local.get $difference)) (i32.ge_s (local.get $difference) (i32.const 0))))

  ;; Classifies $total pixels of the two RGBA buffers ($length bytes each,
  ;; Sandom's first) into the diff image at diff_image_address.
  ;; Structural pixels up to $floor pass (ok): scattered corner anti-aliasing
  ;; is not a structural difference.
  (func (export "classify") (param $total i32) (param $length i32) (param $tolerance f64) (param $threshold f64) (param $floor f64)
    (local $sandom i32) (local $chrome i32) (local $image i32) (local $index i32) (local $offset i32)
    (local $delta i32) (local $grey i32)
    (local.set $sandom (global.get $INPUT))
    (local.set $chrome (i32.add (global.get $INPUT) (local.get $length)))
    (local.set $image (global.get $scratch))
    (call $ensure (i32.add (local.get $image) (local.get $length)))
    (memory.fill (local.get $image) (i32.const 0) (local.get $length))
    (global.set $identical (f64.const 0))
    (global.set $edge (f64.const 0))
    (global.set $structural (f64.const 0))
    (global.set $maxDelta (f64.const 0))
    (block $done (loop $pixels
      (br_if $done (i32.ge_u (local.get $index) (local.get $total)))
      (local.set $offset (i32.shl (local.get $index) (i32.const 2)))
      (local.set $delta (call $delta (i32.add (local.get $sandom) (local.get $offset)) (i32.add (local.get $chrome) (local.get $offset))))
      (local.set $grey (call $delta (i32.add (local.get $sandom) (i32.add (local.get $offset) (i32.const 1)))
        (i32.add (local.get $chrome) (i32.add (local.get $offset) (i32.const 1)))))
      (if (i32.gt_s (local.get $grey) (local.get $delta)) (then (local.set $delta (local.get $grey))))
      (local.set $grey (call $delta (i32.add (local.get $sandom) (i32.add (local.get $offset) (i32.const 2)))
        (i32.add (local.get $chrome) (i32.add (local.get $offset) (i32.const 2)))))
      (if (i32.gt_s (local.get $grey) (local.get $delta)) (then (local.set $delta (local.get $grey))))
      (if (f64.gt (f64.convert_i32_s (local.get $delta)) (global.get $maxDelta))
        (then (global.set $maxDelta (f64.convert_i32_s (local.get $delta)))))
      (if (f64.le (f64.convert_i32_s (local.get $delta)) (local.get $tolerance))
        (then
          (local.set $grey (i32.trunc_sat_f64_s (call $round (f64.add (f64.mul
            (f64.add (f64.add
              (f64.mul (f64.convert_i32_u (i32.load8_u (i32.add (local.get $sandom) (local.get $offset)))) (f64.const 0.299))
              (f64.mul (f64.convert_i32_u (i32.load8_u (i32.add (local.get $sandom) (i32.add (local.get $offset) (i32.const 1))))) (f64.const 0.587)))
              (f64.mul (f64.convert_i32_u (i32.load8_u (i32.add (local.get $sandom) (i32.add (local.get $offset) (i32.const 2))))) (f64.const 0.114)))
            (f64.const 0.35)) (f64.const 40)))))
          (i32.store8 (i32.add (local.get $image) (local.get $offset)) (local.get $grey))
          (i32.store8 offset=1 (i32.add (local.get $image) (local.get $offset)) (local.get $grey))
          (i32.store8 offset=2 (i32.add (local.get $image) (local.get $offset)) (local.get $grey))
          (global.set $identical (f64.add (global.get $identical) (f64.const 1))))
        (else
          (if (f64.lt (f64.convert_i32_s (local.get $delta)) (local.get $threshold))
            (then
              (i32.store8 (i32.add (local.get $image) (local.get $offset)) (i32.const 40))
              (i32.store8 offset=1 (i32.add (local.get $image) (local.get $offset)) (i32.const 90))
              (i32.store8 offset=2 (i32.add (local.get $image) (local.get $offset)) (i32.const 200))
              (global.set $edge (f64.add (global.get $edge) (f64.const 1))))
            (else
              (i32.store8 (i32.add (local.get $image) (local.get $offset)) (i32.const 255))
              (i32.store8 offset=1 (i32.add (local.get $image) (local.get $offset)) (i32.const 0))
              (i32.store8 offset=2 (i32.add (local.get $image) (local.get $offset)) (i32.const 255))
              (global.set $structural (f64.add (global.get $structural) (f64.const 1)))))))
      (i32.store8 offset=3 (i32.add (local.get $image) (local.get $offset)) (i32.const 255))
      (local.set $index (i32.add (local.get $index) (i32.const 1)))
      (br $pixels)))
    (global.set $ok (f64.le (global.get $structural) (local.get $floor))))

  ;; The one-line verdict of a classification; returns its length at
  ;; text_address.
  (func (export "summary") (param $ok i32) (param $structural f64) (param $maxDelta f64) (param $edge f64) (result i32)
    (global.set $textLength (i32.const 0))
    (if (i32.eqz (local.get $ok))
      (then
        (call $appendWhole (local.get $structural))
        (call $appendPiece (i32.const 2))
        (call $appendWhole (local.get $maxDelta))
        (call $appendPiece (i32.const 3))
        (call $appendWhole (local.get $edge))
        (call $appendPiece (i32.const 4))
        (return (global.get $textLength))))
    (call $appendPiece (i32.const 5))
    (call $appendWhole (local.get $edge))
    (call $appendPiece (i32.const 6))
    (if (f64.gt (local.get $structural) (f64.const 0))
      (then (call $appendPiece (i32.const 7)) (call $appendWhole (local.get $structural)) (call $appendPiece (i32.const 8))))
    (call $appendPiece (i32.const 9))
    (call $appendWhole (local.get $maxDelta))
    (call $appendPiece (i32.const 10))
    (global.get $textLength))

  ;; One bilinear RGB sample of the RGBA bytes at $pixels, written as three
  ;; f64 at $out.
  (func $sample (param $pixels i32) (param $width i32) (param $height i32) (param $x f64) (param $y f64) (param $out i32)
    (local $fx f64) (local $fy f64) (local $x0 f64) (local $y0 f64) (local $tx f64) (local $ty f64)
    (local $o00 i32) (local $o10 i32) (local $o01 i32) (local $o11 i32) (local $channel i32) (local $top f64) (local $bottom f64)
    (local.set $fx (f64.min (f64.max (f64.sub (local.get $x) (f64.const 0.5)) (f64.const 0))
      (f64.sub (f64.convert_i32_s (local.get $width)) (f64.const 1.001))))
    (local.set $fy (f64.min (f64.max (f64.sub (local.get $y) (f64.const 0.5)) (f64.const 0))
      (f64.sub (f64.convert_i32_s (local.get $height)) (f64.const 1.001))))
    (local.set $x0 (f64.floor (local.get $fx)))
    (local.set $y0 (f64.floor (local.get $fy)))
    (local.set $tx (f64.sub (local.get $fx) (local.get $x0)))
    (local.set $ty (f64.sub (local.get $fy) (local.get $y0)))
    (local.set $o00 (i32.shl (i32.add (i32.mul (i32.trunc_f64_s (local.get $y0)) (local.get $width)) (i32.trunc_f64_s (local.get $x0))) (i32.const 2)))
    (local.set $o10 (i32.add (local.get $o00) (i32.const 4)))
    (local.set $o01 (i32.shl (i32.add (i32.mul (i32.add (i32.trunc_f64_s (local.get $y0)) (i32.const 1)) (local.get $width))
      (i32.trunc_f64_s (local.get $x0))) (i32.const 2)))
    (local.set $o11 (i32.add (local.get $o01) (i32.const 4)))
    (block $done (loop $channels
      (br_if $done (i32.ge_u (local.get $channel) (i32.const 3)))
      (local.set $top (f64.add
        (f64.mul (f64.convert_i32_u (i32.load8_u (i32.add (local.get $pixels) (i32.add (local.get $o00) (local.get $channel)))))
          (f64.sub (f64.const 1) (local.get $tx)))
        (f64.mul (f64.convert_i32_u (i32.load8_u (i32.add (local.get $pixels) (i32.add (local.get $o10) (local.get $channel)))))
          (local.get $tx))))
      (local.set $bottom (f64.add
        (f64.mul (f64.convert_i32_u (i32.load8_u (i32.add (local.get $pixels) (i32.add (local.get $o01) (local.get $channel)))))
          (f64.sub (f64.const 1) (local.get $tx)))
        (f64.mul (f64.convert_i32_u (i32.load8_u (i32.add (local.get $pixels) (i32.add (local.get $o11) (local.get $channel)))))
          (local.get $tx))))
      (f64.store (i32.add (local.get $out) (i32.shl (local.get $channel) (i32.const 3)))
        (f64.add (f64.mul (local.get $top) (f64.sub (f64.const 1) (local.get $ty))) (f64.mul (local.get $bottom) (local.get $ty))))
      (local.set $channel (i32.add (local.get $channel) (i32.const 1)))
      (br $channels))))

  ;; The projection of a sample onto the inside-to-outside colour axis.
  (func $project (param $sample i32) (param $inside i32) (param $axis i32) (param $denominator f64) (result f64)
    (f64.div
      (f64.add (f64.add
        (f64.mul (f64.sub (f64.load (local.get $sample)) (f64.load (local.get $inside))) (f64.load (local.get $axis)))
        (f64.mul (f64.sub (f64.load offset=8 (local.get $sample)) (f64.load offset=8 (local.get $inside))) (f64.load offset=8 (local.get $axis))))
        (f64.mul (f64.sub (f64.load offset=16 (local.get $sample)) (f64.load offset=16 (local.get $inside))) (f64.load offset=16 (local.get $axis))))
      (local.get $denominator)))

  ;; The first sustained crossing of the 0.5 midpoint among $count samples
  ;; (24 bytes each) as a fractional index; -1 when none. Sustained: the
  ;; next samples through one pixel stay past the midpoint.
  (func $crossing (param $samples i32) (param $count i32) (param $inside i32) (param $axis i32) (param $denominator f64) (result f64)
    (local $index i32) (local $later i32) (local $end i32) (local $sustained i32) (local $current f64) (local $previous f64)
    (if (f64.ge (call $project (local.get $samples) (local.get $inside) (local.get $axis) (local.get $denominator)) (f64.const 0.5))
      (then (return (f64.const 0))))
    (local.set $index (i32.const 1))
    (block $done (loop $samplesLoop
      (br_if $done (i32.ge_s (local.get $index) (local.get $count)))
      (local.set $current (call $project (i32.add (local.get $samples) (i32.mul (local.get $index) (i32.const 24)))
        (local.get $inside) (local.get $axis) (local.get $denominator)))
      (if (f64.ge (local.get $current) (f64.const 0.5))
        (then
          (local.set $sustained (i32.const 1))
          (local.set $end (select (i32.add (local.get $index) (i32.const 4)) (local.get $count)
            (i32.lt_s (i32.add (local.get $index) (i32.const 4)) (local.get $count))))
          (local.set $later (i32.add (local.get $index) (i32.const 1)))
          (block $checked (loop $check
            (br_if $checked (i32.ge_s (local.get $later) (local.get $end)))
            (if (f64.lt (call $project (i32.add (local.get $samples) (i32.mul (local.get $later) (i32.const 24)))
                  (local.get $inside) (local.get $axis) (local.get $denominator)) (f64.const 0.5))
              (then (local.set $sustained (i32.const 0)) (br $checked)))
            (local.set $later (i32.add (local.get $later) (i32.const 1)))
            (br $check)))
          (if (local.get $sustained)
            (then
              (local.set $previous (call $project (i32.add (local.get $samples) (i32.mul (i32.sub (local.get $index) (i32.const 1)) (i32.const 24)))
                (local.get $inside) (local.get $axis) (local.get $denominator)))
              (return (f64.add (f64.convert_i32_s (i32.sub (local.get $index) (i32.const 1)))
                (f64.div (f64.sub (f64.const 0.5) (local.get $previous)) (f64.sub (local.get $current) (local.get $previous)))))))))
      (local.set $index (i32.add (local.get $index) (i32.const 1)))
      (br $samplesLoop)))
    (f64.const -1))

  ;; The average Chrome colour of the samples with t from $low to $high, at
  ;; $out; 0 when no sample lies there.
  (func $window (param $samples i32) (param $count i32) (param $start f64) (param $low f64) (param $high f64) (param $out i32) (result i32)
    (local $index i32) (local $t f64) (local $n f64) (local $at i32)
    (f64.store (local.get $out) (f64.const 0))
    (f64.store offset=8 (local.get $out) (f64.const 0))
    (f64.store offset=16 (local.get $out) (f64.const 0))
    (block $done (loop $samplesLoop
      (br_if $done (i32.ge_s (local.get $index) (local.get $count)))
      (local.set $t (f64.add (local.get $start) (f64.mul (f64.convert_i32_s (local.get $index)) (f64.const 0.25))))
      (if (i32.eqz (i32.or (f64.lt (local.get $t) (local.get $low)) (f64.gt (local.get $t) (local.get $high))))
        (then
          (local.set $at (i32.add (local.get $samples) (i32.mul (local.get $index) (i32.const 24))))
          (f64.store (local.get $out) (f64.add (f64.load (local.get $out)) (f64.load (local.get $at))))
          (f64.store offset=8 (local.get $out) (f64.add (f64.load offset=8 (local.get $out)) (f64.load offset=8 (local.get $at))))
          (f64.store offset=16 (local.get $out) (f64.add (f64.load offset=16 (local.get $out)) (f64.load offset=16 (local.get $at))))
          (local.set $n (f64.add (local.get $n) (f64.const 1)))))
      (local.set $index (i32.add (local.get $index) (i32.const 1)))
      (br $samplesLoop)))
    (if (f64.eq (local.get $n) (f64.const 0)) (then (return (i32.const 0))))
    (f64.store (local.get $out) (f64.div (f64.load (local.get $out)) (local.get $n)))
    (f64.store offset=8 (local.get $out) (f64.div (f64.load offset=8 (local.get $out)) (local.get $n)))
    (f64.store offset=16 (local.get $out) (f64.div (f64.load offset=16 (local.get $out)) (local.get $n)))
    (i32.const 1))

  ;; Compares the rasters' contour crossings along $arcCount arcs (after
  ;; both pixel buffers of $length bytes in the input buffer).
  (func (export "arcs") (param $length i32) (param $width i32) (param $height i32) (param $arcCount i32)
    (local $sandomPixels i32) (local $chromePixels i32) (local $arcs i32) (local $arc i32) (local $record i32)
    (local $cx f64) (local $cy f64) (local $r f64) (local $a1 f64) (local $angle f64)
    (local $start f64) (local $end f64) (local $steps i32) (local $dx f64) (local $dy f64) (local $index i32)
    (local $t f64) (local $x f64) (local $y f64) (local $count i32) (local $chrome i32) (local $sandom i32)
    (local $inside i32) (local $outside i32) (local $axis i32) (local $contrast f64) (local $denominator f64)
    (local $chromeIndex f64) (local $sandomIndex f64) (local $chromeT f64) (local $sandomT f64) (local $divergence f64)
    (local.set $sandomPixels (global.get $INPUT))
    (local.set $chromePixels (i32.add (global.get $INPUT) (local.get $length)))
    (local.set $arcs (i32.and (i32.add (i32.add (local.get $chromePixels) (local.get $length)) (i32.const 7)) (i32.const -8)))
    (local.set $inside (global.get $scratch))
    (local.set $outside (i32.add (local.get $inside) (i32.const 24)))
    (local.set $axis (i32.add (local.get $inside) (i32.const 48)))
    (global.set $measured (f64.const 0))
    (global.set $skipped (f64.const 0))
    (global.set $maxDivergence (f64.const 0))
    (global.set $worstArc (i32.const -1))
    (block $arcsDone (loop $arcLoop
      (br_if $arcsDone (i32.ge_u (local.get $arc) (local.get $arcCount)))
      (local.set $record (i32.add (local.get $arcs) (i32.mul (local.get $arc) (i32.const 40))))
      (local.set $cx (f64.load (local.get $record)))
      (local.set $cy (f64.load offset=8 (local.get $record)))
      (local.set $r (f64.load offset=16 (local.get $record)))
      (local.set $angle (f64.load offset=24 (local.get $record)))
      (local.set $a1 (f64.load offset=32 (local.get $record)))
      ;; Scan window: 4 pixels inside the arc to 1.5 r + 3 beyond it.
      (local.set $start (f64.max (f64.const 0.5) (f64.sub (local.get $r) (f64.const 4))))
      (local.set $end (f64.add (f64.mul (local.get $r) (f64.const 1.5)) (f64.const 3)))
      (local.set $steps (i32.add (i32.trunc_sat_f64_s (f64.floor (f64.div (f64.sub (local.get $end) (local.get $start)) (f64.const 0.25)))) (i32.const 1)))
      (local.set $chrome (i32.add (local.get $inside) (i32.const 80)))
      (local.set $sandom (i32.add (local.get $chrome) (i32.mul (select (local.get $steps) (i32.const 0) (i32.gt_s (local.get $steps) (i32.const 0))) (i32.const 24))))
      (call $ensure (i32.add (local.get $sandom) (i32.mul (select (local.get $steps) (i32.const 0) (i32.gt_s (local.get $steps) (i32.const 0))) (i32.const 24))))
      (block $raysDone (loop $rays
        (br_if $raysDone (i32.eqz (f64.le (local.get $angle) (f64.add (local.get $a1) (f64.const 1e-9)))))
        (local.set $dx (call $cos (local.get $angle)))
        (local.set $dy (call $sin (local.get $angle)))
        (local.set $count (i32.const 0))
        (local.set $index (i32.const 0))
        (block $sampled (loop $samples
          (br_if $sampled (i32.ge_s (local.get $index) (local.get $steps)))
          (local.set $t (f64.add (local.get $start) (f64.mul (f64.convert_i32_s (local.get $index)) (f64.const 0.25))))
          (local.set $x (f64.add (local.get $cx) (f64.mul (local.get $dx) (local.get $t))))
          (local.set $y (f64.add (local.get $cy) (f64.mul (local.get $dy) (local.get $t))))
          (br_if $sampled (i32.or (i32.or (f64.lt (local.get $x) (f64.const 0.5)) (f64.lt (local.get $y) (f64.const 0.5)))
            (i32.or (f64.gt (local.get $x) (f64.sub (f64.convert_i32_s (local.get $width)) (f64.const 0.5)))
              (f64.gt (local.get $y) (f64.sub (f64.convert_i32_s (local.get $height)) (f64.const 0.5))))))
          (call $sample (local.get $chromePixels) (local.get $width) (local.get $height) (local.get $x) (local.get $y)
            (i32.add (local.get $chrome) (i32.mul (local.get $count) (i32.const 24))))
          (call $sample (local.get $sandomPixels) (local.get $width) (local.get $height) (local.get $x) (local.get $y)
            (i32.add (local.get $sandom) (i32.mul (local.get $count) (i32.const 24))))
          (local.set $count (i32.add (local.get $count) (i32.const 1)))
          (local.set $index (i32.add (local.get $index) (i32.const 1)))
          (br $samples)))
        (block $ray
          (if (f64.lt (f64.convert_i32_s (local.get $count)) (f64.mul (f64.convert_i32_s (local.get $steps)) (f64.const 0.6)))
            (then (global.set $skipped (f64.add (global.get $skipped) (f64.const 1))) (br $ray)))
          (if (i32.or
                (i32.eqz (call $window (local.get $chrome) (local.get $count) (local.get $start)
                  (f64.sub (local.get $r) (f64.const 3.5)) (f64.sub (local.get $r) (f64.const 1.5)) (local.get $inside)))
                (i32.eqz (call $window (local.get $chrome) (local.get $count) (local.get $start)
                  (f64.add (local.get $r) (f64.const 1.5)) (f64.add (local.get $r) (f64.const 3.5)) (local.get $outside))))
            (then (global.set $skipped (f64.add (global.get $skipped) (f64.const 1))) (br $ray)))
          (f64.store (local.get $axis) (f64.sub (f64.load (local.get $outside)) (f64.load (local.get $inside))))
          (f64.store offset=8 (local.get $axis) (f64.sub (f64.load offset=8 (local.get $outside)) (f64.load offset=8 (local.get $inside))))
          (f64.store offset=16 (local.get $axis) (f64.sub (f64.load offset=16 (local.get $outside)) (f64.load offset=16 (local.get $inside))))
          (local.set $contrast (f64.max (f64.max (f64.abs (f64.load (local.get $axis))) (f64.abs (f64.load offset=8 (local.get $axis))))
            (f64.abs (f64.load offset=16 (local.get $axis)))))
          (if (f64.lt (local.get $contrast) (f64.const 32))
            (then (global.set $skipped (f64.add (global.get $skipped) (f64.const 1))) (br $ray)))
          (local.set $denominator (f64.add (f64.add
            (f64.mul (f64.load (local.get $axis)) (f64.load (local.get $axis)))
            (f64.mul (f64.load offset=8 (local.get $axis)) (f64.load offset=8 (local.get $axis))))
            (f64.mul (f64.load offset=16 (local.get $axis)) (f64.load offset=16 (local.get $axis)))))
          (local.set $chromeIndex (call $crossing (local.get $chrome) (local.get $count) (local.get $inside) (local.get $axis) (local.get $denominator)))
          (if (f64.lt (local.get $chromeIndex) (f64.const 0))
            (then (global.set $skipped (f64.add (global.get $skipped) (f64.const 1))) (br $ray)))
          (local.set $chromeT (f64.add (local.get $start) (f64.mul (local.get $chromeIndex) (f64.const 0.25))))
          (if (f64.gt (f64.abs (f64.sub (local.get $chromeT) (local.get $r))) (f64.const 2.5))
            (then (global.set $skipped (f64.add (global.get $skipped) (f64.const 1))) (br $ray)))
          (local.set $sandomIndex (call $crossing (local.get $sandom) (local.get $count) (local.get $inside) (local.get $axis) (local.get $denominator)))
          (local.set $sandomT
            (if (result f64) (f64.lt (local.get $sandomIndex) (f64.const 0))
              (then (f64.add (local.get $start) (f64.mul (f64.convert_i32_s (i32.sub (local.get $count) (i32.const 1))) (f64.const 0.25))))
              (else (f64.add (local.get $start) (f64.mul (local.get $sandomIndex) (f64.const 0.25))))))
          (local.set $divergence (f64.abs (f64.sub (local.get $sandomT) (local.get $chromeT))))
          (global.set $measured (f64.add (global.get $measured) (f64.const 1)))
          (if (f64.gt (local.get $divergence) (global.get $maxDivergence))
            (then
              (global.set $maxDivergence (local.get $divergence))
              (global.set $worstArc (local.get $arc))
              (global.set $worstAngle (call $round (f64.div (f64.mul (local.get $angle) (f64.const 180)) (f64.const 3.141592653589793))))
              (global.set $worstChrome (f64.div (call $round (f64.mul (local.get $chromeT) (f64.const 100))) (f64.const 100)))
              (global.set $worstSandom (f64.div (call $round (f64.mul (local.get $sandomT) (f64.const 100))) (f64.const 100))))))
        (local.set $angle (f64.add (local.get $angle) (f64.const 0.08726646259971647)))
        (br $rays)))
      (local.set $arc (i32.add (local.get $arc) (i32.const 1)))
      (br $arcLoop))))
)
