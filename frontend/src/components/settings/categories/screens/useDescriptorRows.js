import { computed } from "vue";
import { visibleDescriptors } from "@/utils/screenOverrides";

// A section drawn from the setting descriptors: each row reads this screen's
// override over the household value and writes the whole override layer back
// through `props.save`.
export function useDescriptorRows(
  descriptors,
  props,
  fallback = descriptor => props.config[descriptor.key] ?? descriptor.defaultValue
) {
  const overridden = computed(() =>
    Object.fromEntries(
      descriptors.map(descriptor => [descriptor.key, descriptor.key in props.overrides])
    )
  );
  const values = computed(() =>
    Object.fromEntries(
      descriptors.map(descriptor => [
        descriptor.key,
        descriptor.key in props.overrides ? props.overrides[descriptor.key] : fallback(descriptor),
      ])
    )
  );
  const visible = computed(() => visibleDescriptors(descriptors, values.value));

  function set(key, value) {
    props.save({ ...props.overrides, [key]: value }, key);
  }
  function reset(key) {
    const next = { ...props.overrides };
    delete next[key];
    props.save(next, key);
  }

  return { overridden, values, visible, set, reset };
}
