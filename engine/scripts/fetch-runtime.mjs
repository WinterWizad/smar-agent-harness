/**
 * Fetch and stage the Linux runtime that the engine APK bundles.
 *
 * Downloads at build time (pinned by SHA-256), then stages into the app:
 *   - Termux PRoot (aarch64) + loader + libtalloc + libandroid-shmem, patched
 *     to load its libraries from the APK native library directory;
 *   - Debian bookworm-slim arm64 rootfs (gzip tar) as an APK asset.
 *
 * Staged files are gitignored build inputs; the built APK needs no network.
 * Run before Gradle: `node scripts/fetch-runtime.mjs` (or let Gradle run it).
 */
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const APP_MAIN = join(ROOT, 'app', 'src', 'main');
const JNI_DIR = join(APP_MAIN, 'jniLibs', 'arm64-v8a');
const ASSET_DIR = join(APP_MAIN, 'assets', 'rootfs');
const WORK = join(ROOT, 'build', 'runtime-fetch');

const TERMUX = 'https://packages.termux.dev/apt/termux-main';
const PACKAGES = {
  proot: {
    url: `${TERMUX}/pool/main/p/proot/proot_5.1.107.105_aarch64.deb`,
    sha256: 'da329490a50b9708d3be17357013cb3cd1c20b84c1849b51d437cb19ea2b1439',
  },
  libtalloc: {
    url: `${TERMUX}/pool/main/libt/libtalloc/libtalloc_2.6.0_aarch64.deb`,
    sha256: '9e1a28ccd53d96cf3f45ee51275f006f642cada4ee551dc38a1a96d4978d753d',
  },
  'libandroid-shmem': {
    url: `${TERMUX}/pool/main/liba/libandroid-shmem/libandroid-shmem_0.7_aarch64.deb`,
    sha256: '0da3a24d558b93c92bcf8d611e0826a99ff96e396b148e6cdf33b47c47c57ff6',
  },
};

// Debian bookworm-slim, linux/arm64 layer (gzip tar). Immutable content digest.
const ROOTFS = {
  version: '1.0',
  schema: 1,
  digest: 'sha256:e8aec582d9747d2837a39db4c7b4a443b1e28562159b1ad600f6237f25b83900',
  size: 28154115,
  // Not `.gz`: aapt2 strips that extension and re-packs the tar, which would
  // change both the asset name and the bytes the engine expects.
  asset: join(ASSET_DIR, 'rootfs-1.0.bin'),
};

const sha256 = (path) => createHash('sha256').update(readFileSync(path)).digest('hex');

async function download(url, destination) {
  const response = await fetch(url, { redirect: 'follow' });
  if (!response.ok) throw new Error(`GET ${url} -> ${response.status}`);
  writeFileSync(destination, Buffer.from(await response.arrayBuffer()));
}

async function fetchDeb(name, spec) {
  const deb = join(WORK, `${name}.deb`);
  if (existsSync(deb) && sha256(deb) === spec.sha256) return deb;
  console.log(`fetch ${name}...`);
  await download(spec.url, deb);
  const got = sha256(deb);
  if (got !== spec.sha256) throw new Error(`${name}: sha256 ${got} != ${spec.sha256}`);
  return deb;
}

function tarBinary() {
  if (process.platform === 'win32') {
    const system = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe');
    if (existsSync(system)) return system;
  }
  return 'tar';
}

/** Read one member from an ar archive (.deb). */
function arMember(deb, wanted) {
  const data = readFileSync(deb);
  if (data.subarray(0, 8).toString('latin1') !== '!<arch>\n') throw new Error(`${deb} is not an ar archive`);
  let offset = 8;
  while (offset + 60 <= data.length) {
    const header = data.subarray(offset, offset + 60).toString('latin1');
    const name = header.slice(0, 16).trim().replace(/\/$/, '');
    const size = Number.parseInt(header.slice(48, 58).trim(), 10);
    offset += 60;
    if (name === wanted || name.startsWith(`${wanted}.`) || name.startsWith(`${wanted}/`)) {
      return data.subarray(offset, offset + size);
    }
    offset += size + (size % 2);
  }
  throw new Error(`${deb}: member ${wanted} not found`);
}

/** Extract selected members of a .deb into a directory (data.tar.xz via system tar). */
function unpackDeb(deb, dir, members) {
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  const dataTar = join(WORK, 'data.tar.xz');
  writeFileSync(dataTar, arMember(deb, 'data.tar'));
  const result = spawnSync(tarBinary(), ['-xf', dataTar, '-C', dir, ...members], { stdio: 'inherit' });
  rmSync(dataTar, { force: true });
  if (result.status !== 0) throw new Error(`tar failed extracting ${deb}`);
}

const TERMUX_PREFIX = join('data', 'data', 'com.termux', 'files', 'usr');

function extractFile(debFile, name, members, relative) {
  const extracted = join(WORK, name, 'x');
  if (!existsSync(extracted)) unpackDeb(debFile, extracted, members);
  return join(extracted, relative);
}

