// Headless stub for expo-image-manipulator: returns a fake downscaled result
// so view_workspace_image wiring can be smoke-tested without a native runtime.
export const SaveFormat = { JPEG: 'jpeg', PNG: 'png', WEBP: 'webp' };
export async function manipulateAsync(uri) {
  return { uri: uri + '.small.jpg', width: 1024, height: 768, base64: 'Zm9v' };
}
