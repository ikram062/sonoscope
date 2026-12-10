# Basic Pitch model

Spotify's Basic Pitch audio-to-MIDI model (TensorFlow.js), copied from
`@spotify/basic-pitch` 1.0.1 (`node_modules/@spotify/basic-pitch/model`). Apache-2.0: see LICENSE.
Served as static files because TensorFlow.js loads the weights next to `model.json`.
Used by `web/src/lib/midi.ts` to turn stems into MIDI in the browser.
