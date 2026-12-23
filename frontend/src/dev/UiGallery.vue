<template>
  <div
    ref="galleryEl"
    class="ui-gallery"
    :class="{ dark: preset.dark }"
    :style="preset.vars"
    :data-theme="themeName"
    :data-mode="mode"
    data-test="ui-gallery"
  >
    <header class="ui-gallery__bar">
      <h1 class="ui-gallery__title">Calvin UI gallery</h1>
      <div class="ui-gallery__controls">
        <SegmentedControl v-model="themeName" :options="GALLERY_THEME_OPTIONS" aria-label="Theme" />
        <SegmentedControl v-model="mode" :options="GALLERY_MODE_OPTIONS" aria-label="Mode" />
      </div>
    </header>

    <main class="ui-gallery__body">
      <section class="ui-gallery__section" data-test="gallery-button">
        <h2 class="ui-gallery__heading">Button</h2>
        <p class="ui-gallery__note">
          The one text button. Primary is orange (one per view region); secondary is the default.
          Danger is the text tone — fill it only inside a destructive confirm. Link is an inline
          text action. md uses the control height, sm the touch target.
        </p>

        <h3 class="ui-gallery__group">Variants · md</h3>
        <div class="ui-gallery__row">
          <Button variant="primary">Add a source</Button>
          <Button>Cancel</Button>
          <Button variant="ghost">Not now</Button>
          <Button variant="danger">Delete</Button>
          <Button variant="link">Where to find it</Button>
        </div>

        <h3 class="ui-gallery__group">Variants · sm</h3>
        <div class="ui-gallery__row">
          <Button variant="primary" size="sm">Install</Button>
          <Button size="sm">Test connection</Button>
          <Button variant="ghost" size="sm">Not now</Button>
          <Button variant="danger" size="sm">Remove</Button>
          <Button variant="link" size="sm">See details in Plugins ›</Button>
        </div>

        <h3 class="ui-gallery__group">States</h3>
        <div class="ui-gallery__row">
          <Button variant="primary" disabled>Can't add yet</Button>
          <Button disabled>Disabled</Button>
          <Button variant="primary" loading loading-label="Saving…">Save</Button>
          <Button loading loading-label="Testing…">Test connection</Button>
        </div>

        <h3 class="ui-gallery__group">Icon</h3>
        <div class="ui-gallery__row">
          <Button variant="primary" :icon="mdiCheck">Added</Button>
          <Button :icon="mdiRefresh">Try again</Button>
          <Button variant="primary" icon-only :icon="mdiCheck" label="Mark added" />
          <Button icon-only :icon="mdiRefresh" label="Try again" />
        </div>
      </section>

      <section class="ui-gallery__section" data-test="gallery-text-field">
        <h2 class="ui-gallery__heading">TextField</h2>
        <p class="ui-gallery__note">
          One text input: label, 48px box, hint or error line. Secrets use PasswordField, numbers
          use NumberStepper. The focused field below shows the focus ring.
        </p>

        <h3 class="ui-gallery__group">States</h3>
        <div class="ui-gallery__grid">
          <TextField v-model="text" label="Display name" placeholder="Kitchen" />
          <TextField
            v-model="text"
            label="Calendar address"
            hint="The full webcal address from your provider."
          />
          <TextField
            v-model="text"
            label="Calendar address"
            error="That address didn't respond."
            data-test="gallery-text-field-focus"
          />
          <TextField v-model="text" label="Display name" disabled />
        </div>
      </section>

      <section class="ui-gallery__section" data-test="gallery-inline-note">
        <h2 class="ui-gallery__heading">InlineNote</h2>
        <p class="ui-gallery__note">
          The one-line note under a row: a hint, a warning, an error or a confirmation. Status is
          never colour alone — ok, warn and err add a decorative icon and the word carries the
          meaning; neutral stays iconless. An action can sit on the same line.
        </p>

        <div class="ui-gallery__stack">
          <InlineNote>Synced just now.</InlineNote>
          <InlineNote tone="ok">All three sources are working.</InlineNote>
          <InlineNote tone="warn">Changes take effect after a restart.</InlineNote>
          <InlineNote tone="err">That address didn't respond.</InlineNote>
          <InlineNote tone="warn">
            This screen has no content yet.
            <template #action><Button variant="link" size="sm">Choose content</Button></template>
          </InlineNote>
        </div>
        <div class="ui-gallery__stack" data-test="gallery-status-lines">
          <p class="ui-gallery__note">
            Status lines: empty (takes no room), with a message, and the Default row's note.
          </p>
          <InlineNote status :show="false">Not drawn.</InlineNote>
          <InlineNote status tone="ok">Saved.</InlineNote>
          <DefaultEditNote
            :note="{ key: 'orientation', names: ['Hallway'] }"
            setting="orientation"
          />
          <div class="ui-gallery__row">
            <IconButton label="View options" :icon="mdiDotsHorizontal" />
            <IconButton label="View options" :icon="mdiDotsHorizontal" active />
          </div>
        </div>
      </section>

      <section class="ui-gallery__section" data-test="gallery-card">
        <h2 class="ui-gallery__heading">Card</h2>
        <p class="ui-gallery__note">
          A raised surface inside a page or another card, at the card radius. It carries a title and
          one action at most; panels and list rows have their own blocks.
        </p>

        <div class="ui-gallery__grid">
          <Card title="Connection">
            <template #action><Button size="sm">Refresh</Button></template>
            <InlineNote tone="ok">Connected to the plugin repository.</InlineNote>
          </Card>
          <Card>
            <p class="ui-gallery__text">
              A plain card for content that needs its own surface, with no heading of its own.
            </p>
          </Card>
        </div>
      </section>

      <section class="ui-gallery__section" data-test="gallery-theme-shape">
        <h2 class="ui-gallery__heading">Theme shape</h2>
        <p class="ui-gallery__note">
          What a theme_api 3 theme may set besides colours. Corners: Sharp, Soft (Calvin's own) and
          Round, each a set of the radius roles on a card with a list row and a button, and on a
          settings section with a stepper, a segmented control, a tag and an icon button. Text
          scale: the dashboard's region label at this screen's size and the clock bar's time and
          date, times 0.9, 1 and 1.15. Font: the Font row with no theme font, then on the Default
          screen and on a screen that follows Default when the theme sets the font.
        </p>

        <div class="ui-gallery__grid">
          <div
            v-for="corners in galleryCornerPresets"
            :key="corners.id"
            class="ui-gallery__shape"
            :style="corners.vars"
            :data-corners="corners.id"
          >
            <Card :title="corners.label">
              <template #action><Button size="sm">Change</Button></template>
              <ListRow :lead="mdiMonitor" name="Hallway screen" :meta="['Kiosk']" />
            </Card>
            <SettingsSection
              :id="`gallery-shape-${corners.id}`"
              :title="`${corners.label} section`"
            >
              <div class="ui-gallery__shape-controls">
                <NumberStepper
                  :model-value="3"
                  :min="0"
                  :max="9"
                  :aria-label="`Columns, ${corners.label}`"
                />
                <SegmentedControl
                  model-value="week"
                  :options="galleryShapeViews"
                  :aria-label="`View, ${corners.label}`"
                />
                <Tag tone="ok">Online</Tag>
                <IconButton
                  shape="square"
                  size="md"
                  variant="ghost"
                  :label="`More, ${corners.label}`"
                >
                  <svg class="ui-gallery__glyph" viewBox="0 0 24 24" aria-hidden="true">
                    <path :d="mdiDotsHorizontal" fill="currentColor" />
                  </svg>
                </IconButton>
              </div>
            </SettingsSection>
          </div>
        </div>

        <div class="ui-gallery__stack ui-gallery__scales">
          <p
            v-for="scale in galleryTextScales"
            :key="scale.value"
            class="ui-gallery__scale"
            :style="{
              ...regionChromeVars('medium', scale.value),
              '--theme-text-scale': scale.value,
            }"
          >
            <span class="ui-gallery__scale-label">Family calendar</span>
            <span class="clock-time ui-gallery__scale-clock" :style="{ fontSize: scaledFontPx(16) }"
              >12:34</span
            >
            <span class="ui-gallery__scale-date" :style="{ fontSize: scaledFontPx(14) }"
              >Mon 7 Dec</span
            >
            <span class="ui-gallery__scale-note">{{ scale.label }}</span>
          </p>
        </div>

        <div class="ui-gallery__stack">
          <SettingRow
            v-for="row in galleryFontRows"
            :key="row.key"
            label="Font"
            :data-test="`gallery-font-row-${row.key}`"
          >
            <template #description>
              <InlineNote v-if="row.note">{{ row.note }}</InlineNote>
              <!-- A screen's page says where the value comes from; Default's does not. -->
              <ScopeLine v-if="row.scope" />
            </template>
            <SelectPill
              :model-value="row.value"
              :options="galleryFontOptions"
              :aria-label="`Font, ${row.key}`"
            />
          </SettingRow>
        </div>
      </section>

      <section class="ui-gallery__section" data-test="gallery-calendar-chip">
        <h2 class="ui-gallery__heading">CalendarEventItem</h2>
        <p class="ui-gallery__note">
          The calendar event chip. A day cell is a clipping boundary, so its focus ring sits
          entirely inside the chip: the same ring is visible at every cell edge, in light and dark.
        </p>

        <h3 class="ui-gallery__group">States</h3>
        <div class="ui-gallery__chip-grid">
          <div class="ui-gallery__chip-cell" data-test="gallery-chip-default">
            <span class="ui-gallery__chip-label">Default</span>
            <div class="ui-gallery__chip-events">
              <CalendarEventItem
                :event="galleryChipEvents.default"
                :day-index="0"
                :event-index="0"
                :day-date="galleryChipDate"
              />
            </div>
          </div>
          <div class="ui-gallery__chip-cell" data-test="gallery-chip-focused">
            <span class="ui-gallery__chip-label">Focused</span>
            <div class="ui-gallery__chip-events">
              <CalendarEventItem
                :event="galleryChipEvents.default"
                :day-index="0"
                :event-index="0"
                :day-date="galleryChipDate"
                is-focused
              />
            </div>
          </div>
          <div class="ui-gallery__chip-cell" data-test="gallery-chip-selected">
            <span class="ui-gallery__chip-label">Selected</span>
            <div class="ui-gallery__chip-events">
              <CalendarEventItem
                :event="galleryChipEvents.default"
                :day-index="0"
                :event-index="0"
                :day-date="galleryChipDate"
                is-selected
              />
            </div>
          </div>
          <div class="ui-gallery__chip-cell" data-test="gallery-chip-focused-selected">
            <span class="ui-gallery__chip-label">Focused and selected</span>
            <div class="ui-gallery__chip-events">
              <CalendarEventItem
                :event="galleryChipEvents.default"
                :day-index="0"
                :event-index="0"
                :day-date="galleryChipDate"
                is-focused
                is-selected
              />
            </div>
          </div>
          <div
            class="ui-gallery__chip-cell ui-gallery__chip-cell--hover"
            data-test="gallery-chip-focused-hover"
          >
            <span class="ui-gallery__chip-label">Focused, forced hover</span>
            <div class="ui-gallery__chip-events">
              <CalendarEventItem
                :event="galleryChipEvents.default"
                :day-index="0"
                :event-index="0"
                :day-date="galleryChipDate"
                is-focused
              />
            </div>
          </div>
          <div class="ui-gallery__chip-cell" data-test="gallery-chip-long">
            <span class="ui-gallery__chip-label">Long title</span>
            <div class="ui-gallery__chip-events">
              <CalendarEventItem
                :event="galleryChipEvents.long"
                :day-index="0"
                :event-index="0"
                :day-date="galleryChipDate"
              />
            </div>
          </div>
          <div class="ui-gallery__chip-cell">
            <span class="ui-gallery__chip-label">Multi-day start</span>
            <div class="ui-gallery__chip-events">
              <CalendarEventItem
                :event="galleryChipEvents.start"
                :day-index="0"
                :event-index="0"
                :day-date="galleryChipDate"
              />
            </div>
          </div>
          <div class="ui-gallery__chip-cell">
            <span class="ui-gallery__chip-label">Multi-day middle</span>
            <div class="ui-gallery__chip-events">
              <CalendarEventItem
                :event="galleryChipEvents.middle"
                :day-index="0"
                :event-index="0"
                :day-date="galleryChipDate"
              />
            </div>
          </div>
          <div class="ui-gallery__chip-cell">
            <span class="ui-gallery__chip-label">Multi-day end</span>
            <div class="ui-gallery__chip-events">
              <CalendarEventItem
                :event="galleryChipEvents.end"
                :day-index="0"
                :event-index="0"
                :day-date="galleryChipDate"
              />
            </div>
          </div>
          <div class="ui-gallery__chip-cell" data-test="gallery-chip-focused-multiday">
            <span class="ui-gallery__chip-label">Multi-day middle, focused</span>
            <div class="ui-gallery__chip-events">
              <CalendarEventItem
                :event="galleryChipEvents.middle"
                :day-index="0"
                :event-index="0"
                :day-date="galleryChipDate"
                is-focused
              />
            </div>
          </div>
        </div>

        <h3 class="ui-gallery__group">Focused at the cell's top-right edge</h3>
        <div class="ui-gallery__chip-edge-cell" data-test="gallery-chip-focused-edge">
          <div class="ui-gallery__chip-events">
            <CalendarEventItem
              :event="galleryChipEvents.default"
              :day-index="0"
              :event-index="0"
              :day-date="galleryChipDate"
              is-focused
            />
          </div>
        </div>

        <!-- CLV-531: selection states. Newer than the full-page baselines, so
             ui-gallery.spec.js hides this block from them (calvin-4qdt). -->
        <div data-test="gallery-chip-selected-states">
          <h3 class="ui-gallery__group">Selected, inside the cell</h3>
          <div class="ui-gallery__chip-grid">
            <div class="ui-gallery__chip-cell" data-test="gallery-chip-selected-middle">
              <span class="ui-gallery__chip-label">Multi-day middle, selected</span>
              <div class="ui-gallery__chip-events">
                <CalendarEventItem
                  :event="galleryChipEvents.middle"
                  :day-index="0"
                  :event-index="0"
                  :day-date="galleryChipDate"
                  is-selected
                />
              </div>
            </div>
            <div class="ui-gallery__chip-cell" data-test="gallery-chip-middle">
              <span class="ui-gallery__chip-label">Multi-day middle, not selected</span>
              <div class="ui-gallery__chip-events">
                <CalendarEventItem
                  :event="galleryChipEvents.middle"
                  :day-index="0"
                  :event-index="0"
                  :day-date="galleryChipDate"
                />
              </div>
            </div>
            <div class="ui-gallery__chip-cell" data-test="gallery-chip-selected-focused-middle">
              <span class="ui-gallery__chip-label">Multi-day middle, focused and selected</span>
              <div class="ui-gallery__chip-events">
                <CalendarEventItem
                  :event="galleryChipEvents.middle"
                  :day-index="0"
                  :event-index="0"
                  :day-date="galleryChipDate"
                  is-focused
                  is-selected
                />
              </div>
            </div>
            <div class="ui-gallery__chip-cell" data-test="gallery-chip-selected-long">
              <span class="ui-gallery__chip-label">Long title, selected</span>
              <div class="ui-gallery__chip-events">
                <CalendarEventItem
                  :event="galleryChipEvents.long"
                  :day-index="0"
                  :event-index="0"
                  :day-date="galleryChipDate"
                  is-selected
                />
              </div>
            </div>
            <div
              class="ui-gallery__chip-cell ui-gallery__chip-cell--hover"
              data-test="gallery-chip-selected-hover"
            >
              <span class="ui-gallery__chip-label">Selected, forced hover</span>
              <div class="ui-gallery__chip-events">
                <CalendarEventItem
                  :event="galleryChipEvents.default"
                  :day-index="0"
                  :event-index="0"
                  :day-date="galleryChipDate"
                  is-selected
                />
              </div>
            </div>
          </div>
          <h3 class="ui-gallery__group">Selected at the cell's top-right edge</h3>
          <div class="ui-gallery__chip-edge-cell" data-test="gallery-chip-selected-edge">
            <div class="ui-gallery__chip-events">
              <CalendarEventItem
                :event="galleryChipEvents.default"
                :day-index="0"
                :event-index="0"
                :day-date="galleryChipDate"
                is-selected
              />
            </div>
          </div>
        </div>

        <div class="ui-gallery__chip-overflow-block">
          <h3 class="ui-gallery__group">Focused at the bottom of an overflowing day cell</h3>
          <div
            class="ui-gallery__chip-cell ui-gallery__chip-bottom-cell"
            data-test="gallery-chip-focused-overflow"
          >
            <span class="ui-gallery__chip-label">
              Focused last chip, the list clipped at the cell's bottom edge
            </span>
            <div class="ui-gallery__chip-events">
              <CalendarEventItem
                v-for="(event, index) in galleryOverflowChipEvents"
                :key="event.id"
                :event="event"
                :day-index="0"
                :event-index="index"
                :day-date="galleryChipDate"
                :is-focused="index === galleryOverflowChipEvents.length - 1"
              />
            </div>
          </div>
        </div>
      </section>

      <section class="ui-gallery__section" data-test="gallery-month-events">
        <h2 class="ui-gallery__heading">CalendarRibbon and CalendarTimedEvent</h2>
        <p class="ui-gallery__note">
          The month view's all-day ribbons and timed rows. <code>.calendar-weeks</code> and the
          day's list are clipping boundaries, so focus and selection are painted entirely inside the
          row: the cells below are flush to the box, and every state stays whole at its edges, in
          light and dark.
        </p>

        <h3 class="ui-gallery__group">Ribbons</h3>
        <div class="ui-gallery__chip-grid">
          <div
            v-for="state in galleryRibbonStates"
            :key="state.id"
            class="ui-gallery__month-cell"
            :data-test="`gallery-ribbon-${state.id}`"
          >
            <span class="ui-gallery__chip-label">{{ state.label }}</span>
            <div class="ui-gallery__month-strip">
              <CalendarRibbon
                v-for="item in state.ribbons"
                :key="item.ribbon.event.id"
                :ribbon="item.ribbon"
                :date="galleryChipDate"
                :is-focused="item.focused"
                :is-selected="item.selected"
              />
            </div>
          </div>
        </div>

        <h3 class="ui-gallery__group">Timed events</h3>
        <div class="ui-gallery__chip-grid">
          <div
            v-for="state in galleryTimedStates"
            :key="state.id"
            class="ui-gallery__month-cell"
            :data-test="`gallery-timed-${state.id}`"
          >
            <span class="ui-gallery__chip-label">{{ state.label }}</span>
            <div class="ui-gallery__month-timed">
              <CalendarTimedEvent
                :event="state.event"
                :date="galleryChipDate"
                :is-focused="state.focused"
                :is-selected="state.selected"
              />
            </div>
          </div>
        </div>
      </section>

      <section class="ui-gallery__section" data-test="gallery-progress-bar">
        <h2 class="ui-gallery__heading">ProgressBar</h2>
        <p class="ui-gallery__note">
          Progress of a long task, such as a guest's upload. The fill is the action colour; the "3
          of 8" text sits beside it and is the only thing announced.
        </p>

        <div class="ui-gallery__stack">
          <span class="ui-gallery__text">Sending 3 of 8</span>
          <ProgressBar :value="40" label="Upload progress" value-text="Sending 3 of 8" />
        </div>
      </section>

      <section class="ui-gallery__section" data-test="gallery-list-row">
        <h2 class="ui-gallery__heading">ListRow</h2>
        <p class="ui-gallery__note">
          Lead · body · actions for every list (sources, screens, keys, plugins). The actions group
          stays on one line; under 600px it moves under the body as one right-aligned line.
        </p>

        <div class="ui-gallery__stack">
          <ListRow
            :lead="mdiCalendar"
            name="Family calendar"
            :meta="['CalDAV · 12 events', 'Synced just now']"
          >
            <template #actions>
              <Button size="sm">Edit</Button>
              <Button
                size="sm"
                icon-only
                :icon="mdiDotsHorizontal"
                label="More actions for Family calendar"
              />
            </template>
          </ListRow>
          <ListRow
            :lead="mdiImage"
            name="Photo album"
            :meta="['Local folder · 214 photos', { text: 'Last sync failed', tone: 'err' }]"
            selected
          >
            <template #actions>
              <Button size="sm">Edit</Button>
            </template>
          </ListRow>
          <ListRow
            :lead="mdiMonitor"
            name="Hallway screen"
            :meta="['Kiosk · offline']"
            :disabled="!galleryRowOn"
          >
            <template #actions>
              <ToggleSwitch v-model="galleryRowOn" aria-label="Show Hallway screen" />
              <Button size="sm">Edit</Button>
            </template>
          </ListRow>
        </div>

        <p class="ui-gallery__note">
          ListRowLink: a row that opens a page of its own (phone Settings). A real link with a
          chevron that stays on the row's line at every width; <code>tone="danger"</code> for a
          destructive destination.
        </p>
        <div class="ui-gallery__stack">
          <ListRowLink
            to="/screens"
            :lead="mdiMonitor"
            name="Screens"
            :meta="['Pages · rotation · power · touch']"
          />
          <ListRowLink to="/look" name="Look" :meta="['Theme · light or dark · font']" />
          <ListRowLink to="/remove" name="Remove screen" tone="danger" />
        </div>
      </section>

      <section class="ui-gallery__section" data-test="gallery-popover">
        <h2 class="ui-gallery__heading">Popover and Menu</h2>
        <p class="ui-gallery__note">
          The one small floating surface: anchored to its trigger, flipping above when the viewport
          runs out below, closed by Escape or an outside tap, with focus returned to the opener. It
          stays clear of the on-screen keyboard. A Menu on top is the action list: arrow keys move,
          Home and End jump, and a destructive item sorts last.
        </p>

        <h3 class="ui-gallery__group">Menu</h3>
        <div class="ui-gallery__row">
          <Popover
            :model-value="menuOpen"
            label="More actions for Family calendar"
            haspopup="menu"
            @update:model-value="menuOpen = $event"
          >
            <template #trigger="{ attrs }">
              <IconButton
                v-bind="attrs"
                size="md"
                variant="ghost"
                label="More actions for Family calendar"
                data-test="gallery-menu-trigger"
              >
                <svg class="ui-gallery__glyph" viewBox="0 0 24 24" aria-hidden="true">
                  <path :d="mdiDotsHorizontal" fill="currentColor" />
                </svg>
              </IconButton>
            </template>
            <Menu
              :items="galleryMenuItems"
              label="More actions for Family calendar"
              @select="onMenuSelect"
              @close="menuOpen = false"
            />
          </Popover>
          <span class="ui-gallery__text" aria-live="polite">{{ menuNote }}</span>
        </div>

        <h3 class="ui-gallery__group">Explainer</h3>
        <div class="ui-gallery__row">
          <Popover v-model="infoOpen" label="About the connection" role="dialog" haspopup="dialog">
            <template #trigger="{ attrs }">
              <Button v-bind="attrs" data-test="gallery-popover-trigger">
                Connection details
              </Button>
            </template>
            <div class="ui-gallery__popover-body">
              <p class="ui-gallery__text">
                Calvin checks the plugin repository every hour. A failed check keeps the last
                working copy and shows a warning in Settings.
              </p>
              <InlineNote tone="ok">Last checked just now.</InlineNote>
            </div>
          </Popover>
        </div>
      </section>

      <section class="ui-gallery__section" data-test="gallery-colour-field">
        <h2 class="ui-gallery__heading">ColourField</h2>
        <p class="ui-gallery__note">
          The theme's eight event colours first, as a radio group, then Custom… opening the native
          picker. It shows the chosen swatch and its name; there is no raw hex box. In a list row
          the compact form shows the same picker in a Popover.
        </p>

        <div class="ui-gallery__grid">
          <ColourField
            v-model="themeColour"
            label="Calendar colour"
            hint="These eight follow the theme."
          />
          <ColourField
            v-model="customColour"
            label="Custom calendar colour"
            hint="A colour outside the theme is kept as a custom value."
          />
          <ColourField v-model="rowColour" label="Colour for Family calendar" compact />
        </div>
      </section>

      <section class="ui-gallery__section" data-test="gallery-field-table">
        <h2 class="ui-gallery__heading">FieldTable</h2>
        <p class="ui-gallery__note">
          A compact “same fields per row” editor: one header row, then a label and its controls per
          row. Rows are the touch target tall, the cells sit --gap-inline apart, and under 360px the
          label stacks above its controls. The screen schedule is its first user.
        </p>

        <SettingsSection id="gallery-field-table-schedule" title="Schedule">
          <FieldTable :columns="fieldTableColumns" :rows="fieldTableRows">
            <template #default="{ row }">
              <TextField
                type="time"
                step="900"
                hide-label
                :label="`${row.label} on`"
                :model-value="row.onTime"
                @update:model-value="value => (row.onTime = value)"
              />
              <TextField
                type="time"
                step="900"
                hide-label
                :label="`${row.label} off`"
                :model-value="row.offTime"
                @update:model-value="value => (row.offTime = value)"
              />
              <ToggleSwitch
                :model-value="row.enabled"
                :aria-label="`Screen on, ${row.label}`"
                @update:model-value="value => (row.enabled = value)"
              />
            </template>
          </FieldTable>
        </SettingsSection>
      </section>

      <section class="ui-gallery__section" data-test="gallery-setting-group">
        <h2 class="ui-gallery__heading">SettingGroup</h2>
        <p class="ui-gallery__note">
          A sub-heading inside a settings panel, in sentence case at the label role. It replaces the
          uppercase labels that used to be hand-written inside individual cards.
        </p>

        <SettingsSection id="gallery-notifications" title="Notifications">
          <SettingGroup title="Email">
            <SettingRow label="Daily summary" description="One email each morning.">
              <ToggleSwitch :model-value="true" aria-label="Daily summary" />
            </SettingRow>
            <SettingRow label="Warnings" description="Only when a source stops working.">
              <ToggleSwitch :model-value="false" aria-label="Warnings" />
            </SettingRow>
          </SettingGroup>
          <SettingGroup title="Quiet hours">
            <SettingRow label="Start" description="No emails after this time." stacked>
              <Button size="sm">22:00</Button>
            </SettingRow>
          </SettingGroup>
        </SettingsSection>
      </section>

      <section class="ui-gallery__section" data-test="gallery-scope-line">
        <h2 class="ui-gallery__heading">ScopeLine</h2>
        <p class="ui-gallery__note">
          Where a row's value comes from: “Same as Default” when it inherits, “Changed here” plus a
          way back when this screen has its own override. It sits in SettingRow's description.
        </p>

        <SettingsSection id="gallery-scope" title="This screen">
          <SettingRow label="Clock format">
            <template #description><ScopeLine /></template>
            <Button size="sm">24-hour</Button>
          </SettingRow>
          <SettingRow label="Clock size">
            <template #description>
              <ScopeLine :overridden="scopeOverridden" @reset="scopeOverridden = false" />
            </template>
            <Button size="sm">Large</Button>
          </SettingRow>
        </SettingsSection>
      </section>

      <section class="ui-gallery__section" data-test="gallery-setting-row-stack">
        <h2 class="ui-gallery__heading">SettingRowStack</h2>
        <p class="ui-gallery__note">
          Rows a child component renders itself arrive as a fragment, so SettingRow's divider stops
          at the boundary. This wrapper carries the divider before its stack and between two stacks
          — a category composes rows, the shell draws them.
        </p>

        <SettingsSection id="gallery-row-stack" title="Reboot">
          <SettingRow label="Restart now" description="Restart Calvin on this host.">
            <Button size="sm">Restart</Button>
          </SettingRow>
          <SettingRowStack>
            <SettingRow label="Restart day" description="Which day the host restarts." stacked>
              <Button size="sm">Sunday</Button>
            </SettingRow>
            <SettingRow label="Restart time" description="When on that day it restarts." stacked>
              <Button size="sm">04:00</Button>
            </SettingRow>
          </SettingRowStack>
          <SettingRowStack>
            <SettingRow label="Skip a restart" description="Keep this week's uptime." stacked>
              <Button size="sm">Skip once</Button>
            </SettingRow>
          </SettingRowStack>
        </SettingsSection>
      </section>

      <section class="ui-gallery__section" data-test="gallery-tabs">
        <h2 class="ui-gallery__heading">Tabs</h2>
        <p class="ui-gallery__note">
          Navigation between views of the same thing: an ARIA tablist with one line per tab, a 2px
          underline on the active tab and a roving tabindex. Arrow keys, Home and End move; the row
          scrolls sideways with edge fades. Choosing a value stays a SegmentedControl.
        </p>

        <Tabs v-model="galleryTab" :items="galleryTabs" aria-label="Gallery pages">
          <template #action>
            <Button variant="ghost" size="sm" :icon="mdiPlus">Page</Button>
          </template>
        </Tabs>

        <div data-test="gallery-tabs-dimmed">
          <h3 class="ui-gallery__group">Dimmed, beside an ordinary tab</h3>
          <Tabs v-model="galleryDimmedOpen" :items="galleryDimmedTabs" aria-label="Dimmed tabs" />

          <h3 class="ui-gallery__group">A dimmed tab selected</h3>
          <Tabs
            v-model="galleryDimmedSelected"
            :items="galleryDimmedTabs"
            aria-label="Selected dimmed tab"
          />

          <h3 class="ui-gallery__group">Phone, without the meta line</h3>
          <Tabs
            v-model="galleryDimmedOpen"
            :items="galleryDimmedTabs"
            hide-meta
            aria-label="Tabs without meta"
          />
        </div>
      </section>

      <section class="ui-gallery__section" data-test="gallery-event-detail-panel">
        <h2 class="ui-gallery__heading">EventDetailPanel</h2>
        <p class="ui-gallery__note">
          The panel a calendar chip opens: the event colour runs down the spine, the time is the
          hero, then the location, description and the day's other events. Each stage is a
          containing block for the panel's fixed position, so the panel sizes to its stage as it
          would to a screen of that width.
        </p>

        <h3 class="ui-gallery__group">Phone, a 390px stage (narrower only on a narrower screen)</h3>
        <div class="ui-gallery__panel-grid">
          <div
            v-for="state in galleryPanelStates"
            :key="state.key"
            class="ui-gallery__panel-demo"
            :data-test="`gallery-panel-${state.key}`"
            data-panel-room="phone"
          >
            <span class="ui-gallery__chip-label">{{ state.label }}</span>
            <div class="ui-gallery__panel-stage ui-gallery__panel-stage--phone">
              <EventDetailPanel :event="galleryPanelEvents[state.key]" />
            </div>
          </div>
        </div>

        <div class="ui-gallery__panel-wide">
          <h3 class="ui-gallery__group">
            Wide screen, a full-row stage: 400px for short content, up to 460px for long
          </h3>
          <div
            v-for="state in galleryPanelWideStates"
            :key="state.key"
            class="ui-gallery__panel-demo"
            :data-test="`gallery-panel-wide-${state.key}`"
            data-panel-room="wide"
          >
            <span class="ui-gallery__chip-label">{{ state.label }}</span>
            <div class="ui-gallery__panel-stage">
              <EventDetailPanel :event="galleryPanelEvents[state.key]" />
            </div>
          </div>
        </div>
      </section>

      <section class="ui-gallery__section" data-test="gallery-dialog">
        <h2 class="ui-gallery__heading">Dialog</h2>
        <p class="ui-gallery__note">
          The one dialog shell: scrim, title, body, actions, focus trap, Escape, focus returned to
          the opener, and above the on-screen keyboard. A destructive confirm fills its danger
          button; everything else uses one primary.
        </p>

        <div class="ui-gallery__row">
          <Button variant="primary" data-test="open-dialog" @click="openDialog('form')">
            Open dialog
          </Button>
          <Button variant="danger" data-test="open-confirm" @click="openDialog('confirm')">
            Open destructive confirm
          </Button>
          <Button variant="secondary" data-test="open-full-dialog" @click="fullDialogOpen = true">
            Open full sheet
          </Button>
        </div>
      </section>
    </main>

    <Dialog
      v-model="dialogOpen"
      :title="dialogMode === 'confirm' ? 'Remove this source?' : 'Add a calendar'"
      :wide="false"
    >
      <template v-if="dialogMode === 'confirm'">
        <p class="ui-gallery__text">
          “Family calendar” will stop appearing on every screen. You can add it again from Content ›
          Calendars.
        </p>
      </template>
      <template v-else>
        <div class="ui-gallery__stack">
          <TextField
            v-model="dialogText"
            label="Calendar address"
            placeholder="https://…"
            hint="The full webcal address from your provider."
          />
          <InlineNote tone="warn">Calvin will ask the provider before saving.</InlineNote>
        </div>
      </template>
      <template #actions>
        <Button @click="dialogOpen = false">Cancel</Button>
        <Button
          v-if="dialogMode === 'confirm'"
          variant="danger"
          data-test="dialog-confirm"
          @click="dialogOpen = false"
        >
          Remove
        </Button>
        <Button v-else variant="primary" data-test="dialog-save" @click="dialogOpen = false">
          Add calendar
        </Button>
      </template>
    </Dialog>

    <Dialog
      v-model="fullDialogOpen"
      size="full"
      title="Pages & regions"
      close-label="Close editor"
      scrim-blur
    >
      <template #subtitle>Design the pages your screens display · changes apply live</template>
      <div class="ui-gallery__full-sheet">
        <p class="ui-gallery__text">
          The full size keeps the page gutter on a roomy screen and bleeds edge-to-edge when the
          editor measures itself as compact or phone. Escape, the focus trap and the on-screen
          keyboard layer are the same as every other dialog.
        </p>
        <TextField v-model="fullDialogText" label="Page name" hint="Shown on the page tabs." />
      </div>
    </Dialog>
  </div>
