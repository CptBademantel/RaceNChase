#!/usr/bin/env bash
# Lets GitHub put new releases on this server. Prints what to save in the settings of the repository.
# Run it again to get a new key. The old one stops working.
set -euo pipefail
. "$(dirname "$0")/common.sh"
require_root "$@"
require_setup

settings=$(sshd -T)
if grep -qx 'permitrootlogin no' <<< "$settings"; then
  fail 'This server does not let root log in. Set "PermitRootLogin forced-commands-only" in /etc/ssh/sshd_config, run "systemctl restart ssh", then run this again.'
fi
port=$(awk '{print $4}' <<< "${SSH_CONNECTION:-}")
port=${port:-$(awk '$1 == "port" {print $2; exit}' <<< "$settings")}
domain=$(sed -n 's/^DOMAIN=//p' .env)
[ -f /etc/ssh/ssh_host_ed25519_key.pub ] || ssh-keygen -A

folder=$(mktemp -d)
trap 'rm -rf "$folder"' EXIT
name=race-n-chase-releases
ssh-keygen -q -t ed25519 -N '' -C "$name" -f "$folder/key"

# This key can do nothing but install a release, whatever GitHub sends along.
install -d -m 700 ~/.ssh
allowed=~/.ssh/authorized_keys
touch "$allowed"
chmod 600 "$allowed"
sed -i "/ $name\$/d" "$allowed"
# A last line without an end would swallow the new one.
if [ -s "$allowed" ] && [ -n "$(tail -c 1 "$allowed")" ]; then echo >> "$allowed"; fi
echo "restrict,command=\"'$PWD/deploy/update.sh' \\\"\$SSH_ORIGINAL_COMMAND\\\"\" $(cat "$folder/key.pub")" >> "$allowed"

cat <<EOF

On GitHub, open Settings > Secrets and variables > Actions in the repository.
Add these three with "New repository secret". Anyone with the last one can install releases here, so do not share it.

==> VPS_ADDRESS
ssh://root@$domain:$port

==> VPS_HOST_KEY
race-n-chase $(cut -d ' ' -f 1,2 /etc/ssh/ssh_host_ed25519_key.pub)

==> VPS_KEY, all lines from BEGIN to END
$(cat "$folder/key")

From now on, every release that you publish on GitHub is installed here.
EOF
