package com.smar.harness.linux.contract

import java.nio.file.Path

/** File-backed [JournalStore], sharing the atomic temp+rename writer. */
class FileJournalStore(file: Path) : JournalStore {
  private val store = FileLedgerStore(file)

  override fun read(): String? = store.read()

  override fun write(text: String) = store.write(text)
}
