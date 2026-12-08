<template>
  <!-- Hidden when the countries can't be listed (an old server). -->
  <template v-if="countries">
    <SettingRow
      label="Holidays"
      description="Marks holidays and customary days off on the calendar, with their names."
    >
      <SelectPill
        :model-value="country"
        :options="countryOptions"
        :display-label="country && !selected ? country : ''"
        searchable
        search-label="Search countries"
        aria-label="Holidays"
        @update:model-value="chooseCountry"
      />
    </SettingRow>
    <SettingRow
      v-if="selected?.regions.length"
      label="Region"
      description="Some holidays are only kept in part of the country."
    >
      <SelectPill
        :model-value="region"
        :options="regionOptions"
        :searchable="regionOptions.length > 10"
        search-label="Search regions"
        aria-label="Region"
        @update:model-value="v => emit('update:config', { holidaysRegion: v })"
      />
    </SettingRow>
  </template>
</template>

<script setup>
import { computed } from "vue";
import SettingRow from "@/components/settings/shell/SettingRow.vue";
import SelectPill from "@/components/ui/SelectPill.vue";
import { countryForTimezone } from "@/utils/holidaySuggestion";

const SUGGESTED = "suggested:";

const props = defineProps({
  countries: { type: Array, default: null },
  country: { type: String, default: null },
  region: { type: String, default: null },
  timezone: { type: String, default: null },
});
const emit = defineEmits(["update:config"]);

const selected = computed(() => props.countries?.find(c => c.code === props.country) ?? null);

const countryOptions = computed(() => {
  const list = props.countries ?? [];
  const suggestion = props.country ? null : countryForTimezone(props.timezone, list);
  return [
    { value: null, label: "Off" },
    ...(suggestion
      ? [{ value: SUGGESTED + suggestion.code, label: `${suggestion.name} (your time zone)` }]
      : []),
    ...list.map(c => ({ value: c.code, label: c.name })),
  ];
});

const regionOptions = computed(() => [
  { value: null, label: "Whole country" },
  ...(selected.value?.regions ?? []).map(r => ({ value: r.code, label: r.name })),
]);

const chooseCountry = value => {
  const code = value?.startsWith(SUGGESTED) ? value.slice(SUGGESTED.length) : value;
  if (code === props.country) return;
  emit("update:config", { holidaysCountry: code, holidaysRegion: null });
};
</script>
