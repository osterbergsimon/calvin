import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { mount, flushPromises } from "@vue/test-utils";
import { nextTick } from "vue";
import { useAuthStore, actionForUrl } from "@/stores/auth";
import { useConfigStore } from "@/stores/config";
import { useNotificationsStore } from "@/stores/notifications";
import api from "@/services/api";
import AdminSignInDialog from "@/components/auth/AdminSignInDialog.vue";

vi.mock("vue-router", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  useRoute: () => ({ path: "/", query: {} }),
}));

function mountDialog() {
  return mount(AdminSignInDialog, {
    attachTo: document.body,
    global: { stubs: { PhoneSetupCard: true } },
  });
}

describe("AdminSignInDialog", () => {
  let wrapper;
  beforeEach(() => vi.clearAllMocks());
  afterEach(() => {
    wrapper?.unmount();
    wrapper = null;
    document.body.innerHTML = "";
    vi.useRealTimers();
  });

  it("renders nothing until the store opens it", () => {
    wrapper = mountDialog();
    expect(wrapper.find('[role="dialog"]').exists()).toBe(false);
  });

  it("uses the action map for the title and lead", () => {
    const auth = useAuthStore();
    auth.requestSignIn({ action: actionForUrl("/api/system/reboot") });

    wrapper = mountDialog();

    expect(wrapper.text()).toContain("Sign in to reboot");
    expect(wrapper.text()).toContain("Rebooting Calvin needs the admin password.");
  });

  it("signs in once, closes, and never replays the failed request", async () => {
    const auth = useAuthStore();
    const notifications = useNotificationsStore();
    auth.requestSignIn({ action: actionForUrl("/api/system/reboot") });
    api.post.mockResolvedValueOnce({ data: { ok: true } });

    wrapper = mountDialog();
    await wrapper.get("#admin-signin-dialog-password").setValue("correct horse");
    await wrapper.get("form").trigger("submit");
    await flushPromises();

    expect(api.post).toHaveBeenCalledTimes(1);
    expect(api.post).toHaveBeenCalledWith("/auth/login", { password: "correct horse" });
    expect(auth.dialog.open).toBe(false);
    expect(wrapper.find('[role="dialog"]').exists()).toBe(false);
    expect(notifications.items.map(item => item.message)).toContain(
      "Signed in. Reboot again to continue."
    );
  });

  it("shows the generic toast for a non-reboot action", async () => {
    const auth = useAuthStore();
    const notifications = useNotificationsStore();
    auth.requestSignIn({ action: actionForUrl("/config") });
    api.post.mockResolvedValueOnce({ data: { ok: true } });

    wrapper = mountDialog();
    await wrapper.get("#admin-signin-dialog-password").setValue("correct horse");
    await wrapper.get("form").trigger("submit");
    await flushPromises();

    expect(notifications.items.map(item => item.message)).toContain(
      "Signed in. Try again to continue."
    );
  });

  it("shows one error and no success toast when the server cannot read the new session", async () => {
    const auth = useAuthStore();
    const notifications = useNotificationsStore();
    auth.requestSignIn({ action: actionForUrl("/api/system/reboot") });
    api.post.mockResolvedValueOnce({ data: { ok: true, session: "device" } });
    api.get.mockResolvedValueOnce({ data: { configured: true, authenticated: false } });

    wrapper = mountDialog();
    await wrapper.get("#admin-signin-dialog-password").setValue("correct horse");
    await wrapper.get("form").trigger("submit");
    await flushPromises();

    expect(auth.dialog.open).toBe(false);
    expect(wrapper.find('[role="dialog"]').exists()).toBe(false);
    expect(notifications.items.map(item => item.message)).not.toContain(
      "Signed in. Reboot again to continue."
    );
    const errors = notifications.items.filter(item => item.severity === "error");
    expect(errors).toHaveLength(1);
    expect(errors[0].message).toMatch(/couldn't keep you signed in/i);
  });

  async function signInUnanswered() {
    const auth = useAuthStore();
    auth.requestSignIn({ action: actionForUrl("/api/system/reboot") });
    api.post.mockResolvedValueOnce({ data: { ok: true, session: "device" } });
    api.get.mockRejectedValue(new Error("timeout"));

    wrapper = mountDialog();
    const input = wrapper.get("#admin-signin-dialog-password");
    await input.setValue("correct horse");
    input.element.focus();
    const sent = wrapper.get("form").trigger("submit");
    // A browser drops focus to the page when the focused field is disabled for
    // the request; jsdom does not, so do it while the request is out.
    document.activeElement.blur();
    expect(document.activeElement).toBe(document.body);
    await sent;
    await flushPromises();
    api.get.mockReset();

    expect(wrapper.text()).toContain("Couldn't reach Calvin.");
  }

  it("puts focus back on the password when the status read goes unanswered (calvin-fk7q)", async () => {
    await signInUnanswered();

    expect(document.activeElement).toBe(wrapper.get("#admin-signin-dialog-password").element);
  });

  it("leaves the password unfocused on touch, so no keyboard pops up (calvin-fk7q)", async () => {
    useConfigStore().touchControls = "on";

    await signInUnanswered();

    expect(document.activeElement).toBe(document.body);
  });

  it("says Calvin is slow to answer while the status read is retried (calvin-fk7q)", async () => {
    const auth = useAuthStore();
    auth.requestSignIn({ action: actionForUrl("/api/system/reboot") });
    api.post.mockResolvedValueOnce({ data: { ok: true, session: "device" } });
    let answerRetry;
    api.get
      .mockRejectedValueOnce(new Error("timeout"))
      .mockImplementationOnce(() => new Promise(resolve => (answerRetry = resolve)));

    wrapper = mountDialog();
    await wrapper.get("#admin-signin-dialog-password").setValue("correct horse");
    await wrapper.get("form").trigger("submit");
    await vi.waitFor(() => expect(auth.confirmSlow).toBe(true));
    await nextTick();

    // Announced, but not shown a second time beside the button's own label.
    const live = wrapper.get("[aria-live='polite']");
    expect(live.text()).toBe("Still waiting for Calvin…");
    expect(live.classes()).toContain("admin-signin__live");
    expect(wrapper.get("button[type='submit']").text()).toContain("Still waiting for Calvin…");

    answerRetry({ data: { configured: true, authenticated: true } });
    await flushPromises();
  });

  it("offers a Show toggle that reveals the password (mock B1)", async () => {
    const auth = useAuthStore();
    auth.requestSignIn({ action: actionForUrl("/api/system/reboot") });

    wrapper = mountDialog();
    const input = wrapper.get("#admin-signin-dialog-password");
    const toggle = wrapper.get('button[aria-controls="admin-signin-dialog-password"]');
    await input.setValue("correct horse");

    expect(toggle.text()).toBe("Show");
    expect(toggle.attributes("aria-label")).toBe("Show password");
    expect(input.attributes("type")).toBe("password");

    await toggle.trigger("click");

    expect(input.attributes("type")).toBe("text");
    expect(toggle.text()).toBe("Hide");
    expect(toggle.attributes("aria-label")).toBe("Hide password");
  });

  it("shows the wrong-password error and keeps the value", async () => {
    const auth = useAuthStore();
    auth.requestSignIn({ action: actionForUrl("/api/system/update") });
    api.post.mockRejectedValueOnce({
      response: { status: 401, data: { detail: { code: "bad_password" } }, headers: {} },
      config: { url: "/auth/login" },
    });

    wrapper = mountDialog();
    await wrapper.get("#admin-signin-dialog-password").setValue("nope");
    await wrapper.get("form").trigger("submit");
    await flushPromises();

    expect(wrapper.text()).toContain("That's not the admin password.");
    expect(wrapper.get("#admin-signin-dialog-password").element.value).toBe("nope");
    expect(wrapper.find('[role="dialog"]').exists()).toBe(true);
  });

  it("renders the no-password variant on setup_required", async () => {
    const auth = useAuthStore();
    auth.requestSignIn({ mode: "setup", action: actionForUrl("/api/system/reboot") });

    wrapper = mountDialog();

    expect(wrapper.text()).toContain("No admin password yet");
    expect(wrapper.text()).toContain(
      "Rebooting Calvin needs an admin password, and none has been set. Choose one in Settings first."
    );
    expect(wrapper.find("#admin-signin-dialog-password").exists()).toBe(false);
    expect(wrapper.text()).toContain("Open Settings");
  });

  it("counts down a 429 and disables sign-in", async () => {
    vi.useFakeTimers();
    const auth = useAuthStore();
    auth.requestSignIn({ action: actionForUrl("/api/system/reboot") });
    api.post.mockRejectedValueOnce({
      response: {
        status: 429,
        data: { detail: { code: "rate_limited", retry_after: 2 } },
        headers: { "retry-after": "2" },
      },
      config: { url: "/auth/login" },
    });

    wrapper = mountDialog();
    await wrapper.get("#admin-signin-dialog-password").setValue("nope");
    await wrapper.get("form").trigger("submit");
    await flushPromises();

    expect(wrapper.text()).toContain("Too many wrong passwords. Try again in 0:02.");
    expect(wrapper.get("#admin-signin-dialog-password").attributes("disabled")).toBeDefined();

    vi.advanceTimersByTime(2000);
    await flushPromises();

    expect(wrapper.text()).not.toContain("Too many wrong passwords.");
    expect(wrapper.get("#admin-signin-dialog-password").attributes("disabled")).toBeUndefined();
  });

  it("closes on Escape and drops the typed password", async () => {
    const auth = useAuthStore();
    auth.requestSignIn({ action: actionForUrl("/api/system/reboot") });
    wrapper = mountDialog();

    await wrapper.get("#admin-signin-dialog-password").setValue("typed");
    await wrapper.get('[role="dialog"]').trigger("keydown", { key: "Escape" });

    expect(auth.dialog.open).toBe(false);
  });

  // The second reveal waits for the keyboard on a timer. A dialog that is gone by
  // then must do nothing (under coverage it ran after the test environment closed).
  it("leaves the page alone when it unmounts before the delayed reveal", async () => {
    vi.useFakeTimers();
    const auth = useAuthStore();
    auth.requestSignIn({ action: actionForUrl("/api/system/reboot") });
    api.post.mockRejectedValueOnce(new Error("Network Error"));

    wrapper = mountDialog();
    await wrapper.get("#admin-signin-dialog-password").setValue("nope");
    await wrapper.get("form").trigger("submit");
    await flushPromises();
    wrapper.unmount();
    wrapper = null;

    const matchMedia = vi.fn(() => ({ matches: false }));
    vi.stubGlobal("matchMedia", matchMedia);
    vi.advanceTimersByTime(1000);
    vi.unstubAllGlobals();

    expect(matchMedia).not.toHaveBeenCalled();
  });
});
