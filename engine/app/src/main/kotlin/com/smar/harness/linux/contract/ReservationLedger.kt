package com.smar.harness.linux.contract

import com.google.gson.JsonArray
import com.google.gson.JsonObject
import com.google.gson.JsonParser

/**
 * Mirror of mobile/src/services/terminal/storageLedger.ts.
 *
 * Single-authority storage accounting: reserve before a managed operation,
 * then commit the real size or release the rest. Committed allocations are
 * id-keyed so they are freed exactly once. Reservations from a dead engine
 * epoch are dropped on load; committed usage survives. Write-before-publish:
 * a failed write changes nothing.
 */
data class StorageReservation(val id: String, val bytes: Long, val purpose: String, val createdAt: Long)

data class LedgerState(
  val epoch: String,
  val committed: Map<String, Long>,
  val reservations: List<StorageReservation>,
)

interface LedgerStore {
  fun read(): String?
  fun write(text: String)
}

class LedgerCorruptException(message: String) : Exception(message)

enum class StorageFailure { INVALID, DUPLICATE, BUDGET, DEVICE_SPACE, LIMIT }

sealed class ReserveResult {
  data class Ok(val reservation: StorageReservation) : ReserveResult()
  data class Error(val code: StorageFailure, val message: String, val shortfall: Long = 0) : ReserveResult()
}

sealed class CommitResult {
  data class Ok(val committed: Long, val released: Long, val capped: Boolean) : CommitResult()
  data class Error(val code: String) : CommitResult()
}

sealed class ReleaseResult {
  data class Ok(val released: Long) : ReleaseResult()
  data class Error(val code: String) : ReleaseResult()
}

enum class StorageLevel { ok, warning, critical, over }

