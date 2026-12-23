SyncWave • Build 15

Set up Firebase before publishing

This static build uses the existing Firebase project. Each tab signs in
anonymously so the server can distinguish participants. No account form
or password is needed. Use a fresh room with v15 on every device.

1. In Firebase Console, open Authentication > Sign-in method and enable
   Anonymous. If the project restricts API keys, allow your site origin
   and the Firebase Authentication API for the configured web key.
2. Back up the existing Realtime Database rules. On a dedicated project,
   review database.rules.json and publish it under Realtime Database >
   Rules. If the database also serves another app, merge just roomsV15
   inside the existing rules object. Remove any broader read/write grant
   at the root. Firebase child rules cannot narrow a parent grant.
   Preserve unrelated rules and limit any older permissions to their
   own paths. Do not make the database public.
3. Deploy this entire directory to Netlify as static files, with index.html
   at the publish root. No build command or server function is required.
   The ZIP includes the rules for manual setup. Netlify cannot install
   them in Firebase. Close older tabs or refresh the installed app.
4. Open the HTTPS site on two devices and create a new room. Check that
   only its host can transfer control. Old rooms use a separate path and
   do not migrate. Existing active rooms on the old path still require
   their original rules.

Transferring control

Tap the watching count at the top of the room. The host can choose
Make host next to a connected guest who has enabled Guest Sync.
Confirm to hand over playback, queue management, approvals and lights.
If fullscreen is open, tap Exit lights to get back to the room first.
If a song is starting, let it start before transferring.

The original host remains a guest. That guest can leave safely.
The current host's Leave button ends the room. Hand off before closing
the host tab. Abruptly closing a browser may leave a room without a host.
A new session does not recover a previous anonymous identity.
Anonymous sign-in identifies a tab. Check names
before handing over. For private rooms enable guest approval.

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

SyncWave uses a second reading after 180 ms to confirm automatic corrections.
Balanced checks every 1.2 seconds with a 130 ms drift threshold during
steady playback. Tight checks every 900 ms with a 100 ms threshold.
These thresholds are settings, not guaranteed audio accuracy.
Negative timing adjustments at the beginning delay local playback.
Timing checks use a simulated YouTube player and clock.
Playback tests also used local MP3 and WebM files in Chromium.
Host handoff and permission checks used local Firebase emulators.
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

Watch room
Hosts can search YouTube or paste a link in Search. Use the triangle
to load a result, then the main Play button to start everyone together.
The plus button adds to the queue. Tap the title to expand or collapse it.
Queue and Chat have their own tabs. Guests can paste links in Queue.

Video and Audio only
Choose a mode below the player. This changes just your device.
A direct HTTPS link ending in .mp4 or .webm lets you switch between video
and audio during playback. Audio files such as MP3 start in Audio only.
Use public media you have permission to share. Everyone in the room gets
the full URL including query parameters. Avoid private links or tokens.
The file must play in each device's browser and support seeking for sync.
Hiding direct video keeps the same stream, so data use may stay the same.

YouTube's embedded player needs a visible video. For Audio only, select
a matching file on your device. Use the same recording with the same
start time. SyncWave checks the duration when available. Your local file
stays on your device. Switching back to Video or changing tracks releases
the file. YouTube videos can also play with lights around the visible video.

SyncWave requests that selectable captions stay off when the player allows
it. Words printed into the video itself will still appear.

Concert Mode
With a song playing, tap Start concert to use the last effect saved
on this browser. The first show uses Rainbow. Guests can tap Join concert
before a show, or Join lights while the show is running. All devices use
the same three-second start countdown.

Use the settings icon next to the concert button to preview an effect or edit
settings. Tap Start show in 3s or Apply changes. Saved settings include
effect, colour, speed and intensity. Individual assignments belong to the
current show. Control from room applies when starting from settings.

On this device
  Video        Show the video with lights around it and sound on.
  Audio only   Fill the screen with colour and keep the audio playing.

Tap the lit screen to bring back controls. Exit lights leaves the show
on that device. Stop ends the lights for everyone. Playback continues
when you leave or stop the show. If a browser blocks sound, tap Enable
audio or Resume audio. Use Sync now to check timing.

More options includes Steady colour. Hosts can also change intensity,
speed where applicable, and individual phone colours. To run the show
without going fullscreen, select Control from room before starting.
Screen wake lock and native fullscreen depend on the browser. Keep
the page visible. Colours follow the room clock independently of the beat.
