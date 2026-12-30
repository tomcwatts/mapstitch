# Contributing

Bug reports, ideas and pull requests are welcome. For anything big, open an issue first so we can agree on the approach before you spend time on it.

1. Fork the repo, then run `npm install` and `npm run dev`. You don't need any keys. See the [setup guide](docs/setup.md).
2. Make your change, with a test if it changes how something works.
3. Run `npm test`. The first time, run `npx playwright install` too. See the [testing guide](docs/testing.md).
4. Open a pull request that says what changed and why. Add a screenshot if it changes how something looks.

A few things to keep in mind:

- **Simple wins.** Mapstitch is for someone standing on a street corner with a phone in one hand.
- **Free to run.** Don't add a service that needs a paid plan or can send a surprise bill.
- **Both hosts work.** The server runs on Cloudflare Workers and on Node, and the tests cover both.

Found a security problem? Please [report it privately](../../security/advisories/new) instead of opening an issue.
