import { Platform } from 'react-native';
import * as Notifications from 'expo-notifications';
import type { ScheduledReminder } from '../types';
import {
  NOTIFICATION_CATEGORY_ALERT,
  NOTIFICATION_CATEGORY_REMINDER,
  parseNotificationResponse,
  type NotificationActionId,
  type NotificationMeta,
  type ParsedNotificationAction,
} from './notificationActions';

export {
  NOTIFICATION_CATEGORY_ALERT,
  NOTIFICATION_CATEGORY_REMINDER,
  parseNotificationResponse,
  type NotificationActionId,
  type NotificationMeta,
  type ParsedNotificationAction,
};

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
const SILENT_CHANNEL_ID = 'smar-silent';

// Show local notifications and reminders even when SMAR is in the foreground;
// without a handler, expo-notifications suppresses foreground alerts.
if (typeof Notifications.setNotificationHandler === 'function') {
  Notifications.setNotificationHandler({
    handleNotification: async (notification) => {
      const content = notification.request.content as { channelId?: string; sound?: unknown } | undefined;
      const trigger = notification.request.trigger as { channelId?: string } | null | undefined;
      const muted =
        content?.sound === false ||
        content?.channelId === SILENT_CHANNEL_ID ||
        trigger?.channelId === SILENT_CHANNEL_ID;
      return {
        shouldShowBanner: true,
        shouldShowList: true,
        shouldPlaySound: !muted,
        shouldSetBadge: false,
      };
    },
  });
}

/** Android 8+ requires a channel before anything can be shown. The silent
 *  channel has no sound and no vibration, so Mute all sounds also covers
 *  reminder notifications. */
async function ensureChannel(muted: boolean): Promise<void> {
  if (Platform.OS !== 'android') return;
  try {
    if (muted) {
      await Notifications.setNotificationChannelAsync(SILENT_CHANNEL_ID, {
        name: 'SMAR silent reminders',
        importance: Notifications.AndroidImportance.HIGH,
        sound: null,
        enableVibrate: false,
      });
    } else {
      await Notifications.setNotificationChannelAsync(CHANNEL_ID, {
        name: 'SMAR reminders',
        importance: Notifications.AndroidImportance.HIGH,
      });
    }
  } catch {
    // Channel creation failing must not crash a turn; permission below decides.
  }
}

let askedPermission = false;

async function ensurePermission(): Promise<boolean> {
  try {
    const current = await Notifications.getPermissionsAsync();
    if (current.granted) return true;
    if (askedPermission || current.canAskAgain === false) return false;
    askedPermission = true;
    const asked = await Notifications.requestPermissionsAsync();
    return asked.granted;
  } catch {
    return false;
  }
}

let categoriesRegistered = false;

/** Register interactive action buttons on Android/iOS notifications. */
export async function registerNotificationCategories(): Promise<void> {
  if (categoriesRegistered) return;
  if (typeof Notifications.setNotificationCategoryAsync !== 'function') return;
  try {
    await Notifications.setNotificationCategoryAsync(NOTIFICATION_CATEGORY_REMINDER, [
      {
        identifier: 'snooze-15m',
        buttonTitle: 'Snooze 15m',
        options: { opensAppToForeground: false },
      },
      {
        identifier: 'mark-done',
        buttonTitle: 'Mark done',
        options: { opensAppToForeground: false },
      },
      {
        identifier: 'open-chat',
        buttonTitle: 'Open chat',
        options: { opensAppToForeground: true },
      },
    ]);
    await Notifications.setNotificationCategoryAsync(NOTIFICATION_CATEGORY_ALERT, [
      {
        identifier: 'open-chat',
        buttonTitle: 'Open chat',
        options: { opensAppToForeground: true },
      },
      {
        identifier: 'dismiss',
        buttonTitle: 'Dismiss',
        options: { opensAppToForeground: false },
      },
    ]);
    categoriesRegistered = true;
  } catch {
    // Non-fatal on unsupported platforms.
  }
}

function contentFor(
  title: string,
  body: string,
  muted: boolean,
  meta?: NotificationMeta,
): Notifications.NotificationContentInput {
  const kind = meta?.kind ?? 'alert';
  return {
    title,
    body,
    sound: muted ? false : 'default',
    categoryIdentifier: kind === 'reminder' ? NOTIFICATION_CATEGORY_REMINDER : NOTIFICATION_CATEGORY_ALERT,
    data: {
      kind,
      ...(meta?.agentId ? { agentId: meta.agentId } : {}),
      ...(meta?.reminderId ? { reminderId: meta.reminderId } : {}),
      title,
      body,
      muted,
    },
    ...(Platform.OS === 'android' ? { channelId: muted ? SILENT_CHANNEL_ID : CHANNEL_ID } : {}),
  };
}

