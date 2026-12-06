import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { parseRef, parseRefOf } from "../src/spotify/uri.ts";

const ID = "4iV5W9uYEdYUVa79Axb7Rh";

describe("parseRef", () => {
  it("accepts URIs, URLs with locale segments and query strings, and bare IDs", () => {
    const expected = { type: "track", id: ID, uri: `spotify:track:${ID}` };
    assert.deepEqual(parseRef(`spotify:track:${ID}`), expected);
    assert.deepEqual(parseRef(`https://open.spotify.com/intl-de/track/${ID}?si=abc`), expected);
    assert.deepEqual(parseRef(`open.spotify.com/track/${ID}`), expected);
    assert.deepEqual(parseRef(ID, "track"), expected);
  });

  it("maps the legacy user playlist URI to a playlist", () => {
    assert.equal(parseRef(`spotify:user:someone:playlist:${ID}`).uri, `spotify:playlist:${ID}`);
  });

  it("rejects bare IDs without a type and malformed IDs", () => {
    assert.throws(() => parseRef(ID), /not a Spotify URI/);
    assert.throws(() => parseRef("spotify:track:bad-id!"), /Invalid Spotify ID/);
    assert.throws(() => parseRef(`spotify:concert:${ID}`), /Unsupported Spotify item type/);
  });
});

describe("parseRefOf", () => {
  it("rejects items of another type", () => {
    assert.throws(
      () => parseRefOf(`spotify:playlist:${ID}`, ["track", "episode"]),
      /Expected a track or episode/,
    );
  });
});
