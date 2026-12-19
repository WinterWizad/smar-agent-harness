package com.smar.harness.linux.session

import com.smar.harness.linux.contract.FileLedgerStore
import java.nio.file.Path

/** File-backed [SessionRecordStore] (state/sessions.json). */
class FileSessionRecordStore(file: Path) : SessionRecordStore {
  private val store = FileLedgerStore(file)

  override fun read(): String? = store.read()

  override fun write(text: String) = store.write(text)
}
