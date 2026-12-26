;; Text advance reference: the exact horizontal advance of a glyph at a
;; variable-font instance, from the font's own tables.
;;
;; A verification instrument (design/parity-methodology.md, "Text truth checks", check 2),
;; not a renderer path. It shares nothing with the renderer's shaper: it
;; reads hmtx, fvar, avar and HVAR itself.
;;
;; Normalization follows Chrome on macOS (CoreText): each user coordinate
;; clamps to its axis range, normalizes to [-1, 1] around the default in
;; floating point, rounds once to 2.14, and maps through the avar segment
;; map in 2.14. The OpenType specification converts to 16.16 first and to
;; 2.14 by (x + 2) >> 2, which gives Inter's opsz 16 the coordinate 1821
;; where Chrome has 1820; the renderer instances Chrome's coordinate
;; ($fontChromeAxisValues, core/engine/engine-layout.watpart). The advance is
;; the hmtx advance plus the HVAR item-variation delta, in f64 font units
;; without rounding.
;;
;; Memory. The font bytes sit at FONT_BASE. The normalized 2.14
;; coordinates follow them, one i32 per fvar axis.
;;
;; Status codes (negative results):
;;   -1 not a TrueType or OpenType font     -2 memory growth refused
;;   -3 a required table is missing (hhea, hmtx, head)
;;   -4 a variable font without HVAR (gvar phantom points are not read)
;;   -5 a table lies outside the font       -6 axis index out of range
;;   -7 an item-variation data index out of range
(module
  (memory (export "memory") 1)

  (global $FONT_BASE i32 (i32.const 1024))
  (global $fontLength (mut i32) (i32.const 0))
  (global $coordinateBase (mut i32) (i32.const 0))
  (global $hhea (mut i32) (i32.const 0))
  (global $hmtx (mut i32) (i32.const 0))
  (global $head (mut i32) (i32.const 0))
  (global $fvar (mut i32) (i32.const 0))
  (global $avar (mut i32) (i32.const 0))
  (global $hvar (mut i32) (i32.const 0))
  (global $axisCount (mut i32) (i32.const 0))
  (global $axesBase (mut i32) (i32.const 0))
  (global $axisSize (mut i32) (i32.const 0))

  (func $u8 (param $at i32) (result i32) (i32.load8_u (local.get $at)))
  (func $u16 (param $at i32) (result i32)
    (i32.or (i32.shl (i32.load8_u (local.get $at)) (i32.const 8))
            (i32.load8_u offset=1 (local.get $at))))
  (func $i16 (param $at i32) (result i32)
    (i32.shr_s (i32.shl (call $u16 (local.get $at)) (i32.const 16)) (i32.const 16)))
  (func $u32 (param $at i32) (result i32)
    (i32.or (i32.shl (call $u16 (local.get $at)) (i32.const 16))
            (call $u16 (i32.add (local.get $at) (i32.const 2)))))

  (func $ensure (param $end i32) (result i32)
    (local $needed i32) (local $current i32)
    (local.set $needed (i32.shr_u (i32.add (local.get $end) (i32.const 65535)) (i32.const 16)))
    (local.set $current (memory.size))
    (if (i32.gt_u (local.get $needed) (local.get $current))
      (then
        (if (i32.eq (memory.grow (i32.sub (local.get $needed) (local.get $current))) (i32.const -1))
          (then (return (i32.const 0))))))
    (i32.const 1))

  ;; Reserve $bytes for the font; returns its address or 0.
  (func (export "font_buffer") (param $bytes i32) (result i32)
    (if (i32.eqz (call $ensure (i32.add (i32.add (global.get $FONT_BASE) (local.get $bytes)) (i32.const 4096))))
      (then (return (i32.const 0))))
    (global.set $fontLength (local.get $bytes))
    (global.get $FONT_BASE))

  ;; The address of table $tag, or 0. Fails loudly through $inside.
  (func $table (param $tag i32) (result i32)
    (local $count i32) (local $index i32) (local $record i32) (local $offset i32) (local $length i32)
    (local.set $count (call $u16 (i32.add (global.get $FONT_BASE) (i32.const 4))))
    (block $done (loop $records
      (br_if $done (i32.ge_u (local.get $index) (local.get $count)))
      (local.set $record
        (i32.add (global.get $FONT_BASE) (i32.add (i32.const 12) (i32.mul (local.get $index) (i32.const 16)))))
      (if (i32.eq (call $u32 (local.get $record)) (local.get $tag))
        (then
          (local.set $offset (call $u32 (i32.add (local.get $record) (i32.const 8))))
          (local.set $length (call $u32 (i32.add (local.get $record) (i32.const 12))))
          (if (i32.gt_u (i64.gt_u
                (i64.add (i64.extend_i32_u (local.get $offset)) (i64.extend_i32_u (local.get $length)))
                (i64.extend_i32_u (global.get $fontLength))) (i32.const 0))
            (then (return (i32.const -1))))
          (return (i32.add (global.get $FONT_BASE) (local.get $offset)))))
      (local.set $index (i32.add (local.get $index) (i32.const 1)))
      (br $records)))
    (i32.const 0))

  ;; Parse the font in the buffer. Returns the fvar axis count (0 for a
  ;; static font) or a negative status.
  (func (export "font_load") (result i32)
    (local $version i32)
    (if (i32.lt_u (global.get $fontLength) (i32.const 12)) (then (return (i32.const -1))))
    (local.set $version (call $u32 (global.get $FONT_BASE)))
    (if (i32.and (i32.ne (local.get $version) (i32.const 0x00010000))
                 (i32.ne (local.get $version) (i32.const 0x4F54544F)))
      (then (return (i32.const -1))))
    (global.set $hhea (call $table (i32.const 0x68686561)))
    (global.set $hmtx (call $table (i32.const 0x686D7478)))
    (global.set $head (call $table (i32.const 0x68656164)))
    (global.set $fvar (call $table (i32.const 0x66766172)))
    (global.set $avar (call $table (i32.const 0x61766172)))
    (global.set $hvar (call $table (i32.const 0x48564152)))
    (if (i32.or (i32.or (i32.eq (global.get $hhea) (i32.const -1)) (i32.eq (global.get $hmtx) (i32.const -1)))
          (i32.or (i32.or (i32.eq (global.get $head) (i32.const -1)) (i32.eq (global.get $fvar) (i32.const -1)))
                  (i32.or (i32.eq (global.get $avar) (i32.const -1)) (i32.eq (global.get $hvar) (i32.const -1)))))
      (then (return (i32.const -5))))
    (if (i32.or (i32.eqz (global.get $hhea)) (i32.or (i32.eqz (global.get $hmtx)) (i32.eqz (global.get $head))))
      (then (return (i32.const -3))))
    (global.set $axisCount (i32.const 0))
    (if (global.get $fvar)
      (then
        (if (i32.eqz (global.get $hvar)) (then (return (i32.const -4))))
        (global.set $axesBase (i32.add (global.get $fvar) (call $u16 (i32.add (global.get $fvar) (i32.const 4)))))
        (global.set $axisCount (call $u16 (i32.add (global.get $fvar) (i32.const 8))))
        (global.set $axisSize (call $u16 (i32.add (global.get $fvar) (i32.const 10))))))
    (global.set $coordinateBase
      (i32.and (i32.add (i32.add (global.get $FONT_BASE) (global.get $fontLength)) (i32.const 15)) (i32.const -16)))
    (memory.fill (global.get $coordinateBase) (i32.const 0) (i32.mul (global.get $axisCount) (i32.const 4)))
    (global.get $axisCount))

  (func (export "units_per_em") (result i32)
    (call $u16 (i32.add (global.get $head) (i32.const 18))))

  (func $axis (param $index i32) (result i32)
    (i32.add (global.get $axesBase) (i32.mul (local.get $index) (global.get $axisSize))))

  (func (export "axis_tag") (param $index i32) (result i32)
    (if (i32.ge_u (local.get $index) (global.get $axisCount)) (then (return (i32.const -6))))
    (call $u32 (call $axis (local.get $index))))

  ;; A 16.16 Fixed value of the axis record at $offset, as f64.
  (func $fixed (param $at i32) (result f64)
    (f64.div (f64.convert_i32_s (call $u32 (local.get $at))) (f64.const 65536)))

  ;; Set axis $index to user coordinate $value. Returns 0 or -6.
  (func (export "axis_set") (param $index i32) (param $value f64) (result i32)
    (local $record i32) (local $minimum f64) (local $default f64) (local $maximum f64)
    (local $normalized f64) (local $x16 i32) (local $x14 i32)
    (if (i32.ge_u (local.get $index) (global.get $axisCount)) (then (return (i32.const -6))))
    (local.set $record (call $axis (local.get $index)))
    (local.set $minimum (call $fixed (i32.add (local.get $record) (i32.const 4))))
    (local.set $default (call $fixed (i32.add (local.get $record) (i32.const 8))))
    (local.set $maximum (call $fixed (i32.add (local.get $record) (i32.const 12))))
    (local.set $value (f64.min (local.get $maximum) (f64.max (local.get $minimum) (local.get $value))))
    (local.set $normalized
      (if (result f64) (f64.lt (local.get $value) (local.get $default))
        (then (f64.div (f64.sub (local.get $value) (local.get $default))
                       (f64.sub (local.get $default) (local.get $minimum))))
        (else
          (if (result f64) (f64.gt (local.get $value) (local.get $default))
            (then (f64.div (f64.sub (local.get $value) (local.get $default))
                           (f64.sub (local.get $maximum) (local.get $default))))
            (else (f64.const 0))))))
    (local.set $x14 (i32.trunc_f64_s (f64.nearest (f64.mul (local.get $normalized) (f64.const 16384)))))
    (if (global.get $avar)
      (then (local.set $x14 (call $avarMap (local.get $index) (local.get $x14)))))
    (i32.store (i32.add (global.get $coordinateBase) (i32.shl (local.get $index) (i32.const 2))) (local.get $x14))
    (i32.const 0))

  ;; Map a 2.14 coordinate of axis $index through its avar segment map.
  (func $avarMap (param $index i32) (param $value i32) (result i32)
    (local $map i32) (local $axis i32) (local $count i32) (local $pair i32)
    (local $from i32) (local $to i32) (local $previousFrom i32) (local $previousTo i32)
    (local.set $map (i32.add (global.get $avar) (i32.const 8)))
    (block $found (loop $maps
      (br_if $found (i32.eq (local.get $axis) (local.get $index)))
      (local.set $map (i32.add (local.get $map)
        (i32.add (i32.const 2) (i32.mul (call $u16 (local.get $map)) (i32.const 4)))))
      (local.set $axis (i32.add (local.get $axis) (i32.const 1)))
      (br $maps)))
    (local.set $count (call $u16 (local.get $map)))
    (if (i32.eqz (local.get $count)) (then (return (local.get $value))))
    (local.set $pair (i32.const 0))
    (block $done (loop $pairs
      (br_if $done (i32.ge_u (local.get $pair) (local.get $count)))
      (local.set $from (call $i16 (i32.add (local.get $map) (i32.add (i32.const 2) (i32.mul (local.get $pair) (i32.const 4))))))
      (local.set $to (call $i16 (i32.add (local.get $map) (i32.add (i32.const 4) (i32.mul (local.get $pair) (i32.const 4))))))
      (if (i32.le_s (local.get $value) (local.get $from))
        (then
          (if (i32.or (i32.eqz (local.get $pair)) (i32.eq (local.get $value) (local.get $from)))
            (then (return (i32.add (local.get $to) (i32.sub (local.get $value) (local.get $from))))))
          (return
            (i32.trunc_f64_s (f64.nearest
              (f64.add (f64.convert_i32_s (local.get $previousTo))
                (f64.div
                  (f64.mul (f64.convert_i32_s (i32.sub (local.get $to) (local.get $previousTo)))
                           (f64.convert_i32_s (i32.sub (local.get $value) (local.get $previousFrom))))
                  (f64.convert_i32_s (i32.sub (local.get $from) (local.get $previousFrom))))))))))
      (local.set $previousFrom (local.get $from))
      (local.set $previousTo (local.get $to))
      (local.set $pair (i32.add (local.get $pair) (i32.const 1)))
      (br $pairs)))
    (i32.add (local.get $previousTo) (i32.sub (local.get $value) (local.get $previousFrom))))

  (func (export "axis_normalized") (param $index i32) (result i32)
    (i32.load (i32.add (global.get $coordinateBase) (i32.shl (local.get $index) (i32.const 2)))))

  ;; The scalar of one variation region at the current coordinates.
  (func $regionScalar (param $region i32) (param $regionAxisCount i32) (result f64)
    (local $axis i32) (local $start i32) (local $peak i32) (local $end i32) (local $coordinate i32)
    (local $scalar f64)
    (local.set $scalar (f64.const 1))
    (block $done (loop $axes
      (br_if $done (i32.ge_u (local.get $axis) (local.get $regionAxisCount)))
      (local.set $start (call $i16 (i32.add (local.get $region) (i32.mul (local.get $axis) (i32.const 6)))))
      (local.set $peak (call $i16 (i32.add (local.get $region) (i32.add (i32.const 2) (i32.mul (local.get $axis) (i32.const 6))))))
      (local.set $end (call $i16 (i32.add (local.get $region) (i32.add (i32.const 4) (i32.mul (local.get $axis) (i32.const 6))))))
      (local.set $coordinate
        (if (result i32) (i32.lt_u (local.get $axis) (global.get $axisCount))
          (then (i32.load (i32.add (global.get $coordinateBase) (i32.shl (local.get $axis) (i32.const 2)))))
          (else (i32.const 0))))
      ;; Axes whose tent is invalid or has no peak do not constrain the region.
      (if (i32.eqz
            (i32.or (i32.eqz (local.get $peak))
              (i32.or (i32.or (i32.gt_s (local.get $start) (local.get $peak)) (i32.gt_s (local.get $peak) (local.get $end)))
                (i32.and (i32.lt_s (local.get $start) (i32.const 0)) (i32.gt_s (local.get $end) (i32.const 0))))))
        (then
          (if (i32.ne (local.get $coordinate) (local.get $peak))
            (then
              (if (i32.or (i32.le_s (local.get $coordinate) (local.get $start)) (i32.ge_s (local.get $coordinate) (local.get $end)))
                (then (return (f64.const 0))))
              (local.set $scalar
                (f64.mul (local.get $scalar)
                  (if (result f64) (i32.lt_s (local.get $coordinate) (local.get $peak))
                    (then (f64.div (f64.convert_i32_s (i32.sub (local.get $coordinate) (local.get $start)))
                                   (f64.convert_i32_s (i32.sub (local.get $peak) (local.get $start)))))
                    (else (f64.div (f64.convert_i32_s (i32.sub (local.get $end) (local.get $coordinate)))
                                   (f64.convert_i32_s (i32.sub (local.get $end) (local.get $peak))))))))))))
      (local.set $axis (i32.add (local.get $axis) (i32.const 1)))
      (br $axes)))
    (local.get $scalar))

  ;; The delta of item ($outer, $inner) of the item variation store at $store.
  (func $itemDelta (param $store i32) (param $outer i32) (param $inner i32) (result f64)
    (local $regionList i32) (local $regionAxisCount i32) (local $data i32)
    (local $itemCount i32) (local $wordDeltaCount i32) (local $longWords i32) (local $wordCount i32)
    (local $regionIndexCount i32) (local $rowSize i32) (local $row i32) (local $index i32)
    (local $region i32) (local $delta i32) (local $sum f64)
    (if (i32.ge_u (local.get $outer) (call $u16 (i32.add (local.get $store) (i32.const 6))))
      (then (return (f64.const nan))))
    (local.set $regionList (i32.add (local.get $store) (call $u32 (i32.add (local.get $store) (i32.const 2)))))
    (local.set $regionAxisCount (call $u16 (local.get $regionList)))
    (local.set $data (i32.add (local.get $store)
      (call $u32 (i32.add (local.get $store) (i32.add (i32.const 8) (i32.shl (local.get $outer) (i32.const 2)))))))
    (local.set $itemCount (call $u16 (local.get $data)))
    (if (i32.ge_u (local.get $inner) (local.get $itemCount)) (then (return (f64.const nan))))
    (local.set $wordDeltaCount (call $u16 (i32.add (local.get $data) (i32.const 2))))
    (local.set $longWords (i32.ne (i32.and (local.get $wordDeltaCount) (i32.const 0x8000)) (i32.const 0)))
    (local.set $wordCount (i32.and (local.get $wordDeltaCount) (i32.const 0x7FFF)))
    (local.set $regionIndexCount (call $u16 (i32.add (local.get $data) (i32.const 4))))
    (local.set $rowSize
      (if (result i32) (local.get $longWords)
        (then (i32.add (i32.mul (local.get $wordCount) (i32.const 4))
                       (i32.mul (i32.sub (local.get $regionIndexCount) (local.get $wordCount)) (i32.const 2))))
        (else (i32.add (i32.mul (local.get $wordCount) (i32.const 2))
                       (i32.sub (local.get $regionIndexCount) (local.get $wordCount))))))
    (local.set $row (i32.add (local.get $data)
      (i32.add (i32.add (i32.const 6) (i32.shl (local.get $regionIndexCount) (i32.const 1)))
               (i32.mul (local.get $inner) (local.get $rowSize)))))
    (block $done (loop $regions
      (br_if $done (i32.ge_u (local.get $index) (local.get $regionIndexCount)))
      (local.set $region (call $u16 (i32.add (local.get $data) (i32.add (i32.const 6) (i32.shl (local.get $index) (i32.const 1))))))
      (local.set $delta
        (if (result i32) (i32.lt_u (local.get $index) (local.get $wordCount))
          (then
            (if (result i32) (local.get $longWords)
              (then (call $u32 (i32.add (local.get $row) (i32.shl (local.get $index) (i32.const 2)))))
              (else (call $i16 (i32.add (local.get $row) (i32.shl (local.get $index) (i32.const 1)))))))
          (else
            (if (result i32) (local.get $longWords)
              (then (call $i16 (i32.add (local.get $row)
                (i32.add (i32.shl (local.get $wordCount) (i32.const 2))
                         (i32.shl (i32.sub (local.get $index) (local.get $wordCount)) (i32.const 1))))))
              (else (i32.shr_s (i32.shl (call $u8 (i32.add (local.get $row)
                (i32.add (i32.shl (local.get $wordCount) (i32.const 1))
                         (i32.sub (local.get $index) (local.get $wordCount))))) (i32.const 24)) (i32.const 24)))))))
      (local.set $sum
        (f64.add (local.get $sum)
          (f64.mul (f64.convert_i32_s (local.get $delta))
            (call $regionScalar
              (i32.add (local.get $regionList)
                (i32.add (i32.const 4) (i32.mul (local.get $region) (i32.mul (local.get $regionAxisCount) (i32.const 6)))))
              (local.get $regionAxisCount)))))
      (local.set $index (i32.add (local.get $index) (i32.const 1)))
      (br $regions)))
    (local.get $sum))

  ;; The advance of $glyph at the current coordinates, in font units (f64).
  ;; NaN when the HVAR mapping names an item outside the store.
  (func $advanceOf (export "advance") (param $glyph i32) (result f64)
    (local $metrics i32) (local $base f64) (local $map i32) (local $entryFormat i32)
    (local $mapCount i32) (local $entrySize i32) (local $innerBits i32) (local $mapData i32)
    (local $index i32) (local $entry i32) (local $byte i32) (local $outer i32) (local $inner i32)
    (local.set $metrics (call $u16 (i32.add (global.get $hhea) (i32.const 34))))
    (local.set $base (f64.convert_i32_u (call $u16
      (i32.add (global.get $hmtx)
        (i32.shl
          (if (result i32) (i32.lt_u (local.get $glyph) (local.get $metrics))
            (then (local.get $glyph)) (else (i32.sub (local.get $metrics) (i32.const 1))))
          (i32.const 2))))))
    (if (i32.eqz (global.get $hvar)) (then (return (local.get $base))))
    (local.set $outer (i32.const 0))
    (local.set $inner (local.get $glyph))
    (local.set $map (call $u32 (i32.add (global.get $hvar) (i32.const 8))))
    (if (local.get $map)
      (then
        (local.set $map (i32.add (global.get $hvar) (local.get $map)))
        (local.set $entryFormat (call $u8 (i32.add (local.get $map) (i32.const 1))))
        (if (i32.eqz (call $u8 (local.get $map)))
          (then
            (local.set $mapCount (call $u16 (i32.add (local.get $map) (i32.const 2))))
            (local.set $mapData (i32.add (local.get $map) (i32.const 4))))
          (else
            (local.set $mapCount (call $u32 (i32.add (local.get $map) (i32.const 2))))
            (local.set $mapData (i32.add (local.get $map) (i32.const 6)))))
        (local.set $entrySize (i32.add (i32.shr_u (i32.and (local.get $entryFormat) (i32.const 0x30)) (i32.const 4)) (i32.const 1)))
        (local.set $innerBits (i32.add (i32.and (local.get $entryFormat) (i32.const 0x0F)) (i32.const 1)))
        (local.set $index
          (if (result i32) (i32.lt_u (local.get $glyph) (local.get $mapCount))
            (then (local.get $glyph)) (else (i32.sub (local.get $mapCount) (i32.const 1)))))
        (local.set $entry (i32.const 0))
        (local.set $byte (i32.const 0))
        (block $done (loop $bytes
          (br_if $done (i32.ge_u (local.get $byte) (local.get $entrySize)))
          (local.set $entry (i32.or (i32.shl (local.get $entry) (i32.const 8))
            (call $u8 (i32.add (local.get $mapData)
              (i32.add (i32.mul (local.get $index) (local.get $entrySize)) (local.get $byte))))))
          (local.set $byte (i32.add (local.get $byte) (i32.const 1)))
          (br $bytes)))
        (local.set $outer (i32.shr_u (local.get $entry) (local.get $innerBits)))
        (local.set $inner (i32.and (local.get $entry)
          (i32.sub (i32.shl (i32.const 1) (local.get $innerBits)) (i32.const 1))))))
    (f64.add (local.get $base)
      (call $itemDelta (i32.add (global.get $hvar) (call $u32 (i32.add (global.get $hvar) (i32.const 4))))
        (local.get $outer) (local.get $inner))))

  ;; Glyph position check of one text run (Sandom's position format, see
  ;; src/output/text-position-reference.js). The run workspace follows the
  ;; coordinates: $runCount records of 14 f64. Input record fields: 0 glyph
  ;; id, 1 Sandom advance, 2 Sandom
  ;; position, 3 kerned advance, 4 unkerned advance, 5 kerned x offset,
  ;; 6 the UTF-8 source byte at the cluster start (NaN past the text),
  ;; 7 kerned y offset, 12 Sandom ink height above the baseline. A
  ;; zero-advance glyph whose cluster starts with a space, tab or line feed
  ;; is a collapsed space and has a zero truth. Output fields:
  ;; 8 truth advance, 9 truth position, 10 exact advance, 11 one when the
  ;; glyph passes, 13 truth ink height above the baseline.
  (global $RUN_FIELDS i32 (i32.const 14)) (; host ;)
  (global $RUN_GLYPH i32 (i32.const 0)) (; host ;)
  (global $RUN_SANDOM_ADVANCE i32 (i32.const 1)) (; host ;)
  (global $RUN_SANDOM_POSITION i32 (i32.const 2)) (; host ;)
  (global $RUN_KERNED_ADVANCE i32 (i32.const 3)) (; host ;)
  (global $RUN_UNKERNED_ADVANCE i32 (i32.const 4)) (; host ;)
  (global $RUN_KERNED_X i32 (i32.const 5)) (; host ;)
  (global $RUN_SOURCE_BYTE i32 (i32.const 6)) (; host ;)
  (global $RUN_KERNED_Y i32 (i32.const 7)) (; host ;)
  (global $RUN_TRUTH_ADVANCE i32 (i32.const 8)) (; host ;)
  (global $RUN_TRUTH_POSITION i32 (i32.const 9)) (; host ;)
  (global $RUN_EXACT_ADVANCE i32 (i32.const 10)) (; host ;)
  (global $RUN_PASSES i32 (i32.const 11)) (; host ;)
  (global $RUN_SANDOM_INK i32 (i32.const 12)) (; host ;)
  (global $RUN_TRUTH_INK i32 (i32.const 13)) (; host ;)
  ;; The run_check status of a glyph the HVAR mapping does not map.
  (global $RUN_UNMAPPED_GLYPH i32 (i32.const -7)) (; host ;)
  (global $runBase (mut i32) (i32.const 0))
  (global $runCount (mut i32) (i32.const 0))
  (global $failedGlyph (mut i32) (i32.const 0))
  ;; Font units are subdivided by FONT_UNIT_SUBDIVISION (the shaper's unit
  ;; scale, src/output/text-position-reference.js).
  (global $FONT_UNIT_SUBDIVISION i32 (i32.const 512)) (; host ;)
  (func $fontUnitSubdivision (result f64) (f64.convert_i32_u (global.get $FONT_UNIT_SUBDIVISION)))
  (global $NEAR_TIE_STEPS f64 (f64.const 0.03125))

  ;; Reserves the run workspace; returns its address or -2.
  (func (export "run_buffer") (param $count i32) (result i32)
    (global.set $runBase
      (i32.and (i32.add (i32.add (global.get $coordinateBase) (i32.mul (global.get $axisCount) (i32.const 4))) (i32.const 15))
        (i32.const -16)))
    (global.set $runCount (local.get $count))
    (if (i32.eqz (call $ensure (i32.add (global.get $runBase) (i32.mul (local.get $count) (i32.const 112)))))
      (then (return (i32.const -2))))
    (global.get $runBase))

  (func $field (param $index i32) (param $field i32) (result i32)
    (i32.add (global.get $runBase) (i32.add (i32.mul (local.get $index) (i32.const 112)) (i32.shl (local.get $field) (i32.const 3)))))

  (func $glyphId (param $index i32) (result i32)
    (i32.trunc_sat_f64_u (f64.load (call $field (local.get $index) (i32.const 0)))))

  (func $f32 (param $value f64) (result f64) (f64.promote_f32 (f32.demote_f64 (local.get $value))))

  ;; ECMAScript Math.round.
  (func $round (param $value f64) (result f64)
    (local $floor f64)
    (local.set $floor (f64.floor (local.get $value)))
    (if (f64.ge (f64.sub (local.get $value) (local.get $floor)) (f64.const 0.5))
      (then (local.set $floor (f64.add (local.get $floor) (f64.const 1)))))
    (if (result f64) (f64.eq (local.get $floor) (f64.const 0))
      (then (f64.copysign (f64.const 0) (local.get $value)))
      (else (local.get $floor))))

  (func $pixels (param $value f64) (param $fontSize f64) (param $upem f64) (result f64)
    (f64.div (f64.mul (local.get $value) (local.get $fontSize)) (local.get $upem)))

  (func $stepAdvance (param $steps f64) (param $kerning f64) (param $spacing f64) (result f64)
    (call $f32 (f64.div (f64.add (f64.add (local.get $steps) (local.get $kerning)) (local.get $spacing))
      (call $fontUnitSubdivision))))

  ;; Checks every glyph of the run at the current coordinates. $truncated
  ;; marks the last glyph as the ellipsis marker. Returns the failure count,
  ;; or -7 when the HVAR mapping of glyph `failed_glyph` names an item
  ;; outside the store.
  (func $collapsible (param $byte f64) (result i32)
    (i32.or (f64.eq (local.get $byte) (f64.const 0x20))
      (i32.or (f64.eq (local.get $byte) (f64.const 0x09)) (f64.eq (local.get $byte) (f64.const 0x0A)))))

  (func (export "run_check") (param $fontSize f64) (param $letterSpacing f64) (param $truncated i32) (result i32)
    (local $upem f64) (local $index i32) (local $cursor f64) (local $marker i32) (local $collapsed i32)
    (local $kerning f64) (local $spacing f64) (local $exact f64) (local $scaled f64) (local $nearest f64)
    (local $other f64) (local $nearTie i32) (local $chosen f64) (local $found i32) (local $advance f64)
    (local $position f64) (local $sandomAdvance f64) (local $sandomPosition f64) (local $passes i32)
    (local $failures i32) (local $inkY f64)
    (local.set $upem (f64.convert_i32_u (call $u16 (i32.add (global.get $head) (i32.const 18)))))
    (block $done (loop $glyphs
      (br_if $done (i32.ge_u (local.get $index) (global.get $runCount)))
      (local.set $sandomAdvance (f64.load (call $field (local.get $index) (i32.const 1))))
      (local.set $sandomPosition (f64.load (call $field (local.get $index) (i32.const 2))))
      (local.set $marker (i32.and (i32.ne (local.get $truncated) (i32.const 0))
        (i32.eq (local.get $index) (i32.sub (global.get $runCount) (i32.const 1)))))
      (local.set $collapsed (i32.and (i32.eqz (local.get $marker))
        (i32.and (f64.eq (local.get $sandomAdvance) (f64.const 0))
          (call $collapsible (f64.load (call $field (local.get $index) (i32.const 6)))))))
      (if (i32.or (local.get $marker) (local.get $collapsed))
        (then (local.set $kerning (f64.const 0)) (local.set $spacing (f64.const 0)))
        (else
          (local.set $kerning (f64.sub (f64.load (call $field (local.get $index) (i32.const 3)))
            (f64.load (call $field (local.get $index) (i32.const 4)))))
          (local.set $spacing (f64.trunc (call $f32 (f64.div
            (call $f32 (f64.mul (call $f32 (local.get $letterSpacing))
              (call $f32 (f64.mul (local.get $upem) (call $fontUnitSubdivision)))))
            (local.get $fontSize)))))))
      (local.set $exact (call $advanceOf (call $glyphId (local.get $index))))
      (if (f64.ne (local.get $exact) (local.get $exact))
        (then (global.set $failedGlyph (call $glyphId (local.get $index))) (return (global.get $RUN_UNMAPPED_GLYPH))))
      (local.set $scaled (if (result f64) (local.get $collapsed) (then (f64.const 0))
        (else (f64.mul (local.get $exact) (call $fontUnitSubdivision)))))
      (local.set $nearest (call $round (local.get $scaled)))
      (local.set $other (if (result f64) (f64.lt (local.get $scaled) (local.get $nearest))
        (then (f64.sub (local.get $nearest) (f64.const 1))) (else (f64.add (local.get $nearest) (f64.const 1)))))
      (local.set $nearTie (f64.le
        (f64.abs (f64.sub (f64.sub (local.get $scaled) (f64.floor (local.get $scaled))) (f64.const 0.5)))
        (global.get $NEAR_TIE_STEPS)))
      (local.set $position
        (if (result f64) (local.get $marker)
          (then (f64.div (f64.ceil (f64.mul (call $pixels (local.get $cursor) (local.get $fontSize) (local.get $upem))
            (f64.const 64))) (f64.const 64)))
          (else (call $pixels
            (call $f32 (f64.add (local.get $cursor)
              (f64.div (f64.load (call $field (local.get $index) (i32.const 5))) (call $fontUnitSubdivision))))
            (local.get $fontSize) (local.get $upem)))))
      (local.set $found (i32.const 1))
      (local.set $chosen (local.get $nearest))
      (if (f64.ne (call $pixels (call $stepAdvance (local.get $nearest) (local.get $kerning) (local.get $spacing))
                    (local.get $fontSize) (local.get $upem))
                  (local.get $sandomAdvance))
        (then
          (local.set $found (i32.const 0))
          (if (i32.and (local.get $nearTie)
                (f64.eq (call $pixels (call $stepAdvance (local.get $other) (local.get $kerning) (local.get $spacing))
                          (local.get $fontSize) (local.get $upem))
                        (local.get $sandomAdvance)))
            (then (local.set $found (i32.const 1)) (local.set $chosen (local.get $other))))))
      (local.set $advance (call $stepAdvance (local.get $chosen) (local.get $kerning) (local.get $spacing)))
      ;; The ink height: the y offset in f32 font units; the marker has none.
      (local.set $inkY (if (result f64) (local.get $marker) (then (f64.const 0))
        (else (call $pixels
          (call $f32 (f64.div (f64.load (call $field (local.get $index) (i32.const 7))) (call $fontUnitSubdivision)))
          (local.get $fontSize) (local.get $upem)))))
      (local.set $passes (i32.and (i32.and (local.get $found)
        (f64.eq (f64.load (call $field (local.get $index) (i32.const 12))) (local.get $inkY)))
        (if (result i32) (local.get $marker)
          (then (f32.eq (f32.demote_f64 (local.get $sandomPosition)) (f32.demote_f64 (local.get $position))))
          (else (f64.eq (local.get $sandomPosition) (local.get $position))))))
      (f64.store (call $field (local.get $index) (i32.const 8))
        (call $pixels (local.get $advance) (local.get $fontSize) (local.get $upem)))
      (f64.store (call $field (local.get $index) (i32.const 9)) (local.get $position))
      (f64.store (call $field (local.get $index) (i32.const 10))
        (call $pixels (f64.add (local.get $exact)
          (f64.div (f64.add (local.get $kerning) (local.get $spacing)) (call $fontUnitSubdivision)))
          (local.get $fontSize) (local.get $upem)))
      (f64.store (call $field (local.get $index) (i32.const 11)) (f64.convert_i32_u (local.get $passes)))
      (f64.store (call $field (local.get $index) (i32.const 13)) (local.get $inkY))
      (local.set $failures (i32.add (local.get $failures) (i32.eqz (local.get $passes))))
      ;; The painter's pen is an f64 sum; each position rounds to f32 alone.
      (local.set $cursor (f64.add (local.get $cursor) (local.get $advance)))
      (local.set $index (i32.add (local.get $index) (i32.const 1)))
      (br $glyphs)))
    (local.get $failures))

  (func (export "failed_glyph") (result i32) (global.get $failedGlyph))
)
