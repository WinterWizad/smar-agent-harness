package com.smar.harness.linux.packs

import com.smar.harness.linux.contract.FileLedgerStore
import java.nio.file.Path

/** File-backed [PackJournalStore] (state/packs.json), atomic like the other ledgers. */
class FilePackJournalStore(file: Path) : PackJournalStore {
  private val store = FileLedgerStore(file)

  override fun read(): String? = store.read()

  override fun write(text: String) = store.write(text)
}
