;; The data: URL processor of the Fetch Standard for the Sandom hosts
;; (src/host/data-url.js): the body of a data: URL as bytes and its media
;; type, without any network or file effect.
;;
;; A standalone module: the hosts load it without the renderer core.
;;
;; Memory. The input buffer at INPUT holds the serialized URL (ASCII: the
;; URL serializer percent-encodes other bytes). The media type and then the
;; body bytes follow it.
(module
  (memory (export "memory") 1)

  (global $INPUT i32 (i32.const 1024)) (; host ;)
  (global $inputLength (mut i32) (i32.const 0))
  (global $mediaType (mut i32) (i32.const 0))
  (global $mediaTypeLength (mut i32) (i32.const 0))
  (global $body (mut i32) (i32.const 0))
  (global $bodyLength (mut i32) (i32.const 0))

  ;; Results of data_url_decode.
  (global $DATA_URL_DECODED i32 (i32.const 1)) (; host ;)
  (global $DATA_URL_NO_COMMA i32 (i32.const 2)) (; host ;)
  (global $DATA_URL_INVALID_BASE64 i32 (i32.const 3))

  (data (i32.const 256) "text/plain" "text/plain;charset=US-ASCII" "base64")

  (func (export "media_type_address") (result i32) (global.get $mediaType))
  (func (export "media_type_length") (result i32) (global.get $mediaTypeLength))
  (func (export "body_address") (result i32) (global.get $body))
  (func (export "body_length") (result i32) (global.get $bodyLength))

  ;; Reserves the input buffer for a URL of $length bytes and room for its
  ;; decoded media type and body; returns its address or 0.
  (func (export "input_buffer") (param $length i32) (result i32)
    (local $needed i32) (local $current i32)
    (global.set $inputLength (local.get $length))
    (local.set $needed
      (i32.shr_u (i32.add (i32.add (global.get $INPUT) (i32.add (i32.shl (local.get $length) (i32.const 1)) (i32.const 64))) (i32.const 65535))
        (i32.const 16)))
    (local.set $current (memory.size))
    (if (i32.gt_u (local.get $needed) (local.get $current))
      (then
        (if (i32.eq (memory.grow (i32.sub (local.get $needed) (local.get $current))) (i32.const -1))
          (then (return (i32.const 0))))))
    (global.get $INPUT))

  ;; ASCII white space as String.prototype.trim and \s remove it.
  (func $space (param $byte i32) (result i32)
    (i32.or (i32.eq (local.get $byte) (i32.const 32))
      (i32.lt_u (i32.sub (local.get $byte) (i32.const 9)) (i32.const 5))))

  (func $hex (param $byte i32) (result i32)
    (if (i32.lt_u (i32.sub (local.get $byte) (i32.const 48)) (i32.const 10))
      (then (return (i32.sub (local.get $byte) (i32.const 48)))))
    (local.set $byte (i32.or (local.get $byte) (i32.const 32)))
    (if (i32.lt_u (i32.sub (local.get $byte) (i32.const 97)) (i32.const 6))
      (then (return (i32.sub (local.get $byte) (i32.const 87)))))
    (i32.const -1))

  ;; The six bits of base64 character $byte, or -1.
  (func $sextet (param $byte i32) (result i32)
    (if (i32.lt_u (i32.sub (local.get $byte) (i32.const 65)) (i32.const 26)) (then (return (i32.sub (local.get $byte) (i32.const 65)))))
    (if (i32.lt_u (i32.sub (local.get $byte) (i32.const 97)) (i32.const 26)) (then (return (i32.sub (local.get $byte) (i32.const 71)))))
    (if (i32.lt_u (i32.sub (local.get $byte) (i32.const 48)) (i32.const 10)) (then (return (i32.add (local.get $byte) (i32.const 4)))))
    (if (i32.eq (local.get $byte) (i32.const 43)) (then (return (i32.const 62))))
    (if (i32.eq (local.get $byte) (i32.const 47)) (then (return (i32.const 63))))
    (i32.const -1))

  ;; Percent-decodes $start to $end into $out: each % and two hexadecimal
  ;; digits is one byte, every other byte stays. Returns the end of the
  ;; output.
  (func $percentDecode (param $start i32) (param $end i32) (param $out i32) (result i32)
    (local $high i32) (local $low i32)
    (block $done (loop $bytes
      (br_if $done (i32.ge_u (local.get $start) (local.get $end)))
      (if (i32.and (i32.eq (i32.load8_u (local.get $start)) (i32.const 37))
          (i32.lt_u (i32.add (local.get $start) (i32.const 2)) (local.get $end)))
        (then
          (local.set $high (call $hex (i32.load8_u offset=1 (local.get $start))))
          (local.set $low (call $hex (i32.load8_u offset=2 (local.get $start))))
          (if (i32.and (i32.ge_s (local.get $high) (i32.const 0)) (i32.ge_s (local.get $low) (i32.const 0)))
            (then
              (i32.store8 (local.get $out) (i32.or (i32.shl (local.get $high) (i32.const 4)) (local.get $low)))
              (local.set $out (i32.add (local.get $out) (i32.const 1)))
              (local.set $start (i32.add (local.get $start) (i32.const 3)))
              (br $bytes)))))
      (i32.store8 (local.get $out) (i32.load8_u (local.get $start)))
      (local.set $out (i32.add (local.get $out) (i32.const 1)))
      (local.set $start (i32.add (local.get $start) (i32.const 1)))
      (br $bytes)))
    (local.get $out))

  ;; Forgiving-base64 decodes $start to $end in place (HTML §8.3): ASCII
  ;; white space goes, one or two final = go when the length is a multiple
  ;; of four, and then a length of 1 modulo 4 or a byte outside the
  ;; alphabet is invalid. Returns the end of the output, or 0.
  (func $base64Decode (param $start i32) (param $end i32) (result i32)
    (local $read i32) (local $write i32) (local $byte i32) (local $length i32)
    (local $bits i32) (local $count i32) (local $sextet i32)
    ;; White space out (tab, line feed, form feed, carriage return, space).
    (local.set $read (local.get $start))
    (local.set $write (local.get $start))
    (block $done (loop $bytes
      (br_if $done (i32.ge_u (local.get $read) (local.get $end)))
      (local.set $byte (i32.load8_u (local.get $read)))
      (if (i32.eqz (i32.or (i32.or (i32.eq (local.get $byte) (i32.const 9)) (i32.eq (local.get $byte) (i32.const 10)))
            (i32.or (i32.or (i32.eq (local.get $byte) (i32.const 12)) (i32.eq (local.get $byte) (i32.const 13)))
              (i32.eq (local.get $byte) (i32.const 32)))))
        (then
          (i32.store8 (local.get $write) (local.get $byte))
          (local.set $write (i32.add (local.get $write) (i32.const 1)))))
      (local.set $read (i32.add (local.get $read) (i32.const 1)))
      (br $bytes)))
    (local.set $end (local.get $write))
    (local.set $length (i32.sub (local.get $end) (local.get $start)))
    (if (i32.eqz (i32.and (local.get $length) (i32.const 3)))
      (then
        (if (i32.and (i32.ge_u (local.get $length) (i32.const 1))
            (i32.eq (i32.load8_u (i32.sub (local.get $end) (i32.const 1))) (i32.const 61)))
          (then
            (local.set $end (i32.sub (local.get $end) (i32.const 1)))
            (if (i32.and (i32.ge_u (local.get $length) (i32.const 2))
                (i32.eq (i32.load8_u (i32.sub (local.get $end) (i32.const 1))) (i32.const 61)))
              (then (local.set $end (i32.sub (local.get $end) (i32.const 1)))))))))
    (if (i32.eq (i32.and (i32.sub (local.get $end) (local.get $start)) (i32.const 3)) (i32.const 1))
      (then (return (i32.const 0))))
    (local.set $read (local.get $start))
    (local.set $write (local.get $start))
    (block $done (loop $bytes
      (br_if $done (i32.ge_u (local.get $read) (local.get $end)))
      (local.set $sextet (call $sextet (i32.load8_u (local.get $read))))
      (if (i32.lt_s (local.get $sextet) (i32.const 0)) (then (return (i32.const 0))))
      (local.set $bits (i32.or (i32.shl (local.get $bits) (i32.const 6)) (local.get $sextet)))
      (local.set $count (i32.add (local.get $count) (i32.const 6)))
      (if (i32.ge_u (local.get $count) (i32.const 8))
        (then
          (local.set $count (i32.sub (local.get $count) (i32.const 8)))
          (i32.store8 (local.get $write) (i32.shr_u (local.get $bits) (local.get $count)))
          (local.set $bits (i32.and (local.get $bits) (i32.sub (i32.shl (i32.const 1) (local.get $count)) (i32.const 1))))
          (local.set $write (i32.add (local.get $write) (i32.const 1)))))
      (local.set $read (i32.add (local.get $read) (i32.const 1)))
      (br $bytes)))
    (local.get $write))

  ;; Decodes the data: URL of $length bytes in the input buffer (its
  ;; serialization, from "data:"): the body runs to the first #, the media
  ;; type is the trimmed text before the first comma and the payload the
  ;; percent-decoded text after it. A media type that ends in ";base64"
  ;; (any case, white space before "base64") loses that suffix and the
  ;; payload decodes as forgiving base64. A media type that starts with ";"
  ;; gets "text/plain" before it, an empty one is
  ;; "text/plain;charset=US-ASCII". Returns DATA_URL_DECODED with the media
  ;; type and body at their addresses, DATA_URL_NO_COMMA or
  ;; DATA_URL_INVALID_BASE64.
  (func (export "data_url_decode") (param $length i32) (result i32)
    (local $start i32) (local $end i32) (local $comma i32) (local $typeStart i32) (local $typeEnd i32)
    (local $suffix i32) (local $out i32) (local $bodyEnd i32) (local $index i32) (local $base64 i32)
    (local.set $start (i32.add (global.get $INPUT) (i32.const 5)))
    (local.set $end (i32.add (global.get $INPUT) (local.get $length)))
    ;; The fragment goes.
    (local.set $index (local.get $start))
    (block $found (loop $bytes
      (br_if $found (i32.ge_u (local.get $index) (local.get $end)))
      (if (i32.eq (i32.load8_u (local.get $index)) (i32.const 35)) (then (local.set $end (local.get $index)) (br $found)))
      (local.set $index (i32.add (local.get $index) (i32.const 1)))
      (br $bytes)))
    (local.set $comma (local.get $start))
    (block $found (loop $bytes
      (if (i32.ge_u (local.get $comma) (local.get $end)) (then (return (global.get $DATA_URL_NO_COMMA))))
      (br_if $found (i32.eq (i32.load8_u (local.get $comma)) (i32.const 44)))
      (local.set $comma (i32.add (local.get $comma) (i32.const 1)))
      (br $bytes)))
    (local.set $typeStart (local.get $start))
    (local.set $typeEnd (local.get $comma))
    (block $done (loop $spaces
      (br_if $done (i32.ge_u (local.get $typeStart) (local.get $typeEnd)))
      (br_if $done (i32.eqz (call $space (i32.load8_u (local.get $typeStart)))))
      (local.set $typeStart (i32.add (local.get $typeStart) (i32.const 1)))
      (br $spaces)))
    (block $done (loop $spaces
      (br_if $done (i32.le_u (local.get $typeEnd) (local.get $typeStart)))
      (br_if $done (i32.eqz (call $space (i32.load8_u (i32.sub (local.get $typeEnd) (i32.const 1))))))
      (local.set $typeEnd (i32.sub (local.get $typeEnd) (i32.const 1)))
      (br $spaces)))
    ;; ";" white space* "base64" at the end, in any case.
    (if (i32.ge_u (i32.sub (local.get $typeEnd) (local.get $typeStart)) (i32.const 7))
      (then
        (local.set $base64 (i32.const 1))
        (local.set $index (i32.const 0))
        (block $done (loop $letters
          (br_if $done (i32.ge_u (local.get $index) (i32.const 6)))
          (if (i32.ne (i32.or (i32.load8_u (i32.add (i32.sub (local.get $typeEnd) (i32.const 6)) (local.get $index))) (i32.const 32))
                (i32.load8_u (i32.add (i32.const 293) (local.get $index))))
            (then (local.set $base64 (i32.const 0))))
          (local.set $index (i32.add (local.get $index) (i32.const 1)))
          (br $letters)))
        (if (local.get $base64)
          (then
            (local.set $suffix (i32.sub (local.get $typeEnd) (i32.const 6)))
            (block $done (loop $spaces
              (br_if $done (i32.le_u (local.get $suffix) (local.get $typeStart)))
              (br_if $done (i32.eqz (call $space (i32.load8_u (i32.sub (local.get $suffix) (i32.const 1))))))
              (local.set $suffix (i32.sub (local.get $suffix) (i32.const 1)))
              (br $spaces)))
            (local.set $base64
              (i32.and (i32.gt_u (local.get $suffix) (local.get $typeStart))
                (i32.eq (i32.load8_u (i32.sub (local.get $suffix) (i32.const 1))) (i32.const 59))))
            (if (local.get $base64) (then (local.set $typeEnd (i32.sub (local.get $suffix) (i32.const 1)))))))))
    ;; The media type.
    (local.set $out (i32.add (global.get $INPUT) (local.get $length)))
    (global.set $mediaType (local.get $out))
    (if (i32.eq (local.get $typeStart) (local.get $typeEnd))
      (then
        (memory.copy (local.get $out) (i32.const 266) (i32.const 27))
        (local.set $out (i32.add (local.get $out) (i32.const 27))))
      (else
        (if (i32.eq (i32.load8_u (local.get $typeStart)) (i32.const 59))
          (then
            (memory.copy (local.get $out) (i32.const 256) (i32.const 10))
            (local.set $out (i32.add (local.get $out) (i32.const 10)))))
        (memory.copy (local.get $out) (local.get $typeStart) (i32.sub (local.get $typeEnd) (local.get $typeStart)))
        (local.set $out (i32.add (local.get $out) (i32.sub (local.get $typeEnd) (local.get $typeStart))))))
    (global.set $mediaTypeLength (i32.sub (local.get $out) (global.get $mediaType)))
    ;; The body.
    (global.set $body (local.get $out))
    (local.set $bodyEnd (call $percentDecode (i32.add (local.get $comma) (i32.const 1)) (local.get $end) (local.get $out)))
    (if (local.get $base64)
      (then
        (local.set $bodyEnd (call $base64Decode (global.get $body) (local.get $bodyEnd)))
        (if (i32.eqz (local.get $bodyEnd)) (then (return (global.get $DATA_URL_INVALID_BASE64))))))
    (global.set $bodyLength (i32.sub (local.get $bodyEnd) (global.get $body)))
    (global.get $DATA_URL_DECODED))
)
