package com.smar.harness.linux.bridge

import com.smar.harness.linux.contract.Limits

/**
 * Reservation gate for the combined inbox+outbox size.
 *
 * Bytes are reserved before a batch is written and committed once it is on
 * disk (the on-disk scan then counts them). A failed write releases the
 * reservation. Reservations live in memory only: after an engine restart the
 * disk is the truth, so a crashed reservation cannot leak quota forever.
 */
class BridgeQuota(
  private val usedBytes: () -> Long,
  private val capBytes: Long = Limits.BRIDGE_TOTAL_BYTES,
) {
  private val reservations = linkedMapOf<String, Long>()

  @Synchronized
  fun reserve(id: String, bytes: Long): Boolean {
    if (id.isEmpty() || bytes < 0 || reservations.containsKey(id)) return false
    if (usedBytes() + reservedBytesUnsafe() + bytes > capBytes) return false
    reservations[id] = bytes
    return true
  }

  @Synchronized
  fun commit(id: String) {
    reservations.remove(id)
  }

  @Synchronized
  fun release(id: String) {
    reservations.remove(id)
  }

  @Synchronized
  fun reservedBytes(): Long = reservedBytesUnsafe()

  @Synchronized
  fun availableBytes(): Long = maxOf(0, capBytes - usedBytes() - reservedBytesUnsafe())

  fun capBytes(): Long = capBytes

  private fun reservedBytesUnsafe(): Long = reservations.values.sum()
}
