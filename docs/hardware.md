# Hardware revisions and updates

Every release says which plotters it is for. A plotter checks that before it fetches anything, and
installs a release by itself only on hardware the release lists as working.

## Which revision is my plotter?

Settings, Wi-Fi, **Hardware revision**. It is 1 unless you change it. Change it only when a release
note asks you to, after you have changed the machine to match.

| Revision | What it is |
|---|---|
| 1 | The machine as built: Raspberry Pi Pico 2 W or 2 WH; two or three 28BYJ-48 5 V motors on ULN2003 boards (upright wiring: X on GP6-9, left Y on GP10-13, right Y on GP18-21; the earlier wiring, X on GP18-21, right Y on GP10-13, left Y on GP6-9, is the setting Wiring under Settings, Calibration, and every plotter set up before 2026-12-23 keeps it); SG90 pen servo on GP22; optional limit switches on GP2 (X) and GP3 (Y). |

## What the current release supports

**Works, and updates by itself:** revision 1, as above.

**Works after setting it up by hand** (Settings; never installed by itself on hardware listed here):

- other lead screws, pulleys or gearing on the same motors (Calibration, steps per mm);
- a different drawing area or home corner;
- motors that turn the wrong way, or one Y motor only (Drawing area, Reverse);
- normally-closed limit switches;
- other pen angles.

**Does not work at all:**

- the original Pico, the Pico W, or any other RP2040 board (a different chip);
- a Pico 2 without the W (it has no Wi-Fi or Bluetooth);
- step/dir drivers such as the A4988, DRV8825 or TMC2208;
- NEMA 17 or other motors that need more than a ULN2003;
- motors, servo or switches on other pins.

Settings, About shows the same three lists for the newest release, and what they mean for this plotter.

## How a release says it

`site/fw/index.txt` on the update site:

    3685a82fb3996b1b 490586 59f2f3c6fc19a195     the firmware image: fingerprint, size, id
    board rpipico2w                              built for this board only
    layout 1                                     flash layout; a different one must be flashed with the cable
    api 1                                        the API level this firmware speaks
    appneeds 1                                   the app in this release needs at least this API level
    works 1 | <words>                            revisions it installs on by itself
    manual - | <words>                           revisions it works on after setting up by hand
    no - | <words>                               what it does not work on

What a plotter does with it:

| The release | Automatic update | Update from the app |
|---|---|---|
| lists this revision under `works` | installs it | offers it |
| lists it under `manual` | says so, installs nothing | offers it, and says what to set up |
| lists it under `no`, or not at all | says so, installs nothing | says why, offers nothing |
| is for another board | says so, installs nothing | says why, offers nothing |
| has another flash layout | says so, installs nothing | says to flash it with the cable |
| has an app that needs a higher API level | leaves the app as it is (the firmware still comes if it is for this plotter) | says the app waits for a newer firmware |

The lists are written by hand in `pico2w/release.txt`; `make firmware` adds them to `site/fw/index.txt`.
For a change that breaks some machines, take their revision out of `works`: into `manual` with what to
do, or into `no`. If the app needs the new firmware, raise `API_LEVEL` in `lib/plotcore/hal.h` and
`appneeds` in `release.txt` together.
