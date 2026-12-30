export const NOTIFICATION_STATUS = {
  Info: 'info',
  Success: 'success',
  Warning: 'warning',
  Error: 'error',
} as const;

export type NotificationSeverity = (typeof NOTIFICATION_STATUS)[keyof typeof NOTIFICATION_STATUS];

export interface NotificationToastRequest {
  message: string;
  title?: string;
  severity?: NotificationSeverity;
  timeout?: number;
  showCloseBtn?: boolean;
}

export interface NormalizedToastRequest extends Omit<NotificationToastRequest, 'severity'> {
  status?: NotificationSeverity;
}

export interface NotificationAlertRequest {
  message: string;
  title?: string;
  severity?: NotificationSeverity;
  confirmText?: string;
  cancelText?: string;
  onConfirm?: () => void;
}

export interface NormalizedAlertRequest extends Omit<NotificationAlertRequest, 'severity'> {
  status: NotificationSeverity;
}

type Handler<T> = (payload: T) => void;

/** Buffer messages while the notification UI is unmounted. Each channel has one active handler. */
class NotificationQueue<T> {
  private handler?: Handler<T>;
  private readonly pending: T[] = [];

  /** Deliver immediately when mounted or keep the message for the next registration. */
  send(payload: T): void {
    if (this.handler) this.handler(payload);
    else this.pending.push(payload);
  }

  /** Replay in order and let a replaced handler unmount without removing its successor. */
  register(handler: Handler<T>): () => void {
    this.handler = handler;
    for (const payload of this.pending.splice(0)) handler(payload);

    return () => {
      if (this.handler === handler) this.handler = undefined;
    };
  }
}

/** Create one service per entry point so the app and embedded wallet own independent queues. */
export default class NotificationService {
  private readonly toasts = new NotificationQueue<NormalizedToastRequest>();
  private readonly alerts = new NotificationQueue<NormalizedAlertRequest>();

  /** A toast with no severity stays neutral. */
  notify({ message, title, severity, timeout, showCloseBtn }: NotificationToastRequest): void {
    this.toasts.send({ message, title, status: severity || undefined, timeout, showCloseBtn });
  }

  /** An alert defaults to an error and can carry a confirmation callback. */
  alert({ message, title, severity, confirmText, cancelText, onConfirm }: NotificationAlertRequest): void {
    this.alerts.send({
      message,
      title,
      status: severity || NOTIFICATION_STATUS.Error,
      confirmText,
      cancelText,
      onConfirm,
    });
  }

  /** Attach the toast renderer and return its cleanup callback. */
  registerToastHandler(handler: Handler<NormalizedToastRequest>): () => void {
    return this.toasts.register(handler);
  }

  /** Attach the alert renderer and return its cleanup callback. */
  registerAlertHandler(handler: Handler<NormalizedAlertRequest>): () => void {
    return this.alerts.register(handler);
  }
}
