<img src="docs/icon.png" alt="" width="64" height="64" align="right">


# Personal Room Card

Dashboard cards that follow whoever is signed in: your room, your devices, your agenda. One dashboard works for everyone in the house.

![The room card at home and away, and the For You card](docs/room-card.jpg)

## The cards

| Card | Shows |
|---|---|
| **Personal Room** | The room you're in: lights, climate, media, temperature, humidity, CO₂ and open windows. Away: what's still on, with an **All off** button. |
| **Personal For You** | Only what needs you: a low battery, a window open while heating, a door left open, a leak. Hidden otherwise. |
| **Personal Shortcuts** | Your most used shortcuts for this room and time. |
| **Personal Status Pills** | Your phone, watch and laptop batteries, and your next alarm. |
| **Personal Agenda** | Shared calendars plus your own, and your to-do list. |
| **Personal Birthdays** | Whose birthday it is or will be, with the right pronouns. |
| **Personal Commute** | When to leave for your train (Nederlandse Spoorwegen). |

## Setup

1. Add this repository to the Marketplace as a custom repository (type **Dashboard**), install it and reload the browser.
2. Edit a dashboard, choose **Add card** and search for **Personal**.

Each card works without settings, as long as your login has a person (**Settings → People**).

To follow you from room to room, the room card uses [Bermuda](https://github.com/agittins/bermuda) Bluetooth tracking. Without it, you choose the room yourself.

[All options](docs/options.md)

## Development

Edit `src/`, run `./build.sh`, and commit `dist/` too. Test with `node tests/render.cjs` (needs Playwright).
