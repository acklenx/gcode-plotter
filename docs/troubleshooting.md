# Troubleshooting

[Home](../README.md) · [Assembly](assembly.md) · [Getting started](getting-started.md) · [The screens](screens.md) · [Layers](layers.md) · [G-code](gcode.md) · [Speed](speed.md) · [Backlash](backlash.md) · [Troubleshooting](troubleshooting.md) · [Development](development.md)

## Logs: send them when something is slow or wrong

Settings, About, **Logs** (or Help, Logs; or About, Logs) shows two logs. **Copy both** puts them on
the clipboard to paste into a message. **Copy logs**, next to each Logs button, copies both without showing them.

- **Plotter log** (kept on the plotter, the last 200 lines, cleared when it restarts): its start-up,
  each command with where it came from, its answer, how long it **waited** in the plotter's queue and how
  long it **ran**; Bluetooth connecting and dropping (with the reason code), the phone changing the link;
  Wi-Fi changes; the main loop held up for a quarter of a second or more, and by what; drawings starting,
  pausing and ending; alarms; refused requests; settings saved (names only, never a password); updates.
- **App log** (kept on the phone, the last 400 lines, kept across reloads): each command with how long it
  took to **reach the plotter and answer**, **wait there** and **move**, next to what the speed setting
  says it should take; connections, drops and reconnections; status replies that were slow (over 1.5 s)
  or failed; the plotter's state changes; every message the app showed. At the top: the app's build, the
  phone, the Bluetooth link and the speed settings.

The plotter log is shown on the phone's clock, so the two line up. Times in the app log are only as fine
as its status checks (every 0.3 s while moving, 0.9 s when idle).

## Connecting

