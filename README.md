# CROW web console: manage a free, self-hosted TAK server

**CROW is the free, open-source, self-hosted TAK (Team Awareness Kit) server
by C4 Raven**, for ATAK, iTAK, WinTAK and TAKX. This repo is its web console,
which comes with every CROW install. It gives admins and operators user,
device (EUD) and certificate management, groups, data packages, missions,
video streaming, Federation Hub and an optional live map, all from the
browser. To install a server, use
[c4raven-server-setup](https://github.com/C4-Raven/c4raven-server-setup#install)
or follow [How to self-host a TAK server](https://c4-raven.github.io/self-host-tak-server.html),
the full guide with pictures. It is not a
WebTAK client: see the [FAQ](https://c4-raven.github.io/faq.html).

The commands, file names, services and some screens still say `raven` or
**Raven**. That is the same software: CROW.

<p align="center">
  <img src="docs/screenshots/login.png" alt="CROW login screen" width="600">
</p>

<p align="center">
  <a href="https://c4-raven.github.io"><strong>Docs</strong></a> ·
  <a href="https://github.com/C4-Raven/c4raven-server-setup"><strong>Install</strong></a> ·
  <a href="https://c4raven.net"><strong>c4raven.net</strong></a> ·
  <a href="https://discord.gg/CxwzMQChP3"><strong>Discord</strong></a> ·
  <a href="https://www.instagram.com/c4ravenofficial/"><strong>Instagram</strong></a>
</p>

> [!TIP]
> **Looking for the guides?** The [User Guide](https://c4-raven.github.io/guide/)
> and FAQ are on the [documentation site](https://c4-raven.github.io). The
> Technical Documentation, the other supporting documents and help are in our
> [Discord server](https://discord.gg/CxwzMQChP3).

## What's in it

The dashboard surfaces everything an operator or admin needs at a glance:
CPU, memory, disk and network charts (the server keeps the last hour, so
there's no gap when you come back to the page), uptime, how many EUDs (End
User Devices) are online, active alerts, and system details, alongside
dedicated pages for the live map, data packages, video streams and
recordings, missions, and groups.

<p align="center">
  <img src="docs/screenshots/dashboard.png" alt="CROW dashboard" width="700">
</p>

It includes a proper account security flow. New accounts must set their
own password at their first sign-in, and accounts that must set something
else up are taken through it on their next login: if an account has to
set up two-factor authentication (optional on CROW, with an authenticator
app), the login page generates a QR code and walks the user through it
inline, and if a password change is required, they're taken straight to
setting a new one before they can do anything else. That includes the very
first sign-in on a new server: the installer ends by printing
`Username: Admin` and `Password: password`, and that password has to be
changed straight away.

<p align="center">
  <img src="docs/screenshots/first-sign-in.png" alt="Change Password page shown at the first sign-in" width="600">
</p>

<p align="center">
  <img src="docs/screenshots/2fa-setup.png" alt="Inline two-factor setup on the login screen" width="600">
</p>

The admin Users page reflects this: instead of an admin having to manually
choose and communicate a new password, each user's menu has one-click actions
to force a new password on next login, or issue a system-generated temporary
password for someone who's completely locked out. The same menu covers
enrolling a device with a QR code, which adds the server to ATAK or WinTAK and
enrolls that user without a password (so treat the code like a password),
and pushing a file straight to someone's TAK device. A dot next to each user
shows who is online right now; users from a Federation Hub partner count as
online while the partner relays them, and carry a "Federated from" badge.

<p align="center">
  <img src="docs/screenshots/users.png" alt="Admin users page with online dots and the per-user actions menu open" width="700">
</p>

Connected devices (EUDs) get their own live-updating table — platform,
callsign, last event time, and a connect/disconnected status that reflects
the actual state of each device's connection to the server, not just whether
it's ever checked in.

<p align="center">
  <img src="docs/screenshots/euds.png" alt="EUDs page listing connected and disconnected devices" width="700">
</p>

Whether one user's position and messages reach another is controlled from
the Groups page: a named group, or a quick pairwise connection drawn directly
between two users, one-way or mutual. See [`c4raven-server`'s Groups and
visibility docs](https://github.com/C4-Raven/c4raven-server/blob/main/docs/architecture.md#groups-and-visibility)
for how that actually routes under the hood.

<p align="center">
  <img src="docs/screenshots/groups.png" alt="Groups page listing named groups" width="700">
</p>

The admin Network page shows every device that has reached the server in
the last 24 hours on a live map, grouped by radio network (address ranges
you set on the same page) or Internet & cellular, with gateways and the
radios they relay and when each was last heard. Admins can TAK-ping or
ICMP-ping one radio or a whole network, or disconnect a device; read-only
admins see the page with IP addresses hidden. A Federation switch adds each
partner server with the users heard from it in the last 24 hours.

<p align="center">
  <img src="docs/screenshots/network.png" alt="Network page: radio networks, a gateway relaying radios, phones and partner servers" width="700">
</p>

## Federation Hub

A dedicated tab for managing [TAK Server Federation
Hub](https://github.com/C4-Raven/federation-hub-setup) — status, trusted CA
groups, and outgoing connections to partner hubs, plus a policy diagram for
drawing data-sharing rules between them by clicking one partner and then
another, all through a normal admin login. Every node on the diagram carries
a live green/red status dot (polled every 10 seconds) so a broken federation
link is visible at a glance instead of only showing up when a message fails
to arrive. The backend holds Federation Hub's own admin client certificate
and proxies every call, so nobody needs that certificate imported into their
browser just to check on federation status day to day.

<p align="center">
  <img src="docs/federation-hub/federations-diagram.jpg" alt="Federation Hub policy diagram with live connection status" width="700">
</p>

This mirrors the drag-and-drop policy editor built into Federation Hub's own
native console (below) closely enough that the two stay interchangeable —
rules drawn in one show up in the other.

<p align="center">
  <img src="docs/federation-hub/native-policy-editor.jpg" alt="Federation Hub's native Policy Manager console" width="700">
</p>

See [`docs/federation-hub`](docs/federation-hub) for the rest of the
screenshots (status, CA groups, and the 2FA-gated admin certificate download
for the smaller number of cases that still need Federation Hub's own native
console directly).

**Users routing** decides who shares with each partner: tick local users
and add them to a partner server, and only those users send to it and
receive what it sends. A partner with no routed users shares nothing, and
since 2.5.27 federation stops after an upgrade until users are routed.

<p align="center">
  <img src="docs/screenshots/federation-routing.png" alt="Users routing tab: local users and one card per partner server" width="700">
</p>

## Video Streaming

The Video Streams tab lists and plays back whatever's currently publishing
through the server's MediaMTX instance — there's no separate stream key to
issue: an encoder authenticates with a real CROW account over RTMP (or
RTSP/SRT), and the stream shows up automatically. See
[`docs/video-streaming`](docs/video-streaming) for the exact URL format,
which ports need to be open for each protocol, and troubleshooting a
publish that won't connect.

## Stack

React + TypeScript, [Mantine](https://mantine.dev/) for UI components, Vite
for the build. Talks to the [c4raven-server](https://github.com/C4-Raven/c4raven-server)
backend over its REST API.

## Development

This project uses [Yarn](https://yarnpkg.com/) (via Corepack):

```
corepack yarn install
corepack yarn dev      # start the dev server
corepack yarn build    # production build to dist/
```

## License

GPL-3.0-or-later (see LICENSE).

The CROW web console began as a fork of [OpenTAKServer-UI](https://github.com/brian7704/OpenTAKServer-UI)
by Brian Wallen and contributors (GPL-3.0), and we thank them for the
foundation. Since August 2026, C4 Raven has rewritten and extended almost all
of the code. The Federation Hub pages are C4 Raven's own work, not part of
OpenTAKServer-UI. See [NOTICE](NOTICE).
