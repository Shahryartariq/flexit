"use client";

import { useSyncExternalStore } from "react";
import type { Session } from "@supabase/supabase-js";
import { isConfigured } from "./env";
import { supabaseBrowser } from "./supabase/browser";
import type { Profile } from "./types";

export type SessionState =
  | { status: "loading"; user: null; profile: null }
  | { status: "signed-out"; user: null; profile: null }
  | {
      status: "signed-in";
      user: { id: string; email: string | null };
      /** Null while it loads, and when it couldn't be loaded (then `profileFailed` is true). */
      profile: Profile | null;
      profileFailed: boolean;
    };

const LOADING: SessionState = { status: "loading", user: null, profile: null };
const SIGNED_OUT: SessionState = { status: "signed-out", user: null, profile: null };

let state: SessionState = LOADING;
let started = false;
const listeners = new Set<() => void>();

function set(next: SessionState) {
  state = next;
  for (const listener of listeners) listener();
}

/** The person's own profile. supabase-js tries a few times; null when it still can't be read. */
async function loadProfile(id: string) {
  const { data } = await supabaseBrowser()
    .from("profiles")
    .select("id, username, display_name, avatar_path, headline, bio, created_at")
    .eq("id", id)
    .maybeSingle();
  return data as Profile | null;
}

/** Whose profile is being loaded. Supabase reports the same session more than once at the start. */
let loadingFor: string | null = null;

async function apply(session: Session | null) {
  if (!session) {
    loadingFor = null;
    set(SIGNED_OUT);
    return;
  }
  const user = { id: session.user.id, email: session.user.email ?? null };
  if (state.status === "signed-in" && state.user.id === user.id && state.profile) {
    set({ ...state, user });
    return;
  }
  if (loadingFor === user.id) return;
  loadingFor = user.id;
  set({ status: "signed-in", user, profile: null, profileFailed: false });
  const profile = await loadProfile(user.id);
  if (loadingFor === user.id) loadingFor = null;
  if (state.status === "signed-in" && state.user.id === user.id) set({ ...state, profile, profileFailed: !profile });
}

function start() {
  if (started || typeof window === "undefined") return;
  started = true;
  if (!isConfigured) {
    set(SIGNED_OUT);
    return;
  }
  const auth = supabaseBrowser().auth;
  auth.getSession().then(
    ({ data }) => apply(data.session),
    () => apply(null),
  );
  auth.onAuthStateChange((_event, session) => {
    // Supabase warns against awaiting other Supabase calls inside this callback.
    setTimeout(() => void apply(session), 0);
  });
}

function subscribe(listener: () => void) {
  start();
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** The signed-in user and their profile; "loading" until the browser has checked. */
export function useSession(): SessionState {
  return useSyncExternalStore(
    subscribe,
    () => state,
    () => LOADING,
  );
}

/** Re-reads the profile after it was edited, or after it couldn't be loaded. */
export async function refreshProfile() {
  if (state.status !== "signed-in") return;
  const { id } = state.user;
  const profile = await loadProfile(id);
  if (state.status !== "signed-in" || state.user.id !== id) return;
  // Keep showing what we had if the read failed.
  set({ ...state, profile: profile ?? state.profile, profileFailed: !profile && !state.profile });
}

/**
 * Signs this browser out. "local" forgets the session here first and then tells
 * the server, so it works without a connection and leaves other devices alone.
 */
export async function signOut() {
  try {
    await supabaseBrowser().auth.signOut({ scope: "local" });
  } catch {
    // The session here is already gone; the server forgets its half when it expires.
  }
  set(SIGNED_OUT);
}

