import type { NotificationMessage, Notifier, SendResult } from './types.js';

export class LogNotifier implements Notifier {
  readonly channel = 'log';
  private readonly queue: NotificationMessage[] = [];

  async send(msg: NotificationMessage): Promise<SendResult> {
    this.queue.push(msg);
    return { ok: true };
  }

  sent(): NotificationMessage[] {
    return [...this.queue];
  }

  clear(): void {
    this.queue.length = 0;
  }
}
