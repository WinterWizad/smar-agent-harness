package com.smar.harness.linux.contract

import com.google.gson.JsonArray
import com.google.gson.JsonElement
import com.google.gson.JsonObject
import com.google.gson.JsonParser

/**
 * Mirror of mobile/src/services/terminal/guestMessages.ts.
 *
 * Control payloads are JSON; input/output carry raw terminal bytes. Encoding
 * round-trips through the parser, so nothing can be sent that the receiver
 * would reject. Decoding validates the frame, the session id and the payload.
 */
enum class GuestSignal { INT, TERM, KILL, HUP, QUIT }

sealed interface GuestMessage {
  val sessionId: String

  data class Spawn(
    override val sessionId: String,
    val command: List<String>,
    val cwd: String?,
    val env: Map<String, String>?,
    val cols: Int,
    val rows: Int,
    val label: String?,
  ) : GuestMessage

  data class Input(override val sessionId: String, val data: ByteArray) : GuestMessage {
    override fun equals(other: Any?): Boolean =
      other is Input && sessionId == other.sessionId && data.contentEquals(other.data)

    override fun hashCode(): Int = 31 * sessionId.hashCode() + data.contentHashCode()
  }

  data class Resize(override val sessionId: String, val cols: Int, val rows: Int) : GuestMessage
  data class Signal(override val sessionId: String, val signal: GuestSignal) : GuestMessage
  data class Close(override val sessionId: String, val exitCode: Int?) : GuestMessage

  data class Output(override val sessionId: String, val data: ByteArray) : GuestMessage {
    override fun equals(other: Any?): Boolean =
      other is Output && sessionId == other.sessionId && data.contentEquals(other.data)

    override fun hashCode(): Int = 31 * sessionId.hashCode() + data.contentHashCode()
  }

  data class Exit(override val sessionId: String, val code: Int, val signal: String?) : GuestMessage
  data class State(
    override val sessionId: String,
    val status: SessionState,
    val foreground: String?,
    val pgid: Long?,
  ) : GuestMessage

  data class Heartbeat(override val sessionId: String, val at: Long) : GuestMessage
  data class Ack(override val sessionId: String, val seq: Long) : GuestMessage
}

sealed class GuestDecode {
  data class Ok(val message: GuestMessage, val consumed: Int) : GuestDecode()
  data class Invalid(val reason: String) : GuestDecode()
}

object GuestMessages {
  private const val MAX_ARGS = 32
  private const val MAX_ARG = 4096
  private const val MAX_ENV = 64
  private const val MAX_ENV_VALUE = 4096
  private const val MAX_DIMENSION = 1000
  private val SESSION_ID = Regex("^[A-Za-z0-9._:-]{1,64}$")
  private val ENV_NAME = Regex("^[A-Za-z_][A-Za-z0-9_]*$")

  private fun control(text: String): Boolean = text.any { it.code < 0x20 || it.code == 0x7f }

  private fun frameType(message: GuestMessage): GuestFrameType = when (message) {
    is GuestMessage.Spawn -> GuestFrameType.spawn
    is GuestMessage.Input -> GuestFrameType.input
    is GuestMessage.Resize -> GuestFrameType.resize
    is GuestMessage.Signal -> GuestFrameType.signal
    is GuestMessage.Close -> GuestFrameType.close
    is GuestMessage.Output -> GuestFrameType.output
    is GuestMessage.Exit -> GuestFrameType.exit
    is GuestMessage.State -> GuestFrameType.state
    is GuestMessage.Heartbeat -> GuestFrameType.heartbeat
    is GuestMessage.Ack -> GuestFrameType.ack
  }