/** Patch DT_NEEDED/RUNPATH strings in place so proot loads the APK-bundled libs. */
function patchProot(buffer) {
  const replaceOnce = (from, to) => {
    if (to.length > from.length) throw new Error('replacement must not be longer');
    const needle = Buffer.from(`${from}\0`, 'latin1');
    const index = buffer.indexOf(needle);
    if (index < 0 || buffer.indexOf(needle, index + 1) >= 0) {
      throw new Error(`proot patch: expected one "${from}"`);
    }
    Buffer.from(`${to}\0`, 'latin1').copy(buffer, index);
  };
  replaceOnce('libtalloc.so.2', 'libtalloc.so');
  replaceOnce('/data/data/com.termux/files/usr/lib', '$ORIGIN');
  return buffer;
}

function stageProot() {
  const prootOut = join(JNI_DIR, 'libproot.so');
  const loaderOut = join(JNI_DIR, 'libproot-loader.so');
  const tallocOut = join(JNI_DIR, 'libtalloc.so');
  const shmemOut = join(JNI_DIR, 'libandroid-shmem.so');
  const outputs = [prootOut, loaderOut, tallocOut, shmemOut];
  if (outputs.every((path) => existsSync(path) && statSync(path).size > 0)) return;
  mkdirSync(JNI_DIR, { recursive: true });
  const prootBin = join(TERMUX_PREFIX, 'bin', 'proot').replaceAll('\\', '/');
  const loaderBin = join(TERMUX_PREFIX, 'libexec', 'proot', 'loader').replaceAll('\\', '/');
  const tallocLib = join(TERMUX_PREFIX, 'lib', 'libtalloc.so.2.6.0').replaceAll('\\', '/');
  const shmemLib = join(TERMUX_PREFIX, 'lib', 'libandroid-shmem.so').replaceAll('\\', '/');
  const prootFile = extractFile(join(WORK, 'proot.deb'), 'proot', [`./${prootBin}`, `./${loaderBin}`], '.');
  const tallocFile = extractFile(join(WORK, 'libtalloc.deb'), 'libtalloc', [`./${tallocLib}`], '.');
  const shmemFile = extractFile(join(WORK, 'libandroid-shmem.deb'), 'libandroid-shmem', [`./${shmemLib}`], '.');
  const proot = patchProot(readFileSync(join(prootFile, prootBin)));
  writeFileSync(prootOut, proot);
  writeFileSync(loaderOut, readFileSync(join(prootFile, loaderBin)));
  writeFileSync(tallocOut, readFileSync(join(tallocFile, tallocLib)));
  writeFileSync(shmemOut, readFileSync(join(shmemFile, shmemLib)));
  console.log(`staged proot runtime into ${JNI_DIR}`);
}

async function stageRootfs() {
  if (existsSync(ROOTFS.asset) && sha256(ROOTFS.asset) === ROOTFS.digest.slice('sha256:'.length)) return;
  mkdirSync(ASSET_DIR, { recursive: true });
  console.log('fetch rootfs (debian bookworm-slim arm64)...');
  const tokenResponse = await fetch(
    'https://auth.docker.io/token?service=registry.docker.io&scope=repository:library/debian:pull',
  );
  const token = (await tokenResponse.json()).token;
  const headers = {
    Authorization: `Bearer ${token}`,
    Accept:
      'application/vnd.oci.image.index.v1+json, application/vnd.docker.distribution.manifest.list.v2+json, ' +
      'application/vnd.oci.image.manifest.v1+json, application/vnd.docker.distribution.manifest.v2+json',
  };
  const index = await (
    await fetch('https://registry-1.docker.io/v2/library/debian/manifests/bookworm-slim', { headers })
  ).json();
  const platform = index.manifests?.find((entry) => entry.platform?.architecture === 'arm64' && entry.platform?.os === 'linux');
  if (!platform) throw new Error('rootfs: no arm64 manifest for debian:bookworm-slim');
  const manifest = await (
    await fetch(`https://registry-1.docker.io/v2/library/debian/manifests/${platform.digest}`, { headers })
  ).json();
  const layer = manifest.layers?.find((entry) => entry.digest === ROOTFS.digest);
  if (!layer) throw new Error(`rootfs: layer ${ROOTFS.digest} is not in the bookworm-slim arm64 manifest`);
  if (layer.size !== ROOTFS.size) throw new Error(`rootfs: layer size ${layer.size} != ${ROOTFS.size}`);
  const blob = await fetch(`https://registry-1.docker.io/v2/library/debian/blobs/${ROOTFS.digest}`, {
    headers: { Authorization: `Bearer ${token}` },
    redirect: 'follow',
  });
  if (!blob.ok) throw new Error(`rootfs: blob download failed (${blob.status})`);
  const part = `${ROOTFS.asset}.part`;
  writeFileSync(part, Buffer.from(await blob.arrayBuffer()));
  const got = sha256(part);
  if (got !== ROOTFS.digest.slice('sha256:'.length)) throw new Error(`rootfs: sha256 ${got} != ${ROOTFS.digest}`);
  writeFileSync(ROOTFS.asset, readFileSync(part));
  rmSync(part, { force: true });
  console.log(`staged rootfs asset (${ROOTFS.size} bytes, version ${ROOTFS.version})`);
}

mkdirSync(WORK, { recursive: true });
for (const [name, spec] of Object.entries(PACKAGES)) await fetchDeb(name, spec);
stageProot();
await stageRootfs();
console.log('runtime ready');
