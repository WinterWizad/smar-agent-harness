// Headless stub for expo-notifications: no native runtime in node tests, so
// permission reads as 'unavailable' and scheduling reports ok:false honestly.
export const AndroidImportance = { HIGH: 4, DEFAULT: 3 };
export const SchedulableTriggerInputTypes = { TIME_INTERVAL: 'timeInterval', DATE: 'date' };
export function setNotificationHandler() {}
export async function setNotificationChannelAsync() {}
export async function getPermissionsAsync() {
  return { status: 'unavailable', canAskAgain: false, granted: false };
}
export async function requestPermissionsAsync() {
  return { status: 'unavailable', canAskAgain: false, granted: false };
}
export async function scheduleNotificationAsync() {
  throw new Error('expo-notifications stub: no native runtime in headless tests');
}
export async function cancelScheduledNotificationAsync() {}
