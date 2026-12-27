# Beneficiaries

How someone you trust can see a summary of your finances if something happens to you, and how that is kept safe. Read it
before you name anyone. The [threat model](threat-model.md) covers the rest of Olvos.

## What it is for

If you die or can no longer manage your money, the people left behind often don't know which banks, brokers,
pensions, loans and subscriptions you had. Olvos knows. A beneficiary is someone you name in advance who can, after
a waiting period you control, read a summary of it: where your money is, what is owed, what keeps charging, and a
letter you wrote for them.

It is **read-only**. A beneficiary never gets your password, sign-in, provider keys or credentials, and can't change
anything in Olvos or at any bank.

## How it works

1. **You set it up** in **Settings → Beneficiaries**, with [sign-in](self-hosting.md#sign-in-and-two-factor) on. You can
   name up to five people. For each, choose what they will see and the waiting period (7 to 90 days, 14 by default), and
   write a letter if you like: where the papers are, who to call, what you want done.
2. **Olvos makes a release code** for that person: 24 random letters and digits (about 120 bits), shown once, for
   you to print or write down and give them with the address of your Olvos. Olvos keeps only hashes of it and sends them
   nothing: the code reaches them the way you choose.
3. **When it's needed**, they open your Olvos's address, choose "I have a release code", and enter it. That starts the
   waiting period. Nothing is shown to them yet.
4. **You are told at once and again during the wait**, on every channel you have set up (email, ntfy, Signal),
   even when alerts are off, and on every page of Olvos: someone used the release code for this person, and it
   opens on this date unless you stop it. **Pressing Stop** in that notice in the app, or in Settings, stops it.
   Merely having Olvos open doesn't, so a tab left open at home can't hold it back forever.
5. **If the wait passes** without you stopping it, the person can enter the code again and read the summary for 30
   days. After that, it closes and needs a new request.

**Everyone in the household has their own.** The admin and each member name their own beneficiaries, with their own
letter, wait and inactivity start. Only that person sees their list and letter, and only they can stop a wait for
their summary. The notification channels are the household's, so a member's notices carry their name; they also
appear on every page when that member signs in.

**Inactivity start** (optional). If you haven't opened Olvos for a period you choose (60 to 365 days), the waiting
period starts by itself, as if the code had been used. Olvos warns you on every channel 14, 7 and 1 days before. Reading
anything still needs the code.

## What they see

You choose, per beneficiary, from:

- Accounts: institution, account name and type, currency, latest balance and the date it was last updated.
- Investments: holdings per account, with their latest value.
- Debts: loans and credit cards, with what is owed.
- Recurring payments: what keeps charging, from whom, how often, to find and cancel.
- Your letter.
- Your continuity kit: where documents are kept, who to call, and where the backups and their password are kept,
  with the date you last checked it.

They never see transaction history line by line, credentials, provider keys, access tokens, the server's settings, other
household members' own accounts, or the assistant's conversations. A full export is not offered: it would contain
everything, and someone who needs that needs legal access to the accounts anyway.

The summary is built when it is read, from what Olvos holds at that moment.

## The continuity kit

Beside the letter, Settings keeps a short, structured kit: where each document is (a will, insurance, deeds), who to
call (a lawyer, an accountant, family), and how to get the backups back (where the files are, where their password is
kept). It is checked when saved, a press of **Still right** marks it checked again, and the inbox asks about it once
it hasn't been looked at for a year. **Print** makes a paper copy with the address beneficiaries use, so it still
helps if the server is off or gone.

It is kept with the letter (in the sign-in store, never in backups or exports, so a printed copy is the one that
outlives the server). Settings asks never to type a password, PIN or release code into it, only where one is kept;
Olvos can't tell a password from other text, so this is a rule for the person, not a check.

## Threats and answers

| Threat                                                               | Answer                                                                                                                                                                                                                                                                                                                                                                                 |
| -------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The beneficiary (or someone who took their code) wants to look early | They can only start the wait. You are told on every channel and on every page, and one press of Stop ends it.                                                                                                                                                                                                                                                                          |
| Someone guesses a code                                               | 120-bit codes, found by a SHA-256 digest (safe for 120 random bits) and then checked once as a scrypt hash, so every try takes as long whoever's code it is; five wrong tries an hour per address and a one-minute pause after thirty in ten minutes from everyone (only for wrong codes: the right one gets through); wrong tries are logged and you are told.                        |
| You're away longer than the wait (travel, hospital)                  | Choose a longer wait; the warnings go to every channel; Stop works from a phone too. The inactivity start is off by default.                                                                                                                                                                                                                                                           |
| The code is lost or leaked                                           | Make a new one at any time; the old one stops working at once. Removing the beneficiary removes their code.                                                                                                                                                                                                                                                                            |
| Someone reads the database or a backup                               | The code is kept only as a hash, with the sign-in secrets, and never in backups or exports: after a restore, codes are made again. The summary itself is no more than the database already holds.                                                                                                                                                                                      |
| A household member uses it to see someone else's accounts            | Each person's list, letter, kit and codes are their own; no one else can read, change or stop them. A summary covers that person's own accounts and their part of joint ones, never anyone else's own. The admin runs the server, so its activity record shows a member's beneficiary names, never codes or summaries. When a member leaves the household, their beneficiaries go too. |
| A printed kit is found by someone else                               | The paper says where things are and the address beneficiaries use, never a code or password: the code is still needed, and the wait and its warnings still apply. Keep it with the other papers it points to.                                                                                                                                                                          |
| Olvos is only on a home network                                      | The beneficiary must reach it. Settings says so, and suggests telling them where the device is.                                                                                                                                                                                                                                                                                        |
| Sign-in is off (loopback only)                                       | Anyone at the machine already sees everything, so the feature is not offered until sign-in is set up.                                                                                                                                                                                                                                                                                  |

## What it does not do

- It doesn't tell anyone that you died, contact banks, or move or close anything.
- It doesn't replace a will, a power of attorney or legal advice.
- It can't show the summary if the server is switched off or unreachable when it's needed. The printed continuity
  kit is the answer for where things are and who to call; balances need the server, or the banks themselves.

## Where it lives in the code

- `server/access/beneficiaries.mjs`: each person's settings, the request, the wait and the summary. Codes and the request
  state live in the sign-in store, outside backups.
- `/api/release`: the one route besides sign-in that answers without a session, with its own rate limits and the same
  host and origin checks.
- `src/components/settings/Beneficiaries.tsx` is the Settings section, and `src/app/Release.tsx` the page behind "I have a
  release code" on the sign-in screen.
