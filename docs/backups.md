# Backups

The server saves its database every night and before every update to `/var/backups/race-n-chase`. That helps against mistakes, but not when the server itself is lost. So let a computer at home fetch a copy.

`deploy/fetch-backup.sh` copies the newest backup from the server and checks that it arrived whole. Run it on your own computer, where you can log in to the server with `ssh`. On Windows, use Git Bash, which comes with [Git](https://git-scm.com):

```
deploy/fetch-backup.sh root@play.example.com
```

The copies go to the folder `race-n-chase-backups` in your home folder, or to another one that you name at the end. Every server has a folder of its own in there, named after its address. The newest 14 copies of each are kept, and the script never deletes a file that it did not save itself. It complains when the newest backup on the server is older than two days.

Up to version 2.3 the copies went directly into `race-n-chase-backups`. Those stay there until you delete them yourself.

## Every day by itself

Nobody is there to type a password then, so log in with a key first: `ssh-copy-id root@play.example.com`.

- **Linux and Mac:** run `crontab -e` and add a line with your own paths:
  ```
  0 20 * * * /home/you/RaceNChase/deploy/fetch-backup.sh root@play.example.com
  ```
- **Windows:** run this in PowerShell with your own path. If the computer is off at that time, it catches up later.
  ```
  $run = New-ScheduledTaskAction -Execute "C:\Program Files\Git\bin\bash.exe" -Argument "-l C:/Users/you/RaceNChase/deploy/fetch-backup.sh root@play.example.com"
  $when = New-ScheduledTaskTrigger -Daily -At 20:00
  Register-ScheduledTask "Race n Chase backup" -Action $run -Trigger $when -Settings (New-ScheduledTaskSettingsSet -StartWhenAvailable)
  ```

## Putting one back

Copy the file to the server and restore it there. The script saves what is there now first, in case you change your mind.

```
scp ~/race-n-chase-backups/play.example.com/daily-2027-01-01-030000.dump root@play.example.com:/root/
ssh root@play.example.com /opt/race-n-chase/deploy/restore.sh /root/daily-2027-01-01-030000.dump
```

After losing the server, set up a new one with `deploy/setup.sh` first.

The copies hold everything: names, races, and the hashes of PINs. With such a file and enough time somebody can try out all PINs, so keep it to yourself.
