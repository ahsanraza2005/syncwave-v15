SyncWave Lite v16
Deploy the extracted folder with index.html at the root on Netlify.
Use Lite on every device and create a new room. This release uses the
original v12 Firebase configuration and rooms path. If you previously
replaced the database rules with v15-only rules, restore the permissions
for the original rooms path from your v12 backup before using Lite.
Keep unrelated rules intact. No v15 anonymous authentication is required.

Keep the fonts folder alongside index.html. Use Load to cue a link, then press Play.
Open the menu to change sync settings, approve requests or leave.
Deploy this folder as a static site. Use the same build on all devices.
Open a new room, load a YouTube video and have each guest tap Enable
Guest Sync. Under Device timing, reset any adjustments from previous tests.
Keep the tabs visible and use the phone speakers for a first comparison.

Press Play once. The ready count shows how many players have reported
the requested video cued or paused near the requested position. It does
not prove enough video is buffered or that the speaker is ready. If the
room's viewer count is stale, the host waits up to four seconds for guests.
If the host itself is unready, Play can be retried. While preparing,
press Pause to cancel.

The host then requests a server timestamp. The host and guests use that
time plus one shared lead time. The host preset selects the lead time.
Smooth 2200 ms, Balanced 1800 ms, Tight 1500 ms, Ultra 1200 ms.
These intentional waits allow devices to prepare. Late joiners catch up.

After YouTube reports playback, each device checks its local position.
Sustained errors can trigger a local seek. Sync Now requests a check
without restarting the room. A seek can briefly buffer on a slow device.
Device timing shows the estimated media position against the room clock.
It cannot measure speaker delay. Only use the manual adjustment for
a consistent offset, never one that switches sides.

This package uses your previous Firebase project. No live settings were
changed. All devices need permission to read and write their room, including
the readyDevices entries and the preparing status. Do not make the database
public to work around a permissions error. No new service is required.

Build 8 uses a second reading after 180 ms to confirm automatic corrections.
Balanced checks every 1.2 seconds with a 130 ms drift threshold during
steady playback. Tight checks every 900 ms with a 100 ms threshold.
These thresholds are settings, not guaranteed audio accuracy.
Negative timing adjustments at the beginning delay local playback.
Build 8 timing checks used a simulated player and clock.
Real device audio, browser autoplay and production permissions are unverified.

Host QR invites
Press QR next to Invite. Guests scan with their camera and enter their name.
Save QR downloads a PNG. The code works while the room is active.
Use the deployed HTTPS address so phones can reach the invite.
Keep qr-code.js with the site files.

Installable Cream & Olive edition
Publish this entire folder on HTTPS. Keep all files and the fonts directory.
Close any older tabs and reopen the site after updating. Use Install in the
room menu. The app can also be used directly in a browser.
Open a new room with the same build on all devices. Live rooms and YouTube
require internet. The offline page retains the invite URL and retries when
connectivity returns. An open guest session checks playback after a temporary
Firebase disconnect. Closing the app does not guarantee session recovery.
For each release, increase the sw-build number in index.html and version changed static assets. The update notice checks every five minutes in the lobby and on return.

Concert Mode
Start music and enable guest sync. Tap Start concert to use the last
effect, or the sliders icon to choose a new one. The first show uses
Rainbow. Guests tap Join concert to wait or Join lights during a show.
The countdown lasts three seconds. Tap the screen for controls.
Exit lights returns this device to the room. Stop show ends the lights
for everyone. Playback continues with the YouTube player visible.
The app asks YouTube to disable captions where the player allows it.
Words embedded in the video itself remain visible.

More options includes steady colour, intensity, speed and a host option
to control lights from the room. Effects use the shared room clock.
Each browser chooses its own colour offset locally. There is no phone
roster, per-phone colour assignment or host handoff. The original
readyDevices signals are used to coordinate playback.

Watch room
Hosts can search YouTube or paste a video link in Search. Use the triangle
to load a result, then use the main Play button to start everyone together.
The plus button adds to the queue. Tap the title to expand or collapse it.
Queue and Chat have their own tabs. Guests can paste links in Queue.
