package com.smar.harness.linux.browser

import com.google.gson.JsonObject
import com.google.gson.JsonParser
import com.smar.harness.linux.contract.Limits
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** Argument bounds, dispatch to the injected runtime and result shape. */
class BrowserServiceTest {
  private class FakeController : BrowserController {
    val calls = mutableListOf<String>()
    var fail: String? = null

    override fun open(url: String): BrowserActionResult {
      calls.add("open:$url")
      if (fail == "open") throw IllegalStateException("no page")
      return BrowserActionResult(generation = 1, url = url, note = "Opened")
    }

    override fun snapshot(): BrowserActionResult {
      calls.add("snapshot")
      return BrowserActionResult(
        generation = 2,
        observation = JsonObject().apply { addProperty("title", "Example") },
      )
    }

    override fun click(ref: String): BrowserActionResult {
      calls.add("click:$ref")
      return BrowserActionResult(note = "Clicked")
    }

    override fun type(ref: String, text: String, submit: Boolean): BrowserActionResult {
      calls.add("type:$ref:$text:$submit")
      return BrowserActionResult()
    }

    override fun press(key: String): BrowserActionResult {
      calls.add("press:$key")
      return BrowserActionResult()
    }

    override fun scroll(dx: Int, dy: Int): BrowserActionResult {
      calls.add("scroll:$dx:$dy")
      return BrowserActionResult()
    }

    override fun waitFor(ms: Long): BrowserActionResult {
      calls.add("wait:$ms")
      return BrowserActionResult()
    }

    override fun screenshot(): BrowserScreenshot {
      calls.add("screenshot")
      return BrowserScreenshot("data:image/png;base64,AA==", note = "Shot")
    }

    override fun back(): BrowserActionResult {
      calls.add("back")
      return BrowserActionResult()
    }

    override fun close() {
      calls.add("close")
    }
  }

  private fun args(text: String): JsonObject = JsonParser.parseString(text).asJsonObject

  private fun run(service: BrowserService, action: String, json: String = "{}"): BrowserOutcome =
    service.execute(action, args(json))

  @Test
  fun `every action reaches the controller`() {
    val controller = FakeController()
    val service = BrowserService(controller)
    assertTrue(run(service, "open", """{"url":"https://example.com/a"}""") is BrowserOutcome.Ok)
    assertTrue(run(service, "snapshot") is BrowserOutcome.Ok)
    assertTrue(run(service, "click", """{"ref":"e1:2"}""") is BrowserOutcome.Ok)
    assertTrue(run(service, "type", """{"ref":"e1:2","text":"hi","submit":true}""") is BrowserOutcome.Ok)
    assertTrue(run(service, "press", """{"key":"Enter"}""") is BrowserOutcome.Ok)
    assertTrue(run(service, "scroll", """{"dx":10,"dy":-20}""") is BrowserOutcome.Ok)
    assertTrue(run(service, "wait", """{"ms":50}""") is BrowserOutcome.Ok)
    assertTrue(run(service, "screenshot") is BrowserOutcome.Ok)
    assertTrue(run(service, "back") is BrowserOutcome.Ok)
    assertTrue(run(service, "close") is BrowserOutcome.Ok)
    assertEquals(
      listOf("open:https://example.com/a", "snapshot", "click:e1:2", "type:e1:2:hi:true", "press:Enter", "scroll:10:-20", "wait:50", "screenshot", "back", "close"),
      controller.calls,
    )
  }

  @Test
  fun `invalid arguments never reach the controller`() {
    val controller = FakeController()
    val service = BrowserService(controller)
    val bad = listOf(
      "open" to """{"url":"javascript:alert(1)"}""",
      "open" to """{"url":"https://user:pass@example.com"}""",
      "open" to """{"url":"https://"}""",
      "open" to """{"url":"https://example.com/${"a".repeat(2100)}"}""",
      "click" to """{"ref":"not-a-ref"}""",
      "press" to """{"key":"${"k".repeat(33)}"}""",
      "type" to """{"ref":"e1:2","text":"${"x".repeat(4001)}"}""",
      "open" to """{"url":"https://exa\tmple.com"}""",
    )
    for ((action, json) in bad) {
      val outcome = run(service, action, json)
      assertTrue("$action $json -> $outcome", outcome is BrowserOutcome.Error && outcome.code == "INVALID")
    }
    assertTrue(controller.calls.isEmpty())
  }

  @Test
  fun `scroll and wait are clamped to the contract limits`() {
    val controller = FakeController()
    val service = BrowserService(controller)
    run(service, "scroll", """{"dx":99999999,"dy":-99999999}""")
    run(service, "wait", """{"ms":99999999}""")
    assertEquals(listOf("scroll:${BrowserService.MAX_SCROLL}:-${BrowserService.MAX_SCROLL}", "wait:${Limits.BROWSER_WAIT_MAX_MS}"), controller.calls)
  }

  @Test
  fun `results carry the runtime facts`() {
    val service = BrowserService(FakeController())
    val opened = run(service, "open", """{"url":"https://example.com"}""") as BrowserOutcome.Ok
    assertEquals(1, opened.result.get("generation").asInt)
    assertEquals("https://example.com", opened.result.get("url").asString)
    assertEquals("Opened", opened.result.get("note").asString)
    val snapshot = run(service, "snapshot") as BrowserOutcome.Ok
    assertEquals("Example", snapshot.result.getAsJsonObject("observation").get("title").asString)
    val shot = run(service, "screenshot") as BrowserOutcome.Ok
    assertEquals("data:image/png;base64,AA==", shot.result.get("image").asString)
    val closed = run(service, "close") as BrowserOutcome.Ok
    assertEquals(true, closed.result.get("closed").asBoolean)
  }

  @Test
  fun `unknown actions and a missing runtime are refused`() {
    val controller = FakeController()
    val unknown = run(BrowserService(controller), "delete", "{}")
    assertTrue(unknown is BrowserOutcome.Error && unknown.code == "INVALID")
    assertTrue(controller.calls.isEmpty())

    val missing = run(BrowserService(), "snapshot")
    assertTrue(missing is BrowserOutcome.Error && missing.code == "NOT_CONFIGURED")
  }

  @Test
  fun `a controller failure is reported as failed`() {
    val controller = FakeController().apply { fail = "open" }
    val outcome = run(BrowserService(controller), "open", """{"url":"https://example.com"}""")
    assertTrue(outcome is BrowserOutcome.Error && outcome.code == "FAILED")
  }
}