| What you see | Why, and what to do |
|---|---|
| No **PenPlotter** network | When a Wi-Fi network is saved, the plotter's own network only lasts 20 seconds after power-on unless someone joins. Unplug it, plug it in and join straight away. If the light never comes on, the firmware is not flashed: see [getting started](getting-started.md) |
| Joined, but the page does not open | Use `http://192.168.4.1` with `http://` typed out. Turn off mobile data if the phone keeps leaving for the internet |
| "No internet" warning on the phone | Expected. Choose to stay connected |
| Cannot find it on your own Wi-Fi | Try the address ending in `.200` on your network (then `.201`, `.202` if you have several plotters), or its name with `.local`, such as `http://penplotter-brave-otter.local`. Look in your router's list of devices. Or power-cycle it, join **PenPlotter** within 20 seconds, and read the address under Settings, Wi-Fi |
| It will not join your Wi-Fi (dark, SOS three times) | Wrong name or password, or a 5 GHz-only network: the Pico uses 2.4 GHz. It returns to its own network so you can correct it |
| Phone and plotter are on different networks or VLANs | The phone's network must be allowed to reach the plotter's. A plotter's `.local` name (such as `penplotter-brave-otter.local`) does not cross networks without an mDNS reflector: use the numeric address |
| The fixed `.200` address is not taken | The plotter only takes it if nothing else answers there and the network is an ordinary /24. Otherwise it keeps the address the router gave it. Reserve the address on the router |
| I want internet and the plotter at once | Use Bluetooth or a USB cable with the [hosted copy](https://acklenx.github.io/gcode-plotter/site/), or put the plotter on your Wi-Fi (Settings, Wi-Fi) |
| No *Connect by Bluetooth* button | It needs Chrome or Edge (Android, ChromeOS, Windows, macOS) and the `https` hosted copy, not the page at 192.168.4.1. iPhone and iPad browsers have no Bluetooth for web pages. On Android, Bluetooth and Location must be on |
| The plotter's Wi-Fi disappears when a phone connects by Bluetooth | On purpose: Bluetooth answers faster without it. It comes back 10 seconds after the phone disconnects. To keep it, Settings, Wi-Fi, *Wi-Fi while a phone is connected by Bluetooth*: *Keep it on* |
| No Wi-Fi at all, not even its own network | *Wi-Fi while a phone is connected by Bluetooth* is set to *Always off*. Connect by Bluetooth or USB and set it back |
| Buttons are slow over Bluetooth | Settings, About: if the phone refused the fast link or talks every 30 ms or more, move closer or turn off other Bluetooth devices. A long hold-up in the plotter names its cause there |
| The app never connects by Bluetooth by itself | Chrome on Android keeps this off: open `chrome://flags`, turn on *Experimental Web Platform features* and *Use the new permissions backend for Web Bluetooth*, press *Relaunch*, then connect once with the button. After that it connects as soon as the plotter is on and in range. The app log says when the browser does not allow it |
| The plotter is not in the Bluetooth list | Firmware from before Bluetooth (flash the current `penplotter-pico2w.uf2`), or too far away. It is listed as `PenPlotter` and its name |

## The status light

| Pattern | Meaning |
|---|---|
| Morse **CQ**, repeating | Its own network is up, nobody connected |
| Slow flash | On your Wi-Fi, nobody connected |
| Steady | A phone or computer is connected |
| Fast flash | Talking, or joining your Wi-Fi |
| **SOS**, repeating | Alarm: a limit switch was hit or homing failed. Clear it on the page or send `M999` |
| Dark 2 s, **SOS** three times, dark 3 s | Could not join your Wi-Fi; going back to its own network |
| Dark for 3 s | About to change network |
| Nothing at all | No power, or no firmware |

## Drawing

| What you see | Why, and what to do |
|---|---|
| Mirrored or upside down | The home corner setting does not match where your pen parks. **Settings, Drawing area, Home corner** |
| One axis runs the wrong way | The same setting, or the *reverse* switch for that axis in Settings |
| The two Y motors fight: the bridge twists or buzzes and does not move | One of them turns the wrong way. Turn on **Reverse the left Y motor only** under Settings, Calibration |
| One motor hums and its board's lights flash, but it does not turn | Two of its four signal wires are crossed, most often the middle two. All four lights still take turns, so the board looks fine. Follow the ribbon from the board to the Pico: the wires must stay in order, IN1 to IN4, with none crossing over. Either way round is fine; crossed is not. If the ribbon is right, the load may be too stiff: push the carriage by hand with the power off |
| Everything is too big or too small | Steps per mm. Draw the 50 mm calibration square (Draw, Calibration), measure it, and use the calculator in Settings |
| Circles come out as ovals | Steps per mm differs between X and Y: calibrate each |
| Lines wobble or corners are rounded | Slow down (Settings, Speed), and check the belts or racks for slack |
| Circles do not close, or the two halves of a shape do not meet | Backlash: the slack when an axis turns round. Run **Measure backlash** under Settings, Calibration: see [Backlash](backlash.md) |
| The pen drags between strokes | Raise the pen-up angle on Move and *Save as pen up* |
| The pen does not mark, or presses too hard | Adjust the pen-down angle and *Save as pen down*. Each pen colour can have its own angle on Upload |
| Raising the top speed changes nothing | The pen never gets that fast before it has to brake. Raise the acceleration too; **Settings, Speed** says what speed is reached |
| After a drawing the pen stops short of home, and **Go home** does nothing | A motor skipped, most often on the long fast move home. Without limit switches the plotter counts steps and cannot notice, so it believes it is home. Move the pen to the corner, press **Set home**, and lower the top speed (8 mm/s is safe) or the acceleration in **Settings, Speed**. Check that nothing catches: cables, a screw, a tight rack |
| The motors hum but do not turn, or skip | Check all four wires of that motor go to the right pins in order; lower the speed and acceleration |
| A drawing starts in the middle instead of at one end | Shapes and files are drawn in the order that needs the least pen-up travel. Turn off *Shortest pen-up travel* on Upload to keep the file's own order. Typed text is always written in reading order |
| The drawing stops and asks for something | A pen change. Fit the pen it names and press **Continue** |
| It stopped part way | A limit switch was touched (alarm), or power dipped. Motors and servo together need a supply that holds 5 V |
| "Outside the drawing area" | Soft limits are on and the drawing does not fit: make it smaller on Upload, or enlarge the drawing area in Settings if your plotter really has the room |

## The page

| What you see | Why, and what to do |
|---|---|
| The on-screen pen lags or jumps | It follows reports from the plotter about three times a second and predicts in between. A weak Wi-Fi signal makes the reports late |
| An old version of the page after updating | Reload once. The hosted copy keeps an offline cache and reloads itself when a new version arrives |
| "Demo mode" banner | The page cannot reach a plotter. On the hosted copy that is normal: use *Connect by USB* (Chrome or Edge) |
| My drawings are gone on another device | Saved drawings live in each browser. Export from the Library, or share a `.plot.json` |
| Undo is greyed out | Nothing has changed since the page was opened, or a drawing is running |

## Starting again

- **Factory settings:** Settings, This device, *Reset*, or send `M502` then `M500`.
- **Reflash:** hold BOOTSEL while plugging in and copy the `.uf2` again. Settings survive (a drawing
  stored on the plotter does not).
- **"The app's files are not on it":** the plotter works but its app files are missing. Reflash the
  `.uf2`, or open the app on the web, connect by Bluetooth and use Settings, About, *Update the app on the plotter*.
- **Read the log:** the Console shows everything the plotter says, including why a command was refused.
