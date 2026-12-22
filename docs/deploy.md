# Deploying to a single Ubuntu server with Tailscale

This page is the Tailscale path: the server is reached through your tailnet, and Tailscale Funnel gives the game a public
address. For an ordinary server with a domain and a reverse proxy, read [start.md, On a server](start.md#on-a-server).

`deploy/` installs the game server on a clean Ubuntu Server LTS machine (tested on 24.04) with one command.

## First setup: the order of steps

The server never gets GitHub credentials. You build on a machine that has the repository and push the result.

1. Install Ubuntu Server on the machine.
2. On the server: `curl -fsSL https://tailscale.com/install.sh | sh`, then `sudo tailscale up --ssh` and log in.
3. In the Tailscale admin console, allow Tailscale SSH for that node without check mode (an access rule with action
   `accept`, not `check`), so it does not ask to re-confirm every 12 hours.
4. In the admin console, enable Funnel for the node. This is manual and done once.
5. From the build machine (repository checked out, Node 22 installed): `deploy/push.sh <tailnet-host-name> main`.
   The host name is an argument; it is never stored in the repository. The ssh user needs sudo on the server; a sudo
   password prompt works, because the install runs in a terminal. `rsync` must exist on the server: `push.sh` installs it
   first if it is missing.
6. On the server run `sudo /opt/bit4i/deploy/funnel.sh` (see "Public URL and admin page"). No env editing is needed.
7. On the server, from an SSH session over the tailnet, run `sudo /opt/bit4i/deploy/harden.sh`: the firewall then lets
   in only the tailnet (and the Tailscale UDP port), and root cannot log in. Keep that session open and test a new
   login over the tailnet before you close it.

`push.sh` runs `deploy/release.sh <ref>`, which builds `release-out/bit4i-<sha>/` (code, the production build, a
`VERSION` file with the commit sha, no `.git`) and a `.tar.gz` of it. It copies that folder to the server with rsync over
ssh and runs `install.sh --bundle` there. No git is needed on the server.
The build machine needs Playwright's Chromium headless shell (`npx playwright install --only-shell chromium` after
`npm ci`, or point `BIT4I_CHROMIUM` at an installed executable). The release renders and checks the MCP card's office
PNG from its own game build. The renderer uses only local assets and bundle installs need no browser.
It also draws TV mode's office into `dist/tv-office`, a few minutes on a Mac. The TV uses those pictures only for the
very map they were made from: set `BIT4I_TV_MAP` to a copy of the server's `map.json`, kept outside the repository, when
it differs from the office folder's. After an edit of the map the TV draws the live scene until the next release.

## Install

The same installer works without `push.sh`: copy a bundle folder to the server and run, as root:

```
sudo <bundle>/deploy/install.sh --bundle <bundle>
```

It installs Node 22 (NodeSource) and Tailscale (official repo), creates the `bit4i` system user (no login shell), copies
the code to `/opt/bit4i`, runs `npm ci --omit=dev`, and enables `bit4i.service` and the backup timer. State lives
in `/var/lib/bit4i`. Settings live in `/etc/bit4i/bit4i.env`, created once from `deploy/bit4i.env.example`; every variable
the server reads is listed there. The script never overwrites that file and never runs `tailscale up`.

