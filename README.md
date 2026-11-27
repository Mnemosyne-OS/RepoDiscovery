<div align="center">

<img src="https://raw.githubusercontent.com/Mnemosyne-OS/Mnemosyne-Neural-OS/main/assets/banner-mnemosyne-os.png" width="100%" alt="Mnemosyne OS — Your memory. Your machine. Your rules." />

🌐 [**mnemosyne-os.io**](https://mnemosyne-os.io) — the product&ensp;·&ensp;[**mnemosyne-os.com**](https://mnemosyne-os.com) — for organizations&ensp;·&ensp;📖 [**docs.mnemosyne-os.io**](https://docs.mnemosyne-os.io) — the documentation

</div>

# Repo Discovery

Repositories that are rising on GitHub, sorted by your own keywords and
shown one card at a time. A cartridge for Mnemosyne OS.

## What it does

- Each keyword line is one GitHub search. It looks at repositories created
  in the last 30 days with at least 20 stars. Both numbers are settings.
- The GitHub trending page adds repositories that take off. They show up
  even when they match none of your lines, with an "off filter" label.
- A card shows the numbers GitHub gives and where its speed comes from.
  The speed is the trending page's count, the average since the repository
  was created, or the gap between two counts the app read at least an hour
  apart.
- Pass with the left arrow, keep with the right arrow, keep and follow with
  the up arrow, undo with Ctrl+Z. The keys work on the Explore tab only.
  You can also drag the card.
- The kept list holds a note for each repository.
- A kept repository is written to the app's own sandbox vault, with its
  note. It stays there until you make the vault permanent in the Vault
  Manager. Removing it from the list removes it from the vault too.
- "What can I do with it?" asks your memory about one repository. The
  answer says which vaults it read. "From my memory" proposes keyword
  lines. Each of these buttons is one model call, billed when the model
  runs in the cloud, and says so beside the button.
- The background watch checks each keyword line for new repositories and
  each followed repository for new releases, once an hour, through the
  host's watch (twelve targets, ten of them searches at most). Its tab says
  what it could not watch. You can turn it off in the settings.

## What it reads

GitHub, without a token, through the host's `social.fetch`. It reads the
search API, the trending page and the raw README files. The search API
allows 10 searches a minute for one address. A read is reused for 15
minutes when the lines and settings have not changed.

## Permissions

`vault:read` (GitHub through `social.fetch`, the questions to your memory),
`vault:write` (the sandbox vault), `watch:background` (the watch).
`test/manifest.test.ts` checks the manifest against the actions the code
calls.

## Requirements

Mnemosyne OS 2.4.0 or later.

## Development

The tests in `test/` cover the pure modules in `src/lib/`, and
`test/screen.test.tsx` mounts the screen's pieces one by one. `App.tsx`
itself has no test: what it decides lives in `src/lib/` (`session.ts`,
`keys.ts`, `watch.ts`).

## Where Mnemosyne OS lives

This cartridge runs inside **Mnemosyne OS**, the sovereign, local-first memory operating system published by XPACEGEMS LLC. Its official addresses:

- Product site: <https://mnemosyne-os.io>
- Organizations: <https://mnemosyne-os.com>
- Documentation: <https://docs.mnemosyne-os.io>
- Host source: <https://github.com/Mnemosyne-OS/Mnemosyne-Neural-OS>
- Packages: the npm scope `@mnemosyne_os`

---

<sub>**[Mnemosyne OS](https://mnemosyne-os.io)** — the sovereign, local-first memory OS this cartridge runs in.
Get it at [mnemosyne-os.io/download](https://mnemosyne-os.io/download), install cartridges from the built-in MnemoHub store, or [build your own](https://mnemosyne-os.io/dev).</sub>