class ReservationLedger private constructor(
  private val store: LedgerStore,
  private val now: () -> Long,
  private val freeBytes: (() -> Long)?,
  private val softBudgetBytes: Long,
  private val deviceReserveBytes: Long,
  private val staleReservationMs: Long,
  private var state: LedgerState,
) {
  var discarded: Int = 0
    private set

  companion object {
    const val VERSION = 1
    const val MAX_RESERVATIONS = 64
    const val MAX_COMMITTED = 256

    fun load(
      store: LedgerStore,
      epoch: String,
      softBudgetBytes: Long = Limits.STORAGE_SOFT_BUDGET_BYTES,
      deviceReserveBytes: Long = Limits.DEVICE_FREE_RESERVE_BYTES,
      staleReservationMs: Long = 30 * 60_000,
      now: () -> Long = { System.currentTimeMillis() },
      freeBytes: (() -> Long)? = null,
    ): ReservationLedger {
      val cleanEpoch = epoch.trim().ifEmpty { "unknown" }.take(128)
      var current = LedgerState(cleanEpoch, emptyMap(), emptyList())
      var skipped = 0
      val text = store.read()
      if (!text.isNullOrBlank()) {
        val parsed = parse(text)
        current = parsed.first
        skipped = parsed.second
        if (current.epoch != cleanEpoch) current = current.copy(epoch = cleanEpoch, reservations = emptyList())
      }
      val ledger = ReservationLedger(store, now, freeBytes, softBudgetBytes, deviceReserveBytes, staleReservationMs, current)
      ledger.discarded = skipped
      // Lapsed reservations are dropped in memory; the next mutation persists.
      val at = now()
      ledger.state = ledger.state.copy(reservations = ledger.state.reservations.filter { at - it.createdAt < staleReservationMs })
      return ledger
    }

    fun serialize(state: LedgerState): String {
      val committed = JsonObject()
      state.committed.forEach { (key, value) -> committed.addProperty(key, value) }
      val reservations = JsonArray()
      state.reservations.forEach { reservation ->
        reservations.add(
          JsonObject().apply {
            addProperty("id", reservation.id)
            addProperty("bytes", reservation.bytes)
            addProperty("purpose", reservation.purpose)
            addProperty("createdAt", reservation.createdAt)
          },
        )
      }
      return JsonObject().apply {
        addProperty("version", VERSION)
        addProperty("epoch", state.epoch)
        add("committed", committed)
        add("reservations", reservations)
      }.toString()
    }

    private fun cleanId(value: String?): String? {
      val id = value?.trim().orEmpty()
      if (id.isEmpty() || id.length > 128) return null
      if (id.any { it.code < 0x20 || it.code == 0x7f }) return null
      return id
    }

    fun parse(text: String): Pair<LedgerState, Int> {
      val raw = try {
        JsonParser.parseString(text)
      } catch (_: Exception) {
        throw LedgerCorruptException("The storage ledger is not valid JSON.")
      }
      if (!raw.isJsonObject) throw LedgerCorruptException("The storage ledger has an unsupported shape.")
      val envelope = raw.asJsonObject
      if (envelope.get("version")?.asInt != VERSION) {
        throw LedgerCorruptException("The storage ledger has an unsupported version.")
      }
      val committedElement = envelope.get("committed")
      if (committedElement == null || !committedElement.isJsonObject) {
        throw LedgerCorruptException("The storage ledger has an invalid committed-allocation map.")
      }
      val reservationsElement = envelope.get("reservations")
      if (reservationsElement == null || !reservationsElement.isJsonArray) {
        throw LedgerCorruptException("The storage ledger has no reservation list.")
      }

      val committed = linkedMapOf<String, Long>()
      for ((key, value) in committedElement.asJsonObject.entrySet()) {
        val id = cleanId(key)
        if (id == null || !value.isJsonPrimitive || !value.asJsonPrimitive.isNumber) {
          throw LedgerCorruptException("The storage ledger has an invalid committed allocation.")
        }
        val bytes = value.asLong
        if (bytes <= 0 || committed.size >= MAX_COMMITTED) {
          throw LedgerCorruptException("The storage ledger has an invalid committed allocation.")
        }
        committed[id] = bytes
      }

      val byId = linkedMapOf<String, StorageReservation>()
      var discarded = 0
      for (element in reservationsElement.asJsonArray) {
        if (!element.isJsonObject) {
          discarded += 1
          continue
        }
        val item = element.asJsonObject
        val id = cleanId(item.get("id")?.takeIf { it.isJsonPrimitive }?.asString)
        val bytes = item.get("bytes")?.takeIf { it.isJsonPrimitive && it.asJsonPrimitive.isNumber }?.asLong ?: -1
        val createdAt = item.get("createdAt")?.takeIf { it.isJsonPrimitive && it.asJsonPrimitive.isNumber }?.asLong ?: -1
        if (id == null || bytes <= 0 || createdAt <= 0 || byId.containsKey(id)) {
          discarded += 1
          continue
        }
        val purpose = item.get("purpose")?.takeIf { it.isJsonPrimitive }?.asString?.take(200) ?: ""
        byId[id] = StorageReservation(id, bytes, purpose, createdAt)
      }
      var reservations = byId.values.toList()
      if (reservations.size > MAX_RESERVATIONS) {
        discarded += reservations.size - MAX_RESERVATIONS
        reservations = reservations.sortedByDescending { it.createdAt }.take(MAX_RESERVATIONS).sortedBy { it.createdAt }
      }
      val epoch = envelope.get("epoch")?.takeIf { it.isJsonPrimitive }?.asString?.take(128) ?: "unknown"
      return LedgerState(epoch, committed, reservations) to discarded
    }
  }

  fun snapshot(): LedgerState =
    state.copy(committed = state.committed.toMap(), reservations = state.reservations.toList())

  fun usedBytes(): Long = state.committed.values.sum()

  fun reservedBytes(): Long = state.reservations.sumOf { it.bytes }

  fun claimedBytes(): Long = usedBytes() + reservedBytes()

  fun availableBytes(): Long = maxOf(0, softBudgetBytes - claimedBytes())

  fun budgetBytes(): Long = softBudgetBytes

  fun level(): StorageLevel {
    val ratio = claimedBytes().toDouble() / softBudgetBytes
    return when {
      ratio > 1 -> StorageLevel.over
      ratio >= 0.9 -> StorageLevel.critical
      ratio >= 0.75 -> StorageLevel.warning
      else -> StorageLevel.ok
    }
  }

  @Synchronized
  fun reserve(id: String, bytes: Long, purpose: String = ""): ReserveResult {
    val clean = cleanId(id) ?: return ReserveResult.Error(StorageFailure.INVALID, "A reservation needs a short id.")
    if (bytes <= 0) return ReserveResult.Error(StorageFailure.INVALID, "A reservation needs a positive byte count.")
    if (state.committed.containsKey(clean) || state.reservations.any { it.id == clean }) {
      return ReserveResult.Error(StorageFailure.DUPLICATE, "Reservation \"$clean\" already exists.")
    }
    if (state.reservations.size >= MAX_RESERVATIONS) {
      return ReserveResult.Error(StorageFailure.LIMIT, "Too many reservations.")
    }
    val shortfall = claimedBytes() + bytes - softBudgetBytes
    if (shortfall > 0) {
      return ReserveResult.Error(StorageFailure.BUDGET, "Storage budget exceeded by $shortfall bytes.", shortfall)
    }
    val free = freeBytes?.invoke()
    if (free != null) {
      val space = deviceReserveBytes - (free - bytes)
      if (space > 0) {
        return ReserveResult.Error(StorageFailure.DEVICE_SPACE, "The phone would fall below its free-space reserve by $space bytes.", space)
      }
    }
    val reservation = StorageReservation(clean, bytes, purpose.take(200), now())
    persist(state.copy(reservations = state.reservations + reservation))
    return ReserveResult.Ok(reservation)
  }

  @Synchronized
  fun commit(id: String, actualBytes: Long? = null): CommitResult {
    val clean = cleanId(id) ?: return CommitResult.Error("NOT_FOUND")
    val reservation = state.reservations.find { it.id == clean } ?: return CommitResult.Error("NOT_FOUND")
    if (state.committed.containsKey(clean)) return CommitResult.Error("CONFLICT")
    val requested = actualBytes?.coerceAtLeast(0) ?: reservation.bytes
    val committed = minOf(reservation.bytes, requested)
    val committedMap = if (committed > 0) state.committed + (clean to committed) else state.committed
    persist(state.copy(committed = committedMap, reservations = state.reservations.filter { it.id != clean }))
    return CommitResult.Ok(committed, reservation.bytes - committed, requested > reservation.bytes)
  }

  @Synchronized
  fun release(id: String): ReleaseResult {
    val clean = cleanId(id) ?: return ReleaseResult.Error("NOT_FOUND")
    val reservation = state.reservations.find { it.id == clean } ?: return ReleaseResult.Error("NOT_FOUND")
    persist(state.copy(reservations = state.reservations.filter { it.id != clean }))
    return ReleaseResult.Ok(reservation.bytes)
  }

  @Synchronized
  fun releaseCommitted(id: String): ReleaseResult {
    val clean = cleanId(id) ?: return ReleaseResult.Error("NOT_FOUND")
    val released = state.committed[clean] ?: return ReleaseResult.Error("NOT_FOUND")
    persist(state.copy(committed = state.committed - clean))
    return ReleaseResult.Ok(released)
  }

  @Synchronized
  fun recover(): Int {
    val at = now()
    val kept = state.reservations.filter { at - it.createdAt < staleReservationMs }
    val dropped = state.reservations.size - kept.size
    if (dropped > 0) persist(state.copy(reservations = kept))
    return dropped
  }

  private fun persist(next: LedgerState) {
    val text = serialize(next)
    if (text == serialize(state)) return
    store.write(text)
    state = next
  }
}
