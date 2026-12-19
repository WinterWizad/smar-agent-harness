package com.smar.harness.linux.contract

import java.nio.file.Path

/** File-backed [ApprovalStore] (state/approvals.json), atomic like the other ledgers. */
class FileApprovalStore(file: Path) : ApprovalStore {
  private val store = FileLedgerStore(file)

  override fun read(): String? = store.read()

  override fun write(text: String) = store.write(text)
}
