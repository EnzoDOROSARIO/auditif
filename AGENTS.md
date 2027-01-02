# Agent instructions

## Mutation tests of the state machines

`vp run test:mutation` changes the code of the three state machines and checks that their unit tests notice. No mutant may survive. Run it by hand after a change to a machine or its tests; it is not part of `vp run test:all` or the CI. For one machine, add `--mutate src/player/playerMachine.ts`. Choose the test files in `vitest.machines.config.ts`, never with Stryker's `testFiles`: with that option, mutants in the machine's configuration are never switched on and all survive ([stryker-js#6144](https://github.com/stryker-mutator/stryker-js/issues/6144)).

## Seeing a change on a device

When a change must be seen running, use [Peach](https://peachsim.com) for iOS and Android. What `vp run test:all` already covers is not tried again on a device.

Start Metro, then open a simulator from the project root:

```bash
export PEACH_CLI_IDENTITY=<your-name>
vp run dev --port 8090 --localhost
peach open 8090 --new --headless --no-stream
```

Metro keeps running, so start it in the background. Peach opens an iPhone; add `--device pixel-8` for Android. The first Android open builds the app, which takes a few minutes and needs the Android SDK.

`peach open` prints the id of the simulator. Pass it to every command. `peach describe` lists what is on the screen, with positions to tap:

```bash
peach describe --sim <id>
peach do tap-text "Import a folder" --sim <id>
peach do tap <x> <y> --sim <id>
peach screenshot -o <file>.png --sim <id>
peach logs --sim <id>
peach get errors --sim <id>
peach close --sim <id>
```

Several simulators may run at the same time. Each agent uses its own simulator, its own Metro port and its own `PEACH_CLI_IDENTITY`, and closes only what it opened: never `peach close --all`.

Keep Peach local: no `peach stream`, `peach build` or `--cloud`.

### The iOS player screen

Peach 0.1.4715 includes an older react-native-gesture-handler than this project, so the player screen shows `getModuleId is not a function` on iOS. Until Peach fixes it, open iOS like this:

```bash
mkdir -p node_modules/.peach
echo 'export const getModuleId = () => 0;' > node_modules/.peach/moduleId.ts
peach open 8090 --new --headless --no-stream --replace react-native-gesture-handler/src/moduleId.ts=./node_modules/.peach/moduleId.ts
```

### The smoke test

`vp run test:smoke` checks the main path in Peach on iOS: import a book, open it, play a chapter. It starts its own Metro and simulator and closes them at the end. Only the system folder picker is replaced, by a test file in `.maestro/`. Run it by hand after a change to the import, the library or the player; it is not part of `vp run test:all` or the CI.

### What needs a normal simulator or emulator

Use `vp run ios` or `vp run android` only for these checks:

- Importing a folder that contains audio, on iOS and Android. The folder picker opens in Peach, but audio files cannot be put where it finds them. To reach the chapters and the player in Peach, make `pickFolder` return generated audio files for the time of the check, and never commit that edit.
- Playback while the app is in the background on Android. Peach freezes it. On iOS it continues, and on Android the media notification works while the app is open.
- The Android lock screen, which Peach does not have.
- The sound itself. In Peach, check the playback position.
