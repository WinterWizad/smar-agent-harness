import { Directory, File, Paths } from 'expo-file-system';

/**
 * Chat photos live on DISK, not in app state.
 *
 * They used to be stored as base64 data URIs inside messages, and the whole
 * state is re-saved to AsyncStorage on every change (streaming included), so
 * a couple of photos could push the ~6 MB snapshot budget over its limit and
 * make the newest messages unsavable. A message now keeps only the file URI;
 * the base64 is re-read at send time for vision models.
 *
 * Old snapshots still carry `dataUri` on old messages - readers fall back to
 * it, so nothing breaks; only new photos take the disk path.
 */

function photosDir(): Directory {
  const dir = new Directory(Paths.document, 'chat-photos');
  if (!dir.exists) dir.create({ intermediates: true });
  return dir;
}

/** Writes a base64 JPEG and returns its file URI. */
export function saveChatPhoto(base64: string): string {
  const file = new File(photosDir(), `photo-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.jpg`);
  file.writeSync(base64, { encoding: 'base64' });
  return file.uri;
}

/** Base64 JPEG for a stored photo, as a data URI ready for a vision model. */
export function chatPhotoDataUri(uri: string, mime = 'image/jpeg'): string | null {
  try {
    const file = new File(uri);
    if (!file.exists) return null;
    return `data:${mime};base64,${file.base64Sync()}`;
  } catch {
    return null;
  }
}

/** Deletes stored photo files (agent deleted, reset, ...). Missing files are fine. */
export function deleteChatPhotos(uris: string[]): void {
  uris.forEach((uri) => {
    try {
      const file = new File(uri);
      if (file.exists) file.delete();
    } catch {
      // A stranded photo is harmless; never block the metadata removal.
    }
  });
}

/** Every photo file URI referenced by a list of messages' attachments. */
export function photoUrisIn(messages: { attachments?: { uri?: string }[] }[]): string[] {
  const uris: string[] = [];
  messages.forEach((message) => {
    message.attachments?.forEach((attachment) => {
      if (attachment.uri) uris.push(attachment.uri);
    });
  });
  return uris;
}

/** Removes every stored chat photo (full reset). */
export function clearChatPhotos(): void {
  try {
    photosDir().list().forEach((entry) => {
      try {
        entry.delete();
      } catch {
        // Ignore one locked file; the rest still go.
      }
    });
  } catch {
    // Photos folder unavailable: nothing to clear.
  }
}