</template>

<script setup>
import { computed, nextTick, onMounted, ref, watch } from "vue";
import {
  mdiCalendar,
  mdiCheck,
  mdiDotsHorizontal,
  mdiImage,
  mdiMonitor,
  mdiPlus,
  mdiRefresh,
} from "@mdi/js";
import { GALLERY_MODE_OPTIONS, GALLERY_THEME_OPTIONS, galleryTheme } from "./galleryThemes.js";
import Button from "../components/ui/Button.vue";
import CalendarEventItem from "../components/CalendarEventItem.vue";
import CalendarRibbon from "../components/CalendarRibbon.vue";
import CalendarTimedEvent from "../components/CalendarTimedEvent.vue";
import Card from "../components/ui/Card.vue";
import ColourField from "../components/ui/ColourField.vue";
import Dialog from "../components/ui/Dialog.vue";
import EventDetailPanel from "../components/EventDetailPanel.vue";
import { useCalendarStore } from "../stores/calendar";
import { useConfigStore } from "../stores/config";
import FieldTable from "../components/ui/FieldTable.vue";
import IconButton from "../components/ui/IconButton.vue";
import InlineNote from "../components/ui/InlineNote.vue";
import DefaultEditNote from "../components/settings/shared/DefaultEditNote.vue";
import ListRow from "../components/ui/ListRow.vue";
import ListRowLink from "../components/ui/ListRowLink.vue";
import Menu from "../components/ui/Menu.vue";
import Popover from "../components/ui/Popover.vue";
import ProgressBar from "../components/ui/ProgressBar.vue";
import ScopeLine from "../components/ui/ScopeLine.vue";
import SelectPill from "../components/ui/SelectPill.vue";
import SegmentedControl from "../components/ui/SegmentedControl.vue";
import SettingGroup from "../components/ui/SettingGroup.vue";
import Tabs from "../components/ui/Tabs.vue";
import TextField from "../components/ui/TextField.vue";
import ToggleSwitch from "../components/ui/ToggleSwitch.vue";
import { eventSwatches } from "../utils/themePalettes";
import { CORNER_PRESETS, cornerVars } from "../styles/cornerPresets";
import { regionChromeVars } from "../styles/regionChromeScale";
import { scaledFontPx } from "../styles/themeShape";
import { themeFontNote } from "../composables/useThemeFontNote";
import NumberStepper from "../components/ui/NumberStepper.vue";
import Tag from "../components/ui/Tag.vue";
import SettingRow from "../components/settings/shell/SettingRow.vue";
import SettingRowStack from "../components/settings/shell/SettingRowStack.vue";
import SettingsSection from "../components/settings/shell/SettingsSection.vue";

