# Playback reliability checks (B14)

Owner: Person B. Tested on: ______ (browser / phone), build: live Netlify site and localhost.

Run each case, fill the **Actual** column, mark Pass or Fail, and fix every Fail. Done when none of the cases leaves the player stuck or playing two sources at once. A case passes when the app stays usable, nothing plays twice, and the user sees a plain message instead of a silent failure.

| # | Case | How to run it | Expected | Actual (fill in) | Message the user sees | Pass / Fail | Fix (commit) |
|---|------|---------------|----------|------------------|-----------------------|-------------|--------------|
| 1 | Dead stream URL (Jamendo/Audius) | Play a song, open DevTools, **Network**, right-click the audio request, **Block request URL**, play it again | Song stops, player returns to idle, no endless spinner | | "This song can't be played right now. Try another one." | | |
| 2 | Blocked YouTube video | Play a YouTube song whose video is removed or embed-restricted, or block `youtube.com` in DevTools and play | Player shows an error state, then skips or waits for the user, not a black box | | "This video isn't available. Skipping to the next song." | | |
| 3 | Network drop mid-track | Play a song, DevTools **Network**, set **Offline**, wait 10 s, set **No throttling** | App stays open, shows an offline notice, recovers when the network returns | | "You're offline. Playback will resume when you're back online." | | |
| 4 | Switching source while loading | Start a YouTube song, and before it loads press a Jamendo song, then the reverse | Only the second song plays, the first never starts afterwards | | (none needed) | | |
| 5 | Rapid skip taps | Press **Next** 10 times as fast as you can | Only the last song plays, no overlapping audio, no console errors | | (none needed) | | |
| 6 | Two tabs open | Play in tab A, then play a different song in tab B | App stays usable in both. Decide the rule: either the first tab pauses, or both play. Write the rule in the Actual column | | "Playing in another tab. Paused here." (only if the rule is to pause) | | |
| 7 | Phone screen lock | Play on a phone, lock the screen for 1 minute, unlock | Audio songs keep playing or resume. YouTube songs may pause: record what happens | | "Playback paused. Tap play to continue." | | |

## Notes after testing

- Cases that failed and what was changed:
- Cases that cannot be fixed (browser limits) and how the app explains them:
- Console errors seen (copy the text):
