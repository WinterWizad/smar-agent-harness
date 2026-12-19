package com.smar.harness.linux.contract

import com.google.gson.JsonArray
import com.google.gson.JsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** Parity checks for the bridge manifest (see BRIDGE-MANIFEST in mobile/scripts/smoke.ts). */
class BridgeManifestTest {
  private fun sha(n: Int): String = n.toString(16).padStart(64, '0')

  private fun files(count: Int, size: Long = 10): JsonArray = JsonArray().apply {
    for (index in 0 until count) {
      add(
        JsonObject().apply {
          addProperty("name", "f$index.txt")
          addProperty("size", size)
          addProperty("sha256", sha(index + 1))
          addProperty("mime", "text/plain")
        },
      )
    }
  }

  private fun manifest(
    batchId: String = "batch-1",
    direction: String = "inbox",
    files: JsonArray = files(1),
  ): JsonObject = JsonObject().apply {
    addProperty("batchId", batchId)
    addProperty("direction", direction)
    addProperty("createdAt", 1_700_000_000_000L)
    add("files", files)
  }

  @Test
  fun `safe names are flat and bounded`() {
    assertEquals("style-profile.md", BridgeManifest.safeEntryName("fashion/style-profile.md"))
    assertEquals("passwd", BridgeManifest.safeEntryName("..\\..\\etc\\passwd"))
    assertNull(BridgeManifest.safeEntryName(".."))
    assertNull(BridgeManifest.safeEntryName(""))
    val long = BridgeManifest.safeEntryName("a".repeat(300) + ".csv")
    assertTrue(long != null && long.length <= 200 && long.endsWith(".csv"))
  }

  @Test
  fun `valid manifests pass and violations fail`() {
    assertTrue(BridgeManifest.validate(manifest()) is ManifestValidation.Ok)
    assertTrue(BridgeManifest.validate(manifest(batchId = "../escape")) is ManifestValidation.Invalid)
    assertTrue(BridgeManifest.validate(manifest(direction = "sideways")) is ManifestValidation.Invalid)
    assertTrue(BridgeManifest.validate(manifest(files = files(21))) is ManifestValidation.Invalid)
    assertTrue(
      BridgeManifest.validate(manifest(files = files(1, BridgeManifest.MAX_BYTES + 1))) is ManifestValidation.Invalid,
    )
    val duplicated = files(2).apply { get(1).asJsonObject.addProperty("name", "F0.txt") }
    assertTrue(BridgeManifest.validate(manifest(files = duplicated)) is ManifestValidation.Invalid)
    val badHash = files(1).apply { get(0).asJsonObject.addProperty("sha256", "nope") }
    assertTrue(BridgeManifest.validate(manifest(files = badHash)) is ManifestValidation.Invalid)
  }

  @Test
  fun `parse round-trips and reports damage`() {
    val built = BridgeManifest.validate(manifest())
    val original = (built as ManifestValidation.Ok).manifest
    val parsed = BridgeManifest.parse(BridgeManifest.serialize(original))
    assertTrue(parsed is ManifestParse.Ok)
    assertEquals(original, (parsed as ManifestParse.Ok).manifest)
    assertEquals(0, parsed.discarded)

    val damaged = JsonObject().apply {
      addProperty("version", BridgeManifest.VERSION)
      addProperty("batchId", "b")
      addProperty("direction", "outbox")
      addProperty("createdAt", 1L)
      add(
        "files",
        JsonArray().apply {
          add(files(1).get(0))
          add(JsonObject().apply { addProperty("name", "") })
        },
      )
    }
    val damagedParsed = BridgeManifest.parse(damaged.toString())
    assertEquals(1, (damagedParsed as ManifestParse.Ok).discarded)
    assertEquals(1, damagedParsed.manifest.files.size)

    val overCap = JsonObject().apply {
      addProperty("version", BridgeManifest.VERSION)
      addProperty("batchId", "b")
      addProperty("direction", "outbox")
      addProperty("createdAt", 1L)
      add("files", files(21))
    }
    assertTrue(BridgeManifest.parse(overCap.toString()) is ManifestParse.Invalid)
    assertTrue(BridgeManifest.parse("{oops") is ManifestParse.Invalid)
    assertTrue(BridgeManifest.parse("""{"version":99,"files":[]}""") is ManifestParse.Invalid)
  }
}
