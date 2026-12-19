package com.smar.harness.linux.packs

import com.smar.harness.linux.contract.PackInstallState
import java.nio.file.Files
import java.nio.file.LinkOption
import java.nio.file.Path

/** One install stage: done, or a reason the caller can show and roll back. */
sealed class PackStageResult {
  data object Ok : PackStageResult()
  data class Error(val reason: String) : PackStageResult()
}

fun interface PackDownloader {
  fun download(manifest: PackManifest, destination: Path): PackStageResult
}

fun interface PackVerifier {
  fun verify(manifest: PackManifest, archive: Path): PackStageResult
}

fun interface PackExtractor {
  fun extract(manifest: PackManifest, archive: Path, destination: Path): PackStageResult
}

interface PackRegistrar {
  fun register(manifest: PackManifest, tree: Path, installedPath: Path): PackStageResult

  /** Undo a registration that will not be committed. */
  fun rollback(manifest: PackManifest, installedPath: Path) {}
}

/** Engine-private locations for archives, extracted trees and the installed packs. */
data class PackPaths(val downloads: Path, val staging: Path, val installed: Path)

sealed class PackInstallResult {
  data class Ok(val installed: List<String>, val skipped: List<String>) : PackInstallResult()
  data class Failed(val installed: List<String>, val packId: String, val reason: String) : PackInstallResult()
  data class Cancelled(val installed: List<String>, val packId: String?) : PackInstallResult()
  data class Invalid(val message: String) : PackInstallResult()
}

/**
 * Runs a catalog install order through the durable pack journal.
 *
 * Each pack goes planned -> reserved -> downloading -> verifying -> extracting
 * -> registering -> installed, with every stage injected. Failure or
 * cancellation rolls back only the pack in flight: its registration is undone,
 * its archive and extracted tree are deleted, the journal records failed (which
 * releases the storage reservation), and packs installed earlier in the run are
 * kept because they are already complete and usable.
 */
class PackInstaller(
  private val catalog: PackCatalog,
  private val journal: PackInstallJournal,
  private val downloader: PackDownloader,
  private val verifier: PackVerifier,
  private val extractor: PackExtractor,
  private val registrar: PackRegistrar,
  private val paths: PackPaths,
  private val isCancelled: () -> Boolean = { false },
  private val deleteTree: (Path) -> Boolean = ::deleteTreeSafely,
) {
  private sealed class One {
    data object Done : One()
    data class Failed(val reason: String) : One()
    data object Cancelled : One()
  }

  fun install(requested: Set<String>, installed: Set<String> = emptySet()): PackInstallResult {
    val order = when (val ordered = catalog.installOrder(requested, installed)) {
      is PackOrder.Error -> return PackInstallResult.Invalid(ordered.message)
      is PackOrder.Ok -> ordered.order
    }
    val done = mutableListOf<String>()
    for (packId in order) {
      if (isCancelled()) return PackInstallResult.Cancelled(done, packId)
      val manifest = catalog.get(packId) ?: return PackInstallResult.Invalid("Unknown pack \"$packId\".")
      val archive = under(paths.downloads, "$packId-${manifest.version}.tar.gz")
        ?: return PackInstallResult.Failed(done, packId, "Unsafe archive path.")
      val tree = under(paths.staging, "$packId-${manifest.version}")
        ?: return PackInstallResult.Failed(done, packId, "Unsafe extraction path.")
      val installedPath = under(paths.installed, packId)
        ?: return PackInstallResult.Failed(done, packId, "Unsafe install path.")
      when (val one = installOne(manifest, archive, tree, installedPath)) {
        is One.Failed -> return PackInstallResult.Failed(done, packId, one.reason)
        is One.Cancelled -> return PackInstallResult.Cancelled(done, packId)
        is One.Done -> done.add(packId)
      }
    }
    return PackInstallResult.Ok(done, requested.filter { it in installed }.sorted())
  }

  private fun installOne(manifest: PackManifest, archive: Path, tree: Path, installedPath: Path): One {
    val plan = journal.plan(manifest)
    if (plan is PackOutcome.Error) return One.Failed(plan.message)

    fun rollback(reason: String, registered: Boolean): One {
      if (registered) {
        try {
          registrar.rollback(manifest, installedPath)
        } catch (_: Exception) {
          // Best effort: the journal still records the failure.
        }
      }
      deleteTree(archive)
      deleteTree(tree)
      journal.fail(manifest.id, reason)
      return One.Failed(reason)
    }

    fun advance(state: PackInstallState, archivePath: String? = null, extractPath: String? = null, installedPathArg: String? = null): String? {
      val outcome = journal.transition(manifest.id, state, archivePath, extractPath, installedPathArg)
      return if (outcome is PackOutcome.Error) outcome.message else null
    }

    fun cancel(registered: Boolean): One {
      rollback("cancelled", registered)
      return One.Cancelled
    }

    if (isCancelled()) return cancel(registered = false)
    advance(PackInstallState.reserved)?.let { return rollback(it, registered = false) }
    if (isCancelled()) return cancel(registered = false)

    when (val downloaded = downloader.download(manifest, archive)) {
      is PackStageResult.Error -> return rollback(downloaded.reason, registered = false)
      is PackStageResult.Ok -> Unit
    }
    advance(PackInstallState.downloading, archivePath = archive.toString())?.let { return rollback(it, registered = false) }
    if (isCancelled()) return cancel(registered = false)

    when (val verified = verifier.verify(manifest, archive)) {
      is PackStageResult.Error -> return rollback(verified.reason, registered = false)
      is PackStageResult.Ok -> Unit
    }
    advance(PackInstallState.verifying)?.let { return rollback(it, registered = false) }
    if (isCancelled()) return cancel(registered = false)

    when (val extracted = extractor.extract(manifest, archive, tree)) {
      is PackStageResult.Error -> return rollback(extracted.reason, registered = false)
      is PackStageResult.Ok -> Unit
    }
    advance(PackInstallState.extracting, extractPath = tree.toString())?.let { return rollback(it, registered = false) }
    if (isCancelled()) return cancel(registered = false)

    when (val registered = registrar.register(manifest, tree, installedPath)) {
      // A failed registration may still have written files; undo it too.
      is PackStageResult.Error -> return rollback(registered.reason, registered = true)
      is PackStageResult.Ok -> Unit
    }
    advance(PackInstallState.registering, installedPathArg = installedPath.toString())?.let {
      return rollback(it, registered = true)
    }
    if (isCancelled()) return cancel(registered = true)
    advance(PackInstallState.installed)?.let { return rollback(it, registered = true) }

    // The verified archive and staging tree are no longer needed.
    deleteTree(archive)
    deleteTree(tree)
    return One.Done
  }

  private fun under(root: Path, name: String): Path? {
    val normalizedRoot = root.toAbsolutePath().normalize()
    val path = normalizedRoot.resolve(name).normalize()
    return path.takeIf { it.parent == normalizedRoot }
  }
}

/** Deletes one tree without following symlinks; false when something failed. */
fun deleteTreeSafely(path: Path): Boolean {
  if (!Files.exists(path, LinkOption.NOFOLLOW_LINKS)) return true
  return try {
    Files.walk(path).use { stream ->
      stream.sorted(Comparator.reverseOrder()).forEach { Files.deleteIfExists(it) }
    }
    true
  } catch (_: Exception) {
    false
  }
}