// ?theme=calvin|ocean|forest|sunset&mode=light|dark makes a review link
// deterministic. The snapshot suite keeps the legacy ?theme=light|dark (Calvin)
// so the CI baselines stay on the default palette.
const params = new URLSearchParams(window.location.search);
const requestedTheme = params.get("theme");
const requestedMode = params.get("mode");
const themeName = ref(
  GALLERY_THEME_OPTIONS.some(option => option.value === requestedTheme) ? requestedTheme : "calvin"
);
// With no query, follow the OS colour scheme, so a plain gallery link and the
// design-shots light/dark pass show the two modes.
const prefersDark =
  !requestedMode &&
  !requestedTheme &&
  typeof window.matchMedia === "function" &&
  window.matchMedia("(prefers-color-scheme: dark)").matches;
const mode = ref(
  requestedMode === "dark" || (!requestedMode && requestedTheme === "dark") || prefersDark
    ? "dark"
    : "light"
);
const preset = computed(() => galleryTheme(themeName.value, mode.value));

// Popover, Menu and Dialog teleport to <body>, outside the wrapper above, so
// mirror the preset onto the root the way the app's theme does; otherwise
// their dark-mode states render with the light palette.
let rootVarKeys = [];
watch(
  preset,
  value => {
    const root = document.documentElement;
    root.classList.toggle("dark", value.dark);
    for (const key of rootVarKeys) root.style.removeProperty(key);
    rootVarKeys = Object.keys(value.vars || {});
    for (const key of rootVarKeys) root.style.setProperty(key, value.vars[key]);
  },
  { immediate: true }
);
// Theme shape (theme_api 3): fixed presets, no theme needed.
const galleryCornerPresets = Object.keys(CORNER_PRESETS).map(id => ({
  id,
  label: id.charAt(0).toUpperCase() + id.slice(1),
  vars: cornerVars(id),
}));
const galleryShapeViews = [
  { value: "day", label: "Day" },
  { value: "week", label: "Week" },
];
// The Font row when the screen's theme sets the font (design review M3).
const galleryFontTheme = { id: "plum", name: "Plum", theme_api: 3, font: "marquee" };
const galleryFontOptions = [
  { value: "instrument", label: "Instrument" },
  { value: "marquee", label: "Marquee" },
  { value: "station", label: "Station" },
];
const galleryFontRows = [
  { key: "no-theme-font", value: "instrument", note: "" },
  {
    key: "default-screen",
    value: "instrument",
    note: themeFontNote({ theme: galleryFontTheme, scope: "default" }),
  },
  {
    key: "screen-follows-default",
    scope: true,
    value: "instrument",
    note: themeFontNote({ theme: galleryFontTheme, scope: "screen", overridden: false }),
  },
];
const galleryTextScales = [
  { value: 0.9, label: "Text scale 0.9" },
  { value: 1, label: "Text scale 1 (the screen's own size)" },
  { value: 1.15, label: "Text scale 1.15" },
];