  private fun payloadFor(message: GuestMessage): ByteArray {
    val json = JsonObject()
    return when (message) {
      is GuestMessage.Input -> message.data
      is GuestMessage.Output -> message.data
      is GuestMessage.Spawn -> {
        json.add("command", JsonArray().apply { message.command.forEach { add(it) } })
        message.cwd?.let { json.addProperty("cwd", it) }
        message.env?.let { env ->
          json.add("env", JsonObject().apply { env.forEach { (key, value) -> addProperty(key, value) } })
        }
        json.addProperty("cols", message.cols)
        json.addProperty("rows", message.rows)
        message.label?.let { json.addProperty("label", it) }
        json.toString().toByteArray(Charsets.UTF_8)
      }
      is GuestMessage.Resize -> {
        json.addProperty("cols", message.cols)
        json.addProperty("rows", message.rows)
        json.toString().toByteArray(Charsets.UTF_8)
      }
      is GuestMessage.Signal -> {
        json.addProperty("signal", message.signal.name)
        json.toString().toByteArray(Charsets.UTF_8)
      }
      is GuestMessage.Close -> {
        message.exitCode?.let { json.addProperty("exitCode", it) }
        json.toString().toByteArray(Charsets.UTF_8)
      }
      is GuestMessage.Exit -> {
        json.addProperty("code", message.code)
        message.signal?.let { json.addProperty("signal", it) }
        json.toString().toByteArray(Charsets.UTF_8)
      }
      is GuestMessage.State -> {
        json.addProperty("status", message.status.name)
        message.foreground?.let { json.addProperty("foreground", it) }
        message.pgid?.let { json.addProperty("pgid", it) }
        json.toString().toByteArray(Charsets.UTF_8)
      }
      is GuestMessage.Heartbeat -> {
        json.addProperty("at", message.at)
        json.toString().toByteArray(Charsets.UTF_8)
      }
      is GuestMessage.Ack -> {
        json.addProperty("seq", message.seq)
        json.toString().toByteArray(Charsets.UTF_8)
      }
    }
  }

  private fun json(payload: ByteArray): JsonObject? = try {
    JsonParser.parseString(payload.toString(Charsets.UTF_8)).takeIf { it.isJsonObject }?.asJsonObject
  } catch (_: Exception) {
    null
  }

  private fun intField(json: JsonObject, name: String, min: Int, max: Int): Int? {
    val element = json.get(name) ?: return null
    if (!element.isJsonPrimitive || !element.asJsonPrimitive.isNumber) return null
    val value = element.asInt
    if (value < min || value > max || element.asDouble != value.toDouble()) return null
    return value
  }

  private fun longField(json: JsonObject, name: String, min: Long, max: Long): Long? {
    val element = json.get(name) ?: return null
    if (!element.isJsonPrimitive || !element.asJsonPrimitive.isNumber) return null
    val value = element.asLong
    if (value < min || value > max || element.asDouble != value.toDouble()) return null
    return value
  }

  private fun stringField(json: JsonObject, name: String, max: Int): String? {
    val element = json.get(name) ?: return null
    if (!element.isJsonPrimitive || !element.asJsonPrimitive.isString) return null
    val text = element.asString.trim()
    return text.takeIf { it.isNotEmpty() && it.length <= max && !control(it) }
  }

  private fun pathField(element: JsonElement?): String? {
    if (element == null || !element.isJsonPrimitive || !element.asJsonPrimitive.isString) return null
    val path = element.asString.trim()
    if (path.isEmpty() || path.length > 512 || !path.startsWith("/")) return null
    if (path.split("/").contains("..") || control(path)) return null
    return path
  }

  private fun commandArgs(element: JsonElement?): List<String>? {
    if (element == null || !element.isJsonArray) return null
    val items = element.asJsonArray
    if (items.isEmpty() || items.size() > MAX_ARGS) return null
    return items.map { item ->
      if (!item.isJsonPrimitive || !item.asJsonPrimitive.isString) return null
      val arg = item.asString
      if (arg.isEmpty() || arg.length > MAX_ARG || arg.contains(Char(0))) return null
      arg
    }
  }

  private fun envMap(element: JsonElement?): Map<String, String>? {
    if (element == null || !element.isJsonObject) return null
    val json = element.asJsonObject
    if (json.size() > MAX_ENV) return null
    val env = linkedMapOf<String, String>()
    for ((key, value) in json.entrySet()) {
      if (!ENV_NAME.matches(key)) return null
      if (!value.isJsonPrimitive || !value.asJsonPrimitive.isString) return null
      val text = value.asString
      if (text.length > MAX_ENV_VALUE || text.contains(Char(0))) return null
      env[key] = text
    }
    return env
  }

