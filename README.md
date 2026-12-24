# Move Google Drive files to another Google account

Two Google Apps Scripts that transfer **ownership** of your Drive files from an old account to a new one. Nothing is copied or re-uploaded: each file keeps its link, comments, version history and sharing.

| Script | Run it in | What it does |
|---|---|---|
| [`1-old-account.gs`](1-old-account.gs) | the account that owns the files now | offers every file to the new account |
| [`2-new-account.gs`](2-new-account.gs) | the account that will own them | accepts the offers |

## Before you start

- **Both accounts should be personal accounts** (such as @gmail.com). This has not been tested with work or school accounts, which often block transfers to outside accounts.
- **The new account needs enough free storage.** Transferred files count against its quota. `preview` in Script 1 shows the total size.
- **Only files you own in My Drive are moved.** Files other people own, shared drives, shortcuts, trashed files and Google Photos are not.
- **The old account keeps edit access** to every file until you remove it with the use of new-account.gs.

## Setup - Old Account

1. Go to [script.new](https://script.new) while signed in to your old account.
2. Delete the sample code, then paste in the old-account.gs code.
3. Fill in the two email addresses at the top. Use the same two lines in both scripts:
   ```js
   const OLD_ACCOUNT = 'PASTE_OLD_EMAIL_HERE';
   const NEW_ACCOUNT = 'PASTE_NEW_EMAIL_HERE';
   ```
4. In the left sidebar, click **Services +**, choose **Drive API** (version v3), and click **Add**.
5. Click the **Save** icon.

## Setup New Account

1. Go to [script.new](https://script.new) while signed in to your new account.
2. Delete the sample code, then paste in the script from new-account.gs.
3. Fill in the two email addresses at the top. Use the same two lines in both scripts:
   ```js
   const OLD_ACCOUNT = 'PASTE_OLD_EMAIL_HERE';
   const NEW_ACCOUNT = 'PASTE_NEW_EMAIL_HERE';
   ```
4. In the left sidebar, click **Services +**, choose **Drive API** (version v3), and click **Add**.
5. Click the **Save** icon.

## Run it

1. **Old account:** choose `start` in the toolbar and click **Run**. Wait until the log says `DONE`.
2. **New account:** choose `start` and click **Run**. Wait until the log says `DONE`.

The first time, Google asks for permission and may warn that it "hasn't verified this app". That is because the app is the script you just pasted. Read the code if you want to check it, then click **Advanced > Go to (project name)**.

Large Drives take several runs. The script continues by itself every 5 minutes. Run `checkProgress` to see files offered or waiting to be accepted, files left, totals so far, and up to 15 problematic files.

**Want to try it first?** Run `testWith5Files` in the old account, then in the new one. Check the files in Drive before running `start`.

## Other functions

| Function | Where | What it does |
|---|---|---|
| `preview` | old | counts files and total size; changes nothing |
| `checkProgress` | both | shows what is done, what is left, and any problems |
| `stop` | both | stops the background work; `start` picks it up again |
| `undoOffers` | old | withdraws offers that haven't been accepted yet |

Once a file is accepted, the only way back is to transfer it again in the other direction. You can swap the two accounts and repeat the process, but that moves **everything** the new account owns, so for a few files use **Share** in Drive instead.

## Good to know

- **Files that weren't in a folder** go into a folder named `Old G-Drive Files` in the new account. You can change the name at the top of 2-new-account.gs.
- **You may get a lot of emails** from Google about the transfers. They can be ignored.
- **Daily limits:** Google allows personal accounts about 90 minutes of background script time a day. Very large Drives pause and continue the next day, and Google may email you about failed runs in the meantime.
- **The Script 1 project itself isn't transferred.** One leftover file in the old account is normal.
- **Some file types can't be transferred.** They stay in the old account and are listed with the reason in `checkProgress` and **Executions**.

## If something goes wrong

| Message | Fix |
|---|---|
| `Add the Drive API first` | do setup step 4 |
| `This script belongs in ...` | you're signed in to the other account, or the address is spelled differently from the one Google shows |
| `Could not share files with ...` | check the google addresses for typos |
| `This account is out of storage space` | free up space or upgrade, then run `start` again |
| `A run is already in progress` | wait a few minutes, or run `stop` first |

When both scripts say `DONE`, you can delete both Apps Script projects.
