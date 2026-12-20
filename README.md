# UAC Launch Control

A desktop app for managing and launching Doom mods, built with Electron, React, and TypeScript.

[![Ask DeepWiki](https://deepwiki.com/badge.svg)](https://deepwiki.com/mikkelrask/uaclaunchcontrol)
![Electron](https://img.shields.io/badge/Electron-Latest-47848F?logo=electron)
![React](https://img.shields.io/badge/React-19-61DAFB?logo=react)
![TypeScript](https://img.shields.io/badge/TypeScript-6-3178C6?logo=typescript)

![UAC Launch Control is Modded Rip and Tear on Easy Mode!](https://uac-soft.online/screenshot-app.png)

## Overview

UAC Launch Control is a mod launcher for UZDoom, GZDoom, and ZDoom. It gives you a clean interface for organizing your Doom WADs and mod files, then launching them with custom configurations so you can test how several mods behave together.

No more memorizing launch order or blindly running .bat files to rip and tear.

### What it does

Build protocols from a searchable catalogue of mod files, with categories, versions and dependency/load-order metadata. Select files in bulk through **Add files**, or select them in Mod Files and choose **Create Protocol** to prefill a setup for review.

Remove selected catalogue entries in bulk, with an optional managed-file deletion. Linked-library originals are always kept. After importing or downloading mods, choose **Create Protocol** from the success notification to prepare a setup with those files and their dependencies. The action also stays available in notification history.

Import new files through shared metadata/archive dialogs, or [link existing libraries](https://uac-soft.online/guides/linked-libraries/) without copying or renaming their files. Managed imports keep their original filenames unless a different file already occupies the destination name.

Import dialogs can optionally move the original to the system bin after a verified managed copy is saved. This starts off; its default is configurable under **Settings → General → Launch behaviour** and can be overridden for each import. Linked originals, UAC-managed files and archives with unimported contents are kept.

Choose a base game and source port per protocol, review the final load order, and choose shared settings or a private working config. Start private settings from your current engine config, a named mod template, an imported file or source-port defaults; test and save with the same working copy, with previous configs retained when replaced. See [Protocol Configs](https://uac-soft.online/guides/protocol-configs/) for the full workflow. Settings stages changes until **Apply Changes**, with live appearance previews. The header adapts to smaller windows with compact search and menu navigation.

Browse the [UAC Registry](https://uac-soft.online/reference/uac-registry/) for mods and protocols. Optional exact-file metadata lookup can enrich imports and linked-library rescans while preserving manual edits. Contributions carry metadata and a persistent random installation identifier; lookup and submissions respect the saved opt-out setting.

[Export and import protocols](https://uac-soft.online/guides/sharing-protocols/) as readable `.uac-protocol` JSON files. Exports include ordered file references, available URLs, artwork, source-port version and the protocol’s active private config with its saved mod settings. Close the game before exporting so settings are up to date. On Install, click **Import Protocol…** beside **New Launch Protocol** to choose a file, or drag one onto the page. The picker opens Configuration with the imported setup ready for review; choose **Create Protocol** to save it. Included settings are selected by default and can be changed under **Advanced**. Legacy `.json` exports still import. Mod binaries, IWADs and engine executables are acquired separately.

To use an existing setup as a starting point, choose **More → Clone protocol…** in its editor. The current editor state opens on Install with the next available numbered name, ordered mods, artwork, launch options and a snapshot of its active private config. Review or change the setup, then choose **Create Protocol**. The clone gets its own config copy and save folder; the original protocol and its saves stay untouched. Close a running game first so its latest settings can be copied.

Quick Setup helps with first-time engine and base-game setup. [Keyboard shortcuts](https://uac-soft.online/reference/keyboard-shortcuts/) keep navigation quick while the app is focused.

## Install

UAC Launch Control runs on Windows, macOS, and Linux. Grab the latest release for your system from the [Releases page](https://github.com/mikkelrask/uaclaunchcontrol/releases).

Step-by-step instructions are in the [installation guide](https://uac-soft.online/installation/).

## License

Licensed under the [MIT License](LICENSE).

Free software. Free as in freedom, FreeDoom and free beer.

## Development

Building from source or want to contribute? Start with [Contributing](CONTRIBUTING.md). The [developer guide](https://uac-soft.online/developers/) and [DeepWiki](https://deepwiki.com/mikkelrask/uaclaunchcontrol) cover the implementation. Pull requests and issues are welcome.

See the [code of conduct](CODE_OF_CONDUCT.md), [security policy](SECURITY.md) and [accessibility statement](ACCESSIBILITY.md) for community expectations and reporting routes.

## Acknowledgments

Built with [electron-vite](https://electron-vite.org/). UI components from [shadcn/ui](https://ui.shadcn.com/). Icons from [Lucide](https://lucide.dev/).

This app has nothing to do with the Doom IP, id Software, or Bethesda. It's a love letter to the Doom universe, borrowing the Union Aerospace Corporation as a gimmick for the evil corporation bit.