const galleryChipDate = new Date(2026, 10, 22);
const galleryChipEvents = {
  default: {
    id: "gallery-chip-default",
    title: "Dentist",
    start: "2026-11-22T10:00:00",
    end: "2026-11-22T11:00:00",
    color: "#275f86",
    _isMultiDay: false,
    // CalendarView marks a single-day event as both start and end, which adds
    // the two endcap margins that used to push a focused chip under the clip.
    _isStart: true,
    _isEnd: true,
    _isMiddle: false,
  },
  long: {
    id: "gallery-chip-long",
    title: "Dentist appointment with a deliberately long name",
    start: "2026-11-22T14:00:00",
    end: "2026-11-22T15:00:00",
    color: "#275f86",
    _isMultiDay: false,
    _isStart: true,
    _isEnd: true,
    _isMiddle: false,
  },
  start: {
    id: "gallery-chip-start",
    title: "School holiday",
    start: "2026-11-22T00:00:00",
    end: "2026-11-24T00:00:00",
    color: "#26844e",
    _isMultiDay: true,
    _isStart: true,
    _isEnd: false,
    _isMiddle: false,
  },
  middle: {
    id: "gallery-chip-middle",
    title: "School holiday",
    start: "2026-11-22T00:00:00",
    end: "2026-11-24T00:00:00",
    color: "#26844e",
    _isMultiDay: true,
    _isStart: false,
    _isEnd: false,
    _isMiddle: true,
  },
  end: {
    id: "gallery-chip-end",
    title: "School holiday",
    start: "2026-11-22T00:00:00",
    end: "2026-11-24T00:00:00",
    color: "#26844e",
    _isMultiDay: true,
    _isStart: false,
    _isEnd: true,
    _isMiddle: false,
  },
};
// Month view stand-ins: a ribbon is placed by a week segment, a timed row by its
// event. Fixed data, and the focused/selected props force each state.
const galleryRibbonEvent = (id, over = {}) => ({
  id: `gallery-ribbon-${id}`,
  title: "School holiday",
  color: "#26844e",
  all_day: true,
  start: "2026-11-22T00:00:00",
  end: "2026-11-25T00:00:00",
  ...over,
});
const galleryRibbon = (id, over = {}, eventOver = {}) => ({
  event: galleryRibbonEvent(id, eventOver),
  startCol: 0,
  span: 3,
  lane: 0,
  continuesLeft: false,
  continuesRight: false,
  ...over,
});
const galleryRibbonStates = [
  { id: "default", label: "Default", ribbons: [{ ribbon: galleryRibbon("default") }] },
  {
    id: "focused",
    label: "Focused",
    ribbons: [{ ribbon: galleryRibbon("focused"), focused: true }],
  },
  {
    id: "selected",
    label: "Selected",
    ribbons: [{ ribbon: galleryRibbon("selected"), selected: true }],
  },
  {
    id: "focused-selected",
    label: "Focused and selected",
    ribbons: [{ ribbon: galleryRibbon("focused-selected"), focused: true, selected: true }],
  },
  {
    id: "continues-left",
    label: "Continues from last week",
    ribbons: [{ ribbon: galleryRibbon("continues-left", { continuesLeft: true }) }],
  },
  {
    id: "continues-left-focused",
    label: "Continues from last week, focused",
    ribbons: [
      {
        ribbon: galleryRibbon("continues-left-focused", { continuesLeft: true }),
        focused: true,
      },
    ],
  },
  {
    id: "continues-right-selected",
    label: "Continues next week, selected",
    ribbons: [
      {
        ribbon: galleryRibbon("continues-right-selected", { continuesRight: true }),
        selected: true,
      },
    ],
  },
  {
    id: "continues-both-focused-selected",
    label: "Continues both ways, focused and selected",
    ribbons: [
      {
        ribbon: galleryRibbon("continues-both", { continuesLeft: true, continuesRight: true }),
        focused: true,
        selected: true,
      },
    ],
  },
  {
    id: "long",
    label: "Long title, focused",
    ribbons: [
      {
        ribbon: galleryRibbon(
          "long",
          {},
          { title: "School holiday with a deliberately long name" }
        ),
        focused: true,
      },
    ],
  },
  {
    id: "light-hue",
    label: "Light event colour, focused and selected",
    ribbons: [
      {
        ribbon: galleryRibbon("light-hue", {}, { color: "#d9a520" }),
        focused: true,
        selected: true,
      },
    ],
  },
  {
    id: "single-day",
    label: "One day, narrow, focused",
    ribbons: [
      {
        ribbon: galleryRibbon("single-day", { span: 1 }, { title: "Bins" }),
        focused: true,
      },
    ],
  },
  // The title wins (calvin-efyr): the "all day" tag shows only beside a whole title.
  {
    id: "single-day-long",
    label: "One day, title too long for the tag",
    ribbons: [
      {
        ribbon: galleryRibbon("single-day-long", { span: 1 }, { title: "Teacher training day" }),
      },
    ],
  },
  {
    id: "single-day-long-focused-selected",
    label: "One day, title too long for the tag, focused and selected",
    ribbons: [
      {
        ribbon: galleryRibbon(
          "single-day-long-focused-selected",
          { span: 1 },
          { title: "Teacher training day" }
        ),
        focused: true,
        selected: true,
      },
    ],
  },
];

