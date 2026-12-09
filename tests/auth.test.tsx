// @vitest-environment jsdom
import { beforeEach, describe, expect, test, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";

const h = vi.hoisted(() => {
  const state = { session: null as unknown, profile: null as unknown };
  const auth = {
    getSession: vi.fn(async () => ({ data: { session: state.session } })),
    onAuthStateChange: vi.fn(() => ({ data: { subscription: { unsubscribe() {} } } })),
    signInWithPassword: vi.fn(async () => ({ error: null, data: {} })),
    signUp: vi.fn(async () => ({ error: null, data: { session: null } })),
    signOut: vi.fn(async () => ({})),
  };
  const supabase = {
    auth,
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: state.profile, error: null }) }) }) }),
  };
  return { state, auth, supabase, enterDemo: vi.fn(), exitDemo: vi.fn() };
});

vi.mock("@/lib/cloud/client.ts", () => ({
  supabase: h.supabase,
  cloudConfigured: true,
  demoMode: false,
  enterDemo: h.enterDemo,
  exitDemo: h.exitDemo,
}));

const { default: AuthGate } = await import("../components/AuthGate.tsx");

const session = { user: { id: "u1" } };
const profile = (over = {}) => ({
  id: "u1",
  email: "a@b.co",
  full_name: "Asha Rao",
  role: "manager",
  approved: true,
  facility_id: null,
  sandbox: false,
  workspace_id: "w",
  ...over,
});
const gate = () => render(<AuthGate>{(user) => <p>app for {user?.profile.email ?? "nobody"}</p>}</AuthGate>);

beforeEach(() => {
  h.state.session = null;
  h.state.profile = null;
  vi.clearAllMocks();
});

describe("signing in", () => {
  test("a visitor sees the sign-in form and can try the demo", async () => {
    gate();
    expect(await screen.findByRole("heading", { name: "Sign in" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Try the demo/ }));
    expect(h.enterDemo).toHaveBeenCalled();
  });

  test("submits the email and password", async () => {
    gate();
    await screen.findByRole("heading", { name: "Sign in" });
    fireEvent.change(screen.getByPlaceholderText("Work email"), { target: { value: "me@x.org" } });
    fireEvent.change(screen.getByPlaceholderText(/Password/), { target: { value: "longenough1" } });
    fireEvent.submit(screen.getByPlaceholderText("Work email").closest("form")!);
    await waitFor(() => expect(h.auth.signInWithPassword).toHaveBeenCalledWith({ email: "me@x.org", password: "longenough1" }));
  });

  test("a wrong password shows the server's message", async () => {
    h.auth.signInWithPassword.mockResolvedValueOnce({ error: { message: "Invalid login credentials" }, data: {} } as never);
    gate();
    await screen.findByRole("heading", { name: "Sign in" });
    fireEvent.change(screen.getByPlaceholderText("Work email"), { target: { value: "me@x.org" } });
    fireEvent.change(screen.getByPlaceholderText(/Password/), { target: { value: "wrongwrong" } });
    fireEvent.submit(screen.getByPlaceholderText("Work email").closest("form")!);
    expect(await screen.findByText("Invalid login credentials")).toBeTruthy();
  });

  test("creating an account asks for a name and tells the user to confirm their email", async () => {
    gate();
    await screen.findByRole("heading", { name: "Sign in" });
    fireEvent.click(screen.getByRole("button", { name: "Create an account" }));
    fireEvent.change(screen.getByPlaceholderText("Full name"), { target: { value: "Asha" } });
    fireEvent.change(screen.getByPlaceholderText("Work email"), { target: { value: "asha@x.org" } });
    fireEvent.change(screen.getByPlaceholderText(/Password/), { target: { value: "longenough1" } });
    fireEvent.submit(screen.getByPlaceholderText("Work email").closest("form")!);
    expect(await screen.findByText(/Check your email/)).toBeTruthy();
    expect(h.auth.signUp).toHaveBeenCalledWith(
      expect.objectContaining({ options: expect.objectContaining({ emailRedirectTo: window.location.origin }) }),
    );
  });
});

describe("after sign-in", () => {
  test("an approved manager gets the app", async () => {
    h.state.session = session;
    h.state.profile = profile();
    gate();
    expect(await screen.findByText("app for a@b.co")).toBeTruthy();
  });

  test("a private sandbox is labelled as one", async () => {
    h.state.session = session;
    h.state.profile = profile({ sandbox: true });
    gate();
    expect(await screen.findByText(/Your private sandbox/)).toBeTruthy();
    expect(screen.getByText("app for a@b.co")).toBeTruthy();
  });

  test("an unapproved account waits and can sign out", async () => {
    h.state.session = session;
    h.state.profile = profile({ approved: false });
    gate();
    expect(await screen.findByText(/needs to approve/)).toBeTruthy();
    expect(screen.queryByText(/app for/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
    expect(h.auth.signOut).toHaveBeenCalled();
  });

  test("a pharmacist with no facility is told to ask their manager", async () => {
    h.state.session = session;
    h.state.profile = profile({ role: "pharmacist" });
    gate();
    expect(await screen.findByText(/not linked to a facility/)).toBeTruthy();
  });
});
