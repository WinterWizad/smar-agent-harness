// Headless stub for expo-file-system so pure-logic tool tests can run under
// tsx/node without a React Native runtime. `File.contents` is a uri -> bytes or
// text map the tests (and the ledger adapters) read and write.
export const FileMode = { ReadOnly: 'r', WriteOnly: 'w', Append: 'wa', Truncate: 'wt' };
export class Directory {
  constructor(...parts) {
    this.parts = parts.flat();
    this.uri = 'file:///stub/' + this.parts.map(String).join('/');
    this.exists = true;
  }
  toString() { return this.uri; }
  create() {}
}
export class File {
  /** Test-controlled file contents, keyed by the uri `new File(uri)` resolves to. */
  static contents = new Map();
  constructor(...parts) {
    this.parts = parts.flat();
    const single = this.parts.length === 1 ? String(this.parts[0]) : null;
    this.uri =
      single && /^[a-z][a-z0-9+.-]*:\/\//i.test(single)
        ? single
        : 'file:///stub/' + this.parts.map(String).join('/');
    this.exists = true;
  }
  toString() { return this.uri; }
  async write(content) { File.contents.set(this.uri, content); }
  async text() {
    const value = File.contents.get(this.uri);
    return typeof value === 'string' ? value : '';
  }
  delete() {
    this.exists = false;
    File.contents.delete(this.uri);
  }
  async copy(dest) { dest.uri = this.uri; }
  async move(dest) {
    const value = File.contents.get(this.uri);
    if (value !== undefined) File.contents.set(dest.uri, value);
    File.contents.delete(this.uri);
    this.uri = dest.uri;
  }
  textSync() { const value = File.contents.get(this.uri); return typeof value === 'string' ? value : ''; }
  bytesSync() {
    const value = File.contents.get(this.uri);
    return value instanceof Uint8Array ? value : new Uint8Array();
  }
  open() {
    const value = File.contents.get(this.uri);
    const data =
      value instanceof Uint8Array ? value : new TextEncoder().encode(typeof value === 'string' ? value : '');
    let offset = 0;
    return {
      get size() { return data.length; },
      get offset() { return offset; },
      set offset(next) { offset = next; },
      async readBytes(length) {
        const chunk = data.slice(offset, offset + length);
        offset += chunk.length;
        return chunk;
      },
      close() {},
    };
  }
}
export const Paths = { document: 'file:///stub/documents', cache: 'file:///stub/cache' };
