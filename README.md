# All Hands (network prototype)

A starship bridge game for 3 to 5 people. The host's browser runs the ship and shows the main screen on whatever display the crew shares: a laptop, monitor, TV, or projector. Everyone else joins from a phone, tablet, or laptop with a 4 letter room code.

This build exists to pass **Gate 1**: 4 phones stay in sync for a full 45 minute session.

## What's in it

- **Mission 1: Silent Relay.** Answer a distress call, fly through a debris field, survive an ambush, decide whether to accept a surrender, dock with shields down under fire, and jump out before a Dreadnought tears you apart.
- **Free play.** One raider at a time, forever. Good for learning the stations.
- Every station has a **?** button with a 3 line how-to, and every phone shows the current objective.

## How to play a test session

1. On the computer driving the main screen, open the game and click **Host a game on this screen**.
2. Players scan the QR code or open the link, enter the room code, and pick a station.
3. When the slots fill, click **Launch**.
4. Press **D** on the main screen for connection stats. Press **L** to show the full lobby again mid-game.

**Rejoining:** a QR code and the room code stay in the main screen's bottom right corner during play. It turns amber and lists open stations when someone drops. A player who closed their tab scans it and taps **Rejoin**. The main screen frees a station after 6 seconds of silence from that phone.

**Where to play:** use the Cloudflare link (`all-hands.<your-subdomain>.workers.dev`). Connections go through a small relay server, so players can be anywhere: same room, different Wi-Fi, or cellular. The GitHub Pages link still works as a backup, but it connects phones directly to the host, which some networks block.

## Gate 1 checklist

Run one 45 minute session with 4 phones and fill this in.

- [ ] All 4 phones joined within 2 minutes of opening the link
- [ ] Ping on the debug panel stayed under 150 ms for every phone
- [ ] No phone showed "Connection lost" for more than 5 seconds
- [ ] A phone that locked its screen got its station back when unlocked
- [ ] A phone that reloaded the page got its station back
- [ ] A phone that swiped the game away rejoined from the corner QR code
- [ ] The main screen never froze or stuttered
- [ ] Session ran the full 45 minutes

Also write down: which phones and browsers, which station felt boring, and anything that confused people.

## Files

| File | What it does |
| --- | --- |
| `index.html` | Single page; routes to the landing, host, or station screen |
| `js/net.js` | Room codes and connections. PeerJS for real devices, BroadcastChannel for local tests (`?net=local`) |
| `js/sim.js` | The ship simulation. Runs only on the host |
| `js/host.js` | Main screen, lobby, state broadcast at 10 updates a second |
| `js/station.js` | The four phone stations |
| `server/worker.js` | Cloudflare relay: one Durable Object per room code passes messages between host and phones, and serves the game files |
| `wrangler.jsonc` | Cloudflare settings. `.github/workflows/deploy.yml` deploys on every push to main |
| `js/draw.js` | Canvas drawing for the main screen and phone radars |

No build step. Any static web host works, but it must be served over HTTPS for phones to connect.

## Local testing

With the relay (same as production):

```
npm install
npx wrangler dev
```

Then open `http://localhost:8787/?host=1` and `http://localhost:8787/?room=CODE`.

Without the relay, tabs in one browser:

```
python3 -m http.server 8765
```

Open `http://localhost:8765/?net=local&host=1` in one tab, then `http://localhost:8765/?net=local&room=CODE` in up to 4 more tabs of the same browser.

## Art credits

The main screen's 3D models, lightly packed for the web:

- Ships: [Edenpunk](https://edenpunk.itch.io) Spaceship Collection and free Packs Vol 1 and 2 (free for commercial use, no credit required; made with an AI pipeline)
- Relay solar wings: [Quaternius](https://quaternius.com) (Ultimate Space Kit)
- Relay hub, dish, runway and the Stealth Sentry: kitbashed from the [Spaceship Blocks Collection](https://fertile-soil-productions.itch.io/spaceship-blocks-collection) by Fertile Soil Productions
- Meteors and wreckage frame: [Kenney](https://kenney.nl) (Space Kit). Other asteroids are generated in code.
- 3D rendering: [three.js](https://threejs.org) (MIT license, in `vendor/three`)

Add `?2d=1` to the host URL to use the original 2D art.
