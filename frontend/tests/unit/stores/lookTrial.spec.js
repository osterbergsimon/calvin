import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { createPinia, setActivePinia } from "pinia";
import { useLookTrialStore } from "@/stores/lookTrial";

describe("look trial", () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    vi.useFakeTimers();
  });
  afterEach(() => vi.useRealTimers());

  it("goes back by itself after 15 seconds without keeping", () => {
    const trial = useLookTrialStore();
    const onKeep = vi.fn();
    const onRevert = vi.fn();
    trial.start({ id: "plum" }, { onKeep, onRevert });

    vi.advanceTimersByTime(14000);
    expect(trial.theme).not.toBeNull();
    expect(trial.secondsLeft).toBe(1);

    vi.advanceTimersByTime(1000);
    expect(trial.theme).toBeNull();
    expect(onRevert).toHaveBeenCalledOnce();
    expect(onKeep).not.toHaveBeenCalled();
  });

  it("keeps the look on screen while saving, and the clock cannot revert it", async () => {
    const trial = useLookTrialStore();
    let finish;
    const onRevert = vi.fn();
    trial.start({ id: "plum" }, { onKeep: () => new Promise(r => (finish = r)), onRevert });

    const kept = trial.keep();
    vi.advanceTimersByTime(60000);
    trial.revert();
    expect(trial.theme).not.toBeNull();

    finish();
    await kept;
    expect(trial.theme).toBeNull();
    expect(onRevert).not.toHaveBeenCalled();
  });
});
