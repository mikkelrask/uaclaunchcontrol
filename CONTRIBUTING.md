# Contributing to UAC Launch Control

Bug reports, fixes, documentation improvements and ideas are welcome. You don't need to write code to
help: a clear reproduction or a correction to the docs is useful too.

## Before you start

Search the [existing issues](https://github.com/mikkelrask/uaclaunchcontrol/issues) before opening a new
one. For a larger feature or a change to stored data, open an issue first so we can agree on the approach
before you spend time building it.

Use the bug report form for crashes, broken workflows and accessibility barriers. Include your app
version, operating system and steps to reproduce the problem. For launch problems, include the source
port and its version, the base game, and the mod load order. Links to the original mod downloads help;
please don't upload commercial IWADs or files you don't have permission to share.

Report vulnerabilities privately through [the security policy](SECURITY.md). Please follow the
[code of conduct](CODE_OF_CONDUCT.md) in issues, reviews and other project spaces.

## Run the app locally

Use Node.js 24 and npm to match the build workflow. Fork the repository, clone your fork, then run:

```sh
npm ci
npm run dev
```

Development runs the launcher with your local data. Back up your collection before testing changes
that write or delete files. The local API uses port `7666`, so close any other running launcher before
starting the development app.

The [developer guide](https://uac-soft.online/developers/) covers the architecture, storage layout and
fixture tools for testing UI workflows with disposable data.

## Make a change

Keep each pull request focused on one problem. Follow the style of the surrounding code: TypeScript,
two-space indentation, single quotes and no semicolons. Use Prettier on the files you touch.

Tests live alongside the code as `*.test.ts` files. For bug fixes and behaviour changes, add or update
tests where they can catch a regression. Check UI changes in the app, including keyboard navigation and
smaller windows. Include screenshots when they help explain a visible change.

Before opening a pull request, run:

```sh
npm run lint
npm test
npm run build
```

The build includes TypeScript checks. The local commit hook also runs type checking, lint and tests.
In your pull request, describe the problem, what changes for the user and how you checked it. Say which
platforms you tested, and mention any checks you couldn't run.

## Documentation and licensing

Player and developer guides live on [UAC SOFT](https://uac-soft.online/). If a guide is wrong, an issue
with the page URL and a suggested correction is welcome.

Code contributions are covered by the project's [MIT License](LICENSE). Keep third-party notices and
only include code or assets you have permission to contribute.
