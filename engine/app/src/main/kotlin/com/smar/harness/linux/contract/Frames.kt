package com.smar.harness.linux.contract

import java.nio.ByteBuffer
import java.nio.ByteOrder

/**
 * Mirror of mobile/src/services/terminal/frames.ts: length-prefixed binary
 * frames between the engine and smar-init.
 *
 *   magic(4) version(1) type(1) flags(2) idLen(1) id(n) payloadLen(4) payload(m)
 *
 * The decoder is streaming: incomplete until a whole frame is buffered,
 * consumed for pipelining, and it rejects an over-cap declared payload before
 * waiting for the bytes.
 */
enum class FrameError {
  incomplete, bad_magic, bad_version, unknown_type, bad_session_id, oversized
}

data class GuestFrame(val type: GuestFrameType, val sessionId: String, val payload: ByteArray) {
  override fun equals(other: Any?): Boolean =
    other is GuestFrame && type == other.type && sessionId == other.sessionId && payload.contentEquals(other.payload)

  override fun hashCode(): Int =
    31 * (31 * type.hashCode() + sessionId.hashCode()) + payload.contentHashCode()
}

sealed class FrameDecode {
  data class Ok(val frame: GuestFrame, val consumed: Int) : FrameDecode()
  data class Invalid(val reason: FrameError) : FrameDecode()
}

object Frames {
  val MAGIC = byteArrayOf(0x53, 0x4d, 0x41, 0x52) // "SMAR"
  const val VERSION = 1
  const val MAX_PAYLOAD = 64 * 1024
  const val MAX_SESSION_ID = 64
  const val MAX_FRAME = 13 + MAX_SESSION_ID + MAX_PAYLOAD
  private const val FIXED_HEADER = 8
  private val SESSION_ID_SHAPE = Regex("^[A-Za-z0-9._:-]{0,64}$")

  /** Stable numeric codes: the wire never depends on enum order. */
  val TYPE_CODES: Map<GuestFrameType, Int> =
    GuestFrameType.entries.mapIndexed { index, type -> type to index + 1 }.toMap()

  fun typeCode(type: GuestFrameType): Int = TYPE_CODES.getValue(type)

  fun typeFromCode(code: Int): GuestFrameType? = GuestFrameType.entries.find { TYPE_CODES[it] == code }

  fun encode(frame: GuestFrame): ByteArray {
    require(SESSION_ID_SHAPE.matches(frame.sessionId)) {
      "sessionId must be 0-64 characters of letters, digits, '.', '_', ':' or '-'."
    }
    require(frame.payload.size <= MAX_PAYLOAD) {
      "Frame payload is ${frame.payload.size} bytes; the cap is $MAX_PAYLOAD."
    }
    val id = frame.sessionId.toByteArray(Charsets.US_ASCII)
    val out = ByteBuffer.allocate(13 + id.size + frame.payload.size).order(ByteOrder.BIG_ENDIAN)
    out.put(MAGIC)
    out.put(VERSION.toByte())
    out.put(typeCode(frame.type).toByte())
    out.putShort(0)
    out.put(id.size.toByte())
    out.put(id)
    out.putInt(frame.payload.size)
    out.put(frame.payload)
    return out.array()
  }

  fun decode(buffer: ByteArray): FrameDecode {
    // The id-length byte is at index 8: never read it out of bounds.
    if (buffer.size < FIXED_HEADER + 1) return FrameDecode.Invalid(FrameError.incomplete)
    for (index in MAGIC.indices) {
      if (buffer[index] != MAGIC[index]) return FrameDecode.Invalid(FrameError.bad_magic)
    }
    if (buffer[4].toInt() != VERSION) return FrameDecode.Invalid(FrameError.bad_version)
    val type = typeFromCode(buffer[5].toInt()) ?: return FrameDecode.Invalid(FrameError.unknown_type)
    val idLength = buffer[8].toInt() and 0xff
    if (idLength > MAX_SESSION_ID) return FrameDecode.Invalid(FrameError.bad_session_id)
    val payloadLengthAt = 9 + idLength
    if (buffer.size < payloadLengthAt + 4) return FrameDecode.Invalid(FrameError.incomplete)

    val sessionId = String(buffer, 9, idLength, Charsets.US_ASCII)
    if (!SESSION_ID_SHAPE.matches(sessionId)) return FrameDecode.Invalid(FrameError.bad_session_id)

    val payloadLength =
      ByteBuffer.wrap(buffer, payloadLengthAt, 4).order(ByteOrder.BIG_ENDIAN).int.toLong() and 0xffffffffL
    if (payloadLength > MAX_PAYLOAD) return FrameDecode.Invalid(FrameError.oversized)
    val total = payloadLengthAt + 4 + payloadLength.toInt()
    if (buffer.size < total) return FrameDecode.Invalid(FrameError.incomplete)

    return FrameDecode.Ok(
      GuestFrame(type, sessionId, buffer.copyOfRange(payloadLengthAt + 4, total)),
      total,
    )
  }
}