The office itself (roof, tour, people, first map) is a folder of files, `BIT4I_OFFICE` in the env file; unset, the
invented one, `offices/demo`. The `bit4i` user must be able to read it. The server checks it at the start and does not start on a broken one:
`journalctl -u bit4i` names the file, the field and the mistake. The live map is not in it: it stays in `BIT4I_DATA`.
Set `BIT4I_OFFICE` to the same folder on the build machine too: the release's pictures are drawn from it, and
`deploy/release.sh` does not start without it.
[The fields](reference.md#the-office-folder).

Check it: `systemctl status bit4i` and `curl -i http://127.0.0.1:8080/`.

### Alternative: install from a clone

If the server can reach the repository, clone it there and run
`sudo deploy/install.sh` (current checkout, built on the server) or `sudo deploy/install.sh <git-ref>` (fetches `origin`
first; prints a message if the fetch is refused). This path needs the same headless shell on the build host.
Not recommended: the server then needs git and access to the repository.

## Update

Run `deploy/push.sh <tailnet-host-name> <newer-ref>` again. It is idempotent: it re-syncs `/opt/bit4i`, reinstalls
dependencies and restarts the service. Data and settings are untouched. The running version is in `/opt/bit4i/VERSION`.

## Public URL and admin page

The deployment is invite-only by default: the env file ships with `BIT4I_REQUIRE_INVITE=1`. `install.sh` fills in what is
missing, so you do not edit the env file by hand, and never overwrites a value that is already set:

- `BIT4I_ADMIN_TOKEN`: a random token, written to `/etc/bit4i/bit4i.env` (root only, mode 600). It is never printed; read
  it from that file when you sign in to the admin page.
- `BIT4I_INSTANCE`: `/etc/bit4i/instance.mjs`, a minimal instance module with a generated secret (it keeps sign-ins valid
  across restarts, so do not delete it). An instance module is a JavaScript file, named by `BIT4I_INSTANCE`, that holds the
  game's secret and its optional settings.
- `BIT4I_PUBLIC_URL`: `https://<this node's Tailscale DNS name>`. If Tailscale is not up yet it stays unset and the
  installer says so; run the install again after `tailscale up` (`push.sh` again, the same command).

1. Tailscale is logged in and Funnel is enabled for the node (first setup, steps 2 and 4).
2. Run the install (`push.sh`) after `tailscale up --ssh`, so the public address is filled in on that run.
3. `sudo deploy/funnel.sh` publishes the main port (`BIT4I_PORT`) with `tailscale funnel --bg`. If the installed server
   has an admin listener (`BIT4I_ADMIN_PORT`, bound to 127.0.0.1) it also runs `tailscale serve --bg --https=8443` for
   it. It prints the URLs it published.

`funnel.sh` refuses to open Funnel unless `BIT4I_REQUIRE_INVITE=1`, `BIT4I_INSTANCE` and `BIT4I_PUBLIC_URL` are set and
the installed server supports invite-only access (otherwise the viewer and map would be public). It reads the env file
as plain `KEY=value` lines and never runs it.

Only the main port is public. The admin page is reachable only from devices logged in to your tailnet; it is
never on the internet, and the main port answers 404 for `/admin`. The same address serves the map editor (menu item "Edit the map" on the admin page); the public address never has the editor.

## Backup and restore

`bit4i-backup.timer` runs daily and `deploy/backup.sh` writes `bit4i-<UTC time>.tar.gz` to `BIT4I_BACKUP_DIR` (set it to
a mounted disk in the env file; the `bit4i` user must be able to write there). Archives older than
`BIT4I_BACKUP_KEEP_DAYS` (default 30) are deleted. The state is JSON files the server replaces atomically, so an archive
holds whole files. Run one now with `sudo systemctl start bit4i-backup.service`.

A backup is taken only if the map is at the revision the log names and no state file changed while it was written, so it
is a consistent set; busy edits can make it retry a few times. The archive is readable by its owner only. A
`BIT4I_BACKUP_DIR` inside the state folder is refused; when it is unset the default is `/var/backups/bit4i`.

Restore into an empty folder, so files that are not in the backup do not survive (use your `BIT4I_DATA` path):

```
sudo systemctl stop bit4i
sudo mv /var/lib/bit4i /var/lib/bit4i.old
sudo install -d -o bit4i -g bit4i -m 0750 /var/lib/bit4i
sudo -u bit4i tar -C /var/lib/bit4i -xzf <BIT4I_BACKUP_DIR>/bit4i-<time>.tar.gz
sudo systemctl start bit4i
```

Delete `/var/lib/bit4i.old` once the restored site looks right.

## Notes on updates

Updates build the new release in `/opt/bit4i.new` and switch only after `npm ci` succeeded; the previous release stays
in `/opt/bit4i.prev`. The installed files are owned by root. `BIT4I_DATA` must be outside `/opt/bit4i` (the installer
refuses otherwise); `/etc/bit4i/bit4i.env` and the data folder are never touched by an update.
A release without the deploy files is refused before the running one is moved. When the service was running, the
installer waits up to 30 seconds for it to answer and exits with an error if it does not (the previous release is then
in `/opt/bit4i.prev`). The installer writes a systemd drop-in so the service can write the `BIT4I_DATA` folder.

Mail is optional: [start.md, Mail](start.md#mail) lists the services and their settings. Add them to the env file.
