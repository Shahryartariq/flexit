import { describe, expect, it } from "vitest";
import { authMessage } from "./auth-errors";

const failure = (message: string, status?: number, code?: string) => ({ message, status, code });

describe("authMessage", () => {
  it("blames the password only when the password is wrong", () => {
    expect(authMessage(failure("Invalid login credentials", 400, "invalid_credentials"))).toBe("Wrong email or password.");
    expect(authMessage(failure("Failed to fetch", 0))).toMatch(/connection/);
    expect(authMessage(failure("NetworkError when attempting to fetch resource.", 0))).toMatch(/connection/);
    expect(authMessage(failure("Load failed", 0))).toMatch(/connection/);
    expect(authMessage(failure("{}", 504))).toMatch(/having trouble/);
  });
  it("explains limits, unconfirmed emails and accounts that already exist", () => {
    expect(authMessage(failure("Request rate limit reached", 429, "over_request_rate_limit"))).toMatch(/Too many tries/);
    expect(authMessage(failure("email rate limit exceeded", undefined, "over_email_send_rate_limit"))).toMatch(/Too many tries/);
    expect(authMessage(failure("Email not confirmed", 400, "email_not_confirmed"))).toMatch(/Confirm your email/);
    expect(authMessage(failure("User already registered", 422, "user_already_exists"))).toMatch(/already an account/);
  });
  it("explains refused passwords", () => {
    expect(authMessage(failure("Password should be at least 8 characters.", 422, "weak_password"))).toMatch(/8 characters/);
    expect(authMessage(failure("New password should be different", 422, "same_password"))).toMatch(/haven't used/);
  });
  it("never shows an unknown message as it is", () => {
    expect(authMessage(failure("AuthApiError: pq: relation missing", 400), "Couldn't sign you in.")).toBe("Couldn't sign you in.");
  });
});
