package com.smar.harness.linux.bridge

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** The combined inbox+outbox reservation gate. */
class BridgeQuotaTest {
  @Test
  fun `reservations count against the cap with the bytes on disk`() {
    var used = 4L
    val quota = BridgeQuota(usedBytes = { used }, capBytes = 10)
    assertTrue(quota.reserve("in-1", 4))
    // 4 on disk + 4 reserved: one more byte is too much.
    assertFalse(quota.reserve("in-2", 3))
    assertEquals(4L, quota.reservedBytes())
    assertEquals(2L, quota.availableBytes())

    quota.commit("in-1")
    used += 4
    assertEquals(0L, quota.reservedBytes())
    assertEquals(2L, quota.availableBytes())
    assertTrue(quota.reserve("in-2", 2))
  }

  @Test
  fun `release and duplicate ids change nothing`() {
    val quota = BridgeQuota(usedBytes = { 0 }, capBytes = 10)
    assertTrue(quota.reserve("in-1", 5))
    assertFalse(quota.reserve("in-1", 1))
    assertEquals(5L, quota.reservedBytes())
    quota.release("in-1")
    assertEquals(0L, quota.reservedBytes())
    quota.release("in-1")
    assertEquals(0L, quota.reservedBytes())
  }

  @Test
  fun `zero byte batches reserve but negative or empty ids do not`() {
    val quota = BridgeQuota(usedBytes = { 0 }, capBytes = 10)
    assertTrue(quota.reserve("empty", 0))
    assertFalse(quota.reserve("", 1))
    assertFalse(quota.reserve("negative", -1))
  }
}
