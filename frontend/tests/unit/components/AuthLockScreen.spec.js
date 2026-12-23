import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { mount, flushPromises } from "@vue/test-utils";
import { nextTick } from "vue";
import api from "@/services/api";
import { useAuthStore } from "@/stores/auth";
import { useConfigStore } from "@/stores/config";
import { useNotificationsStore } from "@/stores/notifications";
import PhoneSetupCard from "@/components/ui/PhoneSetupCard.vue";
import AuthLockScreen from "@/components/settings/auth/AuthLockScreen.vue";

function httpError(status, detail, options = {}) {
  return {
    response: { status, data: { detail }, headers: options.headers || {} },
    config: { url: options.url || "/auth/login" },
  };
}

function mountLock() {
  return mount(AuthLockScreen, {
    attachTo: document.body,
    global: { stubs: { PhoneSetupCard: true } },
  });
}

describe("AuthLockScreen", () => {
  beforeEach(() => vi.clearAllMocks());
  afterEach(() => {
    vi.useRealTimers();
    window.history.replaceState({}, "", "/");
  });

  it("renders the setup variant when no password is configured", () => {
    const auth = useAuthStore();
    auth.applyStatus({ configured: false, authenticated: false });

    const wrapper = mountLock();

    expect(wrapper.text()).toContain("Choose an admin password");
    expect(wrapper.text()).toContain("Anyone on your network who knows it can change Calvin.");
    expect(wrapper.text()).toContain("Setup code");
    expect(wrapper.text()).toContain("Calvin printed it in its log when it first started.");
    const link = wrapper.get("a[href*='GETTING_STARTED']");
    expect(link.text()).toBe("Where to find it");
    expect(link.attributes("href")).toContain("#first-sign-in");
    expect(link.attributes("target")).toBe("_blank");
    expect(wrapper.text()).toContain("Repeat password");
  });

  it("says why a kiosk session ended on its own (calvin-q4o8)", () => {
    const auth = useAuthStore();
    auth.applyStatus({ configured: true, authenticated: false });
    auth.signedOutReason = "idle";
    expect(mountLock().text()).toContain("Signed out after 5 minutes without touch.");
    auth.signedOutReason = "ended";
    expect(mountLock().text()).toContain(
      "A kiosk signs out after 5 minutes without touch or when its screen sleeps."
    );
    auth.signedOutReason = null;
    expect(mountLock().text()).not.toContain("Signed out");
  });

  it("prefills the code when the server allows it (loopback kiosk)", async () => {
    const auth = useAuthStore();
    auth.applyStatus({ configured: false, authenticated: false });
    api.get.mockResolvedValueOnce({ data: { code: "ABCD-EFGH" } });

    const wrapper = mountLock();
    await flushPromises();

    expect(wrapper.get("#auth-setup-code").element.value).toBe("ABCD-EFGH");
    expect(wrapper.text()).toContain("Filled in from this screen.");
    expect(wrapper.find("[data-test='setup-code-shown']").exists()).toBe(false);
  });

  it("puts the loopback code in the phone hand-off QR", async () => {
    useConfigStore().touchControls = "on";
    const auth = useAuthStore();
    auth.applyStatus({ configured: false, authenticated: false });
    api.get.mockResolvedValueOnce({ data: { code: "ABCD-EFGH" } });

    const wrapper = mountLock();
    await flushPromises();

    expect(wrapper.findComponent(PhoneSetupCard).props("setupCode")).toBe("ABCD-EFGH");
  });

  it("never puts a code in the QR when the server does not allow one", async () => {
    useConfigStore().touchControls = "on";
    const auth = useAuthStore();
    auth.applyStatus({ configured: false, authenticated: false });

    const wrapper = mountLock();
    await flushPromises();

    expect(wrapper.findComponent(PhoneSetupCard).props("setupCode")).toBe("");
  });

  it("prefills from a scanned ?setup= link and strips it from the address bar", async () => {
    window.history.replaceState({}, "", "/settings?setup=ABCD-EFGH&setting=content-calendars");
    const auth = useAuthStore();
    auth.applyStatus({ configured: false, authenticated: false });

    const wrapper = mountLock();
    await flushPromises();

    expect(wrapper.get("#auth-setup-code").element.value).toBe("ABCD-EFGH");
    expect(wrapper.text()).toContain("Filled in from the Calvin screen.");
    expect(window.location.search).not.toContain("setup=");
    expect(window.location.search).toContain("setting=content-calendars");
  });

  it("ignores an invalid ?setup= link", async () => {
    window.history.replaceState({}, "", "/settings?setup=nope");
    const auth = useAuthStore();
    auth.applyStatus({ configured: false, authenticated: false });

    const wrapper = mountLock();
    await flushPromises();

    expect(wrapper.get("#auth-setup-code").element.value).toBe("");
    expect(wrapper.text()).toContain("Calvin printed it in its log when it first started.");
    expect(window.location.search).toContain("setup=nope");
  });

  it("gives the code input the right mobile and length attributes", () => {
    const auth = useAuthStore();
    auth.applyStatus({ configured: false, authenticated: false });

    const wrapper = mountLock();
    const input = wrapper.get("#auth-setup-code");

    expect(input.attributes("autocapitalize")).toBe("characters");
    expect(input.attributes("autocorrect")).toBe("off");
    expect(input.attributes("spellcheck")).toBe("false");
    expect(input.attributes("maxlength")).toBe("9");
  });

  it("renders the sign-in variant when configured but locked", () => {
    const auth = useAuthStore();
    auth.applyStatus({ configured: true, authenticated: false });

    const wrapper = mountLock();

    expect(wrapper.text()).toContain("Sign in to Settings");
    expect(wrapper.text()).not.toContain("Repeat password");
    expect(wrapper.text()).toContain("Forgot the password?");
  });

  it("shows the unreachable state when the status check failed", () => {
    const auth = useAuthStore();
    auth.status = "unreachable";

    const wrapper = mountLock();

    expect(wrapper.text()).toContain("Can't reach Calvin");
    expect(wrapper.find("[data-test='auth-unreachable']").exists()).toBe(true);
    expect(wrapper.text().replace(/\s+/g, " ")).toContain(
      "Settings can't check whether you're signed in. Check that Calvin is running and this device is on the same network."
    );
  });

  it.each([
    ["sign-in", true, { "auth-signin-password": "correct horse" }],
    [
      "first-run setup",
      false,
      {
        "auth-setup-code": "ABCD-EFGH",
        "auth-setup-password": "correct horse",
        "auth-setup-repeat": "correct horse",
      },
    ],
  ])(
    "stays signed out while %s is unconfirmed, then shows one error for a lost cookie (CLV-526)",
    async (_name, configured, fields) => {
      const auth = useAuthStore();
      const notifications = useNotificationsStore();
      auth.applyStatus({ configured, authenticated: false });
      let answerStatus;
      api.get.mockImplementation(url =>
        url === "/auth/status"
          ? new Promise(resolve => (answerStatus = resolve))
          : Promise.resolve({ data: {} })
      );
      api.post.mockResolvedValueOnce({ data: { ok: true, session: "device" } });
      const wrapper = mountLock();

      for (const [id, value] of Object.entries(fields)) await wrapper.get(`#${id}`).setValue(value);
      await wrapper.get("form").trigger("submit");
      await flushPromises();

      // Settings swaps the lock screen for its sections on this flag, and their
      // admin reads would open the second sign-in prompt.
      expect(auth.authenticated).toBe(false);

      answerStatus({ data: { configured: true, authenticated: false } });
      await flushPromises();

      expect(auth.authenticated).toBe(false);
      expect(auth.status).toBe("locked");
      expect(auth.dialog.open).toBe(false);
      expect(notifications.items.map(item => item.severity)).toEqual(["error"]);
      api.get.mockReset();
    }
  );

  describe("after a sign-in that cannot be confirmed (calvin-fk7q)", () => {
    const setupFields = {
      "auth-setup-code": "ABCD-EFGH",
      "auth-setup-password": "correct horse",
      "auth-setup-repeat": "correct horse",
    };

    async function submitWith(wrapper, fields) {
      for (const [id, value] of Object.entries(fields)) await wrapper.get(`#${id}`).setValue(value);
      // The person is typing in the last field when they press Enter.
      wrapper.get(`#${Object.keys(fields).at(-1)}`).element.focus();
      const sent = wrapper.get("form").trigger("submit");
      dropFocus();
      await sent;
      await flushPromises();
    }

    // A browser drops focus to the page when the focused field is disabled for
    // the request; jsdom does not, so do it while the request is out.
    function dropFocus() {
      document.activeElement.blur();
      expect(document.activeElement).toBe(document.body);
    }

    afterEach(() => {
      api.get.mockReset();
      document.body.innerHTML = "";
    });

    it("puts focus back on the password after a lost cookie", async () => {
      const auth = useAuthStore();
      auth.applyStatus({ configured: true, authenticated: false });
      api.post.mockResolvedValueOnce({ data: { ok: true, session: "device" } });
      api.get.mockResolvedValueOnce({ data: { configured: true, authenticated: false } });
      const wrapper = mountLock();

      await submitWith(wrapper, { "auth-signin-password": "correct horse" });

      expect(document.activeElement).toBe(wrapper.get("#auth-signin-password").element);
    });

    it("puts focus back on the password when the status read goes unanswered", async () => {
      const auth = useAuthStore();
      auth.applyStatus({ configured: true, authenticated: false });
      api.post.mockResolvedValueOnce({ data: { ok: true, session: "device" } });
      api.get.mockRejectedValue(new Error("timeout"));
      const wrapper = mountLock();

      await submitWith(wrapper, { "auth-signin-password": "correct horse" });

      expect(wrapper.text()).toContain("Couldn't reach Calvin.");
      expect(document.activeElement).toBe(wrapper.get("#auth-signin-password").element);
    });

    it("focuses the sign-in password once first-run setup moves on to sign-in", async () => {
      const auth = useAuthStore();
      auth.applyStatus({ configured: false, authenticated: false });
      api.post.mockResolvedValueOnce({ data: { ok: true, session: "device" } });
      api.get.mockRejectedValue(new Error("timeout"));
      const wrapper = mountLock();

      await submitWith(wrapper, setupFields);

      expect(wrapper.text()).toContain("Sign in to Settings");
      expect(document.activeElement).toBe(wrapper.get("#auth-signin-password").element);
    });

    // WebKit on Linux focuses a clicked button, and takes focus off a disabled
    // one only at its next rendering update. An answer that beats that update
    // leaves focus on the submit button, as jsdom always does (calvin-vtep).
    it.each([
      ["after a lost cookie", () => Promise.resolve({ data: { authenticated: false } })],
      ["when the status read goes unanswered", () => Promise.reject(new Error("timeout"))],
    ])("takes focus from a Sign in button that never lost it %s", async (_name, status) => {
      const auth = useAuthStore();
      auth.applyStatus({ configured: true, authenticated: false });
      api.post.mockResolvedValueOnce({ data: { ok: true, session: "device" } });
      api.get.mockImplementation(status);
      const wrapper = mountLock();
      await wrapper.get("#auth-signin-password").setValue("correct horse");
      wrapper.get("button[type='submit']").element.focus();

      await wrapper.get("form").trigger("submit");
      await flushPromises();

      expect(document.activeElement).toBe(wrapper.get("#auth-signin-password").element);
    });

    it("leaves the password unfocused on touch, so no keyboard pops up", async () => {
      useConfigStore().touchControls = "on";
      const auth = useAuthStore();
      auth.applyStatus({ configured: true, authenticated: false });
      api.post.mockResolvedValueOnce({ data: { ok: true, session: "device" } });
      api.get.mockRejectedValue(new Error("timeout"));
      const wrapper = mountLock();

      await submitWith(wrapper, { "auth-signin-password": "correct horse" });

      expect(wrapper.text()).toContain("Couldn't reach Calvin.");
      expect(document.activeElement).toBe(document.body);
    });

    it("keeps the field a failed validation or wrong code asked for", async () => {
      const auth = useAuthStore();
      auth.applyStatus({ configured: false, authenticated: false });
      api.post.mockRejectedValueOnce(httpError(403, { code: "bad_setup_code" }));
      const wrapper = mountLock();

      await submitWith(wrapper, setupFields);

      expect(document.activeElement).toBe(wrapper.get("#auth-setup-code").element);
    });

    it("tells first-run setup that the password is set", async () => {
      const auth = useAuthStore();
      auth.applyStatus({ configured: false, authenticated: false });
      api.post.mockResolvedValueOnce({ data: { ok: true, session: "device" } });
      api.get.mockRejectedValue(new Error("timeout"));
      const wrapper = mountLock();

      await submitWith(wrapper, setupFields);

      expect(wrapper.get(".auth-card__notice").text()).toBe(
        "Your admin password is set. Sign in with it once Calvin answers."
      );
    });

    it("says the password is set in the ok tone, not the warn one (calvin-bi4f n1)", async () => {
      const auth = useAuthStore();
      auth.applyStatus({ configured: false, authenticated: false });
      api.post.mockResolvedValueOnce({ data: { ok: true, session: "device" } });
      api.get.mockRejectedValue(new Error("timeout"));
      const wrapper = mountLock();

      await submitWith(wrapper, setupFields);

      const notice = wrapper.get(".auth-card__notice");
      expect(notice.classes()).toContain("inline-note--ok");
      expect(notice.classes()).not.toContain("inline-note--warn");
    });

    it("does not say the password is set when a plain sign-in goes unanswered", async () => {
      const auth = useAuthStore();
      auth.applyStatus({ configured: true, authenticated: false });
      api.post.mockResolvedValueOnce({ data: { ok: true, session: "device" } });
      api.get.mockRejectedValue(new Error("timeout"));
      const wrapper = mountLock();

      await submitWith(wrapper, { "auth-signin-password": "correct horse" });

      expect(wrapper.text()).not.toContain("Your admin password is set.");
    });

    it("says Calvin is slow to answer while the status read is retried", async () => {
      const auth = useAuthStore();
      auth.applyStatus({ configured: true, authenticated: false });
      api.post.mockResolvedValueOnce({ data: { ok: true, session: "device" } });
      let answerRetry;
      api.get
        .mockRejectedValueOnce(new Error("timeout"))
        .mockImplementationOnce(() => new Promise(resolve => (answerRetry = resolve)));
      const wrapper = mountLock();

      await wrapper.get("#auth-signin-password").setValue("correct horse");
      await wrapper.get("form").trigger("submit");
      await vi.waitFor(() => expect(auth.confirmSlow).toBe(true));
      await nextTick();

      expect(wrapper.get(".auth-card__live").text()).toBe("Still waiting for Calvin…");
      expect(wrapper.get("button[type='submit']").text()).toContain("Still waiting for Calvin…");

      answerRetry({ data: { configured: true, authenticated: true } });
      await flushPromises();
    });
  });

  it("validates the setup fields on submit before sending a request", async () => {
    const auth = useAuthStore();
    auth.applyStatus({ configured: false, authenticated: false });
    const wrapper = mountLock();

    await wrapper.get("#auth-setup-code").setValue("ABCD-EFGH");
    await wrapper.get("#auth-setup-password").setValue("short");
    await wrapper.get("#auth-setup-repeat").setValue("short");
    await wrapper.get("form").trigger("submit");
    await flushPromises();

    expect(wrapper.text()).toContain("Use at least 8 characters.");
    expect(api.post).not.toHaveBeenCalled();
  });

  it("requires the setup code before sending a request", async () => {
    const auth = useAuthStore();
    auth.applyStatus({ configured: false, authenticated: false });
    const wrapper = mountLock();

    await wrapper.get("#auth-setup-password").setValue("correct horse");
    await wrapper.get("#auth-setup-repeat").setValue("correct horse");
    await wrapper.get("form").trigger("submit");
    await flushPromises();

    expect(wrapper.text()).toContain("Enter the setup code.");
    expect(api.post).not.toHaveBeenCalled();
  });

  it("sends the setup code with the new password", async () => {
    const auth = useAuthStore();
    auth.applyStatus({ configured: false, authenticated: false });
    api.post.mockResolvedValueOnce({ data: { ok: true } });
    const wrapper = mountLock();

    await wrapper.get("#auth-setup-code").setValue("ABCD-EFGH");
    await wrapper.get("#auth-setup-password").setValue("correct horse");
    await wrapper.get("#auth-setup-repeat").setValue("correct horse");
    await wrapper.get("form").trigger("submit");
    await flushPromises();

    expect(api.post).toHaveBeenCalledWith("/auth/setup", {
      password: "correct horse",
      code: "ABCD-EFGH",
    });
  });

  it("shows a field error for a wrong setup code", async () => {
    const auth = useAuthStore();
    auth.applyStatus({ configured: false, authenticated: false });
    api.post.mockRejectedValueOnce(httpError(403, { code: "bad_setup_code" }));
    const wrapper = mountLock();

    await wrapper.get("#auth-setup-code").setValue("AAAA-BBBB");
    await wrapper.get("#auth-setup-password").setValue("correct horse");
    await wrapper.get("#auth-setup-repeat").setValue("correct horse");
    await wrapper.get("form").trigger("submit");
    await flushPromises();

    expect(wrapper.text()).toContain("That's not the setup code.");
    expect(wrapper.get("#auth-setup-code").element.value).toBe("AAAA-BBBB");
  });

  it("uses the setup wording when rate limited", async () => {
    vi.useFakeTimers();
    const auth = useAuthStore();
    auth.applyStatus({ configured: false, authenticated: false });
    api.post.mockRejectedValueOnce(
      httpError(429, { code: "rate_limited", retry_after: 3 }, { headers: { "retry-after": "3" } })
    );
    const wrapper = mountLock();

    await wrapper.get("#auth-setup-code").setValue("AAAA-BBBB");
    await wrapper.get("#auth-setup-password").setValue("correct horse");
    await wrapper.get("#auth-setup-repeat").setValue("correct horse");
    await wrapper.get("form").trigger("submit");
    await flushPromises();

    expect(wrapper.text()).toContain("Too many wrong tries. Try again in 0:03.");
    expect(wrapper.text()).not.toContain("Too many wrong passwords.");
    expect(wrapper.get("#auth-setup-code").attributes("disabled")).toBeDefined();
  });

  it("switches setup to sign-in with the warn banner on 409", async () => {
    const auth = useAuthStore();
    auth.applyStatus({ configured: false, authenticated: false });
    api.post.mockRejectedValueOnce(httpError(409, { code: "already_configured" }));
    const wrapper = mountLock();

    await wrapper.get("#auth-setup-code").setValue("ABCD-EFGH");
    await wrapper.get("#auth-setup-password").setValue("correct horse");
    await wrapper.get("#auth-setup-repeat").setValue("correct horse");
    await wrapper.get("form").trigger("submit");
    await flushPromises();

    expect(wrapper.text()).toContain("Sign in to Settings");
    expect(wrapper.text()).toContain(
      "Someone else set the admin password a moment ago. Sign in with it, or ask them for it."
    );
    expect(auth.status).toBe("locked");
  });

  it("keeps a wrong password, shows the field error and refocuses it", async () => {
    const auth = useAuthStore();
    auth.applyStatus({ configured: true, authenticated: false });
    api.post.mockRejectedValueOnce(httpError(401, { code: "bad_password" }));
    const wrapper = mountLock();

    await wrapper.get("#auth-signin-password").setValue("hunter22");
    await wrapper.get("form").trigger("submit");
    await flushPromises();

    expect(wrapper.text()).toContain("That's not the admin password.");
    expect(wrapper.get("#auth-signin-password").element.value).toBe("hunter22");
    expect(document.activeElement).toBe(wrapper.get("#auth-signin-password").element);
  });

  it("disables the form on 429 and re-enables it when the countdown ends", async () => {
    vi.useFakeTimers();
    const auth = useAuthStore();
    auth.applyStatus({ configured: true, authenticated: false });
    api.post.mockRejectedValueOnce(
      httpError(429, { code: "rate_limited", retry_after: 3 }, { headers: { "retry-after": "3" } })
    );
    const wrapper = mountLock();

    await wrapper.get("#auth-signin-password").setValue("wrong");
    await wrapper.get("form").trigger("submit");
    await flushPromises();

    expect(wrapper.text()).toContain("Too many wrong passwords. Try again in 0:03.");
    expect(wrapper.get("#auth-signin-password").attributes("disabled")).toBeDefined();
    expect(wrapper.get(".password-field__toggle").attributes("disabled")).toBeUndefined();

    vi.advanceTimersByTime(3000);
    await nextTick();

    expect(wrapper.text()).not.toContain("Too many wrong passwords.");
    expect(wrapper.get("#auth-signin-password").attributes("disabled")).toBeUndefined();
  });

  it("switches back to setup when login answers setup_required", async () => {
    const auth = useAuthStore();
    auth.applyStatus({ configured: true, authenticated: false });
    api.post.mockRejectedValueOnce(httpError(401, { code: "setup_required" }));
    const wrapper = mountLock();

    await wrapper.get("#auth-signin-password").setValue("whatever");
    await wrapper.get("form").trigger("submit");
    await flushPromises();

    expect(wrapper.text()).toContain("Choose an admin password");
    expect(wrapper.text()).toContain("Calvin's admin password was reset. Choose a new one.");
  });

  it("shows the network banner and keeps the typed values", async () => {
    const auth = useAuthStore();
    auth.applyStatus({ configured: true, authenticated: false });
    api.post.mockRejectedValueOnce(new Error("offline"));
    const wrapper = mountLock();

    await wrapper.get("#auth-signin-password").setValue("typed-password");
    await wrapper.get("form").trigger("submit");
    await flushPromises();

    expect(wrapper.text()).toContain("Couldn't reach Calvin. Check the connection and try again.");
    expect(wrapper.get("#auth-signin-password").element.value).toBe("typed-password");
  });
});
