import { env } from "../../config/env";
import { escapeHtml, type MailMessage } from "../../lib/mailer";

type InvitationEmailInput = {
  to: string;
  organizationName: string;
  inviterName: string;
  token: string;
  expiresAt: Date;
};

// SprintDesk has no frontend, so the email explains the API call that accepts the invitation.
export const invitationEmail = (input: InvitationEmailInput): MailMessage => {
  const acceptUrl = `${env.API_URL}/api/v1/invitations/accept`;
  const org = escapeHtml(input.organizationName);
  const inviter = escapeHtml(input.inviterName);
  const expires = input.expiresAt.toUTCString();
  const body = JSON.stringify({ token: input.token });

  return {
    to: input.to,
    subject: `You're invited to join ${input.organizationName} on SprintDesk`,
    text: [
      `${input.inviterName} invited you to join "${input.organizationName}" on SprintDesk.`,
      "",
      `1. Log in (or register as a MEMBER) with this email address: ${input.to}`,
      `2. Send POST ${acceptUrl} with your access token and this body:`,
      `   ${body}`,
      "",
      `The invitation expires on ${expires}.`,
    ].join("\n"),
    html: `
      <div style="font-family: Arial, sans-serif; max-width: 560px; margin: auto; color: #1f2937">
        <h2 style="color: #4f46e5">You're invited to ${org} 📋</h2>
        <p><strong>${inviter}</strong> invited you to join <strong>${org}</strong> on SprintDesk.</p>
        <ol>
          <li>Log in (or register as a <code>MEMBER</code>) with <strong>${escapeHtml(input.to)}</strong>.</li>
          <li>Send <code>POST ${escapeHtml(acceptUrl)}</code> with your access token and this body:</li>
        </ol>
        <pre style="background: #f3f4f6; padding: 12px; border-radius: 6px; white-space: pre-wrap; word-break: break-all">${escapeHtml(body)}</pre>
        <p style="color: #6b7280; font-size: 13px">This invitation expires on ${escapeHtml(expires)}.
        If you weren't expecting it, you can ignore this email.</p>
      </div>`,
  };
};
