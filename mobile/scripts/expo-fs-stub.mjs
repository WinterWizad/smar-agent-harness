// Headless stub for expo-file-system so pure-logic tool tests can run under
// tsx/node without a React Native runtime. Binary copy is a no-op that
// pretends the bytes landed; text tools never touch the filesystem.
export class Directory {
  constructor(...parts) { this.parts = parts; this.exists = true; }
  create() {}
}
export class File {
  constructor(...parts) {
    this.parts = parts.flat();
    this.uri = 'file:///stub/' + this.parts.map(String).join('/');
    this.exists = true;
  }
  write() {}
  delete() { this.exists = false; }
  async copy(dest) { dest.uri = this.uri; }
  textSync() { return ''; }
  bytesSync() { return new Uint8Array(); }
}
export const Paths = { document: 'file:///stub/documents', cache: 'file:///stub/cache' };
