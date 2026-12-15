import nodemailer, { type Transporter } from "nodemailer";
import { env } from "../config/env";

let transporter: Transporter | undefined;

export const isMailerConfigured = () => Boolean(env.SMTP_USER && env.GOOGLE_APP_PASSWORD);

const getTransporter = () => {
  transporter ??= nodemailer.createTransport({
    service: "gmail",
    auth: { user: env.SMTP_USER, pass: env.GOOGLE_APP_PASSWORD },
  });
  return transporter;
};

export type MailMessage = { to: string; subject: string; html: string; text: string };

// Email is a side channel: a failure is logged and reported as `false`, never thrown, so the
// action that triggered it (e.g. creating an invitation) still succeeds.
// It is awaited (not fire-and-forget) because a serverless function may be frozen after responding.
export const sendMail = async (message: MailMessage): Promise<boolean> => {
  if (!isMailerConfigured()) {
    console.warn("[mail] SMTP is not configured (SMTP_USER / GOOGLE_APP_PASSWORD), email skipped");
    return false;
  }
  try {
    await getTransporter().sendMail({ from: env.MAIL_FROM ?? env.SMTP_USER, ...message });
    return true;
  } catch (err) {
    console.error("[mail] sending failed:", (err as Error).message);
    return false;
  }
};

export const escapeHtml = (value: string) =>
  value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
