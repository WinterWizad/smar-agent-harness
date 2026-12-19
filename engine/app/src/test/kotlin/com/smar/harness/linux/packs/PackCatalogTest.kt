package com.smar.harness.linux.packs

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** Pinned catalog validation, dependency order and conflict rules. */
class PackCatalogTest {
  private fun pack(
    id: String,
    dependencies: List<String> = emptyList(),
    conflicts: List<String> = emptyList(),
    sha: String = "a".repeat(64),
    url: String = "https://github.com/smar/releases/download/$id.tar.gz",
    download: Long = 10,
    installed: Long = 20,
  ): String {
    fun names(list: List<String>) = list.joinToString(",", "[", "]") { "\"$it\"" }
    return """{"id":"$id","version":"1.0.0","archiveUrl":"$url","sha256":"$sha","downloadBytes":$download,"installedBytes":$installed,"dependencies":${names(dependencies)},"conflicts":${names(conflicts)}}"""
  }

  private fun catalog(vararg packs: String, snapshot: String = "20260101T000000Z"): String =
    """{"version":1,"snapshot":"$snapshot","packs":[${packs.joinToString(",")}]}"""

  private fun ok(text: String): PackCatalog {
    val result = PackCatalog.parse(text)
    assertTrue("$result", result is PackCatalogResult.Ok)
    return (result as PackCatalogResult.Ok).catalog
  }

  @Test
  fun `a valid catalog is pinned to one snapshot`() {
    val catalog = ok(catalog(pack("node"), pack("python")))
    assertEquals(listOf("node", "python"), catalog.all().map { it.id })
    assertEquals("20260101T000000Z", catalog.get("node")!!.snapshot)
  }

  @Test
  fun `invalid entries are discarded`() {
    val result = PackCatalog.parse(
      catalog(pack("node"), pack("bad-sha", sha = "nope"), pack("bad-url", url = "http://insecure/x.tar.gz")),
    ) as PackCatalogResult.Ok
    assertEquals(listOf("node"), result.catalog.all().map { it.id })
    assertEquals(2, result.discarded)
  }

  @Test
  fun `a duplicate id rejects the catalog`() {
    val result = PackCatalog.parse(catalog(pack("node"), pack("node")))
    assertTrue(result is PackCatalogResult.Invalid)
    assertTrue((result as PackCatalogResult.Invalid).errors.any { it.contains("Duplicate") })
  }

  @Test
  fun `an invalid snapshot or empty catalog is rejected`() {
    assertTrue(PackCatalog.parse(catalog(pack("node"), snapshot = "yesterday")) is PackCatalogResult.Invalid)
    assertTrue(PackCatalog.parse(catalog()) is PackCatalogResult.Invalid)
    assertTrue(PackCatalog.parse("not json") is PackCatalogResult.Invalid)
  }

  @Test
  fun `dependencies are installed first`() {
    val catalog = ok(catalog(pack("c", dependencies = listOf("b")), pack("b", dependencies = listOf("a")), pack("a")))
    val order = catalog.installOrder(setOf("c")) as PackOrder.Ok
    assertEquals(listOf("a", "b", "c"), order.order)
  }

  @Test
  fun `already installed packs and their dependencies are skipped`() {
    val catalog = ok(catalog(pack("c", dependencies = listOf("b")), pack("b", dependencies = listOf("a")), pack("a")))
    val order = catalog.installOrder(setOf("c"), installed = setOf("a")) as PackOrder.Ok
    assertEquals(listOf("b", "c"), order.order)
  }

  @Test
  fun `a missing dependency is an error`() {
    val catalog = ok(catalog(pack("c", dependencies = listOf("ghost"))))
    val order = catalog.installOrder(setOf("c"))
    assertTrue(order is PackOrder.Error && order.message.contains("ghost"))
  }

  @Test
  fun `a dependency cycle is an error`() {
    val catalog = ok(catalog(pack("a", dependencies = listOf("b")), pack("b", dependencies = listOf("a"))))
    val order = catalog.installOrder(setOf("a"))
    assertTrue(order is PackOrder.Error && order.message.contains("cycle"))
  }

  @Test
  fun `conflicts with installed or requested packs are errors`() {
    val catalog = ok(catalog(pack("a"), pack("b", conflicts = listOf("a"))))
    assertTrue(catalog.installOrder(setOf("b"), installed = setOf("a")) is PackOrder.Error)
    assertTrue(catalog.installOrder(setOf("a", "b")) is PackOrder.Error)
    assertTrue(catalog.installOrder(setOf("b")) is PackOrder.Ok)
  }

  @Test
  fun `requesting an installed pack is a no-op`() {
    val catalog = ok(catalog(pack("a")))
    assertTrue((catalog.installOrder(setOf("a"), installed = setOf("a")) as PackOrder.Ok).order.isEmpty())
  }
}
