import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';

export interface ScheduleReminderInput {
  title: string;
  body: string;
  /** Epoch ms fire time. */
  at: number;
}

export interface ScheduleReminderResult {
  ok: boolean;
  notificationId?: string;
  error?: string;
}

const TITLES_OK = /granted|denied|undetermined/i;

function isPlainWeb(): boolean {
  return Platform.OS === 'web';
}

/**
 * Configure foreground presentation once. Safe to call repeatedly; failures
 * are swallowed so chat/tools never break because notifications are unavailable
 * (node tests, web, Expo Go push limits).
 */
export async function configureNotifications(): Promise<void> {
  try {
    Notifications.setNotificationHandler({
      handleNotification: async () => ({
        shouldShowAlert: true,
        shouldShowBanner: true,
        shouldShowList: true,
        shouldPlaySound: true,
        shouldSetBadge: false,
      }),
    });
  } catch {
    // Headless/node or unsupported environment: scheduling will report honestly.
  }

  if (Platform.OS === 'android') {
    try {
      await Notifications.setNotificationChannelAsync('smar-reminders', {
        name: 'SMAR reminders',
        importance: Notifications.AndroidImportance.HIGH,
        vibrationPattern: [0, 250, 250, 250],
      });
    } catch {
      // Channel setup is best-effort; scheduling below surfaces real errors.
    }
  }
}

export async function notificationPermissionStatus(): Promise<string> {
  try {
    const permissions = await Notifications.getPermissionsAsync();
    return permissions.status;
  } catch {
    return 'unavailable';
  }
}

export async function ensureNotificationPermission(): Promise<boolean> {
  try {
    const current = await Notifications.getPermissionsAsync();
    if (current.status === 'granted') return true;
    if (!TITLES_OK.test(current.status)) return false;
    if (current.canAskAgain === false) return false;
    const requested = await Notifications.requestPermissionsAsync({
      ios: { allowAlert: true, allowBadge: true, allowSound: true },
    });
    return requested.status === 'granted';
  } catch {
    return false;
  }
}

/**
 * Schedule one local notification. Returns an honest result: on web/node,
 * in Expo Go (push-to-self limits), or without permission this returns
 * ok:false with a reason instead of pretending the reminder was set.
 */
export async function scheduleLocalReminder(input: ScheduleReminderInput): Promise<ScheduleReminderResult> {
  const at = Math.round(input.at);
  if (!Number.isFinite(at) || at <= Date.now()) {
    return { ok: false, error: 'Reminder time must be in the future.' };
  }
  if (isPlainWeb()) {
    return { ok: false, error: 'Local notifications are not available in the web build. Open SMAR on the phone (dev build) to set reminders.' };
  }

  const granted = await ensureNotificationPermission();
  if (!granted) {
    const status = await notificationPermissionStatus();
    return {
      ok: false,
      error:
        status === 'denied'
          ? 'Notification permission is denied. Enable notifications for SMAR in system Settings, then ask again.'
          : 'Notification permission was not granted, so no reminder was scheduled.',
    };
  }

  try {
    const seconds = Math.max(1, Math.ceil((at - Date.now()) / 1000));
    const notificationId = await Notifications.scheduleNotificationAsync({
      content: {
        title: input.title.slice(0, 120) || 'SMAR reminder',
        body: input.body.slice(0, 500),
        sound: true,
      },
      trigger:
        Platform.OS === 'android'
          ? {
              type: Notifications.SchedulableTriggerInputTypes.TIME_INTERVAL,
              seconds,
              channelId: 'smar-reminders',
            }
          : {
              type: Notifications.SchedulableTriggerInputTypes.TIME_INTERVAL,
              seconds,
            },
    });
    return { ok: true, notificationId };
  } catch (error) {
    return { ok: false, error: (error as Error)?.message ?? 'Could not schedule the notification.' };
  }
}

export async function cancelLocalReminder(notificationId: string): Promise<boolean> {
  try {
    await Notifications.cancelScheduledNotificationAsync(notificationId);
    return true;
  } catch {
    return false;
  }
}
