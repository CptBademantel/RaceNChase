# Releases

The version of the game is the tag of its release on GitHub, such as `1.2.0`. The settings menu shows it. A copy with changes since the last release shows how many, as in `1.2.0-5-g3f2a1bc`.

## Make a release

1. On GitHub, open **Releases** and choose **Draft a new release**.
2. Create a new tag on `master` that looks like `1.2.0`. A `v` or `v.` in front is fine too. Raise the last number for fixes, the middle one for new features, and the first one for big changes.
3. Choose **Generate release notes** to list what was merged, then **Publish release**.

GitHub then waits for the checks on `master`, and installs the release on the server. Nothing else changes the server: not a merge, a draft or a pre-release. Progress is under **Actions**, in the **Deploy** workflow. The steps are in `.github/workflows/deploy.yml`.

The server saves the database first. If the new version or the web server in front of it does not start, the old one comes back and the workflow fails. An older release than the one on the server is refused, so to undo a change, make a new release without it.

## Connect the server

Do this once, after `deploy/setup.sh`:

1. On the server, as root, run `/opt/race-n-chase/deploy/allow-releases.sh`.
2. It prints three values. On GitHub, open **Settings > Secrets and variables > Actions** and save each one as a repository secret, under the name printed above it.

The key in them can only install releases of this repository, and nothing else. Run the script again to replace it. GitHub connects through SSH, so a firewall of the provider must let that port through.

If you publish a release before this, the workflow fails and says so. Connect the server, then choose **Re-run failed jobs** to install it.
