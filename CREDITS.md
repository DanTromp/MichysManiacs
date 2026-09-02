# Credits

## Art

**Treasure Hunters** by **Pixel Frog** — https://pixelfrog-assets.itch.io/treasure-hunters

Licensed **CC0 1.0 Universal (public domain dedication)**. The pack's licence states the
material may be distributed, remixed, adapted and built upon in any medium or format,
**even for commercial purposes**, and that **attribution is not required**. It is credited
here anyway, because it deserves to be.

Companion pack, also CC0, available for later stages:
**Pirate Bomb** by Pixel Frog — https://pixelfrog-assets.itch.io/pirate-bomb

Any placeholder shapes currently in the game are generated procedurally in code and are
original to this repository.

## Audio

All sound effects are **synthesised at runtime** from oscillators and noise buffers
(`src/audio/sfx.ts`). No audio assets are used, sampled or bundled. This is partly a
licensing convenience and mostly a technical necessity: the release is a single HTML file
opened from `file://`, where `fetch` and `decodeAudioData` on a local asset both fail.

## Code

- **Phaser 4.2.1** — MIT. https://phaser.io
- **matter-js 0.20.0** — MIT, vendored inside Phaser.
- **Vite**, **Vitest**, **vite-node**, **TypeScript**, **vite-plugin-singlefile** — MIT.
- **Playwright** — Apache-2.0. Used only by `npm run verify:release`, and deliberately
  *not* a repository dependency.

## Design

*Michy's Maniacs* is an original game. Its turn structure and slingshot-artillery feel are
inspired by Nitrome's 2008 Flash game *Mutiny*, but **no Nitrome art, audio, level layouts,
character designs, dialogue or branding are used or reproduced.** Game mechanics are not
copyrightable; expression is. See `docs/DESIGN.md` for the full research notes and the
legal posture.
