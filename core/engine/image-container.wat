;; Image container rules for the decoding bindings (src/image-container.js):
;; the format of encoded image bytes, the ICC profile and Exif orientation
;; of a JPEG, and the pixel move that applies an orientation.
;;
;; A standalone module: the codec bindings load it without the renderer
;; core.
;;
;; Memory. The message at MESSAGE (512 bytes). The input buffer at INPUT
;; holds the encoded bytes or the RGBA8 pixels; scratch records and the
;; output follow it.
(module
  (memory (export "memory") 1)

  (global $MESSAGE i32 (i32.const 1024)) (; host ;)
  (global $INPUT i32 (i32.const 4096)) (; host ;)
  (global $inputLength (mut i32) (i32.const 0))
  (global $messageLength (mut i32) (i32.const 0))
  (global $output (mut i32) (i32.const 0))
  (global $outputLength (mut i32) (i32.const 0))
  (global $outputWidth (mut i32) (i32.const 0))
  (global $outputHeight (mut i32) (i32.const 0))

  ;; Formats of image_format.
  (global $FORMAT_UNKNOWN i32 (i32.const 0)) (; host ;)
  (global $FORMAT_JPEG i32 (i32.const 1)) (; host ;)
  (global $FORMAT_PNG i32 (i32.const 2)) (; host ;)
  (global $FORMAT_WEBP i32 (i32.const 3)) (; host ;)
  (global $FORMAT_JXL i32 (i32.const 4)) (; host ;)
  (global $FORMAT_SVG i32 (i32.const 5)) (; host ;)
  (global $FORMAT_XML i32 (i32.const 6)) (; host ;)
  ;; Results of jpeg_icc_profile and orient.
  (global $ICC_PROFILE_ABSENT i32 (i32.const 0)) (; host ;)
  (global $ICC_PROFILE_PRESENT i32 (i32.const 1))
  (global $ICC_PROFILE_INVALID i32 (i32.const 2)) (; host ;)
  (global $ORIENT_MEMORY_FAILED i32 (i32.const 0)) (; host ;)
  (global $ORIENT_MOVED i32 (i32.const 1))
  (global $ORIENT_UNCHANGED i32 (i32.const 2)) (; host ;)

  (data (i32.const 2048) "JPEG declares an ICC profile in ")
  (data (i32.const 2096) " chunks but ")
  (data (i32.const 2112) " are present \e2\80\94 the profile is incomplete")
  (data (i32.const 2176) "ICC_PROFILE\00")
  (data (i32.const 2192) "Exif\00\00")

  (func $ensure (param $end i32) (result i32)
    (local $needed i32) (local $current i32)
    (local.set $needed (i32.shr_u (i32.add (local.get $end) (i32.const 65535)) (i32.const 16)))
    (local.set $current (memory.size))
    (if (i32.gt_u (local.get $needed) (local.get $current))
      (then
        (if (i32.eq (memory.grow (i32.sub (local.get $needed) (local.get $current))) (i32.const -1))
          (then (return (i32.const 0))))))
    (i32.const 1))

  (func (export "message_address") (result i32) (global.get $MESSAGE))
  (func (export "message_length") (result i32) (global.get $messageLength))
  (func (export "output_address") (result i32) (global.get $output))
  (func (export "output_length") (result i32) (global.get $outputLength))
  (func (export "output_width") (result i32) (global.get $outputWidth))
  (func (export "output_height") (result i32) (global.get $outputHeight))

  ;; The media type of format $format (image_format) at output_address:
  ;; returns its byte length, 0 for XML and unknown bytes. Chrome renders a
  ;; data: URI image by its bytes whatever type it declares; this type is
  ;; a fact about the bytes.
  (data (i32.const 2272) "image/jpeg" "image/png" "image/webp" "image/jxl" "image/svg+xml")
  (func (export "image_media_type") (param $format i32) (result i32)
    (local $address i32) (local $length i32)
    (if (i32.eq (local.get $format) (global.get $FORMAT_JPEG))
      (then (local.set $address (i32.const 2272)) (local.set $length (i32.const 10))))
    (if (i32.eq (local.get $format) (global.get $FORMAT_PNG))
      (then (local.set $address (i32.const 2282)) (local.set $length (i32.const 9))))
    (if (i32.eq (local.get $format) (global.get $FORMAT_WEBP))
      (then (local.set $address (i32.const 2291)) (local.set $length (i32.const 10))))
    (if (i32.eq (local.get $format) (global.get $FORMAT_JXL))
      (then (local.set $address (i32.const 2301)) (local.set $length (i32.const 9))))
    (if (i32.eq (local.get $format) (global.get $FORMAT_SVG))
      (then (local.set $address (i32.const 2310)) (local.set $length (i32.const 13))))
    (global.set $output (local.get $address))
    (global.set $outputLength (local.get $length))
    (local.get $length))

  ;; The message for the $length input bytes when no decoder takes them:
  ;; "unrecognized image format (first bytes: ff d8 00 01)", with up to the
  ;; first four bytes in lowercase hexadecimal. Returns its byte length.
  (data (i32.const 2336) "unrecognized image format (first bytes: ")
  (data (i32.const 2384) "0123456789abcdef")
  (func (export "unrecognized_message") (param $length i32) (result i32)
    (local $at i32) (local $index i32) (local $byte i32)
    (memory.copy (global.get $MESSAGE) (i32.const 2336) (i32.const 40))
    (local.set $at (i32.add (global.get $MESSAGE) (i32.const 40)))
    (block $done (loop $bytes
      (br_if $done (i32.ge_u (local.get $index) (i32.const 4)))
      (br_if $done (i32.ge_u (local.get $index) (local.get $length)))
      (if (local.get $index)
        (then (i32.store8 (local.get $at) (i32.const 32)) (local.set $at (i32.add (local.get $at) (i32.const 1)))))
      (local.set $byte (call $byte (local.get $index)))
      (i32.store8 (local.get $at) (i32.load8_u (i32.add (i32.const 2384) (i32.shr_u (local.get $byte) (i32.const 4)))))
      (i32.store8 offset=1 (local.get $at) (i32.load8_u (i32.add (i32.const 2384) (i32.and (local.get $byte) (i32.const 15)))))
      (local.set $at (i32.add (local.get $at) (i32.const 2)))
      (local.set $index (i32.add (local.get $index) (i32.const 1)))
      (br $bytes)))
    (i32.store8 (local.get $at) (i32.const 41))
    (global.set $messageLength (i32.sub (i32.add (local.get $at) (i32.const 1)) (global.get $MESSAGE)))
    (global.get $messageLength))

  ;; Reserves the input buffer for $bytes bytes; returns its address or 0.
  (func (export "input_buffer") (param $bytes i32) (result i32)
    (global.set $inputLength (local.get $bytes))
    (if (i32.eqz (call $ensure (i32.add (global.get $INPUT) (local.get $bytes)))) (then (return (i32.const 0))))
    (global.get $INPUT))

  (func $byte (param $index i32) (result i32)
    (i32.load8_u (i32.add (global.get $INPUT) (local.get $index))))

  (func $equal (param $at i32) (param $text i32) (param $length i32) (result i32)
    (local $index i32)
    (if (i32.gt_u (i32.add (local.get $at) (local.get $length)) (global.get $inputLength)) (then (return (i32.const 0))))
    (block $done (loop $bytes
      (br_if $done (i32.ge_u (local.get $index) (local.get $length)))
      (if (i32.ne (call $byte (i32.add (local.get $at) (local.get $index)))
          (i32.load8_u (i32.add (local.get $text) (local.get $index))))
        (then (return (i32.const 0))))
      (local.set $index (i32.add (local.get $index) (i32.const 1)))
      (br $bytes)))
    (i32.const 1))

  ;; ---- Format ----

  (func $lower (param $byte i32) (result i32)
    (select (i32.or (local.get $byte) (i32.const 0x20)) (local.get $byte)
      (i32.and (i32.ge_u (local.get $byte) (i32.const 0x41)) (i32.le_u (local.get $byte) (i32.const 0x5a)))))

  ;; Whether the input at $at starts with the ASCII $text, ignoring case.
  (func $equalIgnoringCase (param $at i32) (param $text i32) (param $length i32) (result i32)
    (local $index i32)
    (if (i32.gt_u (i32.add (local.get $at) (local.get $length)) (global.get $inputLength)) (then (return (i32.const 0))))
    (block $done (loop $bytes
      (br_if $done (i32.ge_u (local.get $index) (local.get $length)))
      (if (i32.ne (call $lower (call $byte (i32.add (local.get $at) (local.get $index))))
          (i32.load8_u (i32.add (local.get $text) (local.get $index))))
        (then (return (i32.const 0))))
      (local.set $index (i32.add (local.get $index) (i32.const 1)))
      (br $bytes)))
    (i32.const 1))

  (func $wordByte (param $at i32) (result i32)
    (local $byte i32)
    (if (i32.ge_u (local.get $at) (global.get $inputLength)) (then (return (i32.const 0))))
    (local.set $byte (call $lower (call $byte (local.get $at))))
    (i32.or (i32.or (i32.and (i32.ge_u (local.get $byte) (i32.const 0x61)) (i32.le_u (local.get $byte) (i32.const 0x7a)))
        (i32.and (i32.ge_u (local.get $byte) (i32.const 0x30)) (i32.le_u (local.get $byte) (i32.const 0x39))))
      (i32.eq (local.get $byte) (i32.const 0x5f))))

  ;; The UTF-8 length of the JavaScript \s character at $at, or 0: ASCII
  ;; tab, line feed, vertical tab, form feed, carriage return and space,
  ;; U+00A0, U+1680, U+2000-U+200A, U+2028, U+2029, U+202F, U+205F, U+3000
  ;; and U+FEFF.
  (func $space (param $at i32) (result i32)
    (local $first i32) (local $second i32) (local $third i32) (local $left i32)
    (local.set $left (i32.sub (global.get $inputLength) (local.get $at)))
    (if (i32.le_s (local.get $left) (i32.const 0)) (then (return (i32.const 0))))
    (local.set $first (call $byte (local.get $at)))
    (if (i32.or (i32.eq (local.get $first) (i32.const 0x20))
        (i32.and (i32.ge_u (local.get $first) (i32.const 0x09)) (i32.le_u (local.get $first) (i32.const 0x0d))))
      (then (return (i32.const 1))))
    (if (i32.lt_s (local.get $left) (i32.const 2)) (then (return (i32.const 0))))
    (local.set $second (call $byte (i32.add (local.get $at) (i32.const 1))))
    (if (i32.and (i32.eq (local.get $first) (i32.const 0xc2)) (i32.eq (local.get $second) (i32.const 0xa0)))
      (then (return (i32.const 2))))
    (if (i32.lt_s (local.get $left) (i32.const 3)) (then (return (i32.const 0))))
    (local.set $third (call $byte (i32.add (local.get $at) (i32.const 2))))
    (if (i32.eq (local.get $first) (i32.const 0xe1))
      (then (return (select (i32.const 3) (i32.const 0)
        (i32.and (i32.eq (local.get $second) (i32.const 0x9a)) (i32.eq (local.get $third) (i32.const 0x80)))))))
    (if (i32.eq (local.get $first) (i32.const 0xe2))
      (then
        (if (i32.eq (local.get $second) (i32.const 0x80))
          (then (return (select (i32.const 3) (i32.const 0)
            (i32.or (i32.le_u (local.get $third) (i32.const 0x8a))
              (i32.or (i32.eq (local.get $third) (i32.const 0xa8))
                (i32.or (i32.eq (local.get $third) (i32.const 0xa9)) (i32.eq (local.get $third) (i32.const 0xaf)))))))))
        (return (select (i32.const 3) (i32.const 0)
          (i32.and (i32.eq (local.get $second) (i32.const 0x81)) (i32.eq (local.get $third) (i32.const 0x9f)))))))
    (if (i32.eq (local.get $first) (i32.const 0xe3))
      (then (return (select (i32.const 3) (i32.const 0)
        (i32.and (i32.eq (local.get $second) (i32.const 0x80)) (i32.eq (local.get $third) (i32.const 0x80)))))))
    (select (i32.const 3) (i32.const 0)
      (i32.and (i32.eq (local.get $first) (i32.const 0xef))
        (i32.and (i32.eq (local.get $second) (i32.const 0xbb)) (i32.eq (local.get $third) (i32.const 0xbf))))))

  (func $skipSpace (param $at i32) (result i32)
    (local $length i32)
    (loop $spaces
      (local.set $length (call $space (local.get $at)))
      (if (local.get $length) (then (local.set $at (i32.add (local.get $at) (local.get $length))) (br $spaces))))
    (local.get $at))

  ;; Whether an SVG root element starts at $at: "<", an optional prefix
  ;; [A-Za-z_][\w.-]* and ":", "svg" in any case, then a space, "/>" or ">".
  (func $svgRoot (param $at i32) (result i32)
    (local $byte i32) (local $name i32)
    (if (i32.ne (call $byte (local.get $at)) (i32.const 0x3c)) (then (return (i32.const 0))))
    (local.set $at (i32.add (local.get $at) (i32.const 1)))
    (if (i32.eqz (call $svgRootName (local.get $at)))
      (then
        ;; A prefix: its first byte a letter or "_", then word bytes, "." or "-".
        (if (i32.ge_u (local.get $at) (global.get $inputLength)) (then (return (i32.const 0))))
        (local.set $byte (call $lower (call $byte (local.get $at))))
        (if (i32.eqz (i32.or (i32.and (i32.ge_u (local.get $byte) (i32.const 0x61)) (i32.le_u (local.get $byte) (i32.const 0x7a)))
            (i32.eq (local.get $byte) (i32.const 0x5f))))
          (then (return (i32.const 0))))
        (local.set $name (i32.add (local.get $at) (i32.const 1)))
        (block $end (loop $names
          (br_if $end (i32.ge_u (local.get $name) (global.get $inputLength)))
          (local.set $byte (call $byte (local.get $name)))
          (br_if $end (i32.eqz (i32.or (call $wordByte (local.get $name))
            (i32.or (i32.eq (local.get $byte) (i32.const 0x2e)) (i32.eq (local.get $byte) (i32.const 0x2d))))))
          (local.set $name (i32.add (local.get $name) (i32.const 1)))
          (br $names)))
        (if (i32.ge_u (local.get $name) (global.get $inputLength)) (then (return (i32.const 0))))
        (if (i32.ne (call $byte (local.get $name)) (i32.const 0x3a)) (then (return (i32.const 0))))
        (return (call $svgRootName (i32.add (local.get $name) (i32.const 1))))))
    (i32.const 1))

  (data (i32.const 2208) "svg" "<?xml" "<!--" "-->" "<!doctype" "?>")
  ;; "svg" in any case, then a space, "/>" or ">".
  (func $svgRootName (param $at i32) (result i32)
    (local $after i32)
    (if (i32.eqz (call $equalIgnoringCase (local.get $at) (i32.const 2208) (i32.const 3))) (then (return (i32.const 0))))
    (local.set $after (i32.add (local.get $at) (i32.const 3)))
    (if (call $space (local.get $after)) (then (return (i32.const 1))))
    (if (i32.ge_u (local.get $after) (global.get $inputLength)) (then (return (i32.const 0))))
    (if (i32.eq (call $byte (local.get $after)) (i32.const 0x3e)) (then (return (i32.const 1))))
    (i32.and (i32.eq (call $byte (local.get $after)) (i32.const 0x2f))
      (i32.and (i32.lt_u (i32.add (local.get $after) (i32.const 1)) (global.get $inputLength))
        (i32.eq (call $byte (i32.add (local.get $after) (i32.const 1))) (i32.const 0x3e)))))

  ;; Marks reachable every position just after an occurrence of $text
  ;; ($length bytes, exact) at or after $from.
  (func $markEnds (param $marks i32) (param $from i32) (param $text i32) (param $length i32)
    (block $done (loop $search
      (br_if $done (i32.gt_u (i32.add (local.get $from) (local.get $length)) (global.get $inputLength)))
      (if (call $equal (local.get $from) (local.get $text) (local.get $length))
        (then (i32.store8 (i32.add (local.get $marks) (i32.add (local.get $from) (local.get $length))) (i32.const 1))))
      (local.set $from (i32.add (local.get $from) (i32.const 1)))
      (br $search))))

  ;; Whether the input is an SVG document: the expression
  ;; ^(?:\uFEFF?\s*(?:<\?xml\b[\s\S]*?\?>\s*|<!--[\s\S]*?-->\s*|
  ;; <!DOCTYPE\s+svg\b[\s\S]*?>\s*))*\uFEFF?\s*<(?:[A-Za-z_][\w.-]*:)?svg
  ;; (?:\s|\/?>) with the i flag, over the bytes of valid UTF-8. A prolog
  ;; item may end at any later terminator, so the search marks every
  ;; position a prolog sequence can reach and tests the root at each.
  (func $svgDocument (result i32)
    (local $marks i32) (local $at i32) (local $start i32) (local $after i32)
    (local.set $marks (i32.add (global.get $INPUT) (global.get $inputLength)))
    (if (i32.eqz (call $ensure (i32.add (local.get $marks) (i32.add (global.get $inputLength) (i32.const 1)))))
      (then (unreachable)))
    (memory.fill (local.get $marks) (i32.const 0) (i32.add (global.get $inputLength) (i32.const 1)))
    (i32.store8 (local.get $marks) (i32.const 1))
    (block $done (loop $positions
      (br_if $done (i32.gt_u (local.get $at) (global.get $inputLength)))
      (if (i32.load8_u (i32.add (local.get $marks) (local.get $at)))
        (then
          (local.set $start (call $skipSpace (local.get $at)))
          (if (call $svgRoot (local.get $start)) (then (return (i32.const 1))))
          ;; <?xml\b ... ?>
          (if (i32.and (call $equalIgnoringCase (local.get $start) (i32.const 2211) (i32.const 5))
              (i32.eqz (call $wordByte (i32.add (local.get $start) (i32.const 5)))))
            (then (call $markEnds (local.get $marks) (i32.add (local.get $start) (i32.const 5)) (i32.const 2232) (i32.const 2))))
          ;; <!-- ... -->
          (if (call $equal (local.get $start) (i32.const 2216) (i32.const 4))
            (then (call $markEnds (local.get $marks) (i32.add (local.get $start) (i32.const 4)) (i32.const 2220) (i32.const 3))))
          ;; <!DOCTYPE\s+svg\b ... >
          (if (call $equalIgnoringCase (local.get $start) (i32.const 2223) (i32.const 9))
            (then
              (local.set $after (call $skipSpace (i32.add (local.get $start) (i32.const 9))))
              (if (i32.and (i32.gt_u (local.get $after) (i32.add (local.get $start) (i32.const 9)))
                  (i32.and (call $equalIgnoringCase (local.get $after) (i32.const 2208) (i32.const 3))
                    (i32.eqz (call $wordByte (i32.add (local.get $after) (i32.const 3))))))
                (then (call $markEnds (local.get $marks) (i32.add (local.get $after) (i32.const 3)) (i32.const 2233) (i32.const 1))))))))
      (local.set $at (i32.add (local.get $at) (i32.const 1)))
      (br $positions)))
    (i32.const 0))

  (data (i32.const 2240) "\89PNG" "RIFF" "WEBP" "\00\00\00\0cJXL \0d\0a\87\0a")

  ;; The format of the $length input bytes: JPEG (FF D8), PNG (89 "PNG" and
  ;; eight bytes), WebP ("RIFF", any size, "WEBP"), JPEG XL (the codestream
  ;; FF 0A or the container box), SVG (an SVG document), XML (other bytes
  ;; whose first byte after a UTF-8 byte order mark and ASCII spaces is
  ;; "<"), or unknown.
  (func (export "image_format") (param $length i32) (result i32)
    (local $at i32) (local $byte i32)
    (global.set $inputLength (local.get $length))
    (if (i32.ge_u (local.get $length) (i32.const 2))
      (then
        (if (i32.and (i32.eq (call $byte (i32.const 0)) (i32.const 0xff)) (i32.eq (call $byte (i32.const 1)) (i32.const 0xd8)))
          (then (return (global.get $FORMAT_JPEG))))))
    (if (i32.and (i32.ge_u (local.get $length) (i32.const 8)) (call $equal (i32.const 0) (i32.const 2240) (i32.const 4)))
      (then (return (global.get $FORMAT_PNG))))
    (if (i32.and (i32.ge_u (local.get $length) (i32.const 12))
        (i32.and (call $equal (i32.const 0) (i32.const 2244) (i32.const 4)) (call $equal (i32.const 8) (i32.const 2248) (i32.const 4))))
      (then (return (global.get $FORMAT_WEBP))))
    (if (i32.ge_u (local.get $length) (i32.const 2))
      (then
        (if (i32.and (i32.eq (call $byte (i32.const 0)) (i32.const 0xff)) (i32.eq (call $byte (i32.const 1)) (i32.const 0x0a)))
          (then (return (global.get $FORMAT_JXL))))))
    (if (i32.and (i32.ge_u (local.get $length) (i32.const 12)) (call $equal (i32.const 0) (i32.const 2252) (i32.const 12)))
      (then (return (global.get $FORMAT_JXL))))
    (if (i32.and (i32.ge_u (local.get $length) (i32.const 3))
        (i32.and (i32.eq (call $byte (i32.const 0)) (i32.const 0xef))
          (i32.and (i32.eq (call $byte (i32.const 1)) (i32.const 0xbb)) (i32.eq (call $byte (i32.const 2)) (i32.const 0xbf)))))
      (then (local.set $at (i32.const 3))))
    (block $done (loop $spaces
      (br_if $done (i32.ge_u (local.get $at) (local.get $length)))
      (local.set $byte (call $byte (local.get $at)))
      (br_if $done (i32.eqz (i32.or (i32.or (i32.eq (local.get $byte) (i32.const 0x20)) (i32.eq (local.get $byte) (i32.const 0x09)))
        (i32.or (i32.eq (local.get $byte) (i32.const 0x0a)) (i32.eq (local.get $byte) (i32.const 0x0d))))))
      (local.set $at (i32.add (local.get $at) (i32.const 1)))
      (br $spaces)))
    (if (i32.ge_u (local.get $at) (local.get $length)) (then (return (global.get $FORMAT_UNKNOWN))))
    (if (i32.ne (call $byte (local.get $at)) (i32.const 0x3c)) (then (return (global.get $FORMAT_UNKNOWN))))
    (select (global.get $FORMAT_SVG) (global.get $FORMAT_XML) (call $svgDocument)))

  ;; ---- JPEG metadata ----

  ;; The marker segments of the JPEG input from just past SOI, up to SOS or
  ;; EOI: calls back through $segmentFound for each segment with a length.
  ;; Standalone markers (TEM, RSTn, SOI) carry no length.
  (global $segmentMarker (mut i32) (i32.const 0))
  (global $segmentStart (mut i32) (i32.const 0))
  (global $segmentEnd (mut i32) (i32.const 0))
  (global $segmentNext (mut i32) (i32.const 2))

  ;; Advances to the next segment with a length; returns 0 at the end.
  (func $nextSegment (result i32)
    (local $offset i32) (local $marker i32) (local $length i32)
    (local.set $offset (global.get $segmentNext))
    (loop $markers
      (if (i32.gt_u (i32.add (local.get $offset) (i32.const 4)) (global.get $inputLength)) (then (return (i32.const 0))))
      (if (i32.ne (call $byte (local.get $offset)) (i32.const 0xff)) (then (return (i32.const 0))))
      (local.set $marker (call $byte (i32.add (local.get $offset) (i32.const 1))))
      (if (i32.or (i32.eq (local.get $marker) (i32.const 0xda)) (i32.eq (local.get $marker) (i32.const 0xd9))) (then (return (i32.const 0))))
      (if (i32.or (i32.eq (local.get $marker) (i32.const 0x01))
          (i32.and (i32.ge_u (local.get $marker) (i32.const 0xd0)) (i32.le_u (local.get $marker) (i32.const 0xd8))))
        (then (local.set $offset (i32.add (local.get $offset) (i32.const 2))) (br $markers))))
    (local.set $length (i32.or (i32.shl (call $byte (i32.add (local.get $offset) (i32.const 2))) (i32.const 8))
      (call $byte (i32.add (local.get $offset) (i32.const 3)))))
    (if (i32.lt_u (local.get $length) (i32.const 2)) (then (return (i32.const 0))))
    (global.set $segmentMarker (local.get $marker))
    (global.set $segmentStart (i32.add (local.get $offset) (i32.const 4)))
    (global.set $segmentEnd (i32.add (global.get $segmentStart) (i32.sub (local.get $length) (i32.const 2))))
    (if (i32.gt_u (global.get $segmentEnd) (global.get $inputLength)) (then (return (i32.const 0))))
    (global.set $segmentNext (global.get $segmentEnd))
    (i32.const 1))

  (func $decimal (param $at i32) (param $value i32) (result i32)
    (local $divisor i32)
    (local.set $divisor (i32.const 1))
    (block $done (loop $width
      (br_if $done (i32.lt_u (local.get $value) (i32.mul (local.get $divisor) (i32.const 10))))
      (br_if $done (i32.ge_u (local.get $divisor) (i32.const 1000000000)))
      (local.set $divisor (i32.mul (local.get $divisor) (i32.const 10)))
      (br $width)))
    (loop $digit
      (i32.store8 (local.get $at) (i32.add (i32.const 48) (i32.div_u (local.get $value) (local.get $divisor))))
      (local.set $at (i32.add (local.get $at) (i32.const 1)))
      (local.set $value (i32.rem_u (local.get $value) (local.get $divisor)))
      (local.set $divisor (i32.div_u (local.get $divisor) (i32.const 10)))
      (br_if $digit (local.get $divisor)))
    (local.get $at))

  ;; The embedded ICC profile of the $length-byte JPEG input: its APP2
  ;; "ICC_PROFILE" segments, each with a one-based sequence number and the
  ;; total count, reassembled in sequence order (equal numbers in file
  ;; order). Returns 1 with the profile at output_address, 0 for a JPEG
  ;; with no profile segment, or 2 with the error at message_address when
  ;; the segment count differs from the last segment's declared total.
  (func (export "jpeg_icc_profile") (param $length i32) (result i32)
    (local $records i32) (local $count i32) (local $total i32) (local $index i32) (local $sequence i32)
    (local $record i32) (local $at i32) (local $size i32)
    (global.set $inputLength (local.get $length))
    (global.set $segmentNext (i32.const 2))
    (global.set $outputLength (i32.const 0))
    ;; Records of (sequence, start, end) after the input.
    (local.set $records (i32.and (i32.add (i32.add (global.get $INPUT) (local.get $length)) (i32.const 15)) (i32.const -16)))
    (block $done (loop $segments
      (br_if $done (i32.eqz (call $nextSegment)))
      (if (i32.and (i32.eq (global.get $segmentMarker) (i32.const 0xe2))
          (i32.and (i32.ge_u (i32.sub (global.get $segmentEnd) (global.get $segmentStart)) (i32.const 14))
            (call $equal (global.get $segmentStart) (i32.const 2176) (i32.const 12))))
        (then
          (if (i32.eqz (call $ensure (i32.add (local.get $records) (i32.mul (i32.add (local.get $count) (i32.const 1)) (i32.const 12)))))
            (then (unreachable)))
          (local.set $record (i32.add (local.get $records) (i32.mul (local.get $count) (i32.const 12))))
          (i32.store (local.get $record) (call $byte (i32.add (global.get $segmentStart) (i32.const 12))))
          (local.set $total (call $byte (i32.add (global.get $segmentStart) (i32.const 13))))
          (i32.store offset=4 (local.get $record) (i32.add (global.get $segmentStart) (i32.const 14)))
          (i32.store offset=8 (local.get $record) (global.get $segmentEnd))
          (local.set $size (i32.add (local.get $size) (i32.sub (global.get $segmentEnd) (i32.add (global.get $segmentStart) (i32.const 14)))))
          (local.set $count (i32.add (local.get $count) (i32.const 1)))))
      (br $segments)))
    (if (i32.eqz (local.get $count)) (then (return (global.get $ICC_PROFILE_ABSENT))))
    (if (i32.ne (local.get $count) (local.get $total))
      (then
        (memory.copy (global.get $MESSAGE) (i32.const 2048) (i32.const 32))
        (local.set $at (call $decimal (i32.add (global.get $MESSAGE) (i32.const 32)) (local.get $total)))
        (memory.copy (local.get $at) (i32.const 2096) (i32.const 12))
        (local.set $at (call $decimal (i32.add (local.get $at) (i32.const 12)) (local.get $count)))
        (memory.copy (local.get $at) (i32.const 2112) (i32.const 42))
        (global.set $messageLength (i32.sub (i32.add (local.get $at) (i32.const 42)) (global.get $MESSAGE)))
        (return (global.get $ICC_PROFILE_INVALID))))
    (global.set $output (i32.add (local.get $records) (i32.mul (local.get $count) (i32.const 12))))
    (if (i32.eqz (call $ensure (i32.add (global.get $output) (local.get $size)))) (then (unreachable)))
    (local.set $at (global.get $output))
    (block $sequencesDone (loop $sequences
      (br_if $sequencesDone (i32.gt_u (local.get $sequence) (i32.const 255)))
      (local.set $index (i32.const 0))
      (block $recordsDone (loop $chunks
        (br_if $recordsDone (i32.ge_u (local.get $index) (local.get $count)))
        (local.set $record (i32.add (local.get $records) (i32.mul (local.get $index) (i32.const 12))))
        (if (i32.eq (i32.load (local.get $record)) (local.get $sequence))
          (then
            (memory.copy (local.get $at) (i32.add (global.get $INPUT) (i32.load offset=4 (local.get $record)))
              (i32.sub (i32.load offset=8 (local.get $record)) (i32.load offset=4 (local.get $record))))
            (local.set $at (i32.add (local.get $at) (i32.sub (i32.load offset=8 (local.get $record)) (i32.load offset=4 (local.get $record)))))))
        (local.set $index (i32.add (local.get $index) (i32.const 1)))
        (br $chunks)))
      (local.set $sequence (i32.add (local.get $sequence) (i32.const 1)))
      (br $sequences)))
    (global.set $outputLength (local.get $size))
    (global.get $ICC_PROFILE_PRESENT))

  ;; A TIFF integer of $bytes bytes at $at in the byte order $little.
  (func $tiff (param $at i32) (param $bytes i32) (param $little i32) (result i32)
    (local $value i32) (local $index i32)
    (block $done (loop $digits
      (br_if $done (i32.ge_u (local.get $index) (local.get $bytes)))
      (local.set $value (select
        (i32.or (local.get $value) (i32.shl (call $byte (i32.add (local.get $at) (local.get $index))) (i32.shl (local.get $index) (i32.const 3))))
        (i32.or (i32.shl (local.get $value) (i32.const 8)) (call $byte (i32.add (local.get $at) (local.get $index))))
        (local.get $little)))
      (local.set $index (i32.add (local.get $index) (i32.const 1)))
      (br $digits)))
    (local.get $value))

  ;; The Orientation tag (0x0112, SHORT, 1-8) of the first IFD of the TIFF
  ;; stream at $base before $end, or 0.
  (func $tiffOrientation (param $base i32) (param $end i32) (result i32)
    (local $little i32) (local $ifd i32) (local $count i32) (local $index i32) (local $entry i32) (local $value i32)
    (if (i32.gt_u (i32.add (local.get $base) (i32.const 8)) (local.get $end)) (then (return (i32.const 0))))
    (local.set $little (i32.and (i32.eq (call $byte (local.get $base)) (i32.const 0x49)) (i32.eq (call $byte (i32.add (local.get $base) (i32.const 1))) (i32.const 0x49))))
    (if (i32.eqz (i32.or (local.get $little)
        (i32.and (i32.eq (call $byte (local.get $base)) (i32.const 0x4d)) (i32.eq (call $byte (i32.add (local.get $base) (i32.const 1))) (i32.const 0x4d)))))
      (then (return (i32.const 0))))
    (if (i32.ne (call $tiff (i32.add (local.get $base) (i32.const 2)) (i32.const 2) (local.get $little)) (i32.const 42)) (then (return (i32.const 0))))
    ;; The IFD offset is a u32; an offset past the segment ends the search.
    (local.set $ifd (call $tiff (i32.add (local.get $base) (i32.const 4)) (i32.const 4) (local.get $little)))
    (if (i32.gt_u (local.get $ifd) (i32.sub (local.get $end) (local.get $base))) (then (return (i32.const 0))))
    (local.set $ifd (i32.add (local.get $base) (local.get $ifd)))
    (if (i32.gt_u (i32.add (local.get $ifd) (i32.const 2)) (local.get $end)) (then (return (i32.const 0))))
    (local.set $count (call $tiff (local.get $ifd) (i32.const 2) (local.get $little)))
    (block $done (loop $entries
      (br_if $done (i32.ge_u (local.get $index) (local.get $count)))
      (local.set $entry (i32.add (i32.add (local.get $ifd) (i32.const 2)) (i32.mul (local.get $index) (i32.const 12))))
      (if (i32.gt_u (i32.add (local.get $entry) (i32.const 12)) (local.get $end)) (then (return (i32.const 0))))
      (if (i32.eq (call $tiff (local.get $entry) (i32.const 2) (local.get $little)) (i32.const 0x0112))
        (then
          (if (i32.ne (call $tiff (i32.add (local.get $entry) (i32.const 2)) (i32.const 2) (local.get $little)) (i32.const 3))
            (then (return (i32.const 0))))
          (local.set $value (call $tiff (i32.add (local.get $entry) (i32.const 8)) (i32.const 2) (local.get $little)))
          (return (select (local.get $value) (i32.const 0)
            (i32.and (i32.ge_u (local.get $value) (i32.const 1)) (i32.le_u (local.get $value) (i32.const 8)))))))
      (local.set $index (i32.add (local.get $index) (i32.const 1)))
      (br $entries)))
    (i32.const 0))

  ;; The Exif orientation (1-8) of the $length-byte JPEG input: the
  ;; Orientation tag of the first APP1 "Exif" segment that has one, else 1.
  (func (export "jpeg_exif_orientation") (param $length i32) (result i32)
    (local $orientation i32)
    (global.set $inputLength (local.get $length))
    (global.set $segmentNext (i32.const 2))
    (block $done (loop $segments
      (br_if $done (i32.eqz (call $nextSegment)))
      (if (i32.and (i32.eq (global.get $segmentMarker) (i32.const 0xe1))
          (i32.and (i32.ge_u (i32.sub (global.get $segmentEnd) (global.get $segmentStart)) (i32.const 14))
            (call $equal (global.get $segmentStart) (i32.const 2192) (i32.const 6))))
        (then
          (local.set $orientation (call $tiffOrientation (i32.add (global.get $segmentStart) (i32.const 6)) (global.get $segmentEnd)))
          (if (local.get $orientation) (then (return (local.get $orientation))))))
      (br $segments)))
    (i32.const 1))

  ;; Moves the $width x $height RGBA8 pixels of the input to the output in
  ;; Exif orientation $orientation (1-8): 2 mirrors horizontally, 3 rotates
  ;; 180 degrees, 4 mirrors vertically, 5 transposes, 6 rotates 90 degrees
  ;; clockwise, 7 transverses and 8 rotates 90 degrees counterclockwise.
  ;; Orientations 5-8 swap the output width and height. Returns 1; 2 for
  ;; orientation 1, which moves nothing; 0 when memory cannot grow.
  (func (export "orient") (param $width i32) (param $height i32) (param $orientation i32) (result i32)
    (local $outWidth i32) (local $outHeight i32) (local $x i32) (local $y i32) (local $sx i32) (local $sy i32)
    (local $bytes i32)
    (if (i32.eq (local.get $orientation) (i32.const 1)) (then (return (global.get $ORIENT_UNCHANGED))))
    (local.set $bytes (i32.shl (i32.mul (local.get $width) (local.get $height)) (i32.const 2)))
    (local.set $outWidth (select (local.get $height) (local.get $width) (i32.ge_u (local.get $orientation) (i32.const 5))))
    (local.set $outHeight (select (local.get $width) (local.get $height) (i32.ge_u (local.get $orientation) (i32.const 5))))
    (global.set $outputWidth (local.get $outWidth))
    (global.set $outputHeight (local.get $outHeight))
    (global.set $output (i32.and (i32.add (i32.add (global.get $INPUT) (local.get $bytes)) (i32.const 15)) (i32.const -16)))
    (global.set $outputLength (local.get $bytes))
    (if (i32.eqz (call $ensure (i32.add (global.get $output) (local.get $bytes)))) (then (return (global.get $ORIENT_MEMORY_FAILED))))
    (block $rowsDone (loop $rows
      (br_if $rowsDone (i32.ge_u (local.get $y) (local.get $outHeight)))
      (local.set $x (i32.const 0))
      (block $columnsDone (loop $columns
        (br_if $columnsDone (i32.ge_u (local.get $x) (local.get $outWidth)))
        (local.set $sx (local.get $x)) (local.set $sy (local.get $y))
        (block $mapped
          (if (i32.eq (local.get $orientation) (i32.const 2))
            (then (local.set $sx (i32.sub (i32.sub (local.get $width) (i32.const 1)) (local.get $x))) (br $mapped)))
          (if (i32.eq (local.get $orientation) (i32.const 3))
            (then (local.set $sx (i32.sub (i32.sub (local.get $width) (i32.const 1)) (local.get $x)))
              (local.set $sy (i32.sub (i32.sub (local.get $height) (i32.const 1)) (local.get $y))) (br $mapped)))
          (if (i32.eq (local.get $orientation) (i32.const 4))
            (then (local.set $sy (i32.sub (i32.sub (local.get $height) (i32.const 1)) (local.get $y))) (br $mapped)))
          (if (i32.eq (local.get $orientation) (i32.const 5))
            (then (local.set $sx (local.get $y)) (local.set $sy (local.get $x)) (br $mapped)))
          (if (i32.eq (local.get $orientation) (i32.const 6))
            (then (local.set $sx (local.get $y))
              (local.set $sy (i32.sub (i32.sub (local.get $height) (i32.const 1)) (local.get $x))) (br $mapped)))
          (if (i32.eq (local.get $orientation) (i32.const 7))
            (then (local.set $sx (i32.sub (i32.sub (local.get $width) (i32.const 1)) (local.get $y)))
              (local.set $sy (i32.sub (i32.sub (local.get $height) (i32.const 1)) (local.get $x))) (br $mapped)))
          (if (i32.eq (local.get $orientation) (i32.const 8))
            (then (local.set $sx (i32.sub (i32.sub (local.get $width) (i32.const 1)) (local.get $y)))
              (local.set $sy (local.get $x)))))
        (i32.store
          (i32.add (global.get $output) (i32.shl (i32.add (i32.mul (local.get $y) (local.get $outWidth)) (local.get $x)) (i32.const 2)))
          (i32.load (i32.add (global.get $INPUT) (i32.shl (i32.add (i32.mul (local.get $sy) (local.get $width)) (local.get $sx)) (i32.const 2)))))
        (local.set $x (i32.add (local.get $x) (i32.const 1)))
        (br $columns)))
      (local.set $y (i32.add (local.get $y) (i32.const 1)))
      (br $rows)))
    (global.get $ORIENT_MOVED))
)