  private fun parsePayload(type: GuestFrameType, sessionId: String, payload: ByteArray): GuestMessage? {
    if (!SESSION_ID.matches(sessionId)) return null
    return when (type) {
      GuestFrameType.input -> GuestMessage.Input(sessionId, payload.copyOf())
      GuestFrameType.output -> GuestMessage.Output(sessionId, payload.copyOf())
      GuestFrameType.spawn -> {
        val value = json(payload) ?: return null
        val command = commandArgs(value.get("command")) ?: return null
        val cols = intField(value, "cols", 1, MAX_DIMENSION) ?: return null
        val rows = intField(value, "rows", 1, MAX_DIMENSION) ?: return null
        val cwd = if (value.has("cwd")) pathField(value.get("cwd")) ?: return null else null
        val env = if (value.has("env")) envMap(value.get("env")) ?: return null else null
        val label = if (value.has("label")) stringField(value, "label", 80) ?: return null else null
        GuestMessage.Spawn(sessionId, command, cwd, env, cols, rows, label)
      }
      GuestFrameType.resize -> {
        val value = json(payload) ?: return null
        val cols = intField(value, "cols", 1, MAX_DIMENSION) ?: return null
        val rows = intField(value, "rows", 1, MAX_DIMENSION) ?: return null
        GuestMessage.Resize(sessionId, cols, rows)
      }
      GuestFrameType.signal -> {
        val value = json(payload) ?: return null
        val name = value.get("signal")
        if (name == null || !name.isJsonPrimitive || !name.asJsonPrimitive.isString) return null
        val signal = GuestSignal.entries.find { it.name == name.asString } ?: return null
        GuestMessage.Signal(sessionId, signal)
      }
      GuestFrameType.close -> {
        val value = json(payload) ?: return null
        val exitCode = if (value.has("exitCode")) intField(value, "exitCode", 0, 255) ?: return null else null
        GuestMessage.Close(sessionId, exitCode)
      }
      GuestFrameType.exit -> {
        val value = json(payload) ?: return null
        val code = intField(value, "code", 0, 255) ?: return null
        val signal = if (value.has("signal")) stringField(value, "signal", 32) ?: return null else null
        GuestMessage.Exit(sessionId, code, signal)
      }
      GuestFrameType.state -> {
        val value = json(payload) ?: return null
        val statusElement = value.get("status")
        if (statusElement == null || !statusElement.isJsonPrimitive || !statusElement.asJsonPrimitive.isString) return null
        val status = SessionState.entries.find { it.name == statusElement.asString } ?: return null
        val foreground = if (value.has("foreground")) stringField(value, "foreground", 200) ?: return null else null
        val pgid = if (value.has("pgid")) longField(value, "pgid", 1, Long.MAX_VALUE) ?: return null else null
        GuestMessage.State(sessionId, status, foreground, pgid)
      }
      GuestFrameType.heartbeat -> {
        val value = json(payload) ?: return null
        GuestMessage.Heartbeat(sessionId, longField(value, "at", 0, Long.MAX_VALUE) ?: return null)
      }
      GuestFrameType.ack -> {
        val value = json(payload) ?: return null
        GuestMessage.Ack(sessionId, longField(value, "seq", 0, Long.MAX_VALUE) ?: return null)
      }
    }
  }

  /** Encode; throws when the message would not survive decoding. */
  fun encode(message: GuestMessage): ByteArray {
    val type = frameType(message)
    val payload = payloadFor(message)
    if (parsePayload(type, message.sessionId, payload) == null) error("Invalid ${type.name} message.")
    return Frames.encode(GuestFrame(type, message.sessionId, payload))
  }

  /** Decode one message; `expectedSessionId` refuses frames for another session. */
  fun decode(buffer: ByteArray, expectedSessionId: String? = null): GuestDecode {
    return when (val decoded = Frames.decode(buffer)) {
      is FrameDecode.Invalid -> GuestDecode.Invalid(decoded.reason.name.replace('_', '-'))
      is FrameDecode.Ok -> {
        if (expectedSessionId != null && decoded.frame.sessionId != expectedSessionId) {
          GuestDecode.Invalid("wrong-session")
        } else {
          val message = parsePayload(decoded.frame.type, decoded.frame.sessionId, decoded.frame.payload)
          if (message == null) GuestDecode.Invalid("malformed-payload") else GuestDecode.Ok(message, decoded.consumed)
        }
      }
    }
  }
}
