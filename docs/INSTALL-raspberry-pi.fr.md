# Installer le connecteur Spotify sur un Raspberry Pi

Le serveur tourne en local sur le Pi (port 8787, uniquement sur `127.0.0.1`), et Tailscale Funnel
l'expose en HTTPS pour que Claude puisse l'appeler. L'accès est protégé par OAuth : à la connexion,
Claude t'envoie sur une page qui demande un mot de passe que tu choisis.

Les commandes sont à lancer en SSH sur le Pi, sauf mention contraire. Dans les exemples, le Pi
s'appelle `raspberrypi`, l'utilisateur SSH `pi` et le tailnet `your-tailnet.ts.net` : remplace-les par les tiens.

## 1. Node.js 22.18 ou plus récent

```sh
node -v
```

S'il est absent ou trop vieux, installe la version LTS depuis NodeSource :

```sh
curl -fsSL https://deb.nodesource.com/setup_lts.x | sudo -E bash -
sudo apt-get install -y nodejs
```

Node 22 ne tourne pas sur les Pi en ARMv6 (Pi 1 et Pi Zero première génération). Pour vérifier : `uname -m`
doit afficher `aarch64` ou `armv7l`.

## 2. Utilisateur dédié et code

```sh
sudo useradd --system --home /opt/spotify-mcp --shell /usr/sbin/nologin spotify-mcp
sudo mkdir -p /opt/spotify-mcp
sudo tar -xzf spotify-mcp.tar.gz -C /opt/spotify-mcp --strip-components=1
sudo chown -R spotify-mcp:spotify-mcp /opt/spotify-mcp
cd /opt/spotify-mcp
sudo -u spotify-mcp npm ci
sudo -u spotify-mcp npm run build
sudo install -d -o spotify-mcp -g spotify-mcp -m 700 /var/lib/spotify-mcp
```

Pour ne pas retaper le chemin et les variables à chaque commande :

```sh
alias smcp='sudo -u spotify-mcp env SPOTIFY_MCP_HOME=/var/lib/spotify-mcp node /opt/spotify-mcp/dist/index.js'
```

## 3. Appli Spotify (dashboard développeur)

Dans ton appli existante sur https://developer.spotify.com/dashboard :

- **Redirect URIs** : ajoute `http://127.0.0.1:8888/callback` exactement (Spotify refuse `localhost`).
- **APIs used** : coche **Web API**.
- Copie le **Client ID**. Pas besoin du client secret, la connexion se fait en PKCE.

## 4. Connexion à Spotify, une seule fois, depuis ton PC

Le Pi n'a pas de navigateur. On ouvre donc un tunnel SSH qui ramène le port 8888 du Pi sur ton PC.
Depuis ton PC (PowerShell sous Windows ou un terminal sous Linux) :

```sh
ssh -L 8888:127.0.0.1:8888 pi@raspberrypi
```

Puis, dans cette session SSH :

```sh
smcp auth --client-id TON_CLIENT_ID
```

La commande affiche une URL `https://accounts.spotify.com/authorize?...`. Ouvre-la dans le navigateur
de ton PC et accepte. Spotify redirige vers `127.0.0.1:8888` sur ton PC, le tunnel renvoie ça au Pi, et
la commande se termine sur `Logged in as …`. Le refresh token est stocké dans `/var/lib/spotify-mcp`.

## 5. Mot de passe de la page d'autorisation

Au moins 12 caractères. Le `read -rs` évite qu'il apparaisse à l'écran ou dans l'historique :

```sh
read -rs P && printf %s "$P" | smcp set-password; unset P
```

Range-le dans Bitwarden. Rechanger le mot de passe déconnecte Claude, qu'il faudra reconnecter.

## 6. Service systemd

```sh
sudo cp /opt/spotify-mcp/deploy/spotify-mcp.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now spotify-mcp
systemctl status spotify-mcp
curl -s http://127.0.0.1:8787/health
```

Vérifie que `SPOTIFY_MCP_PUBLIC_URL` dans le fichier du service correspond bien au nom Funnel de
l'étape 7. Si tu le modifies : `sudo systemctl daemon-reload && sudo systemctl restart spotify-mcp`.

Logs : `journalctl -u spotify-mcp -f`. Ils ne contiennent jamais de token ni de code OAuth.

## 7. Tailscale et Funnel

Si le Pi n'est pas encore dans ton tailnet, installe Tailscale. Si le Pi sert aussi de DNS pour ton
réseau (Pi-hole, AdGuard Home…), `--accept-dns=false` est important : sans ça, Tailscale prend la main
sur le DNS du Pi.

```sh
curl -fsSL https://tailscale.com/install.sh | sh
sudo tailscale up --accept-dns=false
sudo tailscale funnel --bg 8787
tailscale funnel status
```

Si Funnel n'est pas encore autorisé pour ce nœud, la commande affiche un lien vers la console
d'admin pour l'activer. `tailscale funnel status` donne l'URL publique, du genre
`https://raspberrypi.your-tailnet.ts.net`.

Test depuis ton téléphone en 4G, hors Wi-Fi : `https://raspberrypi.your-tailnet.ts.net/health` doit
afficher `{"ok":true}`.

Funnel n'expose que ce port : le reste du Pi reste invisible depuis internet.

## 8. Ajouter le connecteur dans Claude

Dans Claude, **Personnaliser > Connecteurs > Ajouter un connecteur personnalisé** :

- **URL** : `https://raspberrypi.your-tailnet.ts.net/mcp`
- **Authentification** : se connecter maintenant
- **Client OAuth** : enregistrement automatique

Clique sur **Connecter** : Claude ouvre la page « Autoriser l'accès à ton Spotify ». Tape le mot de
passe, et c'est branché. Le connecteur marche ensuite sur le web, le desktop et le mobile.

Premier test : « Quels appareils Spotify sont disponibles ? » Ton téléphone n'apparaît que si l'appli
Spotify y est ouverte ou a joué récemment.

## Mise à jour, coupure, révocation

- **Mettre à jour** : remplace le code, puis `sudo -u spotify-mcp npm ci && sudo -u spotify-mcp npm run build && sudo systemctl restart spotify-mcp`.
- **Couper l'accès public** : `sudo tailscale funnel --https=443 off`.
- **Déconnecter Claude** : change le mot de passe avec `smcp set-password`, ce qui révoque tous les tokens.
- **Couper l'accès à Spotify** : `smcp logout`, ou retire l'appli sur https://www.spotify.com/account/apps/.
