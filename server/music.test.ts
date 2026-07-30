import { test, expect } from "bun:test";
import { parseMusicSection } from "./src/ingest/music.ts";

const md = `
Some page intro.

## Music 10 songs

[![Image 8](https://thumb) # Интро #### Cream Soda Истерика](https://www.youtube.com/watch?v=6U1y3qlKKVM)

[![Image 9](https://thumb) # Москва #### Cream Soda Истерика](https://www.youtube.com/watch?v=OPoqCDIubuM)

[Music](https://channel)

Transcript

Follow along using the transcript.
`;

test("parseMusicSection extracts title/artist/album/url per song", () => {
  const songs = parseMusicSection(md);
  expect(songs.length).toBe(2);
  expect(songs[0]).toEqual({
    title: "Интро",
    artist: "Cream Soda",
    album: "Истерика",
    url: "https://www.youtube.com/watch?v=6U1y3qlKKVM",
  });
  expect(songs[1].title).toBe("Москва");
  expect(songs[1].url).toBe("https://www.youtube.com/watch?v=OPoqCDIubuM");
});

test("parseMusicSection returns [] when there is no Music section", () => {
  expect(parseMusicSection("# Just an article\n\nNo music here.").length).toBe(0);
});
