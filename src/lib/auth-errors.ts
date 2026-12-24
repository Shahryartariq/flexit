import type { AuthError } from "@supabase/supabase-js";

type Failure = Pick<AuthError, "message" | "status" | "code">;

/**
 * Turns a Supabase Auth error into a sentence a person can act on.
 * `fallback` covers the rest, such as "Couldn't create your account. Please try again."
 */
export function authMessage(failure: Failure, fallback = "Something went wrong. Please try again.") {
  const { message, status, code } = failure;
  if (/failed to fetch|networkerror|fetch failed|load failed/i.test(message)) {
    return "Couldn't reach the server. Check your connection and try again.";
  }
  if (status === 429 || /rate.?limit|too many/i.test(`${code} ${message}`)) {
    return "Too many tries. Wait a few minutes and try again.";
  }
  if (code === "email_not_confirmed" || /not confirmed/i.test(message)) {
    return "Confirm your email first: check your inbox for the link.";
  }
  if (code === "invalid_credentials" || /invalid login credentials/i.test(message)) return "Wrong email or password.";
  if (code === "user_already_exists" || code === "email_exists" || /already (registered|exists)/i.test(message)) {
    return "There's already an account with that email. Sign in instead.";
  }
  if (code === "same_password") return "Pick a password you haven't used here.";
  if (code === "weak_password") return message;
  if (status && status >= 500) return "The server is having trouble. Try again in a moment.";
  return fallback;
}
