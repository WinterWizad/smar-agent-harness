package com.smar.harness.linux.contract

import com.google.gson.JsonArray
import com.google.gson.JsonElement
import com.google.gson.JsonObject
import com.google.gson.JsonParser

/**
 * Mirror of mobile/src/services/terminal/approvals.ts.
 *
 * Requests are hash-bound to their exact target, expire (default five
 * minutes, default deny), are single-use once approved, and survive a
 * reconnect. Every mutation is persisted before it is reported.
 */
enum class ApprovalKind(val wire: String) {
  import_("import"),
  overwrite("overwrite"),
  upload("upload"),
  private_network("private-network"),
  payment("payment"),
  password("password"),
  engine_reset("engine-reset"),
  pack_removal("pack-removal"),
  inbox_staging("inbox-staging"),
  ;

  companion object {
    fun fromWire(value: String?): ApprovalKind? = entries.find { it.wire == value }
  }
}

data class ApprovalRequest(
  val approvalId: String,
  val kind: ApprovalKind,
  val requestHash: String,
  val summary: String,
  val state: ApprovalState,
  val createdAt: Long,
  val expiresAt: Long,
  val decidedAt: Long? = null,
  val consumed: Boolean = false,
)

interface ApprovalStore {
  fun read(): String?
  fun write(text: String)
}

class ApprovalCorruptException(message: String) : Exception(message)

sealed class ApprovalResult {
  data class Ok(val request: ApprovalRequest) : ApprovalResult()
  data class Error(val code: String, val request: ApprovalRequest? = null) : ApprovalResult()
}

