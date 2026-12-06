// src/lib/email.ts
import nodemailer from 'nodemailer';
import { config } from './config.js';

const transporter = nodemailer.createTransport({
  host: config.email.host,
  port: config.email.port,
  secure: config.email.secure,
  ...(config.email.user && { auth: { user: config.email.user, pass: config.email.pass } }),
});

async function send(to: string, subject: string, text: string, html: string): Promise<void> {
  await transporter.sendMail({ from: config.email.from, to, subject, text, html });
}

export async function sendVerificationEmail(to: string, token: string): Promise<void> {
  const url = `${config.clientUrl}/verify-email?token=${token}`;
  await send(
    to,
    'Verify your email address',
    `Verify: ${url}\n\nExpires in 24 hours.`,
    `<p>Click to verify: <a href="${url}">Verify email</a></p><p>Expires in 24 hours.</p>`,
  );
}
export async function sendPasswordResetEmail(to: string, token: string): Promise<void> {
  const url = `${config.clientUrl}/reset-password?token=${token}`;
  await send(
    to,
    'Reset your password',
    `Reset: ${url}\n\nExpires in 1 hour.`,
    `<p><a href="${url}">Reset password</a></p><p>Expires in 1 hour.</p>`,
  );
}
export async function sendMagicLinkEmail(to: string, token: string): Promise<void> {
  const url = `${config.clientUrl}/magic-link?token=${token}`;
  await send(
    to,
    'Your sign-in link',
    `Sign in: ${url}\n\nExpires in 15 minutes.`,
    `<p><a href="${url}">Sign in now</a></p><p>Expires in 15 minutes.</p>`,
  );
}
export async function sendOtpEmail(to: string, code: string, purpose: string): Promise<void> {
  const label = purpose === 'email_verify' ? 'email verification' : 'sign-in';
  await send(
    to,
    `Your ${label} code`,
    `Your ${label} code: ${code}\n\nExpires in 10 minutes.`,
    `<p>Your ${label} code:</p><h1 style="letter-spacing:.3em;font-family:monospace">${code}</h1><p>Expires in 10 minutes.</p>`,
  );
}