const galleryTimedEvent = (id, over = {}) => ({
  id: `gallery-timed-${id}`,
  title: "Dentist",
  start: "2026-11-22T10:00:00",
  end: "2026-11-22T11:00:00",
  color: "#275f86",
  ...over,
});
const galleryTimedStates = [
  { id: "default", label: "Default", event: galleryTimedEvent("default") },
  { id: "focused", label: "Focused", event: galleryTimedEvent("focused"), focused: true },
  { id: "selected", label: "Selected", event: galleryTimedEvent("selected"), selected: true },
  {
    id: "focused-selected",
    label: "Focused and selected",
    event: galleryTimedEvent("focused-selected"),
    focused: true,
    selected: true,
  },
  {
    id: "long",
    label: "Long title, focused",
    event: galleryTimedEvent("long", {
      title: "Dentist appointment with a deliberately long name",
    }),
    focused: true,
  },
];
// A day's list that overflows its cell, for the focused-at-the-bottom state.
const galleryOverflowChipEvents = [
  { ...galleryChipEvents.default, id: "gallery-chip-overflow-1", title: "Standup" },
  {
    ...galleryChipEvents.default,
    id: "gallery-chip-overflow-2",
    title: "Dentist",
    color: "#26844e",
  },
  {
    ...galleryChipEvents.default,
    id: "gallery-chip-overflow-3",
    title: "Lunch",
    color: "#7d5ba6",
  },
  {
    ...galleryChipEvents.default,
    id: "gallery-chip-overflow-4",
    title: "Design review",
    color: "#a45c2a",
  },
];
const galleryPanelDate = new Date(2026, 10, 22);
const galleryPanelEvents = {
  single: {
    id: "gallery-panel-single",
    title: "Dentist",
    start: "2026-11-22T09:00:00",
    end: "2026-11-22T10:00:00",
    all_day: false,
    source: "src-family",
    color: "#275f86",
    location: "Storgatan 4",
    description: "Routine check-up. Bring the insurance card.",
  },
  "all-day": {
    id: "gallery-panel-all-day",
    title: "School holiday",
    // The API's all-day shape: the date at 00:00 UTC to its last moment in UTC.
    start: "2026-11-22T00:00:00Z",
    end: "2026-11-22T23:59:59.999999Z",
    all_day: true,
    source: "src-family",
    color: "#26844e",
  },
  "multi-day": {
    id: "gallery-panel-multi-day",
    title: "Grandma visiting",
    start: "2026-11-20T18:00:00",
    end: "2026-11-22T11:00:00",
    all_day: false,
    source: "src-family",
    color: "#7d5ba6",
    location: "Home",
  },
  long: {
    id: "gallery-panel-long",
    title: "Long name with Donaudampfschifffahrtsgesellschaftskapitän",
    start: "2026-11-22T14:00:00",
    end: "2026-11-22T15:30:00",
    all_day: false,
    source: "src-family",
    color: "#a45c2a",
    location: `https://meet.example.com/j/${"a1b2c3d4e5".repeat(6)}`,
    description:
      "A deliberately long description so the body wraps several lines and keeps the day's other events in reach. Notes: https://docs.example.com/d/agenda-and-minutes-for-the-whole-spring-term",
  },
};
const galleryPanelStates = [
  { key: "single", label: "Single day, nothing else scheduled" },
  { key: "all-day", label: "All day, with the day's other events" },
  { key: "multi-day", label: "Multi-day range" },
  { key: "long", label: "Long title, link and description" },
];
const galleryPanelWideStates = galleryPanelStates.filter(({ key }) =>
  ["single", "long"].includes(key)
);

