import { Platform } from 'react-native';
import * as Notifications from 'expo-notifications';

/**
 * Local notifications for the agent tools (`send_notification`,
 * `schedule_reminder`). Nothing here is remote push: everything is scheduled
 * on the device itself, so it works with no server and no Expo account.
 *
 * Permission is asked lazily (first time an agent actually notifies) and once
 * per app run - asking on boot would be hostile. Every function throws a
 * readable error instead of failing silently, so the agent can tell the user
 * the truth instead of claiming a reminder was set.
 */

const CHANNEL_ID = 'smar';

/** Android 8+ requires a channel before anything can be shown. */
function ensureChannel(): void {
  if (Platform.OS !== 'android') return;
  void Notifications.setNotificationChannelAsync(CHANNEL_ID, {
    name: 'SMAR reminders',
    importance: Notifications.AndroidImportance.DEFAULT,
  }).catch(() => {
    // Channel creation failing must not crash a turn; permission below decides.
  });
}

let granted: boolean | null = null;

async function ensurePermission(): Promise<boolean> {
  if (granted !== null) return granted;
  try {
    const current = await Notifications.getPermissionsAsync();
    let allowed = current.granted;
    if (!allowed) {
      const asked = await Notifications.requestPermissionsAsync();
      allowed = asked.granted;
    }
    granted = allowed;
    if (allowed) ensureChannel();
    return allowed;
  } catch {
    return false;
  }
}

const deniedMessage =
  'Notifications are blocked on this phone (system settings > SMAR > Notifications). Nothing was scheduled.';

/** Shows a notification immediately. */
export async function sendNotification(title: string, body: string): Promise<void> {
  if (!(await ensurePermission())) throw new Error(deniedMessage);
  await Notifications.scheduleNotificationAsync({
    content: { title, body },
    trigger: null,
  });
}

/** Schedules a reminder; `repeat` re-fires it daily/weekly at the same clock time.
 *  Returns the OS-side reminder id. */
export async function scheduleReminder(
  title: string,
  body: string,
  when: Date,
  repeat: 'once' | 'daily' | 'weekly' = 'once',
): Promise<string> {
  if (Number.isNaN(when.getTime())) throw new Error('That is not a valid date.');
  // Only a one-off must be in the future; a daily/weekly reminder only takes
  // its clock time from `when`, so "every day at 8" is fine even if 8 already passed.
  if (repeat === 'once' && when.getTime() <= Date.now() + 5_000) throw new Error('That time is in the past.');
  if (!(await ensurePermission())) throw new Error(deniedMessage);
  const channel = Platform.OS === 'android' ? { channelId: CHANNEL_ID } : {};
  const trigger: Notifications.NotificationTriggerInput =
    repeat === 'once'
      ? { type: Notifications.SchedulableTriggerInputTypes.DATE, date: when, ...channel }
      : repeat === 'daily'
        ? {
            type: Notifications.SchedulableTriggerInputTypes.DAILY,
            hour: when.getHours(),
            minute: when.getMinutes(),
            ...channel,
          }
        : {
            type: Notifications.SchedulableTriggerInputTypes.WEEKLY,
            // Expo counts weekdays 1-7 starting at Sunday; Date uses 0-6 from Sunday.
            weekday: when.getDay() + 1,
            hour: when.getHours(),
            minute: when.getMinutes(),
            ...channel,
          };
  return Notifications.scheduleNotificationAsync({
    content: { title, body },
    trigger,
  });
}

/** Cancels a reminder created by scheduleReminder. */
export async function cancelReminder(id: string): Promise<void> {
  await Notifications.cancelScheduledNotificationAsync(id);
}
