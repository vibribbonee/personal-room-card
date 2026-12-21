# Options

Everything here is optional, and most of it is in each card's visual editor.

## Room card

| Option | Default | |
|---|---|---|
| `fallback_area` | none | Room to show while you haven't been found |
| `fixed_area` | none | Always this room (a wall tablet) |
| `show_room_picker` | only without a tracker | Room menu, Auto and Pin |
| `rooms_path` | Home Assistant's room pages | Where room links go; or `rooms.<area>.path` per room |
| `auto_readings` | `true` | Temperature, humidity, CO₂ and open windows from the room's own sensors |
| `rooms.<area>.readings` | automatic | Choose the sensors yourself (`temperature`, `humidity`, `carbon_dioxide`, `window`) |
| `rooms.<area>.cards` | automatic | Your own cards for a room |
| `rooms.<area>.shortcuts` | none | Shortcuts for a room |
| `away_title` | your home's name | Title while you're away |
| `away_rooms` | `true` | List rooms while you're away; `false` shows `fallback_cards` |

**Following you.** A new room has to hold for `room_switch_delay` seconds (30) before the card switches. The last room stays for `room_loss_grace` seconds (90) when the signal drops. The card never switches while you tap it (`interaction_hold`, 20 s). Two of your devices in different rooms count as unsure.

### Who's home

| Option | Default | |
|---|---|---|
| `show_household` | `true` | Who else is home |
| `household_exclude` | `[]` | People to leave out, like a kiosk login |
| `household` | everyone with a login and a tracker | List people yourself |
| `show_still_on` | `true` | What's still on while you're away |
| `show_all_off` | `true` | The All off button |
| `still_on_limit` | `8` | Tiles before "…and N more" |
| `still_on_exclude` | `[]` | Entities to never list |

On means: lights and fans that are on, media that's playing, climate that isn't off. Light groups and the screens of voice devices are skipped. If someone else is home, the card says what's on but doesn't offer to switch it off.

### Extra cards for some people or rooms

Each rule matches `persons`, `users` and `areas`; `replace: true` shows only its cards. This changes what's shown, not who may control what.

```yaml
card_rules:
  - persons: [person.alex]
    areas: [kitchen]
    cards:
      - type: tile
        entity: switch.coffee_machine
```

## For You

| Option | Default | |
|---|---|---|
| `low_battery` | `20` | Percentage at which your own devices show |
| `hide` | `[]` | Entities to never show |

Dismissed items come back when they happen again. Warnings like smoke or a leak can't be dismissed.

## Shortcuts

Without settings, a room offers its own scenes and scripts. To choose them, pick entities in the settings, or write them in YAML for full control:

```yaml
rooms:
  bedroom:
    shortcuts:
      - entity: scene.reading
      - name: Dim lights
        entity: light.bedroom
        domain: light
        service: turn_on
        data: {brightness_pct: 25}
        only_evening: true
        confirm: Dim the lights?   # optional
```

**Heating and fan tips.** Turn these on per room to be offered heating when it's cold or the fan when it's warm. Nothing runs by itself.

## Status pills

`hide` leaves out a battery, `hide_alarm: true` the next alarm.

Shows your phone, watch, laptop and tablet by themselves: trackers of your `person`, and companion-app devices named after you ("Alex's iPad"). A device silent for a day is left out. To choose them yourself:

```yaml
type: custom:personal-status-pills
profiles:
  person.alex:
    devices:
      - entity: sensor.alex_phone_battery_level
        label: Phone
        icon: mdi:cellphone
    alarm_entity: sensor.alex_phone_next_alarm
```

## Agenda

Without settings it shows every calendar. Once you add someone under `people`, each person sees the shared items plus their own.

```yaml
type: custom:personal-agenda-card
calendars:                      # everyone sees these
  - {entity: calendar.holidays, label: "📅", accent_color: green}
people:
  person.alex:
    calendars:
      - {entity: calendar.alex_work, label: "💼", accent_color: red}
    todo: todo.alex_s_list
```

| Option | Default | |
|---|---|---|
| `show` | all parts | `birthdays`, `calendar`, `todo` |
| `auto_todo` | `true` | Finds a list called "<Name>'s list" |
| `shared_todos` | `[]` | To-do lists everyone sees |
| `hide_empty_todo` | `true` | Hide a list with nothing on it |
| `show_to_everyone` | `false` | Show shared items to people who aren't under `people` |
| `calendar_media` | always | Screen size to show the calendar on, e.g. `"(min-width: 768px)"` |
| `calendar_card`, `birthday_card` | none | Options passed to those cards |

Uses [Calendar Card Pro](https://github.com/alexpfau/calendar-card-pro) when it's installed, otherwise Home Assistant's own calendar card.

## Birthdays

Reads `birthday` (`16-02-2001`, `06-04` or `2001-02-16`) and `pronouns` (`they/them`, or `pronoun1` to `pronoun3`) from each person. Someone without pronouns is called by name. You can add these attributes with `homeassistant: customize:`.

| Option | Default | |
|---|---|---|
| `days_ahead` | `14` | How far ahead to look |
| `show_own` | `true` | Greet you on your own birthday |
| `date_order` | day first | `MDY` for month first |
| `extra` | `[]` | People without a login: `{name: Grandma, birthday: 03-05, pronouns: she/her}` |