// The panel reads the day's events and the calendar name from the stores. Give
// it a fixed day so every state renders the same and no source request goes out.
const galleryCalendarStore = useCalendarStore();
const galleryConfigStore = useConfigStore();
galleryCalendarStore.sources = [{ id: "src-family", name: "Family", color: "#26844e" }];
galleryCalendarStore.selectedDate = galleryPanelDate;
galleryCalendarStore.dayEvents = [galleryPanelEvents.single];
galleryCalendarStore.showAllDayEvents = true;
galleryConfigStore.timeFormat = "24h";

const text = ref("");
const dialogOpen = ref(false);
const dialogMode = ref("form");
const dialogText = ref("");
const fullDialogOpen = ref(false);
const fullDialogText = ref("");
const scopeOverridden = ref(true);
const fieldTableColumns = [
  { label: "" },
  { label: "On", width: "minmax(0, 7rem)" },
  { label: "Off", width: "minmax(0, 7rem)" },
  { label: "" },
];
const fieldTableRows = ref([
  { key: "mon-fri", label: "Mon–Fri", onTime: "06:00", offTime: "22:00", enabled: true },
  { key: "sat-sun", label: "Sat–Sun", onTime: "08:00", offTime: "23:00", enabled: false },
]);

const galleryTab = ref("home");
const galleryRowOn = ref(false);
const galleryTabs = [
  { value: "home", label: "Home", meta: "Kitchen, Hallway" },
  { value: "week", label: "Week", meta: "All screens" },
  { value: "chores", label: "Chores", meta: "Not shown", metaTone: "warn", dimmed: true },
];
// The dimmed cases the row above leaves out. "Garage" is the pages editor's usual
// one: its meta lists where the page is shown.
const galleryDimmedTabs = [
  { value: "home", label: "Home", meta: "Kitchen, Hallway" },
  { value: "chores", label: "Chores", meta: "Not shown", metaTone: "warn", dimmed: true },
  { value: "garage", label: "Garage", meta: "Workshop, browsers", dimmed: true },
];
const galleryDimmedOpen = ref("home");
const galleryDimmedSelected = ref("chores");

