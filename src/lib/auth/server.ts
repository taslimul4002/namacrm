import { betterAuth } from 'better-auth';

import { getCanonicalAppUrl, sendAuthEmail } from './mailer';
import { getAuthPool } from '../postgres/auth-pool';

function createAuth() {
  const secret = process.env.BETTER_AUTH_SECRET;
  if (!secret || secret.length < 32) {
    throw new Error('BETTER_AUTH_SECRET must be at least 32 characters');
  }

  const baseURL = getCanonicalAppUrl();
  return betterAuth({
    appName: 'WACRM',
    baseURL,
    secret,
    trustedOrigins: [baseURL],
    database: getAuthPool(),
    user: {
      modelName: 'users',
      fields: {
        emailVerified: 'email_verified',
        image: 'image_url',
        createdAt: 'created_at',
        updatedAt: 'updated_at',
      },
      changeEmail: {
        enabled: true,
        sendChangeEmailConfirmation: async ({ user, newEmail, url }) => {
          await sendAuthEmail({
            to: user.email,
            subject: 'Confirm your WACRM email change',
            text: `Confirm changing your email to ${newEmail} using this link: ${url}\n\nIf you did not request this change, you can ignore this email.`,
            html: `<p>Confirm changing your email to ${newEmail} using this link:</p><p><a href="${url}">Confirm email change</a></p><p>If you did not request this change, you can ignore this email.</p>`,
          });
        },
      },
    },
    session: {
      modelName: 'auth_sessions',
      expiresIn: 60 * 60 * 24 * 7,
      updateAge: 60 * 60 * 24,
    },
    account: {
      modelName: 'auth_accounts',
    },
    verification: {
      modelName: 'auth_verifications',
    },
    emailAndPassword: {
      enabled: true,
      autoSignIn: false,
      minPasswordLength: 8,
      maxPasswordLength: 128,
      sendResetPassword: async ({ user, url }) => {
        await sendAuthEmail({
          to: user.email,
          subject: 'Reset your WACRM password',
          text: `Use this link to reset your password: ${url}\n\nIf you did not request a reset, you can ignore this email.`,
          html: `<p>Use this link to reset your password:</p><p><a href="${url}">Reset password</a></p><p>If you did not request a reset, you can ignore this email.</p>`,
        });
      },
    },
    emailVerification: {
      sendVerificationEmail: async ({ user, url }) => {
        await sendAuthEmail({
          to: user.email,
          subject: 'Confirm your WACRM email change',
          text: `Confirm your email change using this link: ${url}\n\nIf you did not request this change, you can ignore this email.`,
          html: `<p>Confirm your email change using this link:</p><p><a href="${url}">Confirm email change</a></p><p>If you did not request this change, you can ignore this email.</p>`,
        });
      },
    },
    rateLimit: {
      enabled: true,
      window: 60,
      max: 5,
      storage: 'memory',
    },
    advanced: {
      database: { generateId: 'uuid' },
    },
  });
}

let instance: ReturnType<typeof createAuth> | undefined;

export function getAuth(): ReturnType<typeof createAuth> {
  if (!instance) instance = createAuth();
  return instance;
}
