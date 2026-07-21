export interface EmailMessage {
  to: string;
  subject: string;
  body: string;
}

export interface EmailNotifier {
  send(message: EmailMessage): Promise<void>;
}

/**
 * Default notifier: no real send provider has been chosen yet, so discrepancy reports are
 * written to the structured run log instead of silently dropped or faked as "sent". Swap
 * this out (SendGrid/SMTP/SES all fit the same one-method interface) once a provider is
 * picked -- nothing in Job 3 needs to change.
 */
export class LoggingEmailNotifier implements EmailNotifier {
  constructor(private readonly logger: { warn: (msg: string, fields?: Record<string, unknown>) => void }) {}

  async send(message: EmailMessage): Promise<void> {
    this.logger.warn("email_not_sent_logging_only", {
      reason: "No email provider configured yet (EMAIL_SENDING_ENABLED=false)",
      to: message.to,
      subject: message.subject,
      body: message.body,
    });
  }
}
