import { afterEach, describe, it, expect, beforeEach, vi } from "vitest";
import { setActivePinia, createPinia } from "pinia";
import api from "@/services/api";
import { actionForUrl, authErrorCode, retryAfterSeconds, useAuthStore } from "@/stores/auth";
import { useNotificationsStore } from "@/stores/notifications";

function httpError(status, detail, options = {}) {
  return {
    response: {
      status,
      data: { detail },
      headers: options.headers || {},
    },
    config: { url: options.url || "/system/reboot" },
  };
}

describe("auth store", () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    vi.clearAllMocks();
  });

  it("starts in checking and applies the status payload", async () => {
    const auth = useAuthStore();
    expect(auth.status).toBe("checking");

    api.get.mockResolvedValueOnce({ data: { configured: true, authenticated: false } });
    await auth.fetchStatus();

    expect(api.get).toHaveBeenCalledWith("/auth/status");
    expect(auth.configured).toBe(true);
    expect(auth.authenticated).toBe(false);
    expect(auth.status).toBe("locked");
  });

  it("maps status to setup, locked, authenticated and unreachable", async () => {
    const auth = useAuthStore();

    api.get.mockResolvedValueOnce({ data: { configured: false, authenticated: false } });
    await auth.fetchStatus();
    expect(auth.status).toBe("setup");

    auth.applyStatus({ configured: true, authenticated: true });
    expect(auth.status).toBe("authenticated");

    api.get.mockRejectedValueOnce(new Error("network"));
    await auth.fetchStatus();
    expect(auth.status).toBe("unreachable");
  });

  it("sets up the first password and becomes authenticated", async () => {
    const auth = useAuthStore();
    auth.applyStatus({ configured: false, authenticated: false });
    api.post.mockResolvedValueOnce({ data: { ok: true } });

    await auth.setup("correct horse", "ABCD-EFGH");

    expect(api.post).toHaveBeenCalledWith("/auth/setup", {
      password: "correct horse",
      code: "ABCD-EFGH",
    });
    expect(auth.status).toBe("authenticated");
    expect(auth.configured).toBe(true);
  });

  it("reads the one-time setup code when the server allows it", async () => {
    const auth = useAuthStore();
    api.get.mockResolvedValueOnce({ data: { code: "ABCD-EFGH" } });

    await expect(auth.fetchSetupCode()).resolves.toBe("ABCD-EFGH");
    expect(api.get).toHaveBeenCalledWith("/auth/setup-code");
  });

  it("returns null when the setup code is not available (not loopback)", async () => {
    const auth = useAuthStore();
    api.get.mockRejectedValueOnce(httpError(403, { code: "loopback_only" }));

    await expect(auth.fetchSetupCode()).resolves.toBe(null);
  });

  it("turns a 409 setup into the sign-in variant", async () => {
    const auth = useAuthStore();
    auth.applyStatus({ configured: false, authenticated: false });
    api.post.mockRejectedValueOnce(httpError(409, { code: "already_configured" }));

    const error = await auth.setup("correct horse", "ABCD-EFGH").catch(e => e);

    expect(auth.status).toBe("locked");
    expect(auth.configured).toBe(true);
    expect(authErrorCode(error)).toBe("already_configured");
  });

  it("signs in and marks the session authenticated", async () => {
    const auth = useAuthStore();
    auth.applyStatus({ configured: true, authenticated: false });
    api.post.mockResolvedValueOnce({ data: { ok: true } });

    await auth.login("correct horse");

    expect(api.post).toHaveBeenCalledWith("/auth/login", { password: "correct horse" });
    expect(auth.status).toBe("authenticated");
  });

  it("switches to setup when login answers setup_required", async () => {
    const auth = useAuthStore();
    auth.applyStatus({ configured: true, authenticated: false });
    api.post.mockRejectedValueOnce(httpError(401, { code: "setup_required" }));

    await auth.login("whatever").catch(() => {});

    expect(auth.status).toBe("setup");
    expect(auth.configured).toBe(false);
  });

  describe("the browser's stored API answers", () => {
    let names;

    beforeEach(() => {
      names = new Set(["calvin-api-v2-b1", "calvin-api-old", "calvin-shell-v2-b1", "other-app"]);
      vi.stubGlobal("caches", {
        keys: async () => [...names],
        delete: async name => names.delete(name),
      });
      localStorage.clear();
    });

    afterEach(() => {
      vi.unstubAllGlobals();
      localStorage.clear();
    });

    const cleared = () =>
      vi.waitFor(() => expect([...names]).toEqual(["calvin-shell-v2-b1", "other-app"]));
    const signedIn = () => {
      const auth = useAuthStore();
      auth.applyStatus({ configured: true, authenticated: true });
      return auth;
    };

    it("are cleared by signing out, before logout resolves", async () => {
      const auth = signedIn();
      api.post.mockResolvedValueOnce({ data: { ok: true } });
      await auth.logout();
      expect([...names]).toEqual(["calvin-shell-v2-b1", "other-app"]);
    });

    it("are cleared when the sign-out request fails", async () => {
      const auth = signedIn();
      api.post.mockRejectedValueOnce(new Error("network"));
      await auth.logout();
      await cleared();
    });

    it("are cleared by the idle sign-out", async () => {
      const auth = signedIn();
      api.post.mockResolvedValueOnce({ data: { ok: true } });
      await auth.signOutIdle();
      await cleared();
    });

    it("are cleared when the server ended the session", async () => {
      signedIn().noteSessionEnded();
      await cleared();
    });

    it("are cleared when a status read says the session is gone", async () => {
      const auth = signedIn();
      api.get.mockResolvedValueOnce({ data: { configured: true, authenticated: false } });
      await auth.fetchStatus();
      await cleared();
    });

    const reopenPage = () => {
      setActivePinia(createPinia());
      return useAuthStore();
    };
    const untouched = async () => {
      await new Promise(resolve => setTimeout(resolve));
      expect(names.size).toBe(4);
    };
    const adminRequired = url => httpError(401, { code: "admin_required" }, { url });

    it.each(["/share/links", "/auth/password"])(
      "are cleared by an admin_required 401 from %s",
      async url => {
        signedIn().handleUnauthorized(adminRequired(url));
        await cleared();
      }
    );

    it("are cleared by an admin_required 401 on a page that has not read the status", async () => {
      signedIn();
      reopenPage().handleUnauthorized(adminRequired("/share/links"));
      await cleared();
    });

    it("are cleared once by the first status read after the session ended with the page closed", async () => {
      signedIn();
      const auth = reopenPage();
      await untouched();
      api.get.mockResolvedValueOnce({ data: { configured: true, authenticated: false } });
      await auth.fetchStatus();
      await cleared();

      names.add("calvin-api-v2-b1");
      reopenPage().applyStatus({ configured: true, authenticated: false });
      await new Promise(resolve => setTimeout(resolve));
      expect(names.has("calvin-api-v2-b1")).toBe(true);
    });

    it("are cleared after a sign-in in place of a session this page had not seen end", async () => {
      const auth = signedIn();
      // Another tab signed out, which removes the shared flag.
      localStorage.clear();
      api.post.mockResolvedValueOnce({ data: { ok: true } });
      api.get.mockResolvedValueOnce({ data: { configured: true, authenticated: true } });
      await auth.login("correct horse");
      reopenPage().applyStatus({ configured: true, authenticated: false });
      await cleared();
    });

    // What the next page finds when the session is over by then: does it clear?
    const SIGNED_IN = { configured: true, authenticated: true };
    const SIGNED_OUT = { configured: true, authenticated: false };
    const refill = () => names.add("calvin-api-v2-b1");
    const settle = () => new Promise(resolve => setTimeout(resolve));
    const readsStatus = async (auth, data) => {
      api.get.mockResolvedValueOnce({ data });
      await auth.fetchStatus();
      await settle();
    };
    const laterPageClears = async () => {
      refill();
      await readsStatus(reopenPage(), SIGNED_OUT);
      return !names.has("calvin-api-v2-b1");
    };
    const deferred = () => {
      let resolve;
      const promise = new Promise(done => (resolve = done));
      return { promise, resolve };
    };
    /** Cache storage whose next listing is `listing`, then works as before. */
    const nextListing = listing => {
      const working = globalThis.caches;
      const keys = vi.fn(() => working.keys());
      keys.mockImplementationOnce(listing);
      vi.stubGlobal("caches", { ...working, keys });
      return keys;
    };
    const countClears = () => {
      const keys = vi.fn(globalThis.caches.keys);
      vi.stubGlobal("caches", { ...globalThis.caches, keys });
      return keys;
    };

    it("are cleared by the same page's next status read when the first clear failed", async () => {
      const auth = signedIn();
      nextListing(() => Promise.reject(new Error("busy")));
      await readsStatus(auth, SIGNED_OUT);
      expect(names.size).toBe(4);
      await readsStatus(auth, SIGNED_OUT);
      await cleared();
    });

    it("are cleared by a later page when the first clear failed", async () => {
      const auth = signedIn();
      nextListing(() => Promise.reject(new Error("busy")));
      api.post.mockResolvedValueOnce({ data: { ok: true } });
      await auth.logout();
      expect(await laterPageClears()).toBe(true);
      expect(await laterPageClears()).toBe(false);
    });

    it("are cleared by a later page when the page closed during the clear", async () => {
      const auth = signedIn();
      nextListing(() => new Promise(() => {}));
      await readsStatus(auth, SIGNED_OUT);
      expect(await laterPageClears()).toBe(true);
    });

    it("are cleared again by a later page after a sign-out request that failed", async () => {
      const auth = signedIn();
      api.post.mockRejectedValueOnce(new Error("network"));
      await auth.logout();
      expect(await laterPageClears()).toBe(true);
      expect(await laterPageClears()).toBe(false);
    });

    it("are cleared by a later page after a sign-in that overtook another tab's status read", async () => {
      const tabB = signedIn();
      const answer = deferred();
      api.get.mockReturnValueOnce(answer.promise);
      const reading = tabB.fetchStatus();
      const tabA = reopenPage();
      api.post.mockResolvedValueOnce({ data: { ok: true } });
      api.get.mockResolvedValueOnce({ data: SIGNED_IN });
      await tabA.login("correct horse");
      answer.resolve({ data: SIGNED_OUT });
      await reading;
      await settle();
      expect(await laterPageClears()).toBe(true);
    });

    it("are cleared by a later page after a sign-in that overtook another tab's sign-out", async () => {
      const tabB = signedIn();
      const answer = deferred();
      api.post.mockReturnValueOnce(answer.promise);
      const leaving = tabB.logout();
      reopenPage().applyStatus(SIGNED_IN);
      answer.resolve({ data: { ok: true } });
      await leaving;
      expect(await laterPageClears()).toBe(true);
    });

    it("are cleared by a later page after a sign-in that overtook another tab's touch", async () => {
      const tabB = signedIn();
      const answer = deferred();
      api.post.mockReturnValueOnce(answer.promise);
      const touching = tabB.touch();
      reopenPage().applyStatus(SIGNED_IN);
      answer.resolve({ data: { authenticated: false } });
      expect(await touching).toBe(false);
      tabB.noteSessionEnded();
      await settle();
      expect(await laterPageClears()).toBe(true);
    });

    it("are cleared by a later page after a sign-in made while a clear was running", async () => {
      const tabB = signedIn();
      const listing = deferred();
      nextListing(() => listing.promise);
      await readsStatus(tabB, SIGNED_OUT);
      reopenPage().applyStatus(SIGNED_IN);
      listing.resolve([...names]);
      await cleared();
      expect(await laterPageClears()).toBe(true);
    });

    it("are cleared by a later page after a sign-in whose status read was never answered", async () => {
      const auth = useAuthStore();
      api.post.mockResolvedValueOnce({ data: { ok: true } });
      api.get.mockRejectedValueOnce(new Error("timeout"));
      api.get.mockRejectedValueOnce(new Error("timeout"));
      await expect(auth.login("correct horse")).rejects.toThrow(/unconfirmed/i);
      expect(await laterPageClears()).toBe(true);
    });

    it.each([
      ["a touch", auth => auth.touch(), { authenticated: true }],
      ["a password change", auth => auth.changePassword("old", "new"), { ok: true }],
    ])("are cleared by a later page when %s kept the session", async (_name, act, data) => {
      const auth = signedIn();
      // Another tab's sign-out removed the shared mark before this answer came.
      localStorage.clear();
      api.post.mockResolvedValueOnce({ data });
      await act(auth);
      expect(await laterPageClears()).toBe(true);
    });

    it("are cleared by a later page when only this page, not the server, said signed out", async () => {
      signedIn();
      // The dialog's way to first-run setup applies a status it did not ask for.
      reopenPage().applyStatus({ configured: false, authenticated: false });
      await cleared();
      expect(await laterPageClears()).toBe(true);
    });

    it("are cleared after a failed clear when the browser refuses local storage", async () => {
      const denied = () => {
        throw new Error("denied");
      };
      vi.stubGlobal("localStorage", { getItem: denied, setItem: denied, removeItem: denied });
      const auth = signedIn();
      nextListing(() => Promise.reject(new Error("busy")));
      await readsStatus(auth, SIGNED_OUT);
      await readsStatus(auth, SIGNED_OUT);
      await cleared();
      vi.unstubAllGlobals();
    });

    it("are cleared after a sign-in that overtook this page's status read, without local storage", async () => {
      const denied = () => {
        throw new Error("denied");
      };
      vi.stubGlobal("localStorage", { getItem: denied, setItem: denied, removeItem: denied });
      const auth = signedIn();
      const answer = deferred();
      api.get.mockReturnValueOnce(answer.promise);
      const reading = auth.fetchStatus();
      auth.applyStatus(SIGNED_IN);
      answer.resolve({ data: SIGNED_OUT });
      await reading;
      await settle();
      refill();
      await readsStatus(auth, SIGNED_OUT);
      await cleared();
      vi.unstubAllGlobals();
    });

    describe.each(["admin_required", "setup_required"])("on %s 401s", code => {
      const refused = auth =>
        auth.handleUnauthorized(httpError(401, { code }, { url: "/kiosks/pairings" }));

      it("are cleared by the first and kept after it, until the next sign-in", async () => {
        const auth = signedIn();
        const clears = countClears();
        refused(auth);
        refused(auth);
        await cleared();
        refill();
        refused(auth);
        await settle();
        expect(clears).toHaveBeenCalledTimes(1);
        expect(names.has("calvin-api-v2-b1")).toBe(true);

        auth.applyStatus(SIGNED_IN);
        refused(auth);
        await cleared();
      });

      it("are cleared by the next one when the first clear failed", async () => {
        const auth = signedIn();
        nextListing(() => Promise.reject(new Error("busy")));
        refused(auth);
        await settle();
        expect(names.size).toBe(4);
        refused(auth);
        await cleared();
      });

      it("are still cleared by a later page's status read", async () => {
        refused(signedIn());
        await cleared();
        expect(await laterPageClears()).toBe(true);
        expect(await laterPageClears()).toBe(false);
      });

      it("stay for a browser that never signed in", async () => {
        refused(useAuthStore());
        await untouched();
      });
    });

    it("stay when a later page can't read the status, and while it is still signed in", async () => {
      signedIn();
      const auth = reopenPage();
      api.get.mockRejectedValueOnce(new Error("offline"));
      await auth.fetchStatus();
      auth.applyStatus({ configured: true, authenticated: true });
      await untouched();
    });

    it("stay when a 401 answers a browser that never signed in, or is a form error", async () => {
      useAuthStore().handleUnauthorized(adminRequired("/system/reboot"));
      signedIn().handleUnauthorized(httpError(401, { code: "bad_password" }));
      await untouched();
    });

    it("are cleared on this page's own sign-out when the browser refuses local storage", async () => {
      const denied = () => {
        throw new Error("denied");
      };
      vi.stubGlobal("localStorage", { getItem: denied, setItem: denied, removeItem: denied });
      signedIn().noteSessionEnded();
      await cleared();
      vi.unstubAllGlobals();
    });

    it("stay for a browser that never signed in, and while signed in", async () => {
      const auth = useAuthStore();
      auth.applyStatus({ configured: true, authenticated: false });
      auth.applyStatus({ configured: true, authenticated: true });
      await new Promise(resolve => setTimeout(resolve));
      expect(names.size).toBe(4);
    });

    it("don't stop a sign-out when the browser refuses or has no cache storage", async () => {
      const auth = signedIn();
      vi.stubGlobal("caches", { keys: () => Promise.reject(new Error("denied")) });
      api.post.mockResolvedValueOnce({ data: { ok: true } });
      await auth.logout();
      expect(auth.authenticated).toBe(false);

      auth.applyStatus({ configured: true, authenticated: true });
      vi.stubGlobal("caches", undefined);
      api.post.mockResolvedValueOnce({ data: { ok: true } });
      await auth.logout();
      expect(auth.authenticated).toBe(false);
    });
  });

  it("clears local state even when logout fails on the network", async () => {
    const auth = useAuthStore();
    auth.applyStatus({ configured: true, authenticated: true });
    api.post.mockRejectedValueOnce(new Error("offline"));

    await auth.logout();

    expect(auth.status).toBe("locked");
    expect(auth.authenticated).toBe(false);
  });

  it("changes the password and keeps this session signed in", async () => {
    const auth = useAuthStore();
    auth.applyStatus({ configured: true, authenticated: true });
    api.post.mockResolvedValueOnce({ data: { ok: true } });

    await auth.changePassword("old-password", "new-password");

    expect(api.post).toHaveBeenCalledWith("/auth/password", {
      current: "old-password",
      new: "new-password",
    });
    expect(auth.authenticated).toBe(true);
  });

  describe("in-place sign-in dialog", () => {
    it("opens once and ignores further 401s while open", () => {
      const auth = useAuthStore();

      auth.requestSignIn({ action: actionForUrl("/api/system/reboot") });
      auth.requestSignIn({ action: actionForUrl("/api/system/update") });

      expect(auth.dialog.open).toBe(true);
      expect(auth.dialog.action.verb).toBe("reboot");
    });

    it("flags the original error and opens the dialog on admin_required", () => {
      const auth = useAuthStore();
      const error = httpError(401, { code: "admin_required" }, { url: "/system/reboot" });

      expect(auth.handleUnauthorized(error)).toBe(true);
      expect(error.adminRequired).toBe(true);
      expect(auth.dialog.open).toBe(true);
      expect(auth.dialog.mode).toBe("signin");
      expect(auth.dialog.action.settingId).toBe("device-reboot");
    });

    it("opens the no-password variant on setup_required", () => {
      const auth = useAuthStore();
      const error = httpError(401, { code: "setup_required" }, { url: "/system/reboot" });

      auth.handleUnauthorized(error);

      expect(auth.dialog.mode).toBe("setup");
    });

    it("ignores 401s from /api/auth/* and non-admin codes", () => {
      const auth = useAuthStore();

      expect(
        auth.handleUnauthorized(httpError(401, { code: "bad_password" }, { url: "/auth/login" }))
      ).toBe(false);
      expect(auth.handleUnauthorized(httpError(401, { code: "bad_password" }))).toBe(false);
      expect(auth.dialog.open).toBe(false);
    });

    it("closes without replaying anything", () => {
      const auth = useAuthStore();
      auth.requestSignIn({ action: actionForUrl("/api/system/reboot") });

      auth.closeSignIn();

      expect(auth.dialog.open).toBe(false);
    });
  });

  describe("login-ok-then-401 (CLV-521)", () => {
    async function signIn(auth, status) {
      api.post.mockResolvedValueOnce({ data: { ok: true, session: "device" } });
      if (status) api.get.mockResolvedValueOnce({ data: status });
      return auth.login("correct horse");
    }

    it("shows one error and no success when the server cannot read the new session", async () => {
      const auth = useAuthStore();
      const notifications = useNotificationsStore();

      const kept = await signIn(auth, { configured: true, authenticated: false });

      expect(kept).toBe(false);
      expect(auth.authenticated).toBe(false);
      expect(auth.status).toBe("locked");
      const errors = notifications.items.filter(item => item.severity === "error");
      expect(errors).toHaveLength(1);
      expect(errors[0].message).toMatch(/couldn't keep you signed in/i);
      expect(notifications.items.some(item => item.severity === "success")).toBe(false);
    });

    it("replaces the cookie-loss error on a repeat instead of stacking it (calvin-fk7q)", async () => {
      const auth = useAuthStore();
      const notifications = useNotificationsStore();

      await signIn(auth, { configured: true, authenticated: false });
      await signIn(auth, { configured: true, authenticated: false });

      const errors = notifications.items.filter(item => item.severity === "error");
      expect(errors).toHaveLength(1);
      expect(errors[0].message).toMatch(/couldn't keep you signed in/i);
    });

    it("dismisses the cookie-loss error once a sign-in is confirmed (calvin-fk7q)", async () => {
      const auth = useAuthStore();
      const notifications = useNotificationsStore();
      await signIn(auth, { configured: true, authenticated: false });
      expect(notifications.items).toHaveLength(1);

      const kept = await signIn(auth, { configured: true, authenticated: true, session: "device" });

      expect(kept).toBe(true);
      expect(notifications.items).toHaveLength(0);
    });

    it("leaves other rail messages alone when it dismisses the cookie-loss error", async () => {
      const auth = useAuthStore();
      const notifications = useNotificationsStore();
      notifications.notify({ severity: "error", message: "Something else failed." });
      await signIn(auth, { configured: true, authenticated: false });
      await signIn(auth, { configured: true, authenticated: true, session: "device" });

      expect(notifications.items.map(item => item.message)).toEqual(["Something else failed."]);
    });

    it("says it is still waiting while the status read is retried (calvin-fk7q)", async () => {
      const auth = useAuthStore();
      let answerRetry;
      api.post.mockResolvedValueOnce({ data: { ok: true, session: "device" } });
      api.get
        .mockRejectedValueOnce(new Error("timeout"))
        .mockImplementationOnce(() => new Promise(resolve => (answerRetry = resolve)));

      const pending = auth.login("correct horse");
      await vi.waitFor(() => expect(api.get).toHaveBeenCalledTimes(2));
      expect(auth.confirmSlow).toBe(true);

      answerRetry({ data: { configured: true, authenticated: true } });
      await pending;
      expect(auth.confirmSlow).toBe(false);
    });

    it("clears the waiting flag when the retry fails too (calvin-fk7q)", async () => {
      const auth = useAuthStore();
      api.post.mockResolvedValueOnce({ data: { ok: true, session: "device" } });
      api.get
        .mockRejectedValueOnce(new Error("timeout"))
        .mockRejectedValueOnce(new Error("timeout"));

      await expect(auth.login("correct horse")).rejects.toThrow(/unconfirmed/i);

      expect(auth.confirmSlow).toBe(false);
    });

    it("keeps a confirmed session and still prompts normally for a later 401", async () => {
      const auth = useAuthStore();

      const kept = await signIn(auth, {
        configured: true,
        authenticated: true,
        session: "device",
      });

      expect(kept).toBe(true);
      expect(auth.authenticated).toBe(true);

      const error = httpError(401, { code: "admin_required" }, { url: "/system/reboot" });
      expect(auth.handleUnauthorized(error)).toBe(true);

      expect(auth.dialog.open).toBe(true);
      // An expired or revoked session is not the cookie-loss error.
      expect(auth.authenticated).toBe(true);
    });

    it("prompts normally on an explicit retry after the cookie-loss error", async () => {
      const auth = useAuthStore();
      await signIn(auth, { configured: true, authenticated: false });
      expect(auth.dialog.open).toBe(false);

      const retry = httpError(401, { code: "admin_required" }, { url: "/system/reboot" });
      expect(auth.handleUnauthorized(retry)).toBe(true);

      expect(auth.dialog.open).toBe(true);
      expect(retry.adminRequired).toBe(true);
    });

    it("retries an unanswered status read once, with longer to answer (CLV-526)", async () => {
      const auth = useAuthStore();
      api.post.mockResolvedValueOnce({ data: { ok: true, session: "device" } });
      api.get
        .mockRejectedValueOnce(new Error("timeout"))
        .mockResolvedValueOnce({ data: { configured: true, authenticated: true } });

      expect(await auth.login("correct horse")).toBe(true);

      expect(auth.authenticated).toBe(true);
      expect(api.get).toHaveBeenCalledTimes(2);
      // Longer than the shared client's 10 s default.
      expect(api.get.mock.calls[1][1].timeout).toBeGreaterThan(10000);
    });

    it.each([
      ["sign-in", true, auth => auth.login("correct horse")],
      ["first-run setup", false, auth => auth.setup("correct horse", "ABCD-EFGH")],
    ])(
      "does not publish %s when the status read is never answered (CLV-526)",
      async (_name, configured, signIn) => {
        const auth = useAuthStore();
        const notifications = useNotificationsStore();
        auth.applyStatus({ configured, authenticated: false });
        api.post.mockResolvedValueOnce({ data: { ok: true, session: "device" } });
        // A refusal that carries a response (a 5xx) is no answer either, and must
        // not reach the forms as if the sign-in itself had been refused.
        api.get
          .mockRejectedValueOnce(new Error("offline"))
          .mockRejectedValueOnce(httpError(503, {}));

        const error = await signIn(auth).catch(err => err);

        expect(error).toBeInstanceOf(Error);
        expect(error.response).toBeUndefined();
        expect(auth.authenticated).toBe(false);
        // The password was accepted, so one exists now: the way on is to sign in.
        expect(auth.status).toBe("locked");
        expect(auth.dialog.open).toBe(false);
        expect(notifications.items).toHaveLength(0);
      }
    );
  });

  describe("action map", () => {
    it("picks reboot copy and the reboot setting", () => {
      const action = actionForUrl("/api/system/reboot");
      expect(action.verb).toBe("reboot");
      expect(action.gerund).toBe("Rebooting Calvin");
      expect(action.settingId).toBe("device-reboot");
      expect(action.title).toBe("Sign in to reboot");
      expect(action.toast).toBe("Signed in. Reboot again to continue.");
    });

    it("picks update copy for update routes", () => {
      const action = actionForUrl("/system/update/status");
      expect(action.verb).toBe("update");
      expect(action.settingId).toBe("maintenance-updates");
    });

    it("falls back to the generic continue copy", () => {
      const action = actionForUrl("/config");
      expect(action.verb).toBe("continue");
      expect(action.title).toBe("Sign in to continue");
      expect(action.toast).toBe("Signed in. Try again to continue.");
      expect(action.settingId).toBe(null);
    });
  });

  it("reads Retry-After from the header, then the body, then falls back to 60", () => {
    expect(
      retryAfterSeconds(httpError(429, { retry_after: 12 }, { headers: { "retry-after": "47" } }))
    ).toBe(47);
    expect(retryAfterSeconds(httpError(429, { retry_after: 12 }))).toBe(12);
    expect(retryAfterSeconds(httpError(429, {}))).toBe(60);
  });
});

