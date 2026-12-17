// Headless stub for expo-clipboard: an in-memory clipboard so the runner's
// clipboard tools can round-trip under tsx/node.
let value = '';
export async function setStringAsync(text) {
  value = String(text);
  return true;
}
export function setString(text) {
  value = String(text);
}
export async function getStringAsync() {
  return value;
}
export function getString() {
  return value;
}
