package com.smar.harness.linux.state

import com.smar.harness.linux.contract.FileLedgerStore
import java.nio.file.Path

/** File-backed [MirrorStore] (state/engine.json), atomic via the shared writer. */
class FileMirrorStore(file: Path) : MirrorStore {
  private val store = FileLedgerStore(file)

  override fun read(): String? = store.read()

  override fun write(text: String) = store.write(text)
}
