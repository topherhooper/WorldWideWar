import { Resend } from 'resend';

export interface Mail {
  to: string;
  subject: string;
  text: string;
  /** An HTML version beside the text one, for mail that is worth laying out. */
  html?: string;
  /** Files sent with the mail: today, the calendar file on an invite confirmation. */
  attachments?: { filename: string; content: string; contentType: string }[];
  /** Extra SMTP headers, e.g. the RFC 8058 one-click unsubscribe pair. */
  headers?: Record<string, string>;
}

export interface Mailer {
  send(mail: Mail): Promise<void>;
}

export class LogMailer implements Mailer {
  sent: Mail[] = [];

  async send(mail: Mail): Promise<void> {
    this.sent.push(mail);
    console.log(`[mail] to=${mail.to} subject=${mail.subject}`);
  }
}

/** Email failure must never fail the request that triggered it. */
export function resendMailer(apiKey: string, from: string): Mailer {
  const resend = new Resend(apiKey);
  return {
    async send(mail: Mail): Promise<void> {
      try {
        const { error } = await resend.emails.send({
          from,
          to: mail.to,
          subject: mail.subject,
          text: mail.text,
          ...(mail.html !== undefined ? { html: mail.html } : {}),
          ...(mail.attachments !== undefined
            ? {
                attachments: mail.attachments.map((a) => ({
                  filename: a.filename,
                  content: Buffer.from(a.content, 'utf8'),
                  contentType: a.contentType,
                })),
              }
            : {}),
          ...(mail.headers !== undefined ? { headers: mail.headers } : {}),
        });
        if (error) console.error(`[mail] resend error: ${error.message}`);
      } catch (err) {
        console.error(`[mail] resend threw:`, err);
      }
    },
  };
}
