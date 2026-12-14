// Minimal expo-notifications stub for headless pure-logic tests.
export const SchedulableTriggerInputTypes = {
  DATE: 'date',
  CALENDAR: 'calendar',
  DAILY: 'daily',
  WEEKLY: 'weekly',
};

export const AndroidImportance = { DEFAULT: 3 };

export async function getPermissionsAsync() {
  return { granted: true };
}
export async function requestPermissionsAsync() {
  return { granted: true };
}
export async function setNotificationChannelAsync() {}
export async function scheduleNotificationAsync() {
  return 'stub-notification-id';
}
export async function cancelScheduledNotificationAsync() {}
