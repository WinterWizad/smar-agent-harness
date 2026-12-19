package com.smar.harness.linux.browser

import com.google.gson.JsonObject
import com.smar.harness.linux.contract.Limits
import java.net.URI

/**
 * Result of one browser action, as the automation runtime reports it. The
 * observation is raw page JSON: untrusted, and compiled by Power before a
 * model ever sees it.
 */
data class BrowserActionResult(
  val generation: Int? = null,
  val url: String? = null,
  val note: String? = null,
  val observation: JsonObject? = null,
)

data class BrowserScreenshot(val image: String, val note: String? = null)

/**
 * The in-app WebView automation runtime. It is device-gated (Android WebView),
 * so the engine depends on this interface and tests inject a fake.
 */
interface BrowserController {
  fun open(url: String): BrowserActionResult
  fun snapshot(): BrowserActionResult
  fun click(ref: String): BrowserActionResult
  fun type(ref: String, text: String, submit: Boolean): BrowserActionResult
  fun press(key: String): BrowserActionResult
  fun scroll(dx: Int, dy: Int): BrowserActionResult
  fun waitFor(ms: Long): BrowserActionResult
  fun screenshot(): BrowserScreenshot
  fun back(): BrowserActionResult
  fun close()
}

sealed class BrowserOutcome {
  data class Ok(val result: JsonObject) : BrowserOutcome()
  data class Error(val code: String, val message: String) : BrowserOutcome()
}

/**
 * Validates browser arguments (mirroring the Power tool contract's bounds) and
 * dispatches to the injected controller. Navigation *policy* (private hosts,
 * confirmed origins, sensitive fields) stays on the Power side; the engine
 * enforces hard shape/size limits and the runtime's own safety.
 */
class BrowserService(private val controller: BrowserController? = null) {
  fun execute(action: String, args: JsonObject): BrowserOutcome {
    val browser = controller
      ?: return BrowserOutcome.Error("NOT_CONFIGURED", "The browser automation runtime is not available.")
    return try {
      when (action) {
        "open" -> outcome(browser.open(url(args)))
        "snapshot" -> outcome(browser.snapshot())
        "click" -> outcome(browser.click(ref(args)))
        "type" -> outcome(browser.type(ref(args), text(args), submit = args.boolean("submit")))
        "press" -> outcome(browser.press(requiredString(args, "key", MAX_KEY_CHARS)))
        "scroll" -> outcome(browser.scroll(boundedInt(args, "dx", -MAX_SCROLL, MAX_SCROLL, 0), boundedInt(args, "dy", -MAX_SCROLL, MAX_SCROLL, 0)))
        "wait" -> outcome(browser.waitFor(boundedLong(args, "ms", 0, Limits.BROWSER_WAIT_MAX_MS, 1_000)))
        "screenshot" -> {
          val shot = browser.screenshot()
          BrowserOutcome.Ok(JsonObject().apply {
            addProperty("image", shot.image)
            shot.note?.let { addProperty("note", it.take(200)) }
          })
        }
        "back" -> outcome(browser.back())
        "close" -> {
          browser.close()
          BrowserOutcome.Ok(JsonObject().apply { addProperty("closed", true) })
        }
        else -> BrowserOutcome.Error("INVALID", "Unknown browser action \"$action\".")
      }
    } catch (error: IllegalArgumentException) {
      BrowserOutcome.Error("INVALID", error.message ?: "Invalid browser arguments.")
    } catch (error: Exception) {
      BrowserOutcome.Error("FAILED", error.message ?: "The browser action failed.")
    }
  }

  private fun outcome(result: BrowserActionResult): BrowserOutcome.Ok = BrowserOutcome.Ok(JsonObject().apply {
    result.generation?.let { addProperty("generation", it) }
    result.url?.let { addProperty("url", it.take(MAX_URL_CHARS)) }
    result.note?.let { addProperty("note", it.take(200)) }
    result.observation?.let { add("observation", it) }
  })

  private fun url(args: JsonObject): String {
    val raw = requiredString(args, "url", MAX_URL_CHARS)
    val uri = try {
      URI(raw)
    } catch (_: Exception) {
      throw IllegalArgumentException("url is not valid.")
    }
    require(uri.scheme == "http" || uri.scheme == "https") { "url must be http or https." }
    require(uri.userInfo == null) { "url must not contain credentials." }
    require(!uri.host.isNullOrEmpty()) { "url has no host." }
    return raw
  }

  private fun ref(args: JsonObject): String {
    val value = requiredString(args, "ref", 32)
    require(REF.matches(value)) { "ref must be an element ref from the latest snapshot." }
    return value
  }

  private fun text(args: JsonObject): String {
    val value = args.string("text") ?: ""
    require(value.length <= MAX_TEXT_CHARS) { "text is too long (max $MAX_TEXT_CHARS characters)." }
    return value
  }

  private fun requiredString(args: JsonObject, field: String, max: Int): String {
    val value = args.string(field)?.trim() ?: ""
    require(value.isNotEmpty()) { "$field is required." }
    require(value.length <= max) { "$field is too long (max $max characters)." }
    require(value.none { it.code < 0x20 || it.code == 0x7f }) { "$field contains control characters." }
    return value
  }

  private fun boundedInt(args: JsonObject, field: String, min: Int, max: Int, fallback: Int): Int {
    val value = args.long(field) ?: return fallback
    return value.coerceIn(min.toLong(), max.toLong()).toInt()
  }

  private fun boundedLong(args: JsonObject, field: String, min: Long, max: Long, fallback: Long): Long {
    val value = args.long(field) ?: return fallback
    return value.coerceIn(min, max)
  }

  companion object {
    const val MAX_URL_CHARS = 2_048
    const val MAX_TEXT_CHARS = 4_000
    const val MAX_KEY_CHARS = 32
    const val MAX_SCROLL = 1_000_000
    private val REF = Regex("^e\\d{1,6}:\\d{1,6}$")
  }
}

private fun JsonObject.string(name: String): String? =
  get(name)?.takeIf { it.isJsonPrimitive && it.asJsonPrimitive.isString }?.asString

private fun JsonObject.long(name: String): Long? =
  get(name)?.takeIf { it.isJsonPrimitive && it.asJsonPrimitive.isNumber }?.asLong

private fun JsonObject.boolean(name: String): Boolean =
  get(name)?.takeIf { it.isJsonPrimitive && it.asJsonPrimitive.isBoolean }?.asBoolean ?: false