describe("auth store: API key routes (CLV-32)", () => {
  it("opens the sign-in dialog for a 401 from /auth/keys, unlike the form routes", () => {
    setActivePinia(createPinia());
    const auth = useAuthStore();
    const error = {
      response: { status: 401, data: { detail: { code: "admin_required" } } },
      config: { url: "/auth/keys" },
    };
    expect(auth.handleUnauthorized(error)).toBe(true);
    expect(auth.dialog.open).toBe(true);
  });

  it("sends the kiosk id with a sign-in so the server gives a kiosk session", async () => {
    sessionStorage.setItem("calvin_kiosk_id", "hall-1");
    const auth = useAuthStore();
    api.post.mockResolvedValueOnce({ data: { ok: true } });
    await auth.login("pw-123456");
    expect(api.post).toHaveBeenCalledWith("/auth/login", {
      password: "pw-123456",
      kiosk: "hall-1",
    });
    sessionStorage.clear();
    api.post.mockResolvedValueOnce({ data: { ok: true } });
    await auth.login("pw-123456");
    expect(api.post).toHaveBeenLastCalledWith("/auth/login", { password: "pw-123456" });
  });

  it("an all-in-one kiosk display (no kiosk id) says display: kiosk (calvin-q4o8)", async () => {
    sessionStorage.setItem("calvin_display_mode", "kiosk");
    const auth = useAuthStore();
    api.post.mockResolvedValueOnce({ data: { ok: true } });
    await auth.login("pw-123456");
    expect(api.post).toHaveBeenCalledWith("/auth/login", {
      password: "pw-123456",
      display: "kiosk",
    });
    sessionStorage.clear();
  });

  it("takes the session kind and idle limit from the status", async () => {
    const auth = useAuthStore();
    auth.applyStatus({ configured: true, authenticated: true, session: "kiosk", idleSeconds: 90 });
    expect(auth.sessionKind).toBe("kiosk");
    expect(auth.idleSeconds).toBe(90);
    auth.applyStatus({ configured: true, authenticated: false });
    expect(auth.sessionKind).toBeNull();
  });

  it("remembers why the session ended until the next sign-in", async () => {
    const auth = useAuthStore();
    auth.applyStatus({ configured: true, authenticated: true });
    api.post.mockResolvedValueOnce({ data: { ok: true } });
    await auth.signOutIdle();
    expect(auth.authenticated).toBe(false);
    expect(auth.signedOutReason).toBe("idle");
    api.post.mockResolvedValueOnce({ data: { ok: true } });
    await auth.login("pw-123456");
    expect(auth.signedOutReason).toBeNull();
  });
});