const galleryEl = ref(null);
const menuOpen = ref(false);
const infoOpen = ref(false);
const menuNote = ref("No action chosen.");
const themeColour = ref("");
const customColour = ref("#3c7a5a");
const rowColour = ref("");

// The destructive item is authored in the middle on purpose: Menu sorts it last.
const galleryMenuItems = [
  { key: "edit", label: "Edit" },
  { key: "remove", label: "Remove", danger: true },
  { key: "duplicate", label: "Duplicate" },
];

const onMenuSelect = key => {
  menuNote.value = `Chose ${key}.`;
  menuOpen.value = false;
};

const openDialog = mode => {
  dialogMode.value = mode;
  dialogOpen.value = true;
};

// Keep the demo's selected colours inside the theme that is showing, so the
// gallery renders the "chosen swatch + name" state in every palette.
const syncGalleryColours = async () => {
  await nextTick();
  const palette = eventSwatches(galleryEl.value || undefined);
  themeColour.value = palette[0]?.hex || "";
  rowColour.value = palette[5]?.hex || palette[0]?.hex || "";
};

watch([themeName, mode], syncGalleryColours);
onMounted(syncGalleryColours);
</script>

<style scoped>
.ui-gallery {
  min-height: 100vh;
  padding: var(--gap-6);
  color: var(--ink);
  background: var(--bg-0);
}
.ui-gallery__bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--gap-inline);
  max-width: 80rem;
  margin: 0 auto var(--gap-section);
}
.ui-gallery__title {
  margin: 0;
  font-family: var(--font-ui);
  font-size: var(--text-title);
  font-weight: var(--weight-title);
}
.ui-gallery__controls {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--gap-inline);
}
.ui-gallery__body {
  display: flex;
  flex-direction: column;
  gap: var(--gap-section);
  max-width: 80rem;
  margin: 0 auto;
}
.ui-gallery__section {
  padding: var(--gap-5);
  background: var(--bg-1);
  border: 1px solid var(--line);
  border-radius: var(--radius-panel);
}
.ui-gallery__heading {
  margin: 0 0 var(--gap-tight);
  font-family: var(--font-ui);
  font-size: var(--text-title);
  font-weight: var(--weight-title);
}
.ui-gallery__note {
  max-width: 48rem;
  margin: 0 0 var(--gap-group);
  font-size: var(--text-meta);
  line-height: 1.5;
  color: var(--ink-2);
}
.ui-gallery__group {
  margin: var(--gap-group) 0 var(--gap-stack);
  font-family: var(--font-data);
  font-size: var(--text-caption);
  font-weight: var(--weight-title);
  color: var(--ink-3);
  text-transform: uppercase;
  letter-spacing: 0.04em;
}
.ui-gallery__group:first-of-type {
  margin-top: 0;
}
.ui-gallery__row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--gap-inline);
}
.ui-gallery__grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(18rem, 1fr));
  gap: var(--gap-group);
}
/* The event panel is position: fixed; a transformed ancestor becomes its
   containing block, so the demo panel centres in its own stage rather than
   covering the gallery. The panel keeps 16px from the stage's sides. */
