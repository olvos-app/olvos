# Install Olvos

Start on your own computer: it takes one command, and you can move later with an encrypted backup
(**Settings → Data & backups**). Every other place Olvos can run is [further down](#anywhere-else), most of
them with [one installer](#the-installer).

## Your computer

Install Olvos with [Docker](https://docs.docker.com/get-started/get-docker/):

```sh
docker run -d --name olvos --restart unless-stopped \
  -p 127.0.0.1:5173:5173 -v olvos-data:/data \
  ghcr.io/olvos-app/olvos:latest
```

Open <http://127.0.0.1:5173>. Only this computer can. It begins with sample data, so you can look around first.

Without Docker, use Git and [Node.js](https://nodejs.org/en/download) 22.13 or newer:

```sh
git clone https://github.com/olvos-app/olvos && cd olvos
npm ci && npm run build && npm start
```

## Anywhere else

Need it on your phone, or always on? Most people choose [a computer at home](#home-server-with-tailscale) or
[a small hosted server](#vps-or-cloud-server). These are all the options, each with its own section. They use the same
published image, so there is nothing to build or fork.

| Where                             | Choose                                                                                               | Cost           | Your data lives     |
| --------------------------------- | ---------------------------------------------------------------------------------------------------- | -------------- | ------------------- |
| One computer, or just to try it   | [Your computer](#your-computer)                                                                      | Free           | Your computer       |
| Your phone too, with data at home | [Tailscale](#home-server-with-tailscale) or [Cloudflare Tunnel](#home-server-with-cloudflare-tunnel) | Free           | Your home machine   |
| A NAS or a server panel you have  | [Synology, Unraid, TrueNAS, CasaOS, Portainer, Coolify](#nas-and-server-panels)                      | Free           | That machine        |
| Hosted, with no server to manage  | [Render](#render), [Railway](#railway) or [Fly.io](#flyio)                                           | Paid, by usage | The provider's disk |
| Your own server and domain        | [Any VPS or cloud server](#vps-or-cloud-server)                                                      | Server price   | Your server         |
| A Kubernetes cluster              | [Kubernetes](#kubernetes)                                                                            | Your cluster   | Your cluster        |

**Where it can't run:** Vercel, Netlify, Cloudflare Workers, Heroku, Google Cloud Run, AWS App Runner and DigitalOcean
App Platform. Olvos keeps your data in a file and syncs in the background, so it needs a disk that stays and a server
that keeps running. On those clouds, use a small [server](#vps-or-cloud-server) instead.

## Before you start

- **Memory:** 512 MB is enough for up to about 50,000 transactions, scheduled backups included. Give it 1 GB beyond
  that.
- **Disk:** 1 GB to start. It grows slowly: mostly transactions and daily prices.
- **A disk that stays**, mounted at `/data`. A host that wipes its disk loses your data.
- **A password.** Anything reachable from other devices needs `OLVOS_PASSWORD` (12 or more characters); Olvos refuses to
  start without it.
- **On the internet, add two-factor:** set `OLVOS_2FA=totp`, and the next sign-in asks you to scan a QR code
  ([details](self-hosting.md#sign-in-and-two-factor)).

## The installer

On a machine of your own (a computer, a home server or a VPS), one command asks where you want to open Olvos and sets
it up, with a password it generates:

```sh
curl -fsSL https://raw.githubusercontent.com/olvos-app/olvos/main/deploy/install.sh | sh
```

| It asks: open Olvos…        | What you need                                        | Guide                                                    |
| --------------------------- | ---------------------------------------------------- | -------------------------------------------------------- |
| On this computer only       | Nothing                                              | [Your computer](#your-computer)                          |
| On every device at home     | Nothing                                              | [NAS and server panels](#nas-and-server-panels)          |
| On my own devices, anywhere | A free Tailscale account                             | [Tailscale](#home-server-with-tailscale)                 |
| At my own domain, from home | A domain on Cloudflare                               | [Cloudflare Tunnel](#home-server-with-cloudflare-tunnel) |
| At my own domain, on a VPS  | A domain, and a Linux server with ports 80, 443 open | [VPS](#vps-or-cloud-server)                              |

It needs [Docker](https://docs.docker.com/get-started/get-docker/), which it installs for you on Linux. Everything goes
into `~/olvos`: run it again to update. To read the [script](../deploy/install.sh) first, download it and run
`sh install.sh`.

## Home server with Tailscale

The simplest secure way to reach Olvos from your phone: it stays invisible to the internet, with no domain and no open
ports. Run it on a machine that stays on (mini PC, Raspberry Pi, old laptop):

1. Run [the installer](#the-installer) and choose **On my own devices, anywhere**.
2. Open the link it shows and sign in to [Tailscale](https://tailscale.com). A free account is enough.
3. If it asks, turn on [**HTTPS Certificates**](https://console.tailscale.com/admin/dns) once. Tailscale then lists the
   address, `olvos.your-tailnet.ts.net`, in the public record every https certificate has. Only your devices can open it.
4. Install Tailscale on your phone with the same account, and open the address the installer printed.

Tailscale asks a device to sign in again after 180 days. To avoid that for this one, choose **Disable key expiry** beside
`olvos` on its [Machines](https://console.tailscale.com/admin/machines) page.

By hand, use the [compose file](../deploy/tailscale/docker-compose.yml): it runs Tailscale beside Olvos, so nothing is
installed on the machine itself. If the machine already has Tailscale, `tailscale serve --bg 5173` in front of
[the plain setup](#your-computer) does the same; set `OLVOS_URL` to its `https://` address and `OLVOS_PASSWORD`.

## Home server with Cloudflare Tunnel

Olvos at `https://olvos.your-domain.com`, running at home with no open ports. It needs a domain on Cloudflare; the free
plan is fine.

1. In Cloudflare, open **Zero Trust → Networks → Tunnels → Create a tunnel** (type _Cloudflared_) and copy the token.
2. Add a **Public hostname** to the tunnel: `olvos.your-domain.com`, service `http://olvos:5173`.
3. Run [the installer](#the-installer), choose **At my own domain, from home**, and give it the domain and the token.

By hand, use the [compose file](../deploy/cloudflare-tunnel/docker-compose.yml) with `OLVOS_URL`, `OLVOS_PASSWORD` and
`CLOUDFLARE_TUNNEL_TOKEN` in an `.env` beside it.

To let only your email reach the page at all, add a policy under **Zero Trust → Access → Applications**.

## NAS and server panels

Any system that runs containers works with these settings:

| Setting     | Value                                                                            |
| ----------- | -------------------------------------------------------------------------------- |
| Image       | `ghcr.io/olvos-app/olvos:latest` (Intel, AMD and ARM, 64-bit)                    |
| Port        | container `5173`                                                                 |
| Volume      | a folder that stays → `/data`                                                    |
| Environment | `OLVOS_URL`: the exact address you open. `OLVOS_PASSWORD`: 12 or more characters |
| Health      | `GET /healthz`                                                                   |

Many of them take a compose file: paste [this one](../deploy/nas/docker-compose.yml) and change the three values it
marks. If you can sign in to the machine and it has Docker, [the installer](#the-installer) does it all.

| System                     | Where                                                                                                                                                 |
| -------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| Synology                   | **Container Manager → Project → Create**, with the compose file                                                                                       |
| Unraid                     | Save [the template](../deploy/unraid.xml) as `/boot/config/plugins/dockerMan/templates-user/olvos.xml`, then **Docker → Add Container** and choose it |
| TrueNAS SCALE              | **Apps → Discover → Custom App**, with the compose file                                                                                               |
| CasaOS                     | **App Store → Custom Install → Import**, with the compose file                                                                                        |
| Portainer                  | **Stacks → Add stack → Web editor**, with the compose file                                                                                            |
| Coolify, Dokploy, CapRover | A new app from the Docker image, port `5173`, a volume at `/data`, and `OLVOS_URL` set to the domain you give it. Add `OLVOS_TRUST_PROXY=true`        |

`http://` is fine inside your home network. To open Olvos from outside, put HTTPS in front of it: Tailscale, a tunnel or
[your own reverse proxy](#behind-your-own-reverse-proxy).

## Render

1. Open **[Deploy to Render](https://render.com/deploy?repo=https://github.com/olvos-app/olvos)**,
   sign in and press **Apply**. Render starts Olvos with a 1 GB disk ([render.yaml](../render.yaml)).
2. When it is live, copy the generated `OLVOS_PASSWORD` from **olvos → Environment**.
3. Open the `https://olvos-xxxx.onrender.com` address and sign in with it.

Render keeps disks only on paid instances, so the free one can't be used. To update, choose **Manual Deploy → Deploy
latest reference**.

## Railway

1. On [railway.com](https://railway.com), choose **New project → Docker image** and enter
   `ghcr.io/olvos-app/olvos:latest`.
2. In the service's **Variables**, add `OLVOS_PASSWORD` (12 or more characters).
3. Right-click the service, choose **Attach volume** and set the mount path to `/data`.
4. Under **Settings → Networking**, choose **Generate domain**, then redeploy so Olvos learns its address.

## Fly.io

With the [Fly CLI](https://fly.io/docs/flyctl/install/):

```sh
mkdir olvos && cd olvos
curl -fsSLO https://raw.githubusercontent.com/olvos-app/olvos/main/fly.toml
fly launch --copy-config --no-deploy --name my-olvos
fly secrets set OLVOS_PASSWORD='a-long-unique-passphrase'
fly deploy --ha=false
```

Open `https://my-olvos.fly.dev`. The first deploy creates the 1 GB volume. `--ha=false` keeps it to one machine, which
is all Olvos can use.

It sleeps when nobody uses it and wakes on your next visit, which keeps it cheap. While it sleeps there are no syncs,
alerts or scheduled backups; to keep it awake, set `min_machines_running = 1` in [fly.toml](../fly.toml).

## VPS or cloud server

For Hetzner, DigitalOcean, Linode, Vultr, OVH, AWS (EC2, Lightsail), Google Cloud, Azure and Oracle Cloud. You need a
domain, and a Linux server with ports 80 and 443 open.

**On a server you can sign in to.** Point your domain's **A record** at it, then run [the installer](#the-installer)
and choose **At my own domain, on this server**. It starts Olvos behind [Caddy](https://caddyserver.com), which gets the
HTTPS certificate ([compose file](../deploy/vps/docker-compose.yml)).

**While creating the server.** Paste [cloud-init.yml](../deploy/vps/cloud-init.yml) into the provider's **user data**
box (also called cloud config, startup script or custom data), with your domain in it. The server sets itself up; then
point the A record at it and read your password with `sudo cat /opt/olvos/.env`.

## Kubernetes

[olvos.yaml](../deploy/kubernetes/olvos.yaml) has a volume, one locked-down pod, a service and an ingress, and a
network policy that lets in only the ingress controller. Put your address in it, and the namespace of your ingress
controller if the policy doesn't list it, then:

```sh
kubectl create namespace olvos
kubectl -n olvos create secret generic olvos --from-literal=OLVOS_PASSWORD="$(openssl rand -base64 24)"
kubectl -n olvos apply -f olvos.yaml
kubectl -n olvos get secret olvos -o jsonpath='{.data.OLVOS_PASSWORD}' | base64 -d   # your password
```

Every value in that secret reaches Olvos as a setting, so others go there too, such as `OLVOS_2FA`.

Keep it at one replica: the data is one SQLite file, so a second copy can't share it.

## After you deploy

1. **Check it's healthy:** `curl -f https://your-address/readyz` answers `ok`.
2. **Sign in**, and turn on two-factor if it's on the internet.
3. **Make a backup** and keep a copy off the server. Restore it once somewhere to prove it works.
4. **Set up monitoring** if you'd like it ([metrics](operations.md#metrics)).

## Behind your own reverse proxy

Set `OLVOS_URL` to the public `https://` address and `OLVOS_TRUST_PROXY=true`, then forward the original host.

Caddy:

```caddyfile
olvos.example.com {
 header Strict-Transport-Security "max-age=31536000"
 reverse_proxy 127.0.0.1:5173
}
```

nginx:

```nginx
server {
    listen 443 ssl;
    server_name olvos.example.com;
    # ssl_certificate and ssl_certificate_key here
    client_max_body_size 64m; # backups can be large
    add_header Strict-Transport-Security "max-age=31536000" always;

    location / {
        proxy_pass http://127.0.0.1:5173;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```

`Strict-Transport-Security` tells browsers to use only HTTPS here. Add it once HTTPS works, because they remember it for
a year.

If you turn on `/metrics`, block the path here too unless something outside needs it. Its token protects it either way.

## Updating and moving

- **Updating:** back up first, then follow [upgrades and rollback](operations.md#upgrades-and-rollback). On Render and
  Railway, redeploy from the dashboard; on Fly.io, run `fly deploy --ha=false`; on Kubernetes,
  `kubectl -n olvos rollout restart deployment olvos`.
- **Moving between options:** **Settings → Data & backups → Download complete backup**, then restore it in the new
  place. If you connect banks, add the new server's return address at your provider, and let **Sources** switch to it.

Logs, metrics and troubleshooting are in [operations](operations.md), and every setting is in
[self-hosting](self-hosting.md#configuration-reference).
