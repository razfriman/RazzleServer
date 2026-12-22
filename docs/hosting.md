# Hosting a server

This guide runs RazzleServer on a home server, such as a Proxmox container, puts it on the internet through a Cloudflare Tunnel and keeps it up to date with this repository. Nothing here costs money, and no port is opened on your router.

```
browser ──HTTPS──► Cloudflare ◄── tunnel (outbound) ── cloudflared ──► game server
                                                      (both on your server)
```

## 1. A machine to run it

Any always-on Linux machine with systemd works. On Proxmox, a Debian 12 LXC container with 2 cores, 4 GB of memory and 16 GB of disk is plenty. Use a machine or container that does nothing else, so the game is kept apart from your other services.

Inside it, as root, install Node 24 and get the game:

```sh
apt update && apt install -y git curl jq ca-certificates
curl -fsSL https://deb.nodesource.com/setup_24.x | bash -
apt install -y nodejs
git clone https://github.com/razfriman/RazzleServer.git /opt/razzle
```

Copy the GMS v55 client's `.wz` files into `/opt/razzle/Data/WZ/`. They must be readable by everyone (`chmod a+r /opt/razzle/Data/WZ/*`), because the game runs as a user of its own.

## 2. Start it and keep it updated

Create `/opt/razzle/.env` with the name players will use:

```sh
RAZZLE_PUBLIC_HOSTS=play.example.com
```

Git ignores `.env`, so it is never committed or overwritten by updates. Then run:

```sh
cd /opt/razzle && deploy/install.sh
```

This builds the game and starts it as the service `razzle`, which starts on boot and again if it ever stops. It runs as the user `razzle`, who can write saves, settings and replacement art but not the game's code. A timer runs [deploy/update.sh](../deploy/update.sh) every 5 minutes (pass another interval, such as `deploy/install.sh 15min`). Each run:

1. Fetches `master`, and stops there if nothing is new.
2. Asks GitHub whether the new commit's checks have passed. It waits while they run and doesn't deploy a commit whose checks failed. A commit whose checks are re-run and pass is deployed then.
3. Fast-forwards the checkout and builds the new version while the old server keeps running.
4. Restarts into the new version. Stopping saves every player, and the restart takes a few seconds, so players' pages reconnect by themselves and sign back in with the same character. Pages reload if the update changed them.

If a build fails, the checkout goes back to the commit that is running and that commit is not tried again; the next commit is.

```sh
journalctl -u razzle -f          # what the game says
journalctl -u razzle-update -f   # what the updates do
systemctl restart razzle         # after changing the settings by hand
systemctl stop razzle            # until you start it again; updates leave it stopped
```

Settings for the update go in `.env` too: `RAZZLE_BRANCH` follows another branch, `RAZZLE_REQUIRE_CI=0` deploys without waiting for checks, and `GITHUB_TOKEN` is needed only for a private repository.

Don't edit tracked files in `/opt/razzle`: an update stops with a message if local changes are in its way.

## 3. A Cloudflare Tunnel

1. In the Cloudflare dashboard, open **Zero Trust → Networks → Tunnels** and create a tunnel of type **Cloudflared**. Follow its instructions for Debian: they install `cloudflared` and run `cloudflared service install` with the tunnel's token, so it starts on boot too.
2. Under the tunnel's **Public hostnames**, add the name you put in `RAZZLE_PUBLIC_HOSTS`, with service type **HTTP** and URL `localhost:3000`.

WebSockets pass through tunnels. Cloudflare drops a connection after 100 seconds without traffic; the server pings every player every 15 seconds, so idle players stay connected.

If the page loads but stays on "Connecting…", the name in `RAZZLE_PUBLIC_HOSTS` doesn't match the one in the address bar. Correct it and run `systemctl restart razzle`.

To make the game invite-only, add a Cloudflare Access application for the hostname with a policy listing the allowed email addresses. It is free for up to 50 users, and players sign in with their email before the game loads.

## Settings and saves

The database is in `Data/DB` and the settings are in `Data/Config/appsettings.json`. The install copies `Data/appsettings.json` there once; after that, changes made in the game or the admin portal are written to the copy, and updates leave it alone.

Back up both folders, for example with Proxmox's scheduled backups of the container. To copy the database while the game is running:

```sh
cd /opt/razzle && RAZZLE_CONFIG=Data/Config/appsettings.json node dist/backup.js /root/razzle-$(date +%F).sqlite
```

## Your first administrator

Register an account in the game, then make it an administrator:

```sh
cd /opt/razzle && runuser -u razzle -- env RAZZLE_CONFIG=Data/Config/appsettings.json node dist/account.js <name> male admin
```

After that, the [admin portal](../README.md#admin-portal) at `https://play.example.com/admin` can give the role to others.

## A proxy on another machine

If cloudflared or another reverse proxy runs on a different machine, set `RAZZLE_BIND` in `.env` to this machine's LAN address (and `RAZZLE_WEB_PORT` to change the port), restart the game, then point the proxy at `http://<that address>:3000`.

Sign-in and connection limits count each visitor by the address the proxy passes on in `X-Forwarded-For`, or `CF-Connecting-IP` when that is missing. That is believed only from the addresses in `TrustedProxies`, which is this machine unless you change it. Add the proxy's address there, or everyone behind it shares one visitor's limits. `MaxConnectionsPerVisitor` (12) sets how many pages one address may have open.

## Bandwidth

A player hunting on a busy map receives about 4 to 5 KB a second, so 20 players need under 1 Mbit/s of upload, plus the art and music each player downloads on their first visit: about 5 MB for a large town, and nothing the next time. The page itself is about 450 KB the first time and a few KB after that, until an update.

## The client files

The `.wz` files are Nexon's game client. Serving its art and sound publicly carries the usual private-server risk of a takedown notice, which Cloudflare passes on to the account holder. Keeping the game invite-only keeps it low-key, and the [replacement asset tracker](../README.md#replacement-art-and-sound) is the long-term way to stop needing the client's files.