.ui-gallery__panel-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(390px, 100%), 1fr));
  gap: var(--gap-group);
}
.ui-gallery__panel-demo {
  display: flex;
  flex-direction: column;
  gap: var(--gap-tight);
}
.ui-gallery__panel-wide {
  display: flex;
  flex-direction: column;
  gap: var(--gap-group);
  margin-top: var(--gap-group);
}
.ui-gallery__panel-wide > .ui-gallery__group {
  margin: 0;
}
.ui-gallery__panel-stage {
  position: relative;
  height: 40rem;
  overflow: hidden;
  /* An outline, not a border: a border would take the room from the panel. */
  outline: 1px solid var(--line);
  background: var(--bg-0);
  transform: translateZ(0);
}
/* A real phone's width. On a 390px screen the column is narrower than that, so
   the stage bleeds out through the gallery's padding to the screen edges. */
.ui-gallery__panel-stage--phone {
  width: min(390px, 100vw);
  margin-inline: calc(50% - min(195px, 50vw));
}
.ui-gallery__stack {
  display: flex;
  flex-direction: column;
  gap: var(--gap-stack);
}
/* A day cell's clipping boundary, without the calendar's own scoped styles:
   the chip is flush to the events container's top and right, where the old
   outward focus shadow was cut off. */
.ui-gallery__chip-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(9rem, 1fr));
  gap: var(--gap-group);
}
.ui-gallery__chip-cell,
.ui-gallery__chip-edge-cell {
  display: flex;
  flex-direction: column;
  gap: var(--gap-tight);
  padding: 0.2rem 0.3rem 0.3rem;
  border: 1px solid var(--line-soft);
  border-radius: var(--radius-control);
  background: var(--bg-1);
}
.ui-gallery__chip-edge-cell {
  width: min(100%, 14rem);
}
/* Static stand-in for a week cell whose event list is scrolled to the bottom:
   the first chip is clipped at the top and the focused last chip sits at the
   bottom with its whole inset ring inside the cell (CLV-519). */
.ui-gallery__chip-bottom-cell {
  width: min(100%, 14rem);
}
/* The demo block's fixed height keeps the page's scroll height stable: a
   fractional content height makes the full-page gallery snapshots flip
   between two captured heights. */
.ui-gallery__chip-overflow-block {
  height: 200px;
  overflow: hidden;
}
.ui-gallery__chip-bottom-cell .ui-gallery__chip-events {
  height: 5rem;
  justify-content: flex-end;
  /* Six px between chips: the a11y floor's target-size rule needs a 24px safe
     diameter, and the chip is 19.5px tall. */
  gap: 6px;
  padding-bottom: 2px;
}
/* Month view stand-ins for the calendar's own scoped containers: the week strip
   (a grid with the month's lane height) and the day's timed list,
   and the cell is flush to them on every side. */
.ui-gallery__month-cell {
  display: flex;
  flex-direction: column;
  gap: var(--gap-tight);
  padding: 0.2rem 0;
  border: 1px solid var(--line-soft);
  border-radius: var(--radius-control);
  background: var(--bg-1);
  overflow: hidden;
}
.ui-gallery__month-cell > .ui-gallery__chip-label {
  padding-inline: 0.3rem;
}
.ui-gallery__month-strip {
  display: grid;
  grid-template-columns: 1fr 1fr 1fr;
  grid-auto-rows: 0.95rem;
  row-gap: 2px;
  padding: 0.2rem 0 2px;
  min-width: 0;
}
.ui-gallery__month-timed {
  display: flex;
  flex-direction: column;
  gap: 0.1rem;
  min-width: 0;
  overflow: hidden;
}
.ui-gallery__chip-label {
  font-family: var(--font-data);
  font-size: var(--text-caption);
  color: var(--ink-3);
}
.ui-gallery__chip-events {
  display: flex;
  flex-direction: column;
  gap: var(--gap-1);
  overflow: hidden;
  overflow-x: clip;
}
/* Static stand-in for :hover in the gallery. The zero-specificity :where lets
   the chip's own focused rule (transform: none) win, as it does for a real
   hover, so the focused shot proves the ring is not scaled under the clip. */
:where(.ui-gallery__chip-cell--hover) :deep(.event-item) {
  transform: scale(1.02);
}

.ui-gallery__full-sheet {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  gap: var(--gap-stack);
  padding: var(--gap-5);
}
.ui-gallery__text {
  margin: 0;
  font-size: var(--text-body);
  line-height: 1.5;
  color: var(--ink);
}
.ui-gallery__glyph {
  width: 1.25rem;
  height: 1.25rem;
}
.ui-gallery__popover-body {
  display: flex;
  flex-direction: column;
  gap: var(--gap-stack);
  max-width: 22rem;
  padding: var(--gap-3);
}

/* The doctrine's phone width (below 600px): one column, 16px gutter. */
@media (max-width: 600px) {
  .ui-gallery {
    padding: var(--gap-4);
  }
  .ui-gallery__section {
    padding: var(--panel-pad-x) var(--panel-pad-y);
  }
  .ui-gallery__grid {
    grid-template-columns: minmax(0, 1fr);
  }
  .ui-gallery__panel-wide {
    display: none;
  }
}

/* Theme shape: each frame takes its preset's radius roles from its inline vars,
   and [data-corners] re-derives the other radii from them (theme.css). */
.ui-gallery__shape {
  min-width: 0;
}

.ui-gallery__scales {
  margin-block-start: var(--gap-group);
}

.ui-gallery__scale {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: var(--gap-inline);
  margin: 0;
}

.ui-gallery__scale-label {
  font-family: var(--font-display);
  font-size: var(--region-label-fs);
  font-weight: var(--weight-title);
  color: var(--ink);
}

.ui-gallery__shape {
  display: grid;
  gap: var(--gap-stack);
}

.ui-gallery__shape-controls {
  padding: var(--panel-pad-y) var(--panel-pad-x);
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--gap-inline);
}

.ui-gallery__scale-clock {
  font-family: var(--font-display);
  font-weight: var(--weight-title);
  font-variant-numeric: tabular-nums;
  color: var(--ink);
}

.ui-gallery__scale-date {
  font-family: var(--font-data);
  color: var(--ink-2);
}

.ui-gallery__scale-note {
  font-size: var(--text-meta);
  color: var(--ink-2);
}
</style>