const deniedMessage =
  'Notifications are blocked on this phone (system settings > SMAR > Notifications). Nothing was scheduled.';

/** Shows a notification immediately. */
export async function sendNotification(
  title: string,
  body: string,
  muted = false,
  meta?: NotificationMeta,
): Promise<void> {
  if (!(await ensurePermission())) throw new Error(deniedMessage);
  await ensureChannel(muted);
  await registerNotificationCategories();
  await Notifications.scheduleNotificationAsync({
    content: contentFor(title, body, muted, { ...meta, kind: meta?.kind ?? 'alert' }),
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
  muted = false,
  meta?: NotificationMeta,
): Promise<string> {
  if (Number.isNaN(when.getTime())) throw new Error('That is not a valid date.');
  // Only a one-off must be in the future; a daily/weekly reminder only takes
  // its clock time from `when`, so "every day at 8" is fine even if 8 already passed.
  if (repeat === 'once' && when.getTime() <= Date.now() + 5_000) throw new Error('That time is in the past.');
  if (!(await ensurePermission())) throw new Error(deniedMessage);
  await ensureChannel(muted);
  await registerNotificationCategories();
  const channel = Platform.OS === 'android' ? { channelId: muted ? SILENT_CHANNEL_ID : CHANNEL_ID } : {};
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
    content: contentFor(title, body, muted, { ...meta, kind: 'reminder' }),
    trigger,
  });
}

/** Execute a user-tapped notification action (snooze, mark-done, dismiss, or open chat). */
export async function executeNotificationAction(
  parsed: ParsedNotificationAction,
  handlers: {
    onOpenChat?: (agentId: string | undefined, kind: 'reminder' | 'alert') => void;
    onCompleteReminder?: (reminderId: string | undefined, title: string) => void;
    onNotice?: (message: string) => void;
  },
): Promise<void> {
  const dismissCurrent = async () => {
    if (parsed.notificationId && typeof Notifications.dismissNotificationAsync === 'function') {
      await Notifications.dismissNotificationAsync(parsed.notificationId).catch(() => undefined);
    }
  };
  if (parsed.action === 'snooze-15m') {
    await scheduleReminder(
      parsed.title,
      parsed.body,
      new Date(Date.now() + 15 * 60_000),
      'once',
      parsed.muted,
      { kind: 'reminder', agentId: parsed.agentId, reminderId: parsed.reminderId },
    ).catch(() => undefined);
    await dismissCurrent();
    handlers.onNotice?.(`Snoozed "${parsed.title}" for 15 minutes`);
    return;
  }
  if (parsed.action === 'mark-done') {
    if (parsed.reminderId) {
      await cancelReminder(parsed.reminderId).catch(() => undefined);
    }
    handlers.onCompleteReminder?.(parsed.reminderId, parsed.title);
    await dismissCurrent();
    handlers.onNotice?.(`Marked "${parsed.title}" done`);
    return;
  }
  if (parsed.action === 'dismiss') {
    await dismissCurrent();
    return;
  }
  handlers.onOpenChat?.(parsed.agentId, parsed.kind);
}

/** Cancels every OS reminder and schedules the stored list again (used after
 *  import and when Mute all sounds changes, so channel choice stays true). */
export async function rescheduleReminders(
  reminders: ScheduledReminder[],
  muted = false,
): Promise<{ restored: ScheduledReminder[]; skipped: number }> {
  await cancelAllReminders();
  const restored: ScheduledReminder[] = [];
  let skipped = 0;
  for (const reminder of reminders) {
    try {
      const id = await scheduleReminder(
        reminder.title,
        reminder.body,
        new Date(reminder.when),
        reminder.repeat,
        muted,
        { kind: 'reminder', agentId: reminder.agentId, reminderId: reminder.id },
      );
      restored.push({ ...reminder, id });
    } catch {
      skipped += 1;
    }
  }
  return { restored, skipped };
}

/** Cancels a reminder created by scheduleReminder. */
export async function cancelReminder(id: string): Promise<void> {
  await Notifications.cancelScheduledNotificationAsync(id);
}

/** Cancels every OS-scheduled reminder (used by a full app reset). */
export async function cancelAllReminders(): Promise<void> {
  try {
    await Notifications.cancelAllScheduledNotificationsAsync();
  } catch {
    // No notification support or nothing scheduled: nothing to cancel.
  }
}
