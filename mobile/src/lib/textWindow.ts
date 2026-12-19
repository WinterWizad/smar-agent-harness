/**
 * Bounded, random-access UTF-8 text windows.
 *
 * Workspace entries flagged `textOnDisk` keep their text in a file, not in the
 * snapshot. The read tool must page through them without loading the whole file
 * into memory, and pages must not split a multi-byte character in a way that
 * silently drops bytes: a page always starts and ends on a UTF-8 boundary, and
 * `next` points at the first byte the caller has not seen.
 *
 * Pure logic: the caller supplies a byte source (the app wires it to
 * expo-file-system's FileHandle), so this is testable without a device.
 */

/** The subset of a file handle this module needs. */
export interface ByteSource {
  /** Total size in bytes. */
  size: number;
  /** Read up to `length` bytes starting at `offset`. */
  read(offset: number, length: number): Promise<Uint8Array>;
}

export interface TextWindow {
  /** Decoded text, trimmed to complete UTF-8 sequences. */
  text: string;
  /** Byte offset of the first returned byte (may be after the requested one). */
  from: number;
  /** Byte offset just past the last returned byte. */
  to: number;
  /** Total size of the source. */
  size: number;
  /** Offset to pass for the next page, or null at the end of the source. */
  next: number | null;
}

/** UTF-8 sequence length implied by a lead byte, or 0 for a continuation/invalid byte. */
function sequenceLength(lead: number): number {
  if (lead < 0x80) return 1;
  if (lead >= 0xc0 && lead < 0xe0) return 2;
  if (lead >= 0xe0 && lead < 0xf0) return 3;
  if (lead >= 0xf0 && lead < 0xf8) return 4;
  return 0;
}

/**
 * Length of the longest prefix of `bytes` that ends on a UTF-8 boundary.
 * Only the last four bytes are examined, so invalid bytes in the middle of the
 * window do not force the whole page to be dropped.
 */
function completePrefixLength(bytes: Uint8Array): number {
  const end = bytes.length;
  for (let back = 1; back <= 4 && back <= end; back += 1) {
    const position = end - back;
    const byte = bytes[position];
    if (byte < 0x80) return end; // ASCII tail: complete
    if (byte < 0xc0) continue; // continuation byte: look further back for its lead
    const needed = sequenceLength(byte);
    if (needed === 0) return end; // invalid lead byte: let the decoder show it
    return position + needed <= end ? end : position;
  }
  // Nothing but continuation bytes: cut them; the next page starts at a lead.
  return Math.max(0, end - 4);
}

/**
 * Read one bounded text window.
 *
 * Offsets and the returned range are byte offsets. The result is always
 * trimmed to complete UTF-8 sequences, and `next` always moves forward when
 * the source is not exhausted, so a caller can page safely even with a tiny
 * limit.
 */
export async function readTextWindow(source: ByteSource, offset: number, limit: number): Promise<TextWindow> {
  const size = Math.max(0, Math.floor(source.size) || 0);
  const start = Math.min(Math.max(0, Math.floor(offset) || 0), size);
  const cap = Math.max(1, Math.floor(limit) || 1);
  if (start >= size) return { text: '', from: size, to: size, size, next: null };

  const wanted = Math.min(cap, size - start);
  const raw = await source.read(start, wanted);
  const bytes = raw.length > wanted ? raw.subarray(0, wanted) : raw;
  if (!bytes.length) return { text: '', from: start, to: start, size, next: null };

  // Drop leading continuation bytes: the requested offset landed mid-character.
  let lead = 0;
  while (lead < bytes.length && lead < 3 && bytes[lead] >= 0x80 && bytes[lead] < 0xc0) lead += 1;

  const body = bytes.subarray(lead);
  const kept = completePrefixLength(body);
  const text = new TextDecoder('utf-8').decode(body.subarray(0, kept));
  const to = start + lead + kept;
  // Guarantee forward progress even when the whole window is one split
  // character: skip what could not be decoded rather than looping forever.
  const next = to >= size ? null : to > start ? to : start + bytes.length;
  return { text, from: start + lead, to, size, next };
}
