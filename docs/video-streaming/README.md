# Video streaming

CROW, the free, open-source TAK server by C4 Raven, ingests live video through [MediaMTX](https://github.com/bluenviron/mediamtx),
which sits in front of `raven` and handles the actual RTMP/RTSP/SRT/WebRTC
traffic. The **Video Streams** tab lists and plays back whatever is currently
publishing; it doesn't hand out separate "stream keys" — publishing
credentials and stream setup work as described below.

## Publishing a stream

Point your encoder (OBS, an EUD's video app, a camera, etc.) at:

```
rtmp://<server>/<path>?user=<username>&pass=<password>
```

- **`<path>`** is whatever name you want this stream to appear under — pick
  something unique per camera/source (e.g. `drone1`, `gate-cam`). It doesn't
  need to be created ahead of time; MediaMTX creates it on first publish and
  it shows up in the Video Streams tab automatically.
- **`<username>` / `<password>` must be a real CROW account**: the same
  credentials used to log into the web UI, not a separate stream key. Every
  publish attempt is checked against the platform's user database.
  - **Use a dedicated, low-privilege account for streaming**, not an admin
    login — the password goes into your encoder's config in plain text, so
    treat it like any other credential you don't want sitting around on a
    field device.
  - If the account has 2FA enabled, note that stream auth is a simple
    username/password check — it does not prompt for a 2FA code.

### If it won't connect

- **Times out / never connects at all** — the port isn't reachable, almost
  always a firewall issue rather than anything in CROW itself. Confirm the
  relevant port (below) is open, e.g. `sudo ufw status` or `sudo firewall-cmd
  --list-ports`, and check for a second firewall layer in front of the server
  (a cloud provider's security group, or a router/hypervisor port-forward) if
  `ufw` already allows it but the port still isn't reachable from outside.
- **Connects, then immediately drops with an authentication error** — the
  username/password don't match an existing CROW account. Check under **Admin
  → Users** that the account exists and the password is current; reset it
  there (or from **Profile**, if it's your own account) if unsure.

## Example: publish then view a stream

Publish a webcam or a test file with `ffmpeg`, path `drone1`, account
`streamer`:

```
ffmpeg -re -i /dev/video0 -c:v libx264 -f flv \
  "rtmp://tak.example.org/drone1?user=streamer&pass=YOUR_PASSWORD"
```

**In OBS Studio:** Settings → Stream → Service: *Custom...*

- Server: `rtmp://tak.example.org`
- Stream Key: `drone1?user=streamer&pass=YOUR_PASSWORD`

(OBS joins Server and Stream Key with a `/` to build the same URL as above.)

To view it, either:

- **In the dashboard**: open the Video Streams tab and click **Watch** on
  `drone1`. It plays over WebRTC (**Low Latency**); switch to **Reliable** for
  HLS if the picture stalls.
- **Outside the dashboard**: click **Copy stream link** on the stream and
  pick **HLS Link**, **WebRTC Link** or **RTSP Link**, then paste it into VLC,
  `ffplay`, or a browser. The HLS link carries your own sign-in token, so
  don't share it:

  ```
  ffplay "https://tak.example.org/hls/drone1/?jwt=<token in the copied link>"
  ```

## Available protocols

| Protocol | Port | Firewall after an install |
|---|---|---|
| RTMP | `1935/tcp` | Open |
| RTMPS (TLS) | `1936/tcp` | Open |
| RTSP | `8554/tcp` | Open |
| RTSPS (TLS) | `8322/tcp` | Open |
| SRT | `8890/udp` | Open |
| WebRTC (playback) | `443/tcp` signaling (through nginx), `8189/udp` media | Open |
| HLS (playback) | `443/tcp`, under `/hls/` (through nginx) | Open |

The installer opens these when ufw or firewalld is on. MediaMTX's own HLS and
WebRTC ports (8888 and 8889) stay closed: nginx reaches them on the server
itself. If you closed a port and need it again, run
`sudo ufw allow <port>/<tcp|udp>`. Prefer the TLS variant (RTMPS/RTSPS) when
your encoder supports it, since RTMP/RTSP send that account password in the
clear.

## Suggestions

- **Give every source its own path.** Reusing a path for a different camera
  works, but it also means anything with the old link (dashboard tiles,
  playback URLs already copied out) starts showing the new source instead.
- **The Watch player starts with WebRTC**, which has the lowest delay. Switch
  it to **Reliable** (HLS) on a poor link.
- **Recording is opt-in per stream**: turn on **Record** on the stream's card
  once a source is live rather than assuming it's being captured.