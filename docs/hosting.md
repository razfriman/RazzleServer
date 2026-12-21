# Hosting a server

This guide runs RazzleServer on a home server, such as a Proxmox container, puts it on the internet through a Cloudflare Tunnel and keeps it up to date with this repository. Nothing here costs money, and no port is opened on your router.

```
browser ──HTTPS──► Cloudflare ◄── tunnel (outbound) ── cloudflared ──► game server
                                                      (both in Docker on your server)
```

## 1. A machine to run it

Any always-on Linux machine with Docker works. On Proxmox, a Debian 12 LXC container with 2 cores, 4 GB of memory and 16 GB of disk is plenty. Docker inside an unprivileged LXC container needs **nesting** (and **keyctl**) turned on under the container's **Options → Features**. A small virtual machine works too, if you'd rather avoid LXC.

Inside it, as root:

```sh
apt update && apt install -y git curl jq ca-certificates
curl -fsSL https://get.docker.com | sh
git clone https://github.com/razfriman/RazzleServer.git /opt/razzle
```

Copy the GMS v55 client's `.wz` files into `/opt/razzle/Data/WZ/`. Copy the files themselves, not links to them: `scp -L` copies what a link points to.

## 2. A Cloudflare Tunnel

1. In the Cloudflare dashboard, open **Zero Trust → Networks → Tunnels**, create a tunnel of type **Cloudflared** and copy its token (the long string after `--token` in the install command). You don't need to run that command.
2. Under the tunnel's **Public hostnames**, add one such as `play.example.com`, with service type **HTTP** and URL `razzle:3000`.
3. Create `/opt/razzle/.env` with:

   ```sh
   COMPOSE_PROFILES=tunnel
   TUNNEL_TOKEN=paste-the-token-here
   ```

   Git ignores `.env`, so it is never committed or overwritten by updates.

WebSockets pass through tunnels. Cloudflare drops a connection after 100 seconds without traffic; the server pings every player every 15 seconds, so idle players stay connected.

To make the game invite-only, add a Cloudflare Access application for the hostname with a policy listing the allowed email addresses. It is free for up to 50 users, and players sign in with their email before the game loads.

## 3. Start it and keep it updated

```sh
cd /opt/razzle && deploy/install.sh
```

This installs a systemd timer that runs [deploy/update.sh](../deploy/update.sh) every 5 minutes (pass another interval, such as `deploy/install.sh 15min`), and starts the server straight away. Each run:

1. Fetches `master`. If there is nothing new it stops, after starting the server if it isn't running.
2. Asks GitHub whether the new commit's checks have passed. It waits while they run and doesn't deploy a commit whose checks failed. A commit whose checks are re-run and pass is deployed then.
3. Fast-forwards the checkout and builds the new image while the old server keeps running.
4. Restarts into the new image. Stopping saves every player, and the restart takes a few seconds, so players' pages reconnect by themselves and sign back in with the same character. Pages reload if the update changed them.

If a build fails, the checkout goes back to the commit that is running and that commit is not tried again; the next commit is. Follow what it does with `journalctl -u razzle-update -f`.

Settings for the update go in `.env` too: `RAZZLE_BRANCH` follows another branch, `RAZZLE_REQUIRE_CI=0` deploys without waiting for checks, and `GITHUB_TOKEN` is needed only for a private repository.

Don't edit tracked files in `/opt/razzle`: an update stops with a message if local changes are in its way.

## Settings and saves

The database lives in the Docker volume `saves` and the settings file in the volume `settings`. The first start copies `Data/appsettings.json` into `settings`; after that, changes made in the game or the admin portal are written there and survive updates. To replace the whole file with the repository's copy (as edited), run:

```sh
docker compose exec -T razzle sh -c 'cat > Data/Config/appsettings.json' < Data/appsettings.json
docker compose restart razzle
```

Back up both volumes, for example with Proxmox's scheduled backups of the container.

## Your first administrator

Register an account in the game, then make it an administrator:

```sh
docker compose exec razzle node dist/account.js <name> male admin
```

After that, the [admin portal](../README.md#admin-portal) at `https://play.example.com/admin` can give the role to others.

## A proxy on another machine

If cloudflared or another reverse proxy runs on a different machine, set `RAZZLE_LISTEN` in `.env` to this machine's LAN address (and `RAZZLE_PORT` to change the port) so the proxy can reach port 3000, then point the proxy at `http://<that address>:3000`. Leave `COMPOSE_PROFILES` out.

Sign-in and connection limits count each visitor by the address the proxy passes on in `X-Forwarded-For`, or `CF-Connecting-IP` when that is missing. That is believed only from the addresses in `TrustedProxies`, which are this machine and Docker's networks unless you change them. Add the proxy's address there, or everyone behind it shares one visitor's limits. `MaxConnectionsPerVisitor` (12) sets how many pages one address may have open.

## Bandwidth

A player hunting on a busy map receives about 4 to 5 KB a second, so 20 players need under 1 Mbit/s of upload, plus the art and music each player downloads on their first visit: about 5 MB for a large town, and nothing the next time. The page itself is about 450 KB the first time and a few KB after that, until an update.

## The client files

The `.wz` files are Nexon's game client. Serving its art and sound publicly carries the usual private-server risk of a takedown notice, which Cloudflare passes on to the account holder. Keeping the game invite-only keeps it low-key, and the [replacement asset tracker](../README.md#replacement-art-and-sound) is the long-term way to stop needing the client's files.
