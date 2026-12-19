/**
 * Guest-init frame codec (engine <-> smar-init).
 *
 * Length-prefixed binary frames over the engine-private Unix socket:
 *
 *   offset  bytes  field
 *   0       4      magic "SMAR"
 *   4       1      version (1)
 *   5       1      frame type code (1..10, see FRAME_TYPE_CODES)
 *   6       2      flags (reserved, 0)
 *   8       1      session id length (0..64)
 *   9       n      session id bytes (ASCII: letters, digits, . _ : -)
 *   9+n     4      payload length (uint32, big-endian)
 *   13+n    m      payload bytes
 *
 * The decoder is streaming: it returns `incomplete` until a whole frame is
 * buffered, reports `consumed` so pipelined frames can be split, and rejects a
 * declared payload over the cap *before* waiting for those bytes. Session ids
 * and payloads are bounded so a runaway process cannot exhaust memory.
 */
import { GUEST_FRAME_TYPES, type GuestFrameType } from './protocol';

export const FRAME_MAGIC = Uint8Array.from([0x53, 0x4d, 0x41, 0x52]); // "SMAR"
export const FRAME_VERSION = 1;
export const MAX_FRAME_PAYLOAD_BYTES = 64 * 1024;
export const MAX_FRAME_SESSION_ID_BYTES = 64;
/** magic + version + type + flags + id length + max id + payload length + max payload */
export const MAX_FRAME_BYTES = 13 + MAX_FRAME_SESSION_ID_BYTES + MAX_FRAME_PAYLOAD_BYTES;

const FIXED_HEADER = 8;
const SESSION_ID_SHAPE = /^[A-Za-z0-9._:-]{0,64}$/;

/** Stable numeric codes: the wire never depends on array order. */
export const FRAME_TYPE_CODES: Readonly<Record<GuestFrameType, number>> = Object.freeze(
  Object.fromEntries(GUEST_FRAME_TYPES.map((type, index) => [type, index + 1])) as Record<GuestFrameType, number>,
);

export function frameTypeCode(type: GuestFrameType): number {
  return FRAME_TYPE_CODES[type];
}

export function frameTypeFromCode(code: number): GuestFrameType | null {
  return GUEST_FRAME_TYPES.find((type) => FRAME_TYPE_CODES[type] === code) ?? null;
}

export interface GuestFrame {
  type: GuestFrameType;
  /** May be empty for session-less frames (for example heartbeat). */
  sessionId: string;
  payload: Uint8Array;
}

export type FrameDecodeResult =
  | { ok: true; frame: GuestFrame; consumed: number }
  | { ok: false; reason: 'incomplete' | 'bad-magic' | 'bad-version' | 'unknown-type' | 'bad-session-id' | 'oversized' };

function sessionIdBytes(sessionId: string): Uint8Array {
  if (!SESSION_ID_SHAPE.test(sessionId)) {
    throw new Error('sessionId must be 0-64 characters of letters, digits, ".", "_", ":" or "-".');
  }
  const bytes = new Uint8Array(sessionId.length);
  for (let index = 0; index < sessionId.length; index += 1) bytes[index] = sessionId.charCodeAt(index);
  return bytes;
}

export function encodeFrame(frame: GuestFrame): Uint8Array {
  const code = FRAME_TYPE_CODES[frame.type];
  if (!code) throw new Error(`Unknown frame type "${String(frame.type)}".`);
  const id = sessionIdBytes(frame.sessionId);
  const payload = frame.payload ?? new Uint8Array();
  if (payload.length > MAX_FRAME_PAYLOAD_BYTES) {
    throw new Error(`Frame payload is ${payload.length} bytes; the cap is ${MAX_FRAME_PAYLOAD_BYTES}.`);
  }
  const total = 13 + id.length + payload.length;
  const out = new Uint8Array(total);
  out.set(FRAME_MAGIC, 0);
  out[4] = FRAME_VERSION;
  out[5] = code;
  // out[6], out[7] are the reserved flags (0).
  out[8] = id.length;
  out.set(id, 9);
  const view = new DataView(out.buffer);
  view.setUint32(9 + id.length, payload.length);
  out.set(payload, 13 + id.length);
  return out;
}

/**
 * Decode one frame from the start of `buffer`.
 *
 * - `incomplete`: keep buffering and retry with more bytes.
 * - `ok`: `consumed` bytes were one frame; the caller slices them off and can
 *   decode the rest.
 * - anything else: the stream is corrupt; close the connection.
 */
export function decodeFrame(buffer: Uint8Array): FrameDecodeResult {
  if (buffer.length < FIXED_HEADER) return { ok: false, reason: 'incomplete' };
  for (let index = 0; index < FRAME_MAGIC.length; index += 1) {
    if (buffer[index] !== FRAME_MAGIC[index]) return { ok: false, reason: 'bad-magic' };
  }
  if (buffer[4] !== FRAME_VERSION) return { ok: false, reason: 'bad-version' };
  const type = frameTypeFromCode(buffer[5]);
  if (!type) return { ok: false, reason: 'unknown-type' };

  if (buffer.length < FIXED_HEADER + 1) return { ok: false, reason: 'incomplete' };
  const idLength = buffer[8];
  if (idLength > MAX_FRAME_SESSION_ID_BYTES) return { ok: false, reason: 'bad-session-id' };
  const payloadLengthAt = 9 + idLength;
  if (buffer.length < payloadLengthAt + 4) return { ok: false, reason: 'incomplete' };

  let sessionId = '';
  for (let index = 0; index < idLength; index += 1) sessionId += String.fromCharCode(buffer[9 + index]);
  if (!SESSION_ID_SHAPE.test(sessionId)) return { ok: false, reason: 'bad-session-id' };

  const payloadLength = new DataView(buffer.buffer, buffer.byteOffset, buffer.byteLength).getUint32(payloadLengthAt);
  // Check the declared size before waiting for (or allocating) the bytes.
  if (payloadLength > MAX_FRAME_PAYLOAD_BYTES) return { ok: false, reason: 'oversized' };
  const total = payloadLengthAt + 4 + payloadLength;
  if (buffer.length < total) return { ok: false, reason: 'incomplete' };

  return {
    ok: true,
    frame: {
      type,
      sessionId,
      payload: buffer.slice(payloadLengthAt + 4, total),
    },
    consumed: total,
  };
}
