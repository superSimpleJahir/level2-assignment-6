import { OAuth2Client } from "google-auth-library";
import { env } from "../config/env";
import { AppError } from "../utils/AppError";

export const googleRedirectUri = env.GOOGLE_REDIRECT_URI ?? `${env.API_URL}/api/v1/auth/google/callback`;

let client: OAuth2Client | undefined;

// Created lazily, so the API still boots (and every other route works) without Google credentials.
export const getGoogleClient = (): OAuth2Client => {
  if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET) {
    throw new AppError(503, "Google sign-in is not configured on this server");
  }
  client ??= new OAuth2Client({
    clientId: env.GOOGLE_CLIENT_ID,
    clientSecret: env.GOOGLE_CLIENT_SECRET,
    redirectUri: googleRedirectUri,
  });
  return client;
};
