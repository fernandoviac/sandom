;; Text ink check: the decisions of the glyph ink comparison
;; (design/parity-methodology.md, "Text truth checks") around the outline coverage of
;; core/build/text-ink-reference.wat.
;;
;; A verification instrument, not a renderer path. It shares nothing with
;; the renderer: its glyph field key repeats the arithmetic of
;; core/engine/glyph-atlas.watpart so that a defect there stays visible.
;;
;; Glyph placement. `glyph_placement` gives the transform that places one
;; glyph of a text command in device pixels (the glyph's placement in the
;; run, then the command's affine, as the renderer applies them in f32),
;; and the key of the glyph's distance field in the renderer's atlas.
;;
;; Verdict. `check_begin` lays out the regions of one comparison of
;; width × height pixels and a number of text layers; `check_region`
;; gives their addresses. The binding copies the text-free page, Sandom's
;; pixels, each layer's color and, one envelope at a time, each layer's
;; lower and upper coverage. The kernels composite each layer's coverage,
;; in its color, over the text-free page (8-bit sRGB channels,
;; source-over), widen the result by the 8-bit step and, where a glyph's
;; band reaches, by its sampling resolution, and list the glyph pixels with
;; a color channel outside the bounds.
;;
;; Regions (check_region ids): 0 text-free RGBA8, 1 Sandom RGBA8, 2 reach
;; (f32, 1 where a glyph's full envelope reaches), 3 layer colors (4 f64
;; each), 4 layer lower coverage (f32, one raster per layer), 5 layer upper
;; coverage, 6 low bound RGBA8, 7 high bound RGBA8, 8 truth RGBA8, 9 pixel
;; list (u32), 10 clip records, 11 envelope lower (f32), 12 envelope upper
;; (f32), 13 clip coverage (f32), 14 failed flags (u8), 15 approvals (u8:
;; 0 none, 255 overlapping, k + 1 the mechanism k).
;;
;; Argument checks and messages. The check functions of the SVG and text
;; references return 0, or the id of the message template of the first
;; failed rule (negative where a result shares the value). `message`
;; expands a template: bytes 1 to 9 stand for the arguments that the
;; binding packs at `message_input` (u32 count, then each argument as u32
;; byte length and UTF-8 bytes), byte 10 for the found text and byte 11 for
;; the decimal number that the last check gave. `message_kind` names the
;; error class: 1 TypeError, 2 RangeError, 0 Error.
(module
  (memory (export "memory") 1)

  (global $OUTPUT i32 (i32.const 0)) (; host ;)
  (global $REGION_TABLE i32 (i32.const 128))
  (global $REGION_COUNT i32 (i32.const 16))
  (global $CLIP_FIELDS i32 (i32.const 14)) (; host ;)
  ;; Half an 8-bit step (0.5 / 255) and the envelope sub-rows per pixel.
  (global $INK_QUANTIZATION f64 (f64.const 0.00196078431372549))
  (global $ENVELOPE_SUB_ROWS f64 (f64.const 256))
  (global $SYNTHETIC_OBLIQUE_SKEW f64 (f64.const 0.25))
  (global $MSDF_RANGE f64 (f64.const 6))
  ;; TEXT_FIELD_REACH_PX (0.95) / (0.5 × MSDF_RANGE).
  (global $FIELD_REACH_PER_RANGE f64 (f64.const 0.31666666666666665))

  (global $pixels (mut i32) (i32.const 0))
  (global $width (mut i32) (i32.const 0))
  (global $height (mut i32) (i32.const 0))
  (global $layers (mut i32) (i32.const 0))
  ;; The comparison regions start above the message templates; the message
  ;; input and output follow the regions.
  (global $REGIONS_START i32 (i32.const 16384))
  (global $freeBase (mut i32) (i32.const 16384))

  (func $ensure (param $end i32) (result i32)
    (local $needed i32) (local $current i32)
    (local.set $needed (i32.shr_u (i32.add (local.get $end) (i32.const 65535)) (i32.const 16)))
    (local.set $current (memory.size))
    (if (i32.gt_u (local.get $needed) (local.get $current))
      (then
        (if (i32.eq (memory.grow (i32.sub (local.get $needed) (local.get $current))) (i32.const -1))
          (then (return (i32.const 0))))))
    (i32.const 1))

  (func $f32 (param $value f64) (result f64) (f64.promote_f32 (f32.demote_f64 (local.get $value))))

  (func (export "output_base") (result i32) (global.get $OUTPUT))

  ;; log2 with the rounding of ECMAScript Math.log2 (fdlibm).
  (func $log2 (param $size f64) (result f64)
    (local $bits i64) (local $high i32) (local $exponent i32)
    (local $fraction f64) (local $halfSquare f64) (local $ratio f64)
    (local $square f64) (local $fourth f64) (local $remainder f64)
    (local $highPart f64) (local $lowPart f64) (local $valueHigh f64) (local $valueLow f64) (local $sum f64)
    (local.set $bits (i64.reinterpret_f64 (local.get $size)))
    (local.set $high (i32.wrap_i64 (i64.shr_u (local.get $bits) (i64.const 32))))
    (local.set $high (i32.add (local.get $high) (i32.const 0x95f62)))
    (local.set $exponent (i32.sub (i32.shr_u (local.get $high) (i32.const 20)) (i32.const 1023)))
    (local.set $high (i32.add (i32.and (local.get $high) (i32.const 0xfffff)) (i32.const 0x3fe6a09e)))
    (local.set $fraction (f64.sub (f64.reinterpret_i64 (i64.or
      (i64.shl (i64.extend_i32_u (local.get $high)) (i64.const 32))
      (i64.and (local.get $bits) (i64.const 0xffffffff)))) (f64.const 1)))
    (local.set $halfSquare (f64.mul (f64.mul (f64.const 0.5) (local.get $fraction)) (local.get $fraction)))
    (local.set $ratio (f64.div (local.get $fraction) (f64.add (f64.const 2) (local.get $fraction))))
    (local.set $square (f64.mul (local.get $ratio) (local.get $ratio)))
    (local.set $fourth (f64.mul (local.get $square) (local.get $square)))
    (local.set $remainder (f64.add
      (f64.mul (local.get $fourth) (f64.add (f64.const 3.999999999940941908e-1)
        (f64.mul (local.get $fourth) (f64.add (f64.const 2.222219843214978396e-1)
          (f64.mul (local.get $fourth) (f64.const 1.531383769920937332e-1))))))
      (f64.mul (local.get $square) (f64.add (f64.const 6.666666666666735130e-1)
        (f64.mul (local.get $fourth) (f64.add (f64.const 2.857142874366239149e-1)
          (f64.mul (local.get $fourth) (f64.add (f64.const 1.818357216161805012e-1)
            (f64.mul (local.get $fourth) (f64.const 1.479819860511658591e-1))))))))))
    (local.set $highPart (f64.reinterpret_i64 (i64.and
      (i64.reinterpret_f64 (f64.sub (local.get $fraction) (local.get $halfSquare))) (i64.const 0xffffffff00000000))))
    (local.set $lowPart (f64.add (f64.sub (f64.sub (local.get $fraction) (local.get $highPart)) (local.get $halfSquare))
      (f64.mul (local.get $ratio) (f64.add (local.get $halfSquare) (local.get $remainder)))))
    (local.set $valueHigh (f64.mul (local.get $highPart) (f64.const 1.44269504072144627571)))
    (local.set $valueLow (f64.add
      (f64.mul (f64.add (local.get $lowPart) (local.get $highPart)) (f64.const 1.67517131648865118353e-10))
      (f64.mul (local.get $lowPart) (f64.const 1.44269504072144627571))))
    (local.set $sum (f64.add (f64.convert_i32_s (local.get $exponent)) (local.get $valueHigh)))
    (f64.add (local.get $sum) (f64.add (local.get $valueLow)
      (f64.add (f64.sub (f64.convert_i32_s (local.get $exponent)) (local.get $sum)) (local.get $valueHigh)))))

  ;; The atlas size class of a CSS font size: ceil(4 log2 max(size, 1)).
  (func $sizeClass (param $size f64) (result i32)
    (if (i32.eqz (f64.ge (local.get $size) (f64.const 1))) (then (return (i32.const 0))))
    (i32.trunc_sat_f64_u (f64.ceil (f64.mul (f64.const 4) (call $log2 (local.get $size))))))

  (func $powerOfTwo (param $exponent i32) (result f64)
    (f64.reinterpret_i64 (i64.shl (i64.extend_i32_s (i32.add (local.get $exponent) (i32.const 1023))) (i64.const 52))))

  ;; 2^(quarter / 4) for a whole number of quarters.
  (func $quarterPower (param $quarter i32) (result f64)
    (local $fraction i32)
    (local.set $fraction (i32.and (local.get $quarter) (i32.const 3)))
    (f64.mul (call $powerOfTwo (i32.shr_s (local.get $quarter) (i32.const 2)))
      (select (f64.const 1.681792830507429) (select (f64.const 1.4142135623730951)
        (select (f64.const 1.189207115002721) (f64.const 1) (local.get $fraction))
        (i32.eq (local.get $fraction) (i32.const 2))) (i32.eq (local.get $fraction) (i32.const 3)))))

  ;; The transform of one glyph and the key of its distance field. Output at
  ;; output_base: six f64 transform values [a, b, c, d, e, f], the field
  ;; size and the minimum font units per field texel. $glyphPosition is the
  ;; glyph's x from the run's origin and $glyphInkY its height above the
  ;; baseline (its HarfBuzz y offset), both in CSS px.
  (func (export "glyph_placement")
    (param $fontSize f64) (param $deviceScale f64) (param $unitsPerEm f64) (param $oblique i32)
    (param $textX f64) (param $textY f64) (param $baseline f64) (param $glyphPosition f64) (param $glyphInkY f64)
    (param $hasTransform i32) (param $a f64) (param $b f64) (param $c f64) (param $d f64) (param $e f64) (param $f f64)
    (local $scale f64) (local $pa f64) (local $pb f64) (local $pc f64) (local $pd f64) (local $pe f64) (local $pf f64)
    (local $class i32)
    (local.set $scale (f64.div (f64.mul (local.get $fontSize) (local.get $deviceScale)) (local.get $unitsPerEm)))
    ;; Font units are y-up; the raster is y-down. A synthetic oblique skews
    ;; about the baseline: x gains 0.25 of the height above it.
    (local.set $pa (local.get $scale))
    (local.set $pb (f64.const 0))
    (local.set $pc (if (result f64) (local.get $oblique)
      (then (f64.mul (global.get $SYNTHETIC_OBLIQUE_SKEW) (local.get $scale))) (else (f64.const 0))))
    (local.set $pd (f64.neg (local.get $scale)))
    (local.set $pe (call $f32 (f64.add (call $f32 (f64.mul (local.get $textX) (local.get $deviceScale)))
      (call $f32 (f64.mul (local.get $glyphPosition) (local.get $deviceScale))))))
    (local.set $pf (call $f32 (f64.sub
      (call $f32 (f64.add (call $f32 (call $f32 (f64.mul (local.get $textY) (local.get $deviceScale))))
        (call $f32 (f64.mul (local.get $baseline) (local.get $deviceScale)))))
      (call $f32 (f64.mul (local.get $glyphInkY) (local.get $deviceScale))))))
    ;; The oblique skews about the run's baseline: a raised glyph moves
    ;; right by the skew of its height.
    (if (local.get $oblique)
      (then (local.set $pe (call $f32 (f64.add (local.get $pe)
        (call $f32 (f64.mul (global.get $SYNTHETIC_OBLIQUE_SKEW)
          (f64.mul (local.get $glyphInkY) (local.get $deviceScale)))))))))
    (if (local.get $hasTransform)
      (then
        (f64.store offset=0 (global.get $OUTPUT)
          (f64.add (f64.mul (local.get $a) (local.get $pa)) (f64.mul (local.get $c) (local.get $pb))))
        (f64.store offset=8 (global.get $OUTPUT)
          (f64.add (f64.mul (local.get $b) (local.get $pa)) (f64.mul (local.get $d) (local.get $pb))))
        (f64.store offset=16 (global.get $OUTPUT)
          (f64.add (f64.mul (local.get $a) (local.get $pc)) (f64.mul (local.get $c) (local.get $pd))))
        (f64.store offset=24 (global.get $OUTPUT)
          (f64.add (f64.mul (local.get $b) (local.get $pc)) (f64.mul (local.get $d) (local.get $pd))))
        (f64.store offset=32 (global.get $OUTPUT)
          (f64.add (f64.add (f64.mul (local.get $a) (local.get $pe)) (f64.mul (local.get $c) (local.get $pf)))
            (call $f32 (f64.mul (local.get $e) (local.get $deviceScale)))))
        (f64.store offset=40 (global.get $OUTPUT)
          (f64.add (f64.add (f64.mul (local.get $b) (local.get $pe)) (f64.mul (local.get $d) (local.get $pf)))
            (call $f32 (f64.mul (local.get $f) (local.get $deviceScale))))))
      (else
        (f64.store offset=0 (global.get $OUTPUT) (local.get $pa))
        (f64.store offset=8 (global.get $OUTPUT) (local.get $pb))
        (f64.store offset=16 (global.get $OUTPUT) (local.get $pc))
        (f64.store offset=24 (global.get $OUTPUT) (local.get $pd))
        (f64.store offset=32 (global.get $OUTPUT) (local.get $pe))
        (f64.store offset=40 (global.get $OUTPUT) (local.get $pf))))
    (local.set $class (call $sizeClass (local.get $fontSize)))
    (f64.store offset=48 (global.get $OUTPUT)
      (f64.min (f64.const 256) (f64.max (f64.const 48)
        (f64.add (call $powerOfTwo (i32.div_s (i32.add (local.get $class) (i32.const 3)) (i32.const 4)))
          (f64.mul (f64.const 2) (global.get $MSDF_RANGE))))))
    (f64.store offset=56 (global.get $OUTPUT)
      (f64.div (f64.mul (global.get $FIELD_REACH_PER_RANGE) (local.get $unitsPerEm))
        (call $quarterPower (i32.sub (local.get $class) (i32.const 1))))))

  (func $region (param $id i32) (result i32)
    (i32.load (i32.add (global.get $REGION_TABLE) (i32.shl (local.get $id) (i32.const 2)))))

  (func (export "check_region") (param $id i32) (result i32)
    (if (i32.ge_u (local.get $id) (global.get $REGION_COUNT)) (then (return (i32.const -1))))
    (call $region (local.get $id)))

  ;; Lays out the regions of a comparison of $width × $height pixels with
  ;; $layers text layers and up to $clips clip records. Returns 0, or -2
  ;; when the memory cannot grow.
  (func (export "check_begin") (param $width i32) (param $height i32) (param $layerCount i32) (param $clips i32) (result i32)
    (local $pixels i32) (local $cursor i32) (local $id i32) (local $bytes i32)
    (local.set $pixels (i32.mul (local.get $width) (local.get $height)))
    (global.set $pixels (local.get $pixels))
    (global.set $width (local.get $width))
    (global.set $height (local.get $height))
    (global.set $layers (local.get $layerCount))
    (local.set $cursor (global.get $REGIONS_START))
    (block $done (loop $regions
      (br_if $done (i32.ge_u (local.get $id) (global.get $REGION_COUNT)))
      (i32.store (i32.add (global.get $REGION_TABLE) (i32.shl (local.get $id) (i32.const 2))) (local.get $cursor))
      (local.set $bytes
        (block $size (result i32)
          (drop (br_if $size (i32.shl (local.get $pixels) (i32.const 2))
            (i32.or (i32.le_u (local.get $id) (i32.const 2))
              (i32.and (i32.ge_u (local.get $id) (i32.const 6)) (i32.le_u (local.get $id) (i32.const 9))))))
          (drop (br_if $size (i32.shl (local.get $layerCount) (i32.const 5)) (i32.eq (local.get $id) (i32.const 3))))
          (drop (br_if $size (i32.mul (i32.shl (local.get $pixels) (i32.const 2)) (local.get $layerCount))
            (i32.le_u (local.get $id) (i32.const 5))))
          (drop (br_if $size (i32.mul (local.get $clips) (i32.mul (global.get $CLIP_FIELDS) (i32.const 8)))
            (i32.eq (local.get $id) (i32.const 10))))
          (drop (br_if $size (i32.shl (local.get $pixels) (i32.const 2)) (i32.le_u (local.get $id) (i32.const 13))))
          (local.get $pixels)))
      (local.set $cursor (i32.and (i32.add (i32.add (local.get $cursor) (local.get $bytes)) (i32.const 15)) (i32.const -16)))
      (local.set $id (i32.add (local.get $id) (i32.const 1)))
      (br $regions)))
    (if (i32.eqz (call $ensure (local.get $cursor))) (then (return (i32.const -2))))
    (global.set $freeBase (local.get $cursor))
    (memory.fill (call $region (i32.const 14)) (i32.const 0) (local.get $pixels))
    (memory.fill (call $region (i32.const 15)) (i32.const 0) (local.get $pixels))
    (i32.const 0))

  ;; The share of each device pixel inside every clip rectangle (CSS
  ;; pixels). A clip record holds x, y, width, height, one when it has an
  ;; affine, one when it has a path mask, and its eight corner radii.
  ;; Returns 0, or -1 when a clip is rounded, transformed or a path: the
  ;; reference models rectangular clips only.
  (func (export "check_clip_coverage") (param $count i32) (param $deviceScale f64) (result i32)
    (local $clip i32) (local $record i32) (local $radius i32) (local $coverage i32)
    (local $left f64) (local $top f64) (local $right f64) (local $bottom f64)
    (local $x i32) (local $y i32) (local $rows f64) (local $columns f64) (local $at i32)
    (local.set $coverage (call $region (i32.const 13)))
    (local.set $at (i32.const 0))
    (block $filled (loop $fill
      (br_if $filled (i32.ge_u (local.get $at) (global.get $pixels)))
      (f32.store (i32.add (local.get $coverage) (i32.shl (local.get $at) (i32.const 2))) (f32.const 1))
      (local.set $at (i32.add (local.get $at) (i32.const 1)))
      (br $fill)))
    (block $done (loop $clips
      (br_if $done (i32.ge_u (local.get $clip) (local.get $count)))
      (local.set $record (i32.add (call $region (i32.const 10))
        (i32.mul (local.get $clip) (i32.mul (global.get $CLIP_FIELDS) (i32.const 8)))))
      (if (i32.or (f64.ne (f64.load offset=32 (local.get $record)) (f64.const 0))
            (f64.ne (f64.load offset=40 (local.get $record)) (f64.const 0)))
        (then (return (i32.const -1))))
      (local.set $radius (i32.const 0))
      (block $radii (loop $radiusLoop
        (br_if $radii (i32.ge_u (local.get $radius) (i32.const 8)))
        (if (f64.ne (f64.load offset=48 (i32.add (local.get $record) (i32.shl (local.get $radius) (i32.const 3))))
              (f64.const 0))
          (then (return (i32.const -1))))
        (local.set $radius (i32.add (local.get $radius) (i32.const 1)))
        (br $radiusLoop)))
      (local.set $left (f64.mul (f64.load offset=0 (local.get $record)) (local.get $deviceScale)))
      (local.set $top (f64.mul (f64.load offset=8 (local.get $record)) (local.get $deviceScale)))
      (local.set $right (f64.add (local.get $left) (f64.mul (f64.load offset=16 (local.get $record)) (local.get $deviceScale))))
      (local.set $bottom (f64.add (local.get $top) (f64.mul (f64.load offset=24 (local.get $record)) (local.get $deviceScale))))
      (local.set $y (i32.const 0))
      (block $rowsDone (loop $rowLoop
        (br_if $rowsDone (i32.ge_u (local.get $y) (global.get $height)))
        (local.set $rows (call $jsMax (f64.const 0)
          (f64.sub (call $jsMin (f64.convert_i32_u (i32.add (local.get $y) (i32.const 1))) (local.get $bottom))
            (call $jsMax (f64.convert_i32_u (local.get $y)) (local.get $top)))))
        (local.set $x (i32.const 0))
        (block $columnsDone (loop $columnLoop
          (br_if $columnsDone (i32.ge_u (local.get $x) (global.get $width)))
          (local.set $columns (call $jsMax (f64.const 0)
            (f64.sub (call $jsMin (f64.convert_i32_u (i32.add (local.get $x) (i32.const 1))) (local.get $right))
              (call $jsMax (f64.convert_i32_u (local.get $x)) (local.get $left)))))
          (local.set $at (i32.add (local.get $coverage)
            (i32.shl (i32.add (i32.mul (local.get $y) (global.get $width)) (local.get $x)) (i32.const 2))))
          (f32.store (local.get $at) (f32.demote_f64 (f64.mul (f64.promote_f32 (f32.load (local.get $at)))
            (f64.mul (local.get $rows) (local.get $columns)))))
          (local.set $x (i32.add (local.get $x) (i32.const 1)))
          (br $columnLoop)))
        (local.set $y (i32.add (local.get $y) (i32.const 1)))
        (br $rowLoop)))
      (local.set $clip (i32.add (local.get $clip) (i32.const 1)))
      (br $clips)))
    (i32.const 0))

  ;; ECMAScript Math.min and Math.max of two values.
  (func $jsMin (param $left f64) (param $right f64) (result f64) (f64.min (local.get $left) (local.get $right)))
  (func $jsMax (param $left f64) (param $right f64) (result f64) (f64.max (local.get $left) (local.get $right)))

  ;; Multiplies the envelope's lower and upper coverage by the clip coverage.
  (func (export "check_clip_envelope")
    (local $at i32) (local $offset i32)
    (block $done (loop $pixels
      (br_if $done (i32.ge_u (local.get $at) (global.get $pixels)))
      (local.set $offset (i32.shl (local.get $at) (i32.const 2)))
      (f32.store (i32.add (call $region (i32.const 11)) (local.get $offset))
        (f32.mul (f32.load (i32.add (call $region (i32.const 11)) (local.get $offset)))
          (f32.load (i32.add (call $region (i32.const 13)) (local.get $offset)))))
      (f32.store (i32.add (call $region (i32.const 12)) (local.get $offset))
        (f32.mul (f32.load (i32.add (call $region (i32.const 12)) (local.get $offset)))
          (f32.load (i32.add (call $region (i32.const 13)) (local.get $offset)))))
      (local.set $at (i32.add (local.get $at) (i32.const 1)))
      (br $pixels))))

  (func $layerCoverage (param $region i32) (param $layer i32) (param $pixel i32) (result f64)
    (f64.promote_f32 (f32.load (i32.add (call $region (local.get $region))
      (i32.shl (i32.add (i32.mul (local.get $layer) (global.get $pixels)) (local.get $pixel)) (i32.const 2))))))

  ;; Marks the pixels the layers' full envelopes reach (layer lower and
  ;; upper regions hold the full envelopes).
  (func (export "check_reach")
    (local $pixel i32) (local $layer i32) (local $lower f64) (local $upper f64)
    (block $done (loop $pixels
      (br_if $done (i32.ge_u (local.get $pixel) (global.get $pixels)))
      (f32.store (i32.add (call $region (i32.const 2)) (i32.shl (local.get $pixel) (i32.const 2))) (f32.const 0))
      (local.set $layer (i32.const 0))
      (block $layersDone (loop $layers
        (br_if $layersDone (i32.ge_u (local.get $layer) (global.get $layers)))
        (local.set $lower (call $layerCoverage (i32.const 4) (local.get $layer) (local.get $pixel)))
        (local.set $upper (call $layerCoverage (i32.const 5) (local.get $layer) (local.get $pixel)))
        (if (i32.or (f64.gt (f64.sub (local.get $upper) (local.get $lower)) (f64.const 0)) (f64.gt (local.get $upper) (f64.const 0)))
          (then (f32.store (i32.add (call $region (i32.const 2)) (i32.shl (local.get $pixel) (i32.const 2))) (f32.const 1))))
        (local.set $layer (i32.add (local.get $layer) (i32.const 1)))
        (br $layers)))
      (local.set $pixel (i32.add (local.get $pixel) (i32.const 1)))
      (br $pixels))))

  ;; One channel of the layers composited over the text-free page at a
  ;; pixel, with the coverage of $region.
  (func $composite (param $region i32) (param $pixel i32) (param $channel i32) (result f64)
    (local $value f64) (local $layer i32) (local $amount f64) (local $color i32)
    (local.set $value (f64.div (f64.convert_i32_u (i32.load8_u (i32.add (call $region (i32.const 0))
      (i32.add (i32.shl (local.get $pixel) (i32.const 2)) (local.get $channel))))) (f64.const 255)))
    (if (i32.eq (local.get $channel) (i32.const 3)) (then (return (local.get $value))))
    (block $done (loop $layers
      (br_if $done (i32.ge_u (local.get $layer) (global.get $layers)))
      (local.set $color (i32.add (call $region (i32.const 3)) (i32.shl (local.get $layer) (i32.const 5))))
      (local.set $amount (f64.mul (call $layerCoverage (local.get $region) (local.get $layer) (local.get $pixel))
        (f64.load offset=24 (local.get $color))))
      (if (f64.ne (local.get $amount) (f64.const 0))
        (then
          (local.set $value (f64.add (local.get $value)
            (f64.mul (f64.sub (f64.load (i32.add (local.get $color) (i32.shl (local.get $channel) (i32.const 3))))
              (local.get $value)) (local.get $amount))))))
      (local.set $layer (i32.add (local.get $layer) (i32.const 1)))
      (br $layers)))
    (local.get $value))

  (func $byteBound (param $value f64) (result i32)
    (i32.trunc_sat_f64_u (f64.max (f64.const 0) (f64.min (f64.const 255) (local.get $value)))))

  ;; Checks Sandom's pixels against the bounds of the envelope in the layer
  ;; regions and writes the listed glyph pixels; returns their count.
  ;; $mode 0, the full envelope: stores the bounds of every pixel and marks
  ;; and lists the failed glyph pixels. $mode 1, the zero-mechanism
  ;; envelope: lists the glyph pixels outside it that did not fail and
  ;; marks them overlapping. $mode k + 2, the envelope with mechanism k
  ;; off: lists those pixels and gives each overlapping one to mechanism k.
  (func (export "check_outside") (param $mode i32) (result i32)
    (local $pixel i32) (local $channel i32) (local $low f64) (local $high f64) (local $margin f64)
    (local $lowBound i32) (local $highBound i32) (local $value i32) (local $outside i32) (local $count i32)
    (local $glyph i32) (local $at i32)
    (block $done (loop $pixels
      (br_if $done (i32.ge_u (local.get $pixel) (global.get $pixels)))
      (local.set $glyph (f32.eq (f32.load (i32.add (call $region (i32.const 2)) (i32.shl (local.get $pixel) (i32.const 2))))
        (f32.const 1)))
      (if (i32.or (i32.eqz (local.get $mode)) (local.get $glyph))
        (then
          (local.set $margin (f64.add (global.get $INK_QUANTIZATION)
            (f64.div (f64.promote_f32 (f32.load (i32.add (call $region (i32.const 2)) (i32.shl (local.get $pixel) (i32.const 2)))))
              (global.get $ENVELOPE_SUB_ROWS))))
          (local.set $outside (i32.const 0))
          (local.set $channel (i32.const 0))
          (block $channelsDone (loop $channels
            (br_if $channelsDone (i32.ge_u (local.get $channel) (i32.const 4)))
            (local.set $low (call $composite (i32.const 4) (local.get $pixel) (local.get $channel)))
            (local.set $high (call $composite (i32.const 5) (local.get $pixel) (local.get $channel)))
            (local.set $lowBound (call $byteBound (f64.ceil (f64.mul (f64.const 255)
              (f64.sub (f64.min (local.get $low) (local.get $high)) (local.get $margin))))))
            (local.set $highBound (call $byteBound (f64.floor (f64.mul (f64.const 255)
              (f64.add (f64.max (local.get $low) (local.get $high)) (local.get $margin))))))
            (local.set $at (i32.add (i32.shl (local.get $pixel) (i32.const 2)) (local.get $channel)))
            (if (i32.eqz (local.get $mode))
              (then
                (i32.store8 (i32.add (call $region (i32.const 6)) (local.get $at)) (local.get $lowBound))
                (i32.store8 (i32.add (call $region (i32.const 7)) (local.get $at)) (local.get $highBound))))
            (if (i32.lt_u (local.get $channel) (i32.const 3))
              (then
                (local.set $value (i32.load8_u (i32.add (call $region (i32.const 1)) (local.get $at))))
                (if (i32.or (i32.lt_u (local.get $value) (local.get $lowBound)) (i32.gt_u (local.get $value) (local.get $highBound)))
                  (then (local.set $outside (i32.const 1))))))
            (local.set $channel (i32.add (local.get $channel) (i32.const 1)))
            (br $channels)))
          (if (i32.and (local.get $outside) (local.get $glyph))
            (then
              (if (i32.eqz (local.get $mode))
                (then
                  (i32.store8 (i32.add (call $region (i32.const 14)) (local.get $pixel)) (i32.const 1))
                  (call $list (local.get $count) (local.get $pixel))
                  (local.set $count (i32.add (local.get $count) (i32.const 1))))
                (else
                  (if (i32.eqz (i32.load8_u (i32.add (call $region (i32.const 14)) (local.get $pixel))))
                    (then
                      (call $list (local.get $count) (local.get $pixel))
                      (local.set $count (i32.add (local.get $count) (i32.const 1)))
                      (local.set $at (i32.add (call $region (i32.const 15)) (local.get $pixel)))
                      (if (i32.eq (local.get $mode) (i32.const 1))
                        (then (i32.store8 (local.get $at) (i32.const 255)))
                        (else
                          (if (i32.eq (i32.load8_u (local.get $at)) (i32.const 255))
                            (then (i32.store8 (local.get $at) (i32.sub (local.get $mode) (i32.const 1)))))))))))))))
      (local.set $pixel (i32.add (local.get $pixel) (i32.const 1)))
      (br $pixels)))
    (local.get $count))

  (func $list (param $index i32) (param $pixel i32)
    (i32.store (i32.add (call $region (i32.const 9)) (i32.shl (local.get $index) (i32.const 2))) (local.get $pixel)))

  ;; ECMAScript Math.round.
  (func $round (param $value f64) (result f64)
    (local $floor f64)
    (local.set $floor (f64.floor (local.get $value)))
    (if (result f64) (f64.ge (f64.sub (local.get $value) (local.get $floor)) (f64.const 0.5))
      (then (f64.add (local.get $floor) (f64.const 1)))
      (else (local.get $floor))))

  ;; The truth image: the exact coverage (the zero-mechanism envelope's
  ;; lower coverage in the layer lower region) composited over the
  ;; text-free page, opaque.
  (func (export "check_truth")
    (local $pixel i32) (local $channel i32) (local $at i32)
    (block $done (loop $pixels
      (br_if $done (i32.ge_u (local.get $pixel) (global.get $pixels)))
      (local.set $channel (i32.const 0))
      (block $channelsDone (loop $channels
        (br_if $channelsDone (i32.ge_u (local.get $channel) (i32.const 4)))
        (local.set $at (i32.add (call $region (i32.const 8)) (i32.add (i32.shl (local.get $pixel) (i32.const 2)) (local.get $channel))))
        (i32.store8 (local.get $at)
          (if (result i32) (i32.eq (local.get $channel) (i32.const 3))
            (then (i32.const 255))
            (else (i32.trunc_sat_f64_s (call $round (f64.mul (f64.const 255)
              (call $composite (i32.const 4) (local.get $pixel) (local.get $channel))))))))
        (local.set $channel (i32.add (local.get $channel) (i32.const 1)))
        (br $channels)))
      (local.set $pixel (i32.add (local.get $pixel) (i32.const 1)))
      (br $pixels))))

  ;; Message templates: id byte, kind byte (T TypeError, R RangeError,
  ;; E Error), text, zero byte; an id byte of 255 ends the table.
  (global $TEMPLATES i32 (i32.const 1024))
  (data (i32.const 1024)
    "\01T\01: \02 has the stroke width \03; give a positive finite user length (a zero width paints no stroke: omit the stroke)\00"
    "\02T\01: \02 has the linecap \04; give butt, round, or square\00"
    "\03T\01: \02 has the linejoin \05; the reference constructs miter, round, and bevel joins\00"
    "\04T\01: \02 has the miter limit \06; give a non-negative finite number\00"
    "\05T\01: \02 has the dash array \07; give at most 256 non-negative finite user lengths\00"
    "\06T\01: \02 has the dash offset \08; give a finite user length\00"
    "\07T\01: paths must be an array of { d, transform, fillRule } or { d, transform, stroke }\00"
    "\08T\01: \02 has no path data string\00"
    "\09T\01: \02 needs a transform of six finite numbers [a, b, c, d, e, f], got \03\00"
    "\0aT\01: \02 needs exactly one of fillRule (a fill) and stroke (a stroke)\00"
    "\0bT\01: \02 has the fill rule \03; give \"nonzero\" or \"evenodd\"\00"
    "\0cE\01: \02 uses the path command \0a at byte \0b (near \03), which the reference does not read; it reads M, L, H, V, C, S, Q, T, A and Z, absolute or relative: rewrite that segment with these commands\00"
    "\0dE\01: \02 has malformed path data at byte \0b, at \0a (near \03); give each command the arguments it takes, as SVG path grammar numbers and arc flags\00"
    "\0eE\01: \02 path data begins with \0a, not a moveto; begin it with M or m\00"
    "\0fE\01: \02 strokes a curve with a cusp, where the stroke's normal is undefined; split the curve at the cusp into two segments\00"
    "\10E\01: \02 needs more than 1400 points in one stroke region or 1000000 dash steps; shorten the dash pattern relative to the path\00"
    "\11E\01: \02 strokes more than 512 subpaths; split it into several paths\00"
    "\24T\01: \02 is not a linear or radial gradient with pad, reflect or repeat, stops and a finite matrix\00"
    "\25R\01: a plane needs an integer rectangle of at least one pixel, got \03\00"
    "\26R\01: plane data holds \03 values for \04x\05\00"
    "\27E\01: \02 has a singular radial gradient transform\00"
    "\28R\01: cornerTurnDegrees must be in [0, 180], got \03\00"
    "\29E\01: \02 is a text shadow; the reference has no shadow model\00"
    "\2aE\01: \02 names no registered font\00"
    "\65E\01: an outline holds an unknown verb (\02)\00"
    "\66E\01: the reference module could not grow its memory (\02)\00"
    "\67E\01: a pixel row crosses more than 4096 outline segments (\02)\00"
    "\68E\01: a pixel row needs more than 65536 sub-band breaks (\02)\00"
    "\69E\01: the raster is not 1 to 16384 pixels on each side (\02)\00"
    "\6aE\01: the chord tolerance is not a positive finite number of pixels (\02)\00"
    "\6bE\01: a curve needs more than 65536 chords at the chord tolerance (\02)\00"
    "\6cE\01: a glyph has more than 16384 corner vertices (\02)\00"
    "\6eE\01: a sample line crosses more than 16384 segments or bands (\02)\00"
    "\6fE\01: the envelope radii are not finite and non-negative, the corner cosine is outside [-1, 1], or the sample line count is outside 1 to 4096 (\02)\00"
    "\73E\01: the fill rule is not 0 (nonzero) or 1 (evenodd) (\02)\00"
    "\79E\01: the bytes are not a TrueType or OpenType font (\02)\00"
    "\7aE\01: the advance module could not grow its memory (\02)\00"
    "\7bE\01: a required table (hhea, hmtx, head) is missing (\02)\00"
    "\7cE\01: a variable font has no HVAR table; the reference does not read gvar phantom points (\02)\00"
    "\7dE\01: a table lies outside the font (\02)\00"
    "\7eE\01: an axis index is out of range (\02)\00"
    "\8cE\01: unknown status \0b (\02)\00"
    "\90E\01: the HVAR mapping of glyph \03 names an item outside the variation store (\02)\00"
    "\91EtextPositionTruthDiff: \02 shapes to glyphs \03 in its node's text but the display list holds \04; the check needs the run's own glyphs\00"
    "\92EtextPositionTruthDiff: \02 names \03 units per em; the font's head table holds \04\00"
    "\93EtextInkTruthDiff: \02 paints inside a rounded, transformed or path clip; the reference models rectangular clips only\00"
    "\ff")
  ;; Template ids of the status tables: the reference module's statuses
  ;; (table 0) and the advance module's (table 1).
  (global $INK_STATUS_TEMPLATES i32 (i32.const 100))
  (global $ADVANCE_STATUS_TEMPLATES i32 (i32.const 120))
  (global $UNKNOWN_STATUS_TEMPLATE i32 (i32.const 140)) (; host ;)
  ;; The template of a glyph that the HVAR mapping does not map.
  (global $UNMAPPED_GLYPH_TEMPLATE i32 (i32.const 144)) (; host ;)

  ;; Keyword tables: u8 length and bytes per entry, a zero length ends.
  (global $LINECAPS i32 (i32.const 8192))
  (global $LINEJOINS i32 (i32.const 8224))
  (global $FILL_RULES i32 (i32.const 8256)) (; host ;)
  (global $GRADIENT_KINDS i32 (i32.const 8280))
  (global $GRADIENT_SPREADS i32 (i32.const 8296))
  (data (i32.const 8192) "\04butt\05round\06square\00")
  (data (i32.const 8224) "\05miter\05round\05bevel\00")
  (data (i32.const 8256) "\07nonzero\07evenodd\00")
  (data (i32.const 8280) "\06linear\06radial\00")
  (data (i32.const 8296) "\03pad\07reflect\06repeat\00")
  (global $END_OF_PATH_DATA i32 (i32.const 8320))
  (global $END_OF_PATH_DATA_LENGTH i32 (i32.const 24))
  (data (i32.const 8320) "the end of the path data")
  ;; The found text (up to 9 bytes), the minus sign and the digits of the
  ;; message number (written backwards from DIGITS_END).
  (global $FOUND i32 (i32.const 8352))
  (global $MINUS i32 (i32.const 8364)) (; host ;)
  (data (i32.const 8364) "-")
  (global $DIGITS_END i32 (i32.const 8400))
  ;; The binding writes keyword bytes at KEYWORDS (256 bytes) and stroke
  ;; dash values (f64, NaN for a value that is not a number) at DASHES.
  (global $KEYWORDS i32 (i32.const 8448)) (; host ;)
  (global $DASHES i32 (i32.const 8704)) (; host ;)
  (global $MAX_DASHES i32 (i32.const 256))

  (global $messageInput (mut i32) (i32.const 0))
  (global $messageOutput (mut i32) (i32.const 0))
  (global $messageLength (mut i32) (i32.const 0))
  (global $messageNumber (mut i32) (i32.const 0))
  (global $foundLength (mut i32) (i32.const 0))
  (global $foundFromEnd (mut i32) (i32.const 0))

  (func (export "keyword_input") (result i32) (global.get $KEYWORDS))
  (func (export "dash_input") (result i32) (global.get $DASHES))

  ;; The address of the template $id, or 0.
  (func $template (param $id i32) (result i32)
    (local $at i32)
    (local.set $at (global.get $TEMPLATES))
    (block $missing (loop $scan
      (br_if $missing (i32.eq (i32.load8_u (local.get $at)) (i32.const 255)))
      (if (i32.eq (i32.load8_u (local.get $at)) (local.get $id)) (then (return (local.get $at))))
      (local.set $at (i32.add (local.get $at) (i32.const 2)))
      (loop $text
        (local.set $at (i32.add (local.get $at) (i32.const 1)))
        (br_if $text (i32.load8_u (i32.sub (local.get $at) (i32.const 1)))))
      (br $scan)))
    (i32.const 0))

  ;; Reserves $bytes of packed message arguments; returns their address or 0.
  (func (export "message_input") (param $bytes i32) (result i32)
    (global.set $messageInput (global.get $freeBase))
    (global.set $messageOutput
      (i32.and (i32.add (i32.add (global.get $freeBase) (local.get $bytes)) (i32.const 15)) (i32.const -16)))
    (if (i32.eqz (call $ensure (global.get $messageOutput))) (then (return (i32.const 0))))
    (global.get $messageInput))

  (func (export "message_output") (result i32) (global.get $messageOutput))

  (func (export "message_kind") (param $id i32) (result i32)
    (local $kind i32)
    (local.set $kind (i32.load8_u offset=1 (call $template (local.get $id))))
    (if (result i32) (i32.eq (local.get $kind) (i32.const 0x54))
      (then (i32.const 1))
      (else (select (i32.const 2) (i32.const 0) (i32.eq (local.get $kind) (i32.const 0x52))))))

  (func $append (param $from i32) (param $length i32) (result i32)
    (local $end i32)
    (local.set $end (i32.add (i32.add (global.get $messageOutput) (global.get $messageLength)) (local.get $length)))
    (if (i32.eqz (call $ensure (local.get $end))) (then (return (i32.const 0))))
    (memory.copy (i32.add (global.get $messageOutput) (global.get $messageLength)) (local.get $from) (local.get $length))
    (global.set $messageLength (i32.add (global.get $messageLength) (local.get $length)))
    (i32.const 1))

  ;; Appends the decimal text of a signed number.
  (func $appendNumber (param $value i32) (result i32)
    (local $magnitude i64) (local $at i32)
    (local.set $at (global.get $DIGITS_END))
    (local.set $magnitude (i64.extend_i32_s (local.get $value)))
    (if (i64.lt_s (local.get $magnitude) (i64.const 0))
      (then
        (if (i32.eqz (call $append (global.get $MINUS) (i32.const 1))) (then (return (i32.const 0))))
        (local.set $magnitude (i64.sub (i64.const 0) (local.get $magnitude)))))
    (loop $digit
      (local.set $at (i32.sub (local.get $at) (i32.const 1)))
      (i32.store8 (local.get $at) (i32.add (i32.const 0x30) (i32.wrap_i64 (i64.rem_u (local.get $magnitude) (i64.const 10)))))
      (local.set $magnitude (i64.div_u (local.get $magnitude) (i64.const 10)))
      (br_if $digit (i64.ne (local.get $magnitude) (i64.const 0))))
    (call $append (local.get $at) (i32.sub (global.get $DIGITS_END) (local.get $at))))

  ;; Expands template $id; returns the message length (output at
  ;; message_output), or -2 when the memory cannot grow.
  (func (export "message") (param $id i32) (result i32)
    (local $at i32) (local $byte i32) (local $argument i32) (local $index i32) (local $ok i32)
    (local.set $at (i32.add (call $template (local.get $id)) (i32.const 2)))
    (global.set $messageLength (i32.const 0))
    (block $done (loop $bytes
      (local.set $byte (i32.load8_u (local.get $at)))
      (br_if $done (i32.eqz (local.get $byte)))
      (local.set $ok
        (if (result i32) (i32.le_u (local.get $byte) (i32.const 9))
          (then
            (local.set $argument (i32.add (global.get $messageInput) (i32.const 4)))
            (local.set $index (i32.const 1))
            (block $found (loop $arguments
              (br_if $found (i32.eq (local.get $index) (local.get $byte)))
              (local.set $argument (i32.add (local.get $argument) (i32.add (i32.const 4) (i32.load (local.get $argument)))))
              (local.set $index (i32.add (local.get $index) (i32.const 1)))
              (br $arguments)))
            (call $append (i32.add (local.get $argument) (i32.const 4)) (i32.load (local.get $argument))))
          (else
            (if (result i32) (i32.eq (local.get $byte) (i32.const 10))
              (then
                (if (result i32) (global.get $foundFromEnd)
                  (then (call $append (global.get $END_OF_PATH_DATA) (global.get $END_OF_PATH_DATA_LENGTH)))
                  (else (call $append (global.get $FOUND) (global.get $foundLength)))))
              (else
                (if (result i32) (i32.eq (local.get $byte) (i32.const 11))
                  (then (call $appendNumber (global.get $messageNumber)))
                  (else (call $append (local.get $at) (i32.const 1)))))))))
      (if (i32.eqz (local.get $ok)) (then (return (i32.const -2))))
      (local.set $at (i32.add (local.get $at) (i32.const 1)))
      (br $bytes)))
    (global.get $messageLength))

  ;; The template of a module status: $table STATUS_TABLE_REFERENCE the
  ;; reference module, STATUS_TABLE_ADVANCE the advance module,
  ;; STATUS_TABLE_PAINT the paint functions of the reference module. The
  ;; status is the message number; STATUS_ALLOCATION_FAILED is the status of
  ;; a buffer the host could not allocate.
  (global $STATUS_TABLE_REFERENCE i32 (i32.const 0)) (; host ;)
  (global $STATUS_TABLE_ADVANCE i32 (i32.const 1)) (; host ;)
  (global $STATUS_TABLE_PAINT i32 (i32.const 2)) (; host ;)
  (global $STATUS_ALLOCATION_FAILED i32 (i32.const -2)) (; host ;)
  ;; The template of a paths argument that is not an array.
  (global $TEMPLATE_PATHS_NOT_ARRAY i32 (i32.const 7)) (; host ;)
  (func $statusTemplate (export "status_template") (param $table i32) (param $status i32) (result i32)
    (local $id i32)
    (global.set $messageNumber (local.get $status))
    (if (i32.and (i32.eq (local.get $table) (global.get $STATUS_TABLE_PAINT)) (i32.eq (local.get $status) (i32.const -20)))
      (then (return (i32.const 39))))
    (local.set $id (i32.sub
      (select (global.get $ADVANCE_STATUS_TEMPLATES) (global.get $INK_STATUS_TEMPLATES) (i32.eq (local.get $table) (global.get $STATUS_TABLE_ADVANCE)))
      (local.get $status)))
    (if (result i32) (i32.and (i32.lt_s (local.get $status) (i32.const 0))
          (i32.and (i32.gt_s (local.get $status) (i32.const -20)) (i32.ne (call $template (local.get $id)) (i32.const 0))))
      (then (local.get $id))
      (else (global.get $UNKNOWN_STATUS_TEMPLATE))))

  ;; The window of path data around an error offset: output u32 start, end.
  (func (export "svg_path_error_window") (param $offset i32)
    (i32.store (global.get $OUTPUT) (select (i32.sub (local.get $offset) (i32.const 16)) (i32.const 0)
      (i32.gt_s (local.get $offset) (i32.const 16))))
    (i32.store offset=4 (global.get $OUTPUT) (i32.add (local.get $offset) (i32.const 16))))

  (func $hexDigit (param $value i32) (result i32)
    (i32.add (local.get $value) (select (i32.const 0x30) (i32.const 0x57) (i32.lt_u (local.get $value) (i32.const 10)))))

  ;; The template of a path reader or stroke status at path data byte
  ;; $offset, where the reader found $byte (-1 at the end of the data):
  ;; a quoted printable character or the byte in hexadecimal.
  (func (export "svg_path_error") (param $status i32) (param $byte i32) (param $offset i32) (result i32)
    (global.set $messageNumber (local.get $offset))
    (global.set $foundFromEnd (i32.lt_s (local.get $byte) (i32.const 0)))
    (if (i32.and (i32.gt_s (local.get $byte) (i32.const 0x20)) (i32.lt_s (local.get $byte) (i32.const 0x7F)))
      (then
        (i32.store8 (global.get $FOUND) (i32.const 0x22))
        (i32.store8 offset=1 (global.get $FOUND) (local.get $byte))
        (i32.store8 offset=2 (global.get $FOUND) (i32.const 0x22))
        (global.set $foundLength (i32.const 3)))
      (else
        ;; "byte 0x" and two lowercase hexadecimal digits.
        (i32.store (global.get $FOUND) (i32.const 0x65747962))
        (i32.store offset=4 (global.get $FOUND) (i32.const 0x00783020))
        (i32.store8 offset=7 (global.get $FOUND) (call $hexDigit (i32.and (i32.shr_u (local.get $byte) (i32.const 4)) (i32.const 15))))
        (i32.store8 offset=8 (global.get $FOUND) (call $hexDigit (i32.and (local.get $byte) (i32.const 15))))
        (global.set $foundLength (i32.const 9))))
    (if (i32.eq (local.get $status) (i32.const -12)) (then (return (i32.const 12))))
    (if (i32.eq (local.get $status) (i32.const -13)) (then (return (i32.const 13))))
    (if (i32.eq (local.get $status) (i32.const -14)) (then (return (i32.const 14))))
    (if (i32.eq (local.get $status) (i32.const -16)) (then (return (i32.const 15))))
    (if (i32.eq (local.get $status) (i32.const -18)) (then (return (i32.const 16))))
    (if (i32.eq (local.get $status) (i32.const -19)) (then (return (i32.const 17))))
    (call $statusTemplate (i32.const 0) (local.get $status)))

  (func $isFinite (param $value f64) (result i32)
    (f64.eq (f64.sub (local.get $value) (local.get $value)) (f64.const 0)))

  (func $isInteger (param $value f64) (result i32)
    (i32.and (call $isFinite (local.get $value)) (f64.eq (f64.trunc (local.get $value)) (local.get $value))))

  (func $sixFinite (param $a f64) (param $b f64) (param $c f64) (param $d f64) (param $e f64) (param $f f64) (result i32)
    (i32.and (i32.and (i32.and (call $isFinite (local.get $a)) (call $isFinite (local.get $b)))
      (i32.and (call $isFinite (local.get $c)) (call $isFinite (local.get $d))))
      (i32.and (call $isFinite (local.get $e)) (call $isFinite (local.get $f)))))

  (func $bytesEqual (param $left i32) (param $right i32) (param $length i32) (result i32)
    (local $index i32)
    (block $done (loop $bytes
      (br_if $done (i32.ge_u (local.get $index) (local.get $length)))
      (if (i32.ne (i32.load8_u (i32.add (local.get $left) (local.get $index)))
            (i32.load8_u (i32.add (local.get $right) (local.get $index))))
        (then (return (i32.const 0))))
      (local.set $index (i32.add (local.get $index) (i32.const 1)))
      (br $bytes)))
    (i32.const 1))

  ;; The index of a keyword in a keyword table, or -1.
  (func $keyword (param $text i32) (param $length i32) (param $table i32) (result i32)
    (local $index i32) (local $entryLength i32)
    (block $missing (loop $entries
      (local.set $entryLength (i32.load8_u (local.get $table)))
      (br_if $missing (i32.eqz (local.get $entryLength)))
      (if (i32.and (i32.eq (local.get $entryLength) (local.get $length))
            (call $bytesEqual (i32.add (local.get $table) (i32.const 1)) (local.get $text) (local.get $length)))
        (then (return (local.get $index))))
      (local.set $table (i32.add (local.get $table) (i32.add (local.get $entryLength) (i32.const 1))))
      (local.set $index (i32.add (local.get $index) (i32.const 1)))
      (br $entries)))
    (i32.const -1))

  ;; Checks the stroke of an SVG path: a positive finite width, a linecap
  ;; and a linejoin keyword (the linecap at keyword_input, the linejoin
  ;; after it), a non-negative finite miter limit, at most 256 non-negative
  ;; finite dashes (at dash_input) and a finite dash offset. Output: i32
  ;; cap and join numbers. Returns 0 or the template id.
  (func (export "svg_stroke_check")
    (param $width f64) (param $capLength i32) (param $joinLength i32) (param $miterLimit f64)
    (param $dashIsArray i32) (param $dashCount i32) (param $dashOffset f64) (result i32)
    (local $cap i32) (local $join i32) (local $index i32) (local $dash f64)
    (if (i32.eqz (i32.and (call $isFinite (local.get $width)) (f64.gt (local.get $width) (f64.const 0))))
      (then (return (i32.const 1))))
    (local.set $cap (call $keyword (global.get $KEYWORDS) (local.get $capLength) (global.get $LINECAPS)))
    (if (i32.lt_s (local.get $cap) (i32.const 0)) (then (return (i32.const 2))))
    (local.set $join (call $keyword (i32.add (global.get $KEYWORDS) (local.get $capLength)) (local.get $joinLength)
      (global.get $LINEJOINS)))
    (if (i32.lt_s (local.get $join) (i32.const 0)) (then (return (i32.const 3))))
    (if (i32.eqz (i32.and (call $isFinite (local.get $miterLimit)) (f64.ge (local.get $miterLimit) (f64.const 0))))
      (then (return (i32.const 4))))
    (if (i32.or (i32.eqz (local.get $dashIsArray)) (i32.gt_u (local.get $dashCount) (global.get $MAX_DASHES)))
      (then (return (i32.const 5))))
    (block $dashesDone (loop $dashes
      (br_if $dashesDone (i32.ge_u (local.get $index) (local.get $dashCount)))
      (local.set $dash (f64.load (i32.add (global.get $DASHES) (i32.shl (local.get $index) (i32.const 3)))))
      (if (i32.eqz (i32.and (call $isFinite (local.get $dash)) (f64.ge (local.get $dash) (f64.const 0))))
        (then (return (i32.const 5))))
      (local.set $index (i32.add (local.get $index) (i32.const 1)))
      (br $dashes)))
    (if (i32.eqz (call $isFinite (local.get $dashOffset))) (then (return (i32.const 6))))
    (i32.store (global.get $OUTPUT) (local.get $cap))
    (i32.store offset=4 (global.get $OUTPUT) (local.get $join))
    (i32.const 0))

  ;; Checks one SVG path: path data text, a transform of six finite numbers
  ;; (NaN for a value that is not a number) and exactly one of a stroke and
  ;; a fill rule. Returns 0 or the template id.
  (func (export "svg_path_check")
    (param $dataIsString i32) (param $transformIsArray i32) (param $transformLength i32)
    (param $a f64) (param $b f64) (param $c f64) (param $d f64) (param $e f64) (param $f f64)
    (param $hasStroke i32) (param $hasFillRule i32) (result i32)
    (if (i32.eqz (local.get $dataIsString)) (then (return (i32.const 8))))
    (if (i32.or (i32.or (i32.eqz (local.get $transformIsArray)) (i32.ne (local.get $transformLength) (i32.const 6)))
          (i32.eqz (call $sixFinite (local.get $a) (local.get $b) (local.get $c) (local.get $d) (local.get $e) (local.get $f))))
      (then (return (i32.const 9))))
    (if (i32.eq (i32.eqz (local.get $hasStroke)) (i32.eqz (local.get $hasFillRule))) (then (return (i32.const 10))))
    (i32.const 0))

  ;; The fill rule number of the keyword at keyword_input, or -11.
  (func (export "svg_fill_rule") (param $length i32) (result i32)
    (local $rule i32)
    (local.set $rule (call $keyword (global.get $KEYWORDS) (local.get $length) (global.get $FILL_RULES)))
    (select (i32.const -11) (local.get $rule) (i32.lt_s (local.get $rule) (i32.const 0))))

  ;; Checks a gradient: the kind keyword at keyword_input and the spread
  ;; keyword after it, at least one stop and a matrix of six finite numbers.
  ;; Output: i32 kind (1 linear, 2 radial) and spread (0 pad, 1 reflect,
  ;; 2 repeat). Returns 0 or the template id.
  (func (export "svg_gradient_check")
    (param $kindLength i32) (param $spreadLength i32) (param $stopCount f64) (param $matrixLength f64)
    (param $a f64) (param $b f64) (param $c f64) (param $d f64) (param $e f64) (param $f f64) (result i32)
    (local $kind i32) (local $spread i32)
    (local.set $kind (call $keyword (global.get $KEYWORDS) (local.get $kindLength) (global.get $GRADIENT_KINDS)))
    (local.set $spread (call $keyword (i32.add (global.get $KEYWORDS) (local.get $kindLength)) (local.get $spreadLength)
      (global.get $GRADIENT_SPREADS)))
    (if (i32.or (i32.or (i32.lt_s (local.get $kind) (i32.const 0)) (i32.lt_s (local.get $spread) (i32.const 0)))
          (i32.or (i32.or (f64.lt (local.get $stopCount) (f64.const 1)) (f64.ne (local.get $matrixLength) (f64.const 6)))
            (i32.eqz (call $sixFinite (local.get $a) (local.get $b) (local.get $c) (local.get $d) (local.get $e) (local.get $f)))))
      (then (return (i32.const 36))))
    (i32.store (global.get $OUTPUT) (i32.add (local.get $kind) (i32.const 1)))
    (i32.store offset=4 (global.get $OUTPUT) (local.get $spread))
    (i32.const 0))

  ;; Checks a plane rectangle: integers, at least one pixel on each side.
  (func (export "svg_plane_check") (param $x f64) (param $y f64) (param $width f64) (param $height f64) (result i32)
    (if (result i32) (i32.or
          (i32.eqz (i32.and (i32.and (call $isInteger (local.get $x)) (call $isInteger (local.get $y)))
            (i32.and (call $isInteger (local.get $width)) (call $isInteger (local.get $height)))))
          (i32.or (f64.lt (local.get $width) (f64.const 1)) (f64.lt (local.get $height) (f64.const 1))))
      (then (i32.const 37)) (else (i32.const 0))))

  ;; Checks that plane data holds one value per pixel.
  (func (export "svg_plane_data_check") (param $length f64) (param $width f64) (param $height f64) (result i32)
    (select (i32.const 0) (i32.const 38) (f64.eq (local.get $length) (f64.mul (local.get $width) (local.get $height)))))

  ;; Checks the corner turn angle of the envelope mechanisms, in degrees.
  (func (export "corner_turn_check") (param $degrees f64) (result i32)
    (select (i32.const 0) (i32.const 40)
      (i32.and (f64.ge (local.get $degrees) (f64.const 0)) (f64.le (local.get $degrees) (f64.const 180)))))

  ;; Checks a text command for the ink reference: no text shadow, a font.
  (func (export "text_command_check") (param $hasShadow i32) (param $fontIsNull i32) (result i32)
    (if (local.get $hasShadow) (then (return (i32.const 41))))
    (select (i32.const 42) (i32.const 0) (local.get $fontIsNull)))

  ;; Checks that a text command's units per em equal the font's head table.
  (func (export "units_per_em_check") (param $command f64) (param $font f64) (result i32)
    (select (i32.const 0) (i32.const 146) (f64.eq (local.get $command) (local.get $font))))

  ;; The glyph ids of a text run and the shaped glyph ids of its node's
  ;; text (i32 each, the run's first) after the comparison regions.
  (global $runGlyphs (mut i32) (i32.const 0))
  (global $runGlyphCount (mut i32) (i32.const 0))
  (global $shapedGlyphCount (mut i32) (i32.const 0))

  ;; Reserves the glyph ids; returns their address or 0.
  (func (export "glyph_ids_input") (param $count i32) (param $shaped i32) (result i32)
    (global.set $runGlyphs (global.get $freeBase))
    (global.set $runGlyphCount (local.get $count))
    (global.set $shapedGlyphCount (local.get $shaped))
    (if (i32.eqz (call $ensure (i32.add (global.get $runGlyphs) (i32.shl (i32.add (local.get $count) (local.get $shaped)) (i32.const 2)))))
      (then (return (i32.const 0))))
    (global.get $runGlyphs))

  (func $runGlyph (param $index i32) (result i32)
    (i32.load (i32.add (global.get $runGlyphs) (i32.shl (local.get $index) (i32.const 2)))))

  (func $shapedGlyph (param $index i32) (result i32)
    (i32.load (i32.add (global.get $runGlyphs) (i32.shl (i32.add (global.get $runGlyphCount) (local.get $index)) (i32.const 2)))))

  ;; How a run's glyphs relate to the shaped glyphs of its node's text: 0
  ;; the same glyphs, 1 a prefix of them and then the ellipsis marker
  ;; $markerId (-1 when the run has no marker: text-overflow truncation),
  ;; or the template id of the mismatch, negated.
  (func (export "glyph_shape_match") (param $markerId i32) (result i32)
    (local $index i32) (local $kept i32)
    (block $differs
      (br_if $differs (i32.ne (global.get $shapedGlyphCount) (global.get $runGlyphCount)))
      (loop $same
        (if (i32.ge_u (local.get $index) (global.get $runGlyphCount)) (then (return (i32.const 0))))
        (br_if $differs (i32.ne (call $runGlyph (local.get $index)) (call $shapedGlyph (local.get $index))))
        (local.set $index (i32.add (local.get $index) (i32.const 1)))
        (br $same)))
    (if (i32.or (i32.eq (local.get $markerId) (i32.const -1)) (i32.eqz (global.get $runGlyphCount)))
      (then (return (i32.const -145))))
    (local.set $kept (i32.sub (global.get $runGlyphCount) (i32.const 1)))
    (if (i32.ne (call $runGlyph (local.get $kept)) (local.get $markerId)) (then (return (i32.const -145))))
    (local.set $index (i32.const 0))
    (loop $prefix
      (if (i32.ge_u (local.get $index) (local.get $kept)) (then (return (i32.const 1))))
      (if (i32.ge_u (local.get $index) (global.get $shapedGlyphCount)) (then (return (i32.const -145))))
      (if (i32.ne (call $runGlyph (local.get $index)) (call $shapedGlyph (local.get $index)))
        (then (return (i32.const -145))))
      (local.set $index (i32.add (local.get $index) (i32.const 1)))
      (br $prefix))
    (i32.const -145))
)
