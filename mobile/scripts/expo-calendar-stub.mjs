// Headless stub for expo-calendar: a tiny in-memory calendar so the runner's
// read_calendar tool can be tested under tsx/node. Set SMAR_CALENDAR_DENIED=1
// to simulate a denied permission.
const HOUR = 3600 * 1000;
const now = Date.now();
const events = [
  { id: 'e1', title: 'Dentist', startDate: new Date(now + 26 * HOUR).toISOString(), endDate: new Date(now + 27 * HOUR).toISOString(), allDay: false, calendarId: 'c1' },
  { id: 'e2', title: 'Standup', startDate: new Date(now + 1 * HOUR).toISOString(), endDate: new Date(now + 2 * HOUR).toISOString(), allDay: false, calendarId: 'c1' },
  { id: 'e3', title: 'Old event', startDate: new Date(now - 26 * HOUR).toISOString(), endDate: new Date(now - 25 * HOUR).toISOString(), allDay: false, calendarId: 'c1' },
];

export const EntityTypes = { EVENT: 'event', REMINDER: 'reminder' };

export async function getCalendarPermissionsAsync() {
  const granted = process.env.SMAR_CALENDAR_DENIED !== '1';
  return { granted, status: granted ? 'granted' : 'denied', canAskAgain: true };
}

export async function requestCalendarPermissionsAsync() {
  return getCalendarPermissionsAsync();
}

export async function getCalendarsAsync() {
  return [{ id: 'c1', title: 'Personal', allowsModifications: false, source: { name: 'Stub' } }];
}

export async function getEventsAsync(calendarIds, start, end) {
  const from = new Date(start).getTime();
  const to = new Date(end).getTime();
  const ids = new Set(calendarIds ?? []);
  return events.filter((event) => {
    const at = new Date(event.startDate).getTime();
    return at >= from && at <= to && (!ids.size || ids.has(event.calendarId));
  });
}

export async function createEventAsync() {
  throw new Error('The stub calendar is read-only.');
}