class ApprovalBook private constructor(
  private val store: ApprovalStore,
  private val now: () -> Long,
  private val ttlMs: Long,
  private var requests: List<ApprovalRequest>,
) {
  var discarded: Int = 0
    private set

  companion object {
    const val VERSION = 1
    const val MAX_APPROVALS = 32
    const val MAX_STORED = 64
    const val TTL_MS = 5 * 60_000L
    const val RETENTION_MS = 10 * 60_000L
    private const val MAX_TTL_MS = 60 * 60_000L

    private fun clampTtl(value: Long): Long = value.coerceIn(1000L, MAX_TTL_MS)

    private fun cleanId(value: String?): String? {
      val id = value?.trim().orEmpty()
      if (id.isEmpty() || id.length > 128) return null
      if (id.any { it.code < 0x20 || it.code == 0x7f }) return null
      return id
    }

    private fun cleanHash(value: String?): String? {
      val hash = value?.trim().orEmpty()
      if (hash.isEmpty() || hash.length > 128) return null
      if (hash.any { it.isWhitespace() || it.code < 0x20 || it.code == 0x7f }) return null
      return hash
    }

    private fun isLive(request: ApprovalRequest): Boolean =
      request.state == ApprovalState.pending || (request.state == ApprovalState.approved && !request.consumed)

    private fun parseRequest(element: JsonElement?): ApprovalRequest? {
      if (element == null || !element.isJsonObject) return null
      val item = element.asJsonObject
      val approvalId = cleanId(item.get("approvalId")?.takeIf { it.isJsonPrimitive }?.asString) ?: return null
      val kind = ApprovalKind.fromWire(item.get("kind")?.takeIf { it.isJsonPrimitive }?.asString) ?: return null
      val requestHash = cleanHash(item.get("requestHash")?.takeIf { it.isJsonPrimitive }?.asString) ?: return null
      val stateName = item.get("state")?.takeIf { it.isJsonPrimitive }?.asString
      val state = ApprovalState.entries.find { it.name == stateName } ?: return null
      val createdAt = item.get("createdAt")?.takeIf { it.isJsonPrimitive && it.asJsonPrimitive.isNumber }?.asLong ?: return null
      val expiresAt = item.get("expiresAt")?.takeIf { it.isJsonPrimitive && it.asJsonPrimitive.isNumber }?.asLong ?: return null
      if (createdAt <= 0 || expiresAt <= createdAt) return null
      val consumed = item.get("consumed")?.takeIf { it.isJsonPrimitive }?.asBoolean ?: false
      if (consumed && state != ApprovalState.approved) return null
      val decidedAt = item.get("decidedAt")?.takeIf { it.isJsonPrimitive && it.asJsonPrimitive.isNumber }?.asLong
      return ApprovalRequest(
        approvalId,
        kind,
        requestHash,
        item.get("summary")?.takeIf { it.isJsonPrimitive }?.asString?.take(200) ?: "",
        state,
        createdAt,
        expiresAt,
        decidedAt,
        consumed,
      )
    }

    fun serialize(requests: List<ApprovalRequest>): String {
      val array = JsonArray()
      requests.forEach { request ->
        array.add(JsonObject().apply {
          addProperty("approvalId", request.approvalId)
          addProperty("kind", request.kind.wire)
          addProperty("requestHash", request.requestHash)
          addProperty("summary", request.summary)
          addProperty("state", request.state.name)
          addProperty("createdAt", request.createdAt)
          addProperty("expiresAt", request.expiresAt)
          request.decidedAt?.let { addProperty("decidedAt", it) }
          addProperty("consumed", request.consumed)
        })
      }
      return JsonObject().apply {
        addProperty("version", VERSION)
        add("requests", array)
      }.toString()
    }

    fun load(store: ApprovalStore, ttlMs: Long = TTL_MS, now: () -> Long = { System.currentTimeMillis() }): ApprovalBook {
      val text = store.read()
      var requests = emptyList<ApprovalRequest>()
      var skipped = 0
      if (!text.isNullOrBlank()) {
        val parsed = parse(text)
        requests = parsed.first
        skipped = parsed.second
      }
      val book = ApprovalBook(store, now, clampTtl(ttlMs), requests)
      book.discarded = skipped
      // Lapsed requests are marked in memory (default deny); the next mutation persists.
      book.requests = book.requests.map { book.settle(it) }
      return book
    }

    fun parse(text: String): Pair<List<ApprovalRequest>, Int> {
      val raw = try {
        JsonParser.parseString(text)
      } catch (_: Exception) {
        throw ApprovalCorruptException("The approval book is not valid JSON.")
      }
      if (!raw.isJsonObject) throw ApprovalCorruptException("The approval book has an unsupported shape.")
      val envelope = raw.asJsonObject
      val requestsElement = envelope.get("requests")
      if (envelope.get("version")?.asInt != VERSION || requestsElement == null || !requestsElement.isJsonArray) {
        throw ApprovalCorruptException("The approval book has an unsupported version or shape.")
      }
      val byId = linkedMapOf<String, ApprovalRequest>()
      var discarded = 0
      for (element in requestsElement.asJsonArray) {
        val request = parseRequest(element)
        if (request == null || byId.containsKey(request.approvalId)) {
          discarded += 1
          continue
        }
        byId[request.approvalId] = request
      }
      var requests = byId.values.toList()
      if (requests.size > MAX_STORED) {
        discarded += requests.size - MAX_STORED
        requests = requests
          .sortedWith(compareByDescending<ApprovalRequest> { isLive(it) }.thenByDescending { it.createdAt })
          .take(MAX_STORED)
          .sortedBy { it.createdAt }
      }
      return requests to discarded
    }
  }

  fun peek(approvalId: String): ApprovalRequest? =
    cleanId(approvalId)?.let { id -> requests.find { it.approvalId == id } }

  fun all(): List<ApprovalRequest> = requests.toList()

  fun live(): List<ApprovalRequest> = requests.filter { isLive(it) }

  @Synchronized
  fun request(
    approvalId: String,
    kind: ApprovalKind,
    requestHash: String,
    summary: String = "",
    ttlMs: Long = this.ttlMs,
  ): ApprovalResult {
    val id = cleanId(approvalId) ?: return ApprovalResult.Error("INVALID")
    val hash = cleanHash(requestHash) ?: return ApprovalResult.Error("INVALID")
    if (requests.any { it.approvalId == id }) return ApprovalResult.Error("DUPLICATE")
    if (requests.count { isLive(it) } >= MAX_APPROVALS) return ApprovalResult.Error("LIMIT")
    val createdAt = now()
    val request = ApprovalRequest(
      id,
      kind,
      hash,
      summary.trim().take(200),
      ApprovalState.pending,
      createdAt,
      createdAt + clampTtl(ttlMs),
    )
    persist(requests + request)
    return ApprovalResult.Ok(request)
  }

  @Synchronized
  fun decide(approvalId: String, decision: ApprovalState, targetHash: String): ApprovalResult {
    val id = cleanId(approvalId)
    val request = id?.let { key -> requests.find { it.approvalId == key } }
      ?: return ApprovalResult.Error("NOT_FOUND")
    if (decision != ApprovalState.approved && decision != ApprovalState.denied) {
      return ApprovalResult.Error("INVALID", request)
    }
    if (request.state != ApprovalState.pending) return ApprovalResult.Error("NOT_PENDING", request)
    val at = now()
    if (at >= request.expiresAt) {
      val next = settle(request, at)
      persist(replace(next))
      return ApprovalResult.Error("EXPIRED", next)
    }
    val hash = cleanHash(targetHash)
    if (hash == null || hash != request.requestHash) {
      Machines.approval.requireTransition(request.state, ApprovalState.invalidated)
      val next = request.copy(state = ApprovalState.invalidated, decidedAt = at)
      persist(replace(next))
      return ApprovalResult.Error("HASH_MISMATCH", next)
    }
    Machines.approval.requireTransition(request.state, decision)
    val next = request.copy(state = decision, decidedAt = at)
    persist(replace(next))
    return ApprovalResult.Ok(next)
  }

  @Synchronized
  fun consume(approvalId: String, targetHash: String): ApprovalResult {
    val id = cleanId(approvalId)
    val request = id?.let { key -> requests.find { it.approvalId == key } }
      ?: return ApprovalResult.Error("NOT_FOUND")
    if (request.state != ApprovalState.approved) return ApprovalResult.Error("NOT_APPROVED")
    if (request.consumed) return ApprovalResult.Error("ALREADY_CONSUMED")
    val at = now()
    if (at >= request.expiresAt) {
      val next = settle(request, at)
      persist(replace(next))
      return ApprovalResult.Error("EXPIRED")
    }
    val hash = cleanHash(targetHash)
    if (hash == null || hash != request.requestHash) {
      Machines.approval.requireTransition(ApprovalState.approved, ApprovalState.invalidated)
      val next = request.copy(state = ApprovalState.invalidated, decidedAt = at)
      persist(replace(next))
      return ApprovalResult.Error("HASH_MISMATCH")
    }
    val next = request.copy(consumed = true)
    persist(replace(next))
    return ApprovalResult.Ok(next)
  }

  @Synchronized
  fun invalidate(approvalId: String): Boolean {
    val id = cleanId(approvalId) ?: return false
    val request = requests.find { it.approvalId == id } ?: return false
    if (request.consumed) return false
    if (request.state != ApprovalState.pending && request.state != ApprovalState.approved) return false
    Machines.approval.requireTransition(request.state, ApprovalState.invalidated)
    persist(replace(request.copy(state = ApprovalState.invalidated, decidedAt = now())))
    return true
  }

  @Synchronized
  fun expire(): Int {
    val at = now()
    val next = requests.map { settle(it, at) }
    val changed = next.indices.count { next[it] !== requests[it] }
    if (changed > 0) persist(next)
    return changed
  }

  private fun settle(request: ApprovalRequest, at: Long = now()): ApprovalRequest {
    if (!isLive(request) || at < request.expiresAt) return request
    Machines.approval.requireTransition(request.state, ApprovalState.expired)
    return request.copy(state = ApprovalState.expired, decidedAt = at)
  }

  private fun replace(next: ApprovalRequest): List<ApprovalRequest> =
    requests.map { if (it.approvalId == next.approvalId) next else it }

  private fun trim(list: List<ApprovalRequest>): List<ApprovalRequest> {
    val at = now()
    val kept = list.filter {
      if (isLive(it)) true else at - (it.decidedAt ?: it.expiresAt) < RETENTION_MS
    }
    if (kept.size <= MAX_STORED) return kept
    val winners = kept
      .sortedWith(compareByDescending<ApprovalRequest> { isLive(it) }.thenByDescending { it.createdAt })
      .take(MAX_STORED)
      .map { it.approvalId }
      .toSet()
    return kept.filter { winners.contains(it.approvalId) }
  }

  private fun persist(next: List<ApprovalRequest>) {
    val trimmed = trim(next)
    val text = serialize(trimmed)
    if (text == serialize(requests)) return
    store.write(text)
    requests = trimmed
  }
}
