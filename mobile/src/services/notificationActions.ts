export const NOTIFICATION_CATEGORY_REMINDER = 'smar-reminder';
export const NOTIFICATION_CATEGORY_ALERT = 'smar-alert';

export type NotificationActionId = 'snooze-15m' | 'mark-done' | 'dismiss' | 'open-chat';

export interface NotificationMeta {
  kind?: 'reminder' | 'alert';
  agentId?: string;
  reminderId?: string;
}

export interface ParsedNotificationAction {
  action: NotificationActionId;
  kind: 'reminder' | 'alert';
  agentId?: string;
  reminderId?: string;
  title: string;
  body: string;
  muted: boolean;
  notificationId?: string;
}

/** Pure parser for an expo-notifications response payload. */
export function parseNotificationResponse(raw: {
  actionIdentifier?: string;
  notification?: {
    request?: {
      identifier?: string;
      content?: {
        title?: string | null;
        body?: string | null;
        data?: Record<string, unknown>;
      };
    };
  };
}): ParsedNotificationAction {
  const actionId = raw.actionIdentifier;
  const action: NotificationActionId =
    actionId === 'snooze-15m' || actionId === 'mark-done' || actionId === 'dismiss' || actionId === 'open-chat'
      ? actionId
      : 'open-chat';
  const req = raw.notification?.request;
  const content = req?.content;
  const data = (content?.data ?? {}) as Record<string, unknown>;
  const kind: 'reminder' | 'alert' = data.kind === 'reminder' ? 'reminder' : 'alert';
  return {
    action,
    kind,
    agentId: typeof data.agentId === 'string' && data.agentId ? data.agentId : undefined,
    reminderId: typeof data.reminderId === 'string' && data.reminderId ? data.reminderId : undefined,
    title: typeof data.title === 'string' ? data.title : content?.title ?? 'SMAR',
    body: typeof data.body === 'string' ? data.body : content?.body ?? '',
    muted: data.muted === true,
    notificationId: req?.identifier,
  };
}
