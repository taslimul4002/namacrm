import nodemailer, { type Transporter } from 'nodemailer';

interface OutgoingMessage {
  to: string;
  subject: string;
  text: string;
  html: string;
}

let transporter: Transporter | undefined;

function getTransporter(): { transport: Transporter; from: string } {
  if (transporter) {
    const from = process.env.SMTP_FROM?.trim();
    if (!from) throw new Error('SMTP_FROM must be configured');
    return { transport: transporter, from };
  }

  const host = process.env.SMTP_HOST?.trim();
  const port = Number(process.env.SMTP_PORT);
  const user = process.env.SMTP_USER?.trim();
  const pass = process.env.SMTP_PASSWORD;
  const from = process.env.SMTP_FROM?.trim();

  if (!host || !Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('SMTP_HOST and a valid SMTP_PORT must be configured');
  }
  if (!user || !pass || !from) {
    throw new Error(
      'SMTP_USER, SMTP_PASSWORD, and SMTP_FROM must be configured'
    );
  }

  transporter = nodemailer.createTransport({
    host,
    port,
    secure: port === 465,
    requireTLS: port !== 465,
    auth: { user, pass },
  });
  return { transport: transporter, from };
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => {
    switch (char) {
      case '&':
        return '&amp;';
      case '<':
        return '&lt;';
      case '>':
        return '&gt;';
      case '"':
        return '&quot;';
      default:
        return '&#39;';
    }
  });
}

export async function sendAuthEmail(message: OutgoingMessage): Promise<void> {
  const { transport, from } = getTransporter();
  await transport.sendMail({ ...message, from });
}

export async function sendInvitationEmail(input: {
  to: string;
  accountName: string;
  role: string;
  url: string;
  expiresAt: Date;
}): Promise<void> {
  const expiresAt = input.expiresAt.toUTCString();
  const safeAccountName = escapeHtml(input.accountName);
  const safeRole = escapeHtml(input.role);
  const safeUrl = escapeHtml(input.url);

  await sendAuthEmail({
    to: input.to,
    subject: `Invitation to join ${input.accountName}`,
    text: `You have been invited to join ${input.accountName} as a ${input.role}.\n\nAccept the invitation: ${input.url}\n\nThis invitation expires at ${expiresAt}.`,
    html: `<p>You have been invited to join <strong>${safeAccountName}</strong> as a ${safeRole}.</p><p><a href="${safeUrl}">Accept the invitation</a></p><p>This invitation expires at ${escapeHtml(expiresAt)}.</p>`,
  });
}

export function getCanonicalAppUrl(): string {
  const value =
    process.env.BETTER_AUTH_URL?.trim() ||
    process.env.NEXT_PUBLIC_SITE_URL?.trim();
  if (!value) {
    throw new Error(
      'BETTER_AUTH_URL or NEXT_PUBLIC_SITE_URL must be configured'
    );
  }

  const url = new URL(value);
  if (
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    (url.pathname !== '/' && url.pathname !== '')
  ) {
    throw new Error('The auth base URL must contain only a scheme and host');
  }
  if (process.env.NODE_ENV === 'production' && url.protocol !== 'https:') {
    throw new Error('The auth base URL must use HTTPS in production');
  }
  return url.origin;
}
